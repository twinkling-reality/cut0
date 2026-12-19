// Owner search across everything decided in a project: decisions, branch/step/option reasons,
// precedents, notes, owner words, and run answers/replies, returning ranked hits with match
// character offsets (`marks`). Blind audition (reasons.mjs) is strictly respected: waiting reasons
// and unpicked two-version run answers are never matched against query text and appear withheld
// when listing.
//
//   GET /api/board/find?project=<id>&q=<text>&phrasing=<alt>&limit=<n>
import { Refusal, checkProjectId } from './refusal.mjs';
import { OWNER } from './store.mjs';
import { HIDDEN, shownIn, runWaits } from './reasons.mjs';
import { forgettable, keptEvents } from './newest.mjs';

const holdWords = keptEvents('what was said of held versions', "SELECT id, time, actor, ref, payload FROM events WHERE id > ? AND project = ? AND kind = 'version_hold' ORDER BY id");

const MAX_QUERY = 400;
const MAX_PHRASINGS = 10;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

function tokenize(s) {
  return [...new Set(String(s ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean))];
}

function mergeSpans(spans) {
  if (!spans.length) return [];
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const [a, b] = sorted[i];
    const prev = out[out.length - 1];
    if (a <= prev[1]) prev[1] = Math.max(prev[1], b);
    else out.push([a, b]);
  }
  return out;
}

function findAllOccurrences(hayLower, needleLower, out) {
  if (!needleLower) return 0;
  let count = 0;
  let pos = 0;
  while (pos <= hayLower.length - needleLower.length) {
    const idx = hayLower.indexOf(needleLower, pos);
    if (idx < 0) break;
    out.push([idx, idx + needleLower.length]);
    count++;
    pos = idx + needleLower.length;
    if (count >= 40) break;
  }
  return count;
}

// Match text against a list of phrasings (each parsed into { raw, lower, tokens }).
// Returns { score, marks } or null when no phrasing matches.
function matchText(text, lower, queries) {
  if (typeof text !== 'string' || !text.trim()) return null;
  if (!queries.length) return { score: 0, marks: [] };
  let bestScore = 0;
  const spans = [];
  for (const q of queries) {
    const localSpans = [];
    const exact = findAllOccurrences(lower, q.lower, localSpans);
    if (exact > 0) {
      spans.push(...localSpans);
      bestScore = Math.max(bestScore, 100 + Math.min(20, exact * 4));
      continue;
    }
    if (!q.tokens.length) continue;
    let matchedTokens = 0;
    const tokSpans = [];
    for (const tok of q.tokens) {
      const n = findAllOccurrences(lower, tok, tokSpans);
      if (n > 0) matchedTokens++;
    }
    if (matchedTokens === q.tokens.length) {
      spans.push(...tokSpans);
      bestScore = Math.max(bestScore, 50 + Math.min(20, tokSpans.length * 2));
    }
  }
  if (!bestScore) return null;
  return { score: bestScore, marks: mergeSpans(spans) };
}

// Per-store memoized search corpus, invalidated automatically on any log event or runner call.
const corpusCache = forgettable();

function buildCorpus(store, project) {
  const head = store.head().hash;
  const lastCall = store.db.prepare("SELECT coalesce(max(id), 0) AS id FROM calls WHERE project = ? AND via = 'runner'").get(project)?.id ?? 0;
  const ver = `${head}:${lastCall}`;
  let slot = corpusCache.get(store);
  if (!slot || slot.ver !== ver) { slot = { ver, byProject: new Map() }; corpusCache.set(store, slot); }
  const cached = slot.byProject.get(project);
  if (cached) return cached;

  const roleCache = new Map();
  const byOf = (actor) => {
    if (!actor) return null;
    if (actor === OWNER.actor) return { owner: true };
    if (!roleCache.has(actor)) roleCache.set(actor, store.roleOfLane(actor));
    return { lane: actor, ...(roleCache.get(actor) ?? { role: null, name: null, mark: null }) };
  };
  const shown = shownIn(store, project);
  const items = [];
  const push = (text, meta, { withheld = null } = {}) => {
    if (withheld) {
      items.push({ text: null, lower: '', meta, withheld });
      return;
    }
    if (typeof text !== 'string' || !text.trim()) return;
    items.push({ text, lower: text.toLowerCase(), meta, withheld: null });
  };

  // 1) Decisions and their options' notes.
  const decisions = store.listDecisions({ project });
  for (const d of decisions) {
    const by = byOf(d.author);
    const header = [d.question, d.context].filter(Boolean).join(': ');
    push(header, { type: 'decision', ref: d.id, scene: d.scene ?? null, version: null, choice: d.id, run: null, by, time: d.time });
    const decShown = shown.decision(d.id);
    for (const o of d.options ?? []) {
      if (!o.note) continue;
      push(o.note, {
        type: 'reason', ref: d.id, scene: d.scene ?? null, version: o.branch ?? null, choice: d.id, run: null, by, time: d.time,
      }, { withheld: decShown ? null : HIDDEN });
    }
  }

  // 2) Branches / versions (direction + why/rationale).
  const branches = store.listBranches({ project });
  const branchById = new Map(branches.map((b) => [b.id, b]));
  for (const b of branches) {
    const by = byOf(b.author);
    const choice = b.option?.decision ?? (b.scene ? `versions:${b.scene}` : null);
    if (b.direction) {
      push(`${b.label}: ${b.direction}`, {
        type: 'reason', ref: b.id, scene: b.scene ?? null, version: b.id, choice, run: null, by, time: b.time,
      });
    }
    const whyText = b.why ?? b.rationale ?? null;
    if (whyText) {
      const visible = shown.branch(b.id) || b.author === OWNER.actor;
      push(whyText, {
        type: 'reason', ref: b.id, scene: b.scene ?? null, version: b.id, choice, run: null, by, time: b.time,
      }, { withheld: visible ? null : HIDDEN });
    }
  }

  // 3) Steps (why when revealed).
  for (const s of store.listSteps({ project })) {
    if (!s.why) continue;
    const br = s.branch ? branchById.get(s.branch) : null;
    const scene = br?.scene ?? null;
    const choice = s.decision ?? (scene ? `versions:${scene}` : null);
    const visible = shown.step(s) || s.author === OWNER.actor;
    push(s.why, {
      type: 'reason', ref: s.id, scene, version: s.branch ?? null, choice, run: null, by: byOf(s.author), time: s.time,
    }, { withheld: visible ? null : HIDDEN });
  }

  // 4) Precedents and notes.
  const noteVersions = new Map();
  for (const r of store.db.prepare('SELECT id, data FROM precedents WHERE project = ? AND kind = ?').all(project, 'note')) {
    try {
      const parsed = JSON.parse(r.data);
      if (parsed?.resolution?.version) noteVersions.set(r.id, parsed.resolution.version);
    } catch { /* ignore */ }
  }
  for (const p of store.listPrecedents({ project })) {
    const parts = [
      p.words?.text,
      p.question,
      p.kind_of,
      p.context,
      ...(p.rejected ?? []).map((r) => r.reason).filter(Boolean),
    ].filter(Boolean);
    if (!parts.length) continue;
    const text = parts.join(' | ');
    const type = p.kind === 'note' ? 'note' : 'precedent';
    const by = p.voice === 'owner' ? { owner: true } : byOf(p.relayed_by ?? p.author);
    const version = (p.pick?.id && /^b\d+$/.test(p.pick.id) ? p.pick.id : null) ?? noteVersions.get(p.id) ?? null;
    const choice = p.decision ?? (p.branches?.length && p.scene ? `versions:${p.scene}` : null);
    push(text, { type, ref: p.id, scene: p.scene ?? null, version, choice, run: null, by, time: p.time });
  }

  // 5) Owner words and hold responses.
  for (const w of store.listOwnerWords({ project })) {
    push(w.text, {
      type: 'note', ref: w.id, scene: null, version: null, choice: null, run: null,
      by: w.author === 'owner' ? { owner: true } : byOf(w.author), time: w.time,
    });
  }
  for (const r of holdWords(store, project)) {
    let p;
    try { p = JSON.parse(r.payload); } catch { continue; }
    const text = [p.text, p.option_label ? `option ${p.option}: ${p.option_label}` : null, p.held_was ? `(hold: ${p.held_was})` : null].filter(Boolean).join(' | ');
    if (!text) continue;
    const br = p.branch ? branchById.get(p.branch) : null;
    const scene = br?.scene ?? null;
    const choice = br?.option?.decision ?? (scene ? `versions:${scene}` : null);
    push(text, {
      type: 'note', ref: `e${r.id}`, scene, version: p.branch ?? null, choice, run: null,
      by: r.actor === OWNER.actor ? { owner: true } : byOf(r.actor), time: r.time,
    });
  }

  // 6) Run answers and picks.
  if (lastCall > 0) {
    const runStarts = new Map();
    for (const r of store.db.prepare("SELECT lane, args FROM calls WHERE project = ? AND via = 'runner' AND tool = 'run_start'").all(project)) {
      try { runStarts.set(r.lane, JSON.parse(r.args)); } catch { /* ignore */ }
    }
    const runEnds = new Map();
    for (const r of store.db.prepare("SELECT lane, args FROM calls WHERE project = ? AND via = 'runner' AND tool = 'run_end' ORDER BY id").all(project)) {
      try { runEnds.set(r.lane, JSON.parse(r.args)); } catch { /* ignore */ }
    }
    const ansRows = store.db.prepare("SELECT id, lane, time, tool, args FROM calls WHERE project = ? AND via = 'runner' AND tool IN ('run_answer', 'run_pick') ORDER BY id DESC").all(project);
    for (const r of ansRows) {
      let args;
      try { args = JSON.parse(r.args); } catch { continue; }
      const sa = runStarts.get(r.lane) ?? {};
      const ea = runEnds.get(r.lane) ?? {};
      const scene = sa.work?.scene ?? null;
      const version = args.version ?? ea.version ?? sa.branch ?? null;
      const isChoose = ea.status === 'choose' || Array.isArray(args.reply?.options);
      const choice = isChoose ? `run:${r.lane}` : null;
      const by = byOf(r.lane);
      if (r.tool === 'run_answer') {
        const waits = runWaits(store, project, r.lane, args.reply);
        const optWhys = (args.reply?.options ?? []).map((o) => o?.why).filter((x) => typeof x === 'string' && x.trim());
        const text = [args.answer, args.reply?.line, args.reply?.why, ...optWhys]
          .filter((x, i, a) => typeof x === 'string' && x.trim() && a.indexOf(x) === i).join('\n');
        if (text) {
          push(text, { type: 'run_answer', ref: r.lane, scene, version, choice, run: r.lane, by, time: r.time }, { withheld: waits ? HIDDEN : null });
        }
      } else if (r.tool === 'run_pick' && args.why) {
        push(args.why, { type: 'run_answer', ref: r.lane, scene, version, choice: `run:${r.lane}`, run: r.lane, by, time: r.time });
      }
    }
  }

  slot.byProject.set(project, items);
  return items;
}

export function boardFind(store, q) {
  const allowed = new Set(['project', 'q', 'phrasing', 'limit']);
  for (const k of q.keys()) {
    if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on find.` });
  }
  const project = q.get('project');
  checkProjectId(project, 'project');
  store.needProject(project);

  const rawQ = (q.get('q') ?? '').trim();
  if (rawQ.length > MAX_QUERY) throw new Refusal({ field: 'q', fix: `q is up to ${MAX_QUERY} characters.` });
  const phrasings = q.getAll('phrasing').map((x) => String(x).trim()).filter(Boolean);
  if (phrasings.length > MAX_PHRASINGS) throw new Refusal({ field: 'phrasing', fix: `at most ${MAX_PHRASINGS} phrasings.` });
  for (const p of phrasings) {
    if (p.length > MAX_QUERY) throw new Refusal({ field: 'phrasing', fix: `each phrasing is up to ${MAX_QUERY} characters.` });
  }
  let limit = DEFAULT_LIMIT;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) throw new Refusal({ field: 'limit', fix: `limit is a whole number from 1 to ${MAX_LIMIT}.` });
    limit = Math.min(MAX_LIMIT, Number(rawLim));
  }

  const queries = [...new Set([rawQ, ...phrasings].filter(Boolean))].map((raw) => ({
    raw, lower: raw.toLowerCase(), tokens: tokenize(raw),
  }));
  const searching = queries.length > 0;
  const corpus = buildCorpus(store, project);
  const hits = [];
  for (const item of corpus) {
    if (item.withheld) {
      if (!searching) hits.push({ text: null, marks: [], ...item.meta, withheld: item.withheld, _score: 0 });
      continue;
    }
    const m = matchText(item.text, item.lower, queries);
    if (!m) continue;
    hits.push({ text: item.text, marks: m.marks, ...item.meta, _score: m.score });
  }

  hits.sort((a, b) => b._score - a._score || String(b.time ?? '').localeCompare(String(a.time ?? '')) || String(a.ref).localeCompare(String(b.ref)));
  const out = hits.slice(0, limit).map(({ _score, ...h }) => h);
  return { project, q: rawQ, phrasings, total: hits.length, hits: out };
}
