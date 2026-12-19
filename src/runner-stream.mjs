// Runner stream-json parsing, bounded 8 MiB stdout framing, stack-safe secret stripping,
// reply/plan parsing, USES_KEPT/USES_MAX step accounting, stepCraft, and trace view building.
import { MAX_JSON_DEPTH, jsonDepthOver } from './refusal.mjs';
import { createBoundedLineReader } from './io-safe.mjs';
import { parseSubject, readTime, round6 } from './records.mjs';
import { Q, readTv } from './time.mjs';
import { parseRef } from './preview-plan.mjs';
import { lineFor, word } from './activity-lines.mjs';
import { SECRET } from './redact.mjs';
import { withoutKeys } from './own-keys.mjs';
import { answerHidden } from './reasons.mjs';
import { ASK_AFTER } from './rulings.mjs';
import { treesOf } from './trees.mjs';

export const PREFIX = 'mcp__cut0__';
// Built-in tools that reach only the MCP servers in the config, or nothing: a run may list them.
// Any other tool in the agent's list ends the run before it starts work.
export const QUIET_TOOLS = new Set(['ListMcpResourcesTool', 'ReadMcpResourceTool', 'ToolSearch', 'StructuredOutput']);
export const PLAN_LINES = 2;
export const LINE_MAX = 200;
export const PLAN_LINE_MAX = 300;
export const TITLE_MAX = 60;
export const STEP_PAGE = 500;
export const MODELS_MAX = 200;
// Bounds on what one phase's child stream may hold in memory: each stdout line, the intent text
// buffered before a call, the tool calls kept as steps (every tool_use event counts, duplicate ids
// included), and the most tool_use events accepted in a phase before the child is killed.
export const MAX_LINE_BYTES = 8 * 1024 * 1024;
export const PENDING_MAX = 64 * 1024;
export const USES_KEPT = 500;
export const USES_MAX = 2000;

// The runner's own rows are named run_..., and some of them are a run's state (activity.mjs): an
// agent's tool call of such a name is kept as agent:<name>, so no agent writes one.
export const useName = (name) => (name.startsWith('run_') ? `agent:${name}` : name);

export const str = (v) => (typeof v === 'string' ? v : null);
export const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n') : '');
const json = (s) => (s === null || s === undefined ? null : JSON.parse(s));

// The HTTP status of an API error the CLI reports ("API Error: 401 ..."), or null.
const apiStatus = (t) => { const m = /\bAPI Error:?\s*(\d{3})\b/.exec(typeof t === 'string' ? t : ''); return m ? Number(m[1]) : null; };

// One event of Claude Code's stream-json output as the steps the runner acts on. Anything it does
// not know gives no step.
export function stepsOf(ev, { routed = false } = {}) {
  if (!ev || typeof ev !== 'object') return [];
  if (ev.type === 'system' && ev.subtype === 'init') {
    return [{
      kind: 'init', model: str(ev.model), tools: Array.isArray(ev.tools) ? ev.tools.filter((t) => typeof t === 'string') : null,
      mcp: Array.isArray(ev.mcp_servers) ? ev.mcp_servers.map((s) => ({ name: str(s?.name), status: str(s?.status) })) : null,
      permission: str(ev.permissionMode), version: str(ev.claude_code_version),
      served: typeof ev.served_by_anthropic === 'boolean' ? ev.served_by_anthropic : null, keySource: str(ev.apiKeySource),
    }];
  }
  if (routed && ev.type === 'assistant' && (ev.isApiErrorMessage === true || typeof ev.error === 'string')) return [{ kind: 'api_error', status: apiStatus(textOf(ev.message?.content)) }];
  if (ev.type === 'assistant' || ev.type === 'user') {
    const c = ev.message?.content;
    const blocks = Array.isArray(c) ? c : typeof c === 'string' && ev.type === 'assistant' ? [{ type: 'text', text: c }] : [];
    const parent = typeof ev.parent_tool_use_id === 'string' && ev.parent_tool_use_id ? { parent_tool_use_id: ev.parent_tool_use_id } : {};
    const out = [];
    for (const b of blocks) {
      if (routed && ev.type === 'assistant' && b?.type === 'text' && typeof b.text === 'string' && /^\s*API Error\b/.test(b.text)) out.push({ kind: 'api_error', status: apiStatus(b.text) });
      else if (ev.type === 'assistant' && b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) out.push({ kind: 'text', text: b.text, ...parent });
      else if (ev.type === 'assistant' && b?.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string') {
        out.push({ kind: 'tool_use', id: b.id, name: b.name, input: b.input && typeof b.input === 'object' && !Array.isArray(b.input) ? b.input : {}, ...parent });
      } else if (ev.type === 'user' && b?.type === 'tool_result' && typeof b.tool_use_id === 'string') {
        out.push({ kind: 'tool_result', id: b.tool_use_id, error: b.is_error === true, text: textOf(b.content), ...parent });
      }
    }
    return out;
  }
  if (ev.type === 'result') {
    const success = ev.subtype === undefined || ev.subtype === 'success';
    const failedTurn = routed && (ev.terminal_reason === 'api_error' || (ev.is_error === true && success));
    return [{
      kind: 'result', ok: ev.is_error !== true && !failedTurn && success, subtype: str(ev.subtype),
      ...(failedTurn ? { apiError: { status: apiStatus(ev.result) } } : {}),
      text: str(ev.result), cost: num(ev.total_cost_usd), turns: Number.isInteger(ev.num_turns) ? ev.num_turns : null, ms: num(ev.duration_ms),
      denials: Array.isArray(ev.permission_denials) ? ev.permission_denials.length : null,
    }];
  }
  return [];
}

const clean = (l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*|__|`/g, '').trim();
export const cap = (s, n = LINE_MAX) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') || s.slice(0, n) : s);
const unquote = (s) => s.replace(/^["'“‘]+|["'”’]+$/g, '').trim();
const capDirection = (s) => {
  const words = unquote(String(s ?? '')).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 8);
  return words.length ? cap(words.join(' '), 120) : null;
};

// Parse an optional "Act: ..." or "Suggest: ..." line from the agent's reply.
// Accepts:
//   Act: <label> | <json>
//   Act: <json>
//   Act: <op> <arg1> [arg2]
function parseSuggestLine(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  let label = null;
  let bodyStr = s;
  const pipeIdx = s.indexOf('|');
  if (pipeIdx > 0 && s.slice(pipeIdx + 1).trim().startsWith('{')) {
    label = cap(unquote(s.slice(0, pipeIdx).trim()), 100) || null;
    bodyStr = s.slice(pipeIdx + 1).trim();
  }
  if (bodyStr.startsWith('{')) {
    if (jsonDepthOver(bodyStr, 8)) return null;
    try {
      const obj = JSON.parse(bodyStr);
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
      const op = typeof obj.op === 'string' ? obj.op.trim() : null;
      if (!op) return null;
      const lbl = label ?? (typeof obj.label === 'string' ? cap(unquote(obj.label), 100) : null);
      return { op, ...(lbl ? { label: lbl } : {}), body: obj };
    } catch {
      return null;
    }
  }
  const parts = s.split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  const op = parts[0].toLowerCase();
  if (['hold_lift', 'hold_decline'].includes(op) && /^b\d+$/.test(parts[1])) {
    return { op, body: { op, branch: parts[1] } };
  }
  if (op === 'story_pick' && parts.length >= 3) {
    return { op, body: { op, choice: parts[1], option: parts[2] } };
  }
  if (op === 'reveal') {
    return { op, body: { op, choice: parts[1] } };
  }
  if (['run_go', 'run_decline'].includes(op) && /^run-\d+$/.test(parts[1])) {
    return { op, body: { op, run: parts[1] } };
  }
  if (op === 'run_pick' && parts.length >= 3 && /^run-\d+$/.test(parts[1])) {
    return { op, body: { op, run: parts[1], version: parts[2] } };
  }
  if (op === 'allow' && /^t\d+$/.test(parts[1])) {
    return { op, body: { op, ruling: parts[1], ...(parts[2] === 'good' ? { for: 'good' } : parts[2] && /^run-\d+$/.test(parts[2]) ? { run: parts[2] } : {}) } };
  }
  return null;
}

// The agent's last message, read by fixed rules.
export function parseReply(text) {
  const out = { line: null, direction: null, why: null, clip: null, options: [], rest: [] };
  const opts = {};
  let suggest = null;
  for (const raw of String(text ?? '').split('\n')) {
    const l = clean(raw);
    if (!l) continue;
    let m;
    if ((m = /^why\s+([ab])\s*[:.)-]\s*(.+)$/i.exec(l))) (opts[m[1].toUpperCase()] ??= {}).why = cap(m[2], 1000);
    else if ((m = /^why\s*:\s*(.+)$/i.exec(l))) out.why = cap(out.why ? `${out.why} ${m[1]}` : m[1], 1000);
    else if ((m = /^direction\s+([ab])\s*[:.)-]\s*(.+)$/i.exec(l))) (opts[m[1].toUpperCase()] ??= {}).direction = capDirection(m[2]);
    else if ((m = /^direction\s*:\s*(.+)$/i.exec(l))) out.direction = capDirection(m[1]);
    else if ((m = /^(?:version\s+)?([AB])\s*[:.)]\s*(.+)$/.exec(l))) (opts[m[1]] ??= {}).label = cap(unquote(m[2]), 80);
    else if ((m = /^clip\s*:\s*(\S+)/i.exec(l))) out.clip = m[1];
    else if ((m = /^(?:act|suggest)\s*:\s*(.+)$/i.exec(l))) {
      const parsed = parseSuggestLine(m[1]);
      if (parsed && !suggest) suggest = parsed;
    } else if (out.line === null) out.line = cap(l);
    else out.rest.push(l);
  }
  out.options = ['A', 'B'].filter((k) => opts[k]?.label).map((k) => ({ key: k, label: opts[k].label, direction: opts[k].direction ?? null, why: opts[k].why ?? null }));
  if (out.options.length < 2) out.options = [];
  if (suggest) out.suggest = suggest;
  return out;
}

const VERSIONS_LINE = /^versions?\s*:\s*([^\s.,;]+)[.,;]?$/i;
const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

export function versionsOf(text) {
  const found = [];
  let fenced = false;
  let lines = 0;
  for (const raw of String(text ?? '').split('\n')) {
    if (lines > PLAN_LINES) break;
    if (/^\s*(```|~~~)/.test(raw)) { fenced = !fenced; lines += 1; continue; }
    const l = clean(raw);
    if (!l) continue;
    const m = !fenced && !/^\s/.test(raw) && !/^>/.test(raw) ? VERSIONS_LINE.exec(l) : null;
    if (!m) { if (!VERSIONS_LINE.test(l)) lines += 1; continue; }
    const w = m[1].toLowerCase();
    found.push(/^\d{1,3}$/.test(w) ? Number(w) : NUMBER_WORDS.indexOf(w) + 1);
  }
  return found.length && found[0] >= 1 && found.every((n) => n === found[0]) ? found[0] : 1;
}

export function planOf(text) {
  return String(text ?? '').split('\n').map(clean).filter((l) => l && !VERSIONS_LINE.test(l)).slice(0, PLAN_LINES)
    .map((l) => (l.length > PLAN_LINE_MAX ? `${cap(l, PLAN_LINE_MAX - 4)} ...` : l));
}

export function titleOf(text) {
  const first = String(text ?? '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/)[0].replace(/[.!?]+$/, '');
  return cap(first, TITLE_MAX) || null;
}

// Seconds from a number, "a/b", or a Final Cut time "a/bs".
export const secs = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null;
  if (typeof v !== 'string') return null;
  const [n, d] = v.replace(/s$/, '').split('/').map(Number);
  const x = d ? n / d : n;
  return Number.isFinite(x) ? Math.round(x * 1e6) / 1e6 : null;
};
export const mediaKey = (m) => `${m.asset}|${m.in}|${m.out}|${m.how}`;

// JSON with sorted keys, to compare a tool call's input with the arguments the door kept.
export const canon = (v) => {
  try {
    return JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
  } catch { return null; }
};

export const unkeyText = (t, key) => withoutKeys(key ? t.split(key).join(SECRET) : t);

// Every string in a parsed event, so a key escaped in its JSON is caught too (iterative, stack-safe).
export function unkeyAll(root, key) {
  if (typeof root === 'string') return unkeyText(root, key);
  if (!root || typeof root !== 'object') return root;
  const out = Array.isArray(root) ? new Array(root.length) : {};
  const stack = [{ src: root, dst: out }];
  while (stack.length) {
    const { src, dst } = stack.pop();
    if (Array.isArray(src)) {
      for (let i = 0; i < src.length; i++) {
        const x = src[i];
        if (typeof x === 'string') dst[i] = unkeyText(x, key);
        else if (x && typeof x === 'object') { const sub = Array.isArray(x) ? new Array(x.length) : {}; dst[i] = sub; stack.push({ src: x, dst: sub }); }
        else dst[i] = x;
      }
    } else {
      for (const [k, x] of Object.entries(src)) {
        const nk = unkeyText(k, key);
        if (typeof x === 'string') dst[nk] = unkeyText(x, key);
        else if (x && typeof x === 'object') { const sub = Array.isArray(x) ? new Array(x.length) : {}; dst[nk] = sub; stack.push({ src: x, dst: sub }); }
        else dst[nk] = x;
      }
    }
  }
  return out;
}

// Wire bounded 8 MiB stdout line framing onto a spawned child process.
export function attachStdoutReader(child, run, { onLine, onOverflow }) {
  const reader = createBoundedLineReader({
    maxBytes: MAX_LINE_BYTES,
    onLine: (line) => onLine(run, line),
    onOverflow: () => {
      child.stdout.destroy();
      onOverflow();
    },
    shouldStop: () => run.finished || !!run.ending,
  });
  // heard: it said anything at all, also after it was told to stop, so it had begun.
  child.stdout.on('data', (buf) => { run.heard = true; reader.push(buf); });
  child.stdout.on('end', () => reader.end());
  return reader;
}

// Create per-runner stream event handlers (init, intent, tool_use, tool_result, bounded uses).
export function createStreamHandler({ store, door, q, key, note, kill, log, MODES, PHASES, getAsset }) {
  function pushPending(run, text) {
    let s = text;
    const len = Buffer.byteLength(s);
    if (len > PENDING_MAX) {
      const buf = Buffer.from(s, 'utf8');
      let off = buf.length - PENDING_MAX;
      while (off < buf.length && (buf[off] & 0xc0) === 0x80) off++;
      s = buf.subarray(off).toString('utf8');
      run.pending = [s];
      run.pendingBytes = buf.length - off;
      return;
    }
    run.pending.push(s);
    run.pendingBytes += len;
    while (run.pendingBytes > PENDING_MAX && run.pending.length > 1) {
      run.pendingBytes -= Buffer.byteLength(run.pending.shift());
    }
  }

  function flushIntent(run) {
    const text = run.pending.join('\n\n').trim();
    const parent = run.pendingParent ?? null;
    run.pending = [];
    run.pendingBytes = 0;
    run.pendingParent = null;
    if (text) note(run, 'run_intent', { run: run.id, project: run.project, intent: door.scrub(text) }, { cls: 'P', extra: parent ? { parent_use: parent } : {} });
  }

  function onInit(run, s) {
    const cut0 = s.mcp?.find((m) => m.name === 'cut0') ?? null;
    const others = (s.tools ?? []).filter((t) => !t.startsWith(PREFIX) && !QUIET_TOOLS.has(t));
    const connected = s.mcp && (!cut0 || ['failed', 'needs-auth'].includes(cut0.status)) ? false : cut0?.status === 'connected' ? true : null;
    const offered = s.tools ? s.tools.filter((t) => t.startsWith(PREFIX)).map((t) => t.slice(PREFIX.length)) : null;
    const tools = offered ? offered.filter((t) => PHASES[run.phase].tools.includes(t)) : null;
    if (s.version) run.client = { name: 'claude-code', version: s.version };
    if (s.model) run.agentModel = s.model;
    const provider = run.provider ? {
      ...run.provider, served_by_anthropic: s.served, api_key_source: word(s.keySource) || null,
      reported_by_child: true, reported_note: 'reported by the child',
    } : null;
    note(run, 'run_ready', {
      run: run.id, project: run.project, phase: run.phase, model: s.model, agent_version: s.version, permission_mode: s.permission, mcp: cut0?.status ?? null, connected,
      tools, offered, ...(others.length ? { other_tools: others } : {}), ...(provider ? { provider } : {}),
    }, { model: s.model });
    if (others.length) kill(run, 'tools');
    else if (connected === false) kill(run, 'mcp');
    else if (run.provider?.rule === 'anthropic' && s.served === false) kill(run, 'provider');
  }

  function mediaOf(run, tool, args, records) {
    const out = [];
    const about = (a, how, record = null) => {
      if (!a?.asset) return;
      out.push({ asset: a.asset, in: a.in === null || a.in === undefined ? null : secs(a.in), out: a.out === null || a.out === undefined ? null : secs(a.out), how, ...(record ? { record } : {}) });
    };
    if (tool === 'read' && typeof args.uri === 'string') {
      const rec = /^cut0:\/\/(claim|observation)\/([co]\d+)$/.exec(args.uri);
      if (rec) {
        const r = rec[1] === 'claim' ? store.getClaim(rec[2]) : store.getObservation(rec[2]);
        if (r?.project === run.project) about(r.about, 'read', rec[2]);
      } else if (/^cut0:\/\/(asset|range)\//.test(args.uri)) {
        try { about(parseSubject(args.uri, { project: run.project, getAsset: getAsset(run.project) }, 'uri').about, 'read'); } catch { /* not one */ }
      }
    }
    for (const r of records) {
      if (r.change !== 'created') continue;
      if (r.kind === 'claim') about(store.getClaim(r.record)?.about, 'proposed', r.record);
      if (r.kind === 'export') {
        for (const c of store.getExport(r.record)?.clips ?? []) {
          const at = secs(c.in);
          const d = secs(c.duration);
          about({ asset: c.asset, in: at, out: at !== null && d !== null ? Math.round((at + d) * 1e6) / 1e6 : null }, 'exported', r.record);
        }
      }
    }
    const seen = new Set();
    return out.filter((m) => !seen.has(mediaKey(m)) && seen.add(mediaKey(m)));
  }

  function onResult(run, s) {
    if (run.pending.length && run.pendingParent === s.id) flushIntent(run);
    const use = run.uses.get(s.id);
    run.uses.delete(s.id);
    if (!use) return;
    run.steps++;
    const own = use.name.startsWith(PREFIX) ? use.name.slice(PREFIX.length) : null;
    const input = door.guard(use.input);
    let row = null;
    if (own) {
      const rows = q.doorRows.all(run.id, own, run.since).filter((r) => !run.matched.has(r.id));
      const want = canon(input);
      row = (want !== null ? rows.find((r) => canon(json(r.args)) === want) : null) ?? rows[0] ?? null;
      if (row) run.matched.add(row.id);
    }
    const declined = !row && s.error;
    const unseen = !row && !declined;
    const status = row ? row.status : declined ? 403 : null;
    const reason = declined
      ? (own && PHASES[run.phase].tools.includes(own) ? 'the call did not reach cut0' : `not allowed in ${run.phase === 'plan' ? 'the plan of an Agent run' : `an ${MODES[run.mode]} run`}`)
      : unseen ? 'not seen by cut0' : null;
    const records = row ? q.records.all(row.id).map((r) => ({ record: r.record, kind: r.kind, change: r.change })) : [];
    const media = own && row && status < 400 ? mediaOf(run, own, json(row?.args) ?? input, records) : [];
    const doorRefusal = row ? json(row.refusal) : null;
    const doorProblems = Array.isArray(doorRefusal?.problems) ? doorRefusal.problems : [];
    const standing = doorProblems.filter((p) => p?.code === 'standing-no');
    const doorCode = standing[0]?.code ?? doorProblems.find((p) => typeof p?.code === 'string')?.code ?? null;
    const rulingsHit = [...new Set(standing.map((p) => p.ruling).filter((x) => typeof x === 'string' && x))];
    const refusal = status !== null && status >= 400 ? {
      kind: declined ? 'declined' : 'refused',
      ...(reason ? { reason } : {}),
      ...(doorCode ? { code: doorCode } : {}),
      ...(rulingsHit.length ? { ruling: rulingsHit[0], ...(rulingsHit.length > 1 ? { rulings: rulingsHit } : {}) } : {}),
    } : null;
    const line = note(run, useName(use.name), input, {
      key: `${run.id}:${run.phase}:use:${s.id}`, status, kind: declined ? 'declined' : unseen ? 'unseen' : undefined, ms: Date.now() - use.at,
      refusal,
      extra: {
        step: run.steps, call: row?.id ?? null, records, media, started: use.started, use_id: s.id,
        ...(use.parent_use ? { parent_use: use.parent_use } : {}), ...(unseen ? { unseen: true } : {}), ...(reason ? { reason } : {}),
      },
    });
    if (row && line) { try { store.activity.link?.(row.id, run.lastId); } catch (e) { log(`runner: link: ${e.message}`); } }
    if (own === 'export_fcpxml' && run.phase === 'make' && door.rulings.tally(run.id).noes >= ASK_AFTER) kill(run, 'asks');
  }

  function onUse(run, s) {
    run.seenUses++;
    if (run.seenUses > USES_MAX) {
      run.pending = [];
      run.pendingBytes = 0;
      run.pendingParent = null;
      kill(run, 'uses');
      return;
    }
    if (run.seenUses <= USES_KEPT) {
      flushIntent(run);
      if (run.uses.has(s.id)) run.steps++;
      const at = Date.now();
      run.uses.set(s.id, { ...s, at, started: new Date(at).toISOString(), parent_use: s.parent_tool_use_id ?? null });
      return;
    }
    run.pending = [];
    run.pendingBytes = 0;
    run.pendingParent = null;
    run.steps++;
    if (!run.capped) {
      run.capped = true;
      note(run, 'run_capped', { run: run.id, project: run.project, kept: USES_KEPT });
    }
  }

  function onLine(run, text) {
    if (run.finished || run.ending) return;
    if (jsonDepthOver(text, MAX_JSON_DEPTH)) { if (text.trim()) run.garbled++; return; }
    let ev;
    try { ev = unkeyAll(JSON.parse(text), key); } catch { if (text.trim()) run.garbled++; return; }
    try {
      if (ev?.type === 'assistant' && typeof ev.message?.model === 'string' && run.models.length < MODELS_MAX) run.models.push(ev.message.model.slice(0, 120));
      for (const s of stepsOf(ev, { routed: run.provider?.route === 'fireworks' })) {
        if (run.finished || run.ending) break;
        if (s.kind === 'init') onInit(run, s);
        else if (s.kind === 'text') {
          const parent = s.parent_tool_use_id ?? null;
          if (run.pending.length && run.pendingParent !== parent) flushIntent(run);
          run.pendingParent = parent;
          pushPending(run, s.text);
        }
        else if (s.kind === 'api_error') run.apiError = { status: s.status ?? run.apiError?.status ?? null };
        else if (s.kind === 'tool_use') { onUse(run, s); store.activity.changed?.(); }
        else if (s.kind === 'tool_result') onResult(run, s);
        else if (s.kind === 'result') {
          run.result = s;
          // The program was given the limit and stops at it; one that reports more and goes on is ended here.
          if (typeof s.cost === 'number' && run.limitUsd && run.spentUsd + s.cost > run.limitUsd) kill(run, 'cost');
        }
      }
    } catch (e) {
      run.garbled++;
      log(`runner: line: ${e.message}`);
    }
  }

  return { onLine };
}

// Compute the craft concept and rational film_range touched by a step.
export function createStepCraft(store, db) {
  const conceptCache = new Map();
  const knownConcept = (id) => {
    if (typeof id !== 'string' || !id) return null;
    if (!conceptCache.has(id)) conceptCache.set(id, store.getConcept(id) ? id : null);
    return conceptCache.get(id);
  };
  const ZERO_Q = new Q(0n);
  const normRange = (a, b, { span = false } = {}) => {
    try {
      const qa = a instanceof Q ? a : (typeof a === 'string' && a.endsWith('s') ? readTv(a) : readTime(a));
      const qb0 = b instanceof Q ? b : (typeof b === 'string' && b.endsWith('s') ? readTv(b) : readTime(b));
      if (!qa || !qb0) return null;
      const qb = span ? qa.add(qb0) : qb0;
      if (qa.cmp(ZERO_Q) < 0 || qb.cmp(qa) <= 0) return null;
      return { in: qa.toString(), out: qb.toString(), in_s: round6(qa.toNumber()), out_s: round6(qb.toNumber()) };
    } catch { return null; }
  };
  const rangeFromUri = (uri) => {
    const r = parseRef(uri);
    return r && r.in && r.out ? normRange(r.in, r.out) : null;
  };
  const linkQ = db.prepare('SELECT from_uri, concept FROM concept_links WHERE id = ?');

  return function stepCraft(c, call) {
    const src = call ?? c;
    const records = Array.isArray(src?.records?.list) ? src.records.list
      : Array.isArray(src?.records) ? src.records
      : Array.isArray(c.result?.records) ? c.result.records : [];
    const args = src?.args ?? c.args ?? {};
    const toolName = String(src?.tool ?? c.tool ?? '').replace(/^mcp__cut0__/, '');
    let concept = null;
    let film_range = null;
    // 1. Created step records (technique + film_range / about).
    for (const r of records) {
      if (r.change !== 'created' || r.kind !== 'step') continue;
      const st = store.getStep(r.record);
      if (!st) continue;
      if (!concept && st.technique) concept = knownConcept(st.technique);
      if (!film_range && st.film_range) film_range = normRange(st.film_range.in, st.film_range.out);
      if (!film_range && st.about?.in !== undefined && st.about?.out !== undefined) film_range = normRange(st.about.in, st.about.out);
    }
    // 2. Created concept_link records (to + from_uri range).
    for (const r of records) {
      if (r.change !== 'created' || r.kind !== 'concept_link') continue;
      const lk = linkQ.get(r.record);
      if (!lk) continue;
      if (!concept && lk.concept) concept = knownConcept(lk.concept);
      if (!film_range && lk.from_uri) film_range = rangeFromUri(lk.from_uri);
    }
    // 3. Created export record (split edit -> j-cut / l-cut + exact rational clip/timeline range).
    for (const r of records) {
      if (r.change !== 'created' || r.kind !== 'export') continue;
      const ex = store.getExport(r.record);
      if (!ex) continue;
      if (Array.isArray(ex.clips)) {
        for (const cl of ex.clips) {
          if (cl.audio) {
            const isJ = cl.audio.lead > 0;
            const isL = (cl.audio.frames - cl.audio.lead) > cl.frames;
            if (!concept && isJ) concept = knownConcept('j-cut');
            else if (!concept && isL) concept = knownConcept('l-cut');
            if (!film_range && (isJ || isL) && cl.offset && cl.duration) {
              film_range = normRange(cl.offset, cl.duration, { span: true });
            }
          }
        }
      }
      if (!film_range && ex.duration) film_range = normRange(ZERO_Q, ex.duration);
    }
    // 3b. export_fcpxml arguments (e.g. dry_run split edit).
    if (toolName === 'export_fcpxml' && Array.isArray(args?.ranges)) {
      let cur = ZERO_Q;
      for (const rg of args.ranges) {
        if (!rg || typeof rg !== 'object') continue;
        const rIn = readTime(rg.in);
        const rOut = readTime(rg.out);
        const dur = rIn && rOut && rOut.cmp(rIn) > 0 ? rOut.sub(rIn) : null;
        const aStart = rg.audioStart !== undefined ? readTime(rg.audioStart) : null;
        const aDur = rg.audioDuration !== undefined ? readTime(rg.audioDuration) : null;
        const isJ = !!(aStart && rIn && aStart.cmp(rIn) < 0);
        const isL = !!(rOut && aDur && (aStart ?? rIn) && (aStart ?? rIn).add(aDur).cmp(rOut) > 0);
        if (!concept && isJ) concept = knownConcept('j-cut');
        else if (!concept && isL) concept = knownConcept('l-cut');
        if (!film_range && (isJ || isL) && dur) film_range = normRange(cur, cur.add(dur));
        if (dur) cur = cur.add(dur);
      }
      if (!film_range && cur.cmp(ZERO_Q) > 0) film_range = normRange(ZERO_Q, cur);
    }
    // 4. Fallback film_range from created claim/branch, read URI, or touched media.
    if (!film_range) {
      for (const r of records) {
        if (r.change !== 'created') continue;
        if (r.kind === 'claim') {
          const cl = store.getClaim(r.record);
          if (cl?.about?.in !== null && cl?.about?.out !== null) { film_range = normRange(cl.about.in, cl.about.out); if (film_range) break; }
        } else if (r.kind === 'branch') {
          const br = store.getBranch(r.record);
          const first = br?.ranges?.find((x) => x.in !== null && x.out !== null);
          if (first) { film_range = normRange(first.in, first.out); if (film_range) break; }
        }
      }
    }
    if (!film_range && typeof args?.uri === 'string') film_range = rangeFromUri(args.uri);
    if (!film_range) {
      const media = src?.media ?? c.result?.media ?? [];
      for (const m of media) {
        if (Number.isFinite(m?.in_s) && Number.isFinite(m?.out_s) && m.out_s > m.in_s) {
          film_range = normRange(m.in_s, m.out_s);
          if (film_range) break;
        }
      }
    }
    return { concept, film_range };
  };
}

// Assemble trace steps, in-flight calls, and subagent rollups for GET /api/board/runs/:run.
export function buildTraceView({ store, db, door, q, live, lane, afterId, hide, lineOf }) {
  const startedOf = (c) => {
    if (typeof c.result?.started === 'string' && Number.isFinite(Date.parse(c.result.started))) return c.result.started;
    const t = Date.parse(c.time);
    if (typeof c.ms === 'number' && c.ms > 0 && Number.isFinite(t)) return new Date(t - c.ms).toISOString();
    return c.time;
  };
  const earliest = (xs) => { const f = xs.filter(Boolean); return f.length ? f.reduce((a, b) => (a < b ? a : b)) : null; };
  const latest = (xs) => { const f = xs.filter(Boolean); return f.length ? f.reduce((a, b) => (a > b ? a : b)) : null; };
  const trees = treesOf(store);
  const childLanes = trees.under(lane);
  const tokens = childLanes.length ? store.tokens() : [];
  const childMap = new Map();
  const nowMs = Date.now();
  for (const cl of childLanes) {
    const own = tokens.filter((t) => t.lane === cl);
    const parent_lane = own[0]?.by ?? lane;
    const parent_call = q.mintCall.get(parent_lane, cl)?.id ?? null;
    const liveToken = own.some((t) => !t.revoked && (!t.expires || nowMs < Date.parse(t.expires)));
    childMap.set(cl, { parent_lane, parent_call, firstTokenTime: own[0]?.time ?? null, liveToken, revokedAt: trees.revokedAt(cl) });
  }
  const linked = new Set();
  const useToCall = new Map();
  const useRow = new Map();
  const parentUseRows = new Map();
  for (const r of q.laneRows.all(lane)) {
    if (r.via !== 'runner') continue;
    const res = json(r.result);
    if (Number.isInteger(res?.call)) linked.add(res.call);
    if (!r.tool.startsWith('run_') && typeof res?.use_id === 'string') {
      useToCall.set(res.use_id, r.id);
      useRow.set(res.use_id, { id: r.id, tool: r.tool, time: r.time, ms: r.ms, status: r.status, args: json(r.args), result: res });
    }
    if (typeof res?.parent_use === 'string') {
      const list = parentUseRows.get(res.parent_use) ?? [];
      list.push({ id: r.id, tool: r.tool, time: r.time, ms: r.ms, status: r.status, result: res });
      parentUseRows.set(res.parent_use, list);
    }
  }
  const liveRun = live.get(lane) ?? null;
  const startTime = q.start.get(lane)?.time ?? null;
  const runStartMs = startTime ? Date.parse(startTime) : NaN;
  const elapsedFrom = (iso) => {
    const t = typeof iso === 'string' ? Date.parse(iso) : NaN;
    return Number.isFinite(t) ? Math.max(0, Math.round(nowMs - t)) : null;
  };
  const running = [];
  if (liveRun) {
    for (const [useId, u] of liveRun.uses) {
      const tName = useName(u.name);
      running.push({
        use_id: useId, tool: tName, line: lineFor(tName, door.guard(u.input)),
        started: u.started, ended: null, elapsed_ms: elapsedFrom(u.started), lane,
        parent_lane: u.parent_use ? lane : null,
        parent_use: u.parent_use ?? null,
        parent_call: u.parent_use ? (useToCall.get(u.parent_use) ?? null) : null,
      });
    }
  }
  const childRunningLanes = new Set();
  if (childLanes.length) {
    for (const r of store.activity.running()) {
      const info = childMap.get(r.lane);
      if (!info) continue;
      childRunningLanes.add(r.lane);
      running.push({
        use_id: null, tool: r.tool ?? null, line: r.line ?? null,
        started: r.since ?? null, ended: null, elapsed_ms: elapsedFrom(r.since), lane: r.lane,
        parent_lane: info.parent_lane, parent_use: null, parent_call: info.parent_call,
      });
    }
  }
  const allLanes = [lane, ...childLanes];
  const placeholders = allLanes.map(() => '?').join(', ');
  const cutoff = liveRun ? q.lastRunnerRow.get(lane)?.id ?? 0 : Infinity;
  const ids = liveRun
    ? db.prepare(`SELECT id FROM calls WHERE lane IN (${placeholders}) AND id > ? AND id <= ? ORDER BY id LIMIT ?`).all(...allLanes, afterId, cutoff, STEP_PAGE).map((r) => r.id)
    : db.prepare(`SELECT id FROM calls WHERE lane IN (${placeholders}) AND id > ? ORDER BY id LIMIT ?`).all(...allLanes, afterId, STEP_PAGE).map((r) => r.id);

  const stepCraft = createStepCraft(store, db);
  const steps = [];
  for (const id of ids) {
    const c = store.activity.get(id);
    const started = startedOf(c);
    const ended = c.time;
    const startedMs = Date.parse(started);
    const endedMs = Date.parse(ended);
    const at_ms = Number.isFinite(runStartMs) && Number.isFinite(startedMs) ? Math.max(0, Math.round(startedMs - runStartMs)) : null;
    const call = c.via === 'runner' && Number.isInteger(c.result?.call) ? store.activity.get(c.result.call) : null;
    const rawMs = typeof c.ms === 'number' && Number.isFinite(c.ms) && c.ms > 0
      ? c.ms
      : (typeof call?.ms === 'number' && Number.isFinite(call.ms) && call.ms > 0
        ? call.ms
        : (Number.isFinite(startedMs) && Number.isFinite(endedMs) ? Math.max(0, endedMs - startedMs) : 0));
    const duration_ms = Math.round(rawMs);
    const useId = typeof c.result?.use_id === 'string' ? c.result.use_id : null;
    const parentUse = typeof c.result?.parent_use === 'string' ? c.result.parent_use : null;
    const childInfo = c.lane !== lane ? childMap.get(c.lane) : null;
    const parent_lane = childInfo ? childInfo.parent_lane : parentUse ? lane : null;
    const parent_call = childInfo ? childInfo.parent_call : parentUse ? (useToCall.get(parentUse) ?? null) : null;
    const trace = { started, ended, duration_ms, at_ms, parent_lane, parent_call, ...(useId ? { use_id: useId } : {}), ...(parentUse ? { parent_use: parentUse } : {}) };
    if (c.via !== 'runner') {
      if (!linked.has(id)) steps.push({ kind: 'door', ...c, line: lineOf(c), ...trace, ...stepCraft(c, null) });
      continue;
    }
    const kind = c.tool.startsWith('run_') ? c.tool.slice(4) : 'tool';
    if (kind === 'answer' && hide) c.args = answerHidden(c.args);
    const craft = kind === 'tool' ? stepCraft(c, call) : { concept: null, film_range: null };
    steps.push({ kind, ...c, line: lineOf(c), ...trace, ...craft, ...(kind === 'tool' ? { door: call } : {}) });
  }
  const subagents = [];
  const parentUseIds = new Set([...parentUseRows.keys(), ...running.map((r) => r.parent_use).filter(Boolean)]);
  for (const pUseId of parentUseIds) {
    const pRow = useRow.get(pUseId) ?? null;
    const pLive = liveRun?.uses.get(pUseId) ?? null;
    const groupRows = parentUseRows.get(pUseId) ?? [];
    const groupLive = running.filter((r) => r.parent_use === pUseId);
    const pTool = pRow?.tool ?? (pLive ? useName(pLive.name) : null);
    const pArgs = pRow ? pRow.args : pLive ? door.guard(pLive.input) : null;
    const name = str(pArgs?.description) || str(pArgs?.subagent_type) || str(pArgs?.name) || pTool || pUseId;
    const isActive = !!pLive || groupLive.length > 0;
    const started = earliest([pRow ? startedOf(pRow) : null, pLive?.started ?? null, ...groupRows.map(startedOf), ...groupLive.map((r) => r.started)]);
    const ended = isActive ? null : (pRow?.time ?? latest(groupRows.map((r) => r.time)));
    const status = isActive ? 'running' : pRow ? (pRow.status >= 400 ? 'failed' : 'done') : (liveRun ? 'running' : 'done');
    const stepCount = groupRows.filter((r) => !r.tool.startsWith('run_')).length;
    subagents.push({
      id: pUseId, lane, parent_lane: lane, parent_call: useToCall.get(pUseId) ?? null, parent_use: pUseId,
      tool: pTool, name, started, ended, status, steps: stepCount,
    });
  }
  for (const cl of childLanes) {
    const info = childMap.get(cl);
    const cRows = q.laneRows.all(cl);
    const isActive = childRunningLanes.has(cl) || info.liveToken;
    const started = earliest([info.firstTokenTime, ...cRows.map((r) => startedOf({ ...r, result: json(r.result) }))]);
    const ended = isActive ? null : latest([info.revokedAt, ...cRows.map((r) => r.time)]);
    const role = store.roleOfLane(cl);
    subagents.push({
      id: cl, lane: cl, parent_lane: info.parent_lane, parent_call: info.parent_call, parent_use: null,
      tool: 'token_mint', name: role?.name ?? cl, started, ended, status: isActive ? 'running' : 'done', steps: cRows.length,
    });
  }
  subagents.sort((a, b) => String(a.started ?? '').localeCompare(String(b.started ?? '')) || a.id.localeCompare(b.id));
  return { subagents, running, steps, next: ids.at(-1) ?? afterId, more: ids.length === STEP_PAGE };
}
