// Progressive VLM footage understanding layer (cut0.vlm) supporting BOTH:
//   - Pass 1 (Cloud, opt-in): Anthropic Claude Sonnet Vision, strictly gated on project setting
//   - Pass 2 (Local, 100% offline): Qwen3-VL-8B-Instruct GGUF via llama-mtmd-cli (or local
//     loopback llama-server for zero-reload batch runs), under the exact same unified time-ranged
//     schema so Cloud vs Local runs compare side-by-side in cut0://analyzers/<project>.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { Refusal } from './refusal.mjs';
import { extractorActor } from './store.mjs';
import { ffmpeg, inputOf, nicedCmd } from './media.mjs';
import { overlaps } from './holds.mjs';
import { round6 } from './records.mjs';

export const VLM_CLOUD_MODEL = 'claude-sonnet-4-6';
export const VLM_CLOUD_TOOL = 'Anthropic Claude Sonnet Vision';
export const VLM_CLOUD_VERSION = `${VLM_CLOUD_MODEL}; cloud-vlm-1`;
export const VLM_LOCAL_MODEL = 'Qwen3-VL-8B-Instruct-Q4_K_M';
export const VLM_LOCAL_TOOL = 'Qwen3-VL-8B-Instruct (llama-mtmd-cli)';
export const VLM_LOCAL_VERSION = 'qwen3-vl-8b-q4_k_m; local-vlm-1';
export const VLM_MAX_PX = 768;
export const VLM_DEFAULT_CAP_USD = 60.0;
export const VLM_SAFETY_MARGIN_USD = 0.50;

const VLM_STR_FIELDS = [
  'shot_description', 'action', 'framing', 'camera_motion',
  'place_setting', 'lighting', 'expression', 'wardrobe', 'quality_notes',
];

const VLM_PROMPT_CLIP = (timestamps, durationS) => [
  `You are a film editor's visual footage logger. You are given ${timestamps.length} downscaled keyframes from ONE video clip (duration ${durationS.toFixed(1)} s) sampled at timestamps (seconds): ${timestamps.map((t) => t.toFixed(1)).join(', ')}.`,
  'Do NOT guess private personal names or specific proper place names unless printed directly on a visible sign.',
  'Return ONLY a single valid JSON object (no markdown fences, no commentary) with this exact schema:',
  '{"segments":[{"from_s":<number>,"to_s":<number>,"shot_description":"<1-2 concise sentences of what is visible>","action":"<what subjects/elements are doing>","framing":"<extreme_closeup|closeup|medium_closeup|medium|medium_wide|wide|extreme_wide|aerial|pov|insert>","camera_motion":"<locked|handheld|pan|tilt|push_in|pull_back|tracking|orbit|whip_pan|drone_glide>","place_setting":"<visual environment/location type>","ocr_signs":["<exact readable text on signs/labels, empty array if none>"],"lighting":"<lighting quality & time of day>","expression":"<visible facial expressions/mood or none>","wardrobe":"<visible clothing/gear/colors or none>","quality_notes":"<sharpness, exposure, shake, lens flare, occlusion notes>"}]}',
  'Produce 1 segment if the shot is continuous, or 2 to 4 chronological non-overlapping segments covering [0, duration] if framing, action, or setting changes clearly across the keyframes.',
].join('\n');

const VLM_PROMPT_MOMENT = (inS, outS, timestamps) => [
  `You are a film editor's visual footage logger analyzing a specific moment [${inS.toFixed(1)}s - ${outS.toFixed(1)}s] from keyframes at ${timestamps.map((t) => t.toFixed(1)).join(', ')}s.`,
  'Do NOT guess private personal names or specific proper place names unless printed directly on a visible sign.',
  'Return ONLY a single valid JSON object (no markdown fences, no commentary):',
  '{"shot_description":"<1-2 vivid, concrete sentences of what happens in this moment>","action":"<specific physical action/interaction>","framing":"<extreme_closeup|closeup|medium_closeup|medium|medium_wide|wide|extreme_wide|aerial|pov|insert>","camera_motion":"<locked|handheld|pan|tilt|push_in|pull_back|tracking|orbit|whip_pan|drone_glide>","place_setting":"<visual environment/setting>","ocr_signs":["<exact readable text on signs, empty array if none>"],"lighting":"<lighting quality & mood>","expression":"<visible facial expressions/energy or none>","wardrobe":"<visible clothing/gear/colors or none>","quality_notes":"<focus, sharpness, exposure, shake, composition notes>"}',
].join('\n');

function cleanStr(v, maxLen = 400) {
  if (typeof v !== 'string') return '';
  return v.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function normalizeVlmShot(raw, { fromS = 0, toS = 0, keyframesS = [], backend = 'local', model = null, pass = 'clip', costUsd = 0 } = {}) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const k of VLM_STR_FIELDS) out[k] = cleanStr(obj[k], k === 'shot_description' ? 500 : 240);
  const rawSigns = Array.isArray(obj.ocr_signs) ? obj.ocr_signs : (typeof obj.ocr_signs === 'string' && obj.ocr_signs.trim() && obj.ocr_signs.trim().toLowerCase() !== 'none' ? [obj.ocr_signs] : []);
  out.ocr_signs = [...new Set(rawSigns.map((s) => cleanStr(String(s ?? ''), 120)).filter((s) => s && s.toLowerCase() !== 'none'))].slice(0, 12);
  out.from_s = round6(Math.max(0, Number.isFinite(Number(obj.from_s)) ? Number(obj.from_s) : fromS));
  out.to_s = round6(Math.max(out.from_s + 0.05, Number.isFinite(Number(obj.to_s)) ? Number(obj.to_s) : toS));
  out.keyframes_s = keyframesS.map((t) => Math.round(t * 100) / 100);
  out.backend = backend;
  out.model = model;
  out.pass = pass;
  out.cost_usd = Math.round((Number(costUsd) || 0) * 1e6) / 1e6;
  return out;
}

export function vlmSearchText(shot) {
  if (!shot || typeof shot !== 'object') return '';
  return [
    shot.shot_description,
    shot.action,
    shot.place_setting,
    ...(Array.isArray(shot.ocr_signs) ? shot.ocr_signs : []),
    shot.framing,
    shot.camera_motion,
    shot.lighting,
    shot.expression && shot.expression !== 'none' ? shot.expression : '',
    shot.wardrobe && shot.wardrobe !== 'none' ? shot.wardrobe : '',
    shot.quality_notes,
  ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

export function parseVlmJson(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('empty VLM output');
  let s = text.trim();
  // Strip optional <think>...</think> reasoning block (closed or unclosed prefix) or markdown code fences
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const openThink = s.indexOf('<think>');
  if (openThink >= 0) {
    const braceAfter = s.indexOf('{', openThink);
    if (braceAfter >= 0) s = s.slice(braceAfter).trim();
  }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  if (fenced) s = fenced[1].trim();
  const tryParse = (candidate) => {
    try { return JSON.parse(candidate); } catch {
      try { return JSON.parse(candidate.replace(/,\s*([}\]])/g, '$1')); } catch { return null; }
    }
  };
  const direct = tryParse(s);
  if (direct && typeof direct === 'object') return direct;
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first >= 0 && last > first) {
    const sliced = tryParse(s.slice(first, last + 1));
    if (sliced && typeof sliced === 'object') return sliced;
  }
  // Recover complete segment objects from slightly truncated local-VLM JSON arrays.
  const segIdx = s.indexOf('"segments"');
  if (segIdx >= 0) {
    const arrStart = s.indexOf('[', segIdx);
    if (arrStart >= 0) {
      const recovered = [];
      let depth = 0;
      let inStr = false;
      let esc = false;
      let objStart = -1;
      for (let i = arrStart + 1; i < s.length; i++) {
        const ch = s[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{') { if (depth === 0) objStart = i; depth++; }
        else if (ch === '}') {
          depth--;
          if (depth === 0 && objStart >= 0) {
            const parsedObj = tryParse(s.slice(objStart, i + 1));
            if (parsedObj && typeof parsedObj === 'object') recovered.push(parsedObj);
            objStart = -1;
          }
        }
      }
      if (recovered.length) return { segments: recovered };
    }
  }
  // Last-resort recovery for a truncated single-segment JSON object: extract known string fields.
  const descMatch = /"shot_description"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(s);
  if (descMatch) {
    const grab = (k) => {
      const m = new RegExp(`"${k}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(s);
      if (!m) return '';
      try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
    };
    const obj = {};
    for (const k of VLM_STR_FIELDS) obj[k] = grab(k);
    obj.ocr_signs = [];
    if (obj.shot_description) return { segments: [obj] };
  }
  throw new Error('could not parse JSON from VLM output');
}

export function cloudVlmSpendUsd(store, project) {
  const row = store.db.prepare(`
    SELECT COALESCE(SUM(CAST(json_extract(params, '$.cost_usd') AS REAL)), 0) AS total
    FROM runs
    WHERE project = ? AND extractor = 'cut0.vlm' AND json_extract(params, '$.backend') = 'cloud'
  `).get(project);
  return Math.round((Number(row?.total ?? 0)) * 1e6) / 1e6;
}

export function hasCompletedVlmRun(store, project, assetId, { backend, pass = 'clip', model = null, momentRange = null } = {}) {
  const rows = store.db.prepare(`
    SELECT id, params FROM runs
    WHERE project = ? AND asset = ? AND extractor = 'cut0.vlm'
    ORDER BY event DESC
  `).all(project, assetId);
  for (const r of rows) {
    let p = {};
    try { p = JSON.parse(r.params ?? '{}'); } catch {}
    if (p.backend !== backend) continue;
    if ((p.pass ?? 'clip') !== pass) continue;
    if (model && p.model && p.model !== model) continue;
    if (pass === 'moment' && Array.isArray(momentRange)) {
      if (!Array.isArray(p.moment_range)) continue;
      if (Math.abs(p.moment_range[0] - momentRange[0]) > 0.25 || Math.abs(p.moment_range[1] - momentRange[1]) > 0.25) continue;
    }
    const obsCount = store.db.prepare("SELECT COUNT(*) AS c FROM observations WHERE run = ? AND name = 'vlm.shot'").get(r.id)?.c ?? 0;
    if (obsCount > 0) return r.id;
  }
  return null;
}

// Select representative unheld timestamps covering a clip's moments (4-6 frames for clips, 1-3 for moments).
export function selectUnheldTimestamps({ durationS, moments = [], hold = null, range = null, minFrames = 4, maxFrames = 6 } = {}) {
  if (hold === true) return [];
  const dur = Math.max(0.1, Number(durationS) || 0.1);
  const lo = range ? Math.max(0, Number(range[0]) || 0) : 0;
  const hi = range ? Math.min(dur, Number(range[1]) || dur) : dur;
  const span = Math.max(0.05, hi - lo);
  const isSafe = (t) => {
    if (!Number.isFinite(t) || t < 0 || t > dur) return false;
    if (!Array.isArray(hold) || !hold.length) return true;
    return !overlaps(Math.max(0, t - 0.5), t + 0.5, hold);
  };

  let raw = [];
  if (!range && Array.isArray(moments) && moments.length > 0) {
    const mids = moments
      .filter((m) => Number.isFinite(m.in_s) && Number.isFinite(m.out_s) && m.out_s > m.in_s)
      .map((m) => (m.in_s + m.out_s) / 2)
      .filter(isSafe);
    if (mids.length > maxFrames) {
      for (let i = 0; i < maxFrames; i++) {
        const idx = Math.round((i * (mids.length - 1)) / Math.max(1, maxFrames - 1));
        raw.push(mids[idx]);
      }
    } else {
      raw.push(...mids);
    }
  }

  const targetCount = range
    ? Math.max(1, Math.min(maxFrames, span < 2.5 ? 1 : span < 6 ? 2 : 3))
    : Math.max(1, Math.min(maxFrames, dur < 2.0 ? 2 : dur < 4.5 ? 3 : Math.max(minFrames, Math.min(maxFrames, Math.ceil(dur / 3.5)))));

  if (raw.length < targetCount) {
    const need = targetCount;
    for (let i = 0; i < need; i++) {
      const frac = need === 1 ? 0.5 : (0.1 + (0.8 * i) / (need - 1));
      const t = lo + span * frac;
      if (isSafe(t) && !raw.some((x) => Math.abs(x - t) < Math.min(0.6, span / (need * 2)))) {
        raw.push(t);
      }
    }
  }
  if (!raw.length && isSafe(lo + span * 0.5)) raw.push(lo + span * 0.5);
  raw = [...new Set(raw.map((t) => Math.round(Math.max(0, Math.min(dur - 0.05, t)) * 100) / 100))].sort((a, b) => a - b);
  return raw.slice(0, maxFrames);
}

// Extract downscaled max-768px JPEGs ONLY for unheld timestamps; never decodes held assets or ranges.
export async function extractUnheldKeyframes({ file, hold = null, timestamps = [], maxPx = VLM_MAX_PX, workDir = os.tmpdir() }) {
  if (hold === true) return { frames: [], cleanup: async () => {} };
  const safeTs = (timestamps ?? []).filter((t) => {
    if (!Number.isFinite(t) || t < 0) return false;
    if (Array.isArray(hold) && overlaps(Math.max(0, t - 0.5), t + 0.5, hold)) return false;
    return true;
  });
  if (!safeTs.length) return { frames: [], cleanup: async () => {} };

  const dir = path.join(workDir, `vlm-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  const cleanup = async () => { await fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); };

  const frames = [];
  const scaleExpr = `scale='min(${maxPx},iw)':'min(${maxPx},ih)':force_original_aspect_ratio=decrease`;
  try {
    for (let i = 0; i < safeTs.length; i++) {
      const t = safeTs[i];
      const outPath = path.join(dir, `f${i}.jpg`);
      await ffmpeg([
        '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
        '-ss', String(t),
        ...inputOf(file),
        '-frames:v', '1',
        '-vf', scaleExpr,
        '-q:v', '4',
        outPath,
      ]);
      const st = await fsp.stat(outPath).catch(() => null);
      if (st && st.size > 0) frames.push({ t, path: outPath, bytes: st.size });
    }
  } catch (e) {
    await cleanup();
    throw e;
  }
  return { frames, cleanup };
}

function sleepMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function callAnthropicVision({
  frames,
  prompt,
  model = VLM_CLOUD_MODEL,
  apiKey = process.env.ANTHROPIC_API_KEY ?? null,
  maxTokens = 900,
  timeoutMs = 120000,
}) {
  if (!Array.isArray(frames) || !frames.length) throw new Error('no keyframes to analyze');
  const content = [];
  for (const fr of frames) {
    const b64 = fs.readFileSync(fr.path).toString('base64');
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } });
  }
  content.push({ type: 'text', text: prompt });

  if (apiKey && typeof apiKey === 'string' && apiKey.trim().length > 10) {
    let lastErr;
    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey.trim(),
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          temperature: 0.1,
          messages: [{ role: 'user', content }],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 429 || res.status === 529 || res.status >= 500) {
        lastErr = new Error(`Anthropic HTTP ${res.status}`);
        await sleepMs(1500 * (2 ** attempt));
        continue;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? `Anthropic API error ${res.status}`);
      const text = (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      const u = data.usage ?? {};
      const inTok = Number(u.input_tokens ?? 0);
      const outTok = Number(u.output_tokens ?? 0);
      const cwTok = Number(u.cache_creation_input_tokens ?? 0);
      const crTok = Number(u.cache_read_input_tokens ?? 0);
      const costUsd = (inTok * 3 + outTok * 15 + cwTok * 3.75 + crTok * 0.30) / 1e6;
      return {
        text,
        model: data.model ?? model,
        cost_usd: Math.round(costUsd * 1e6) / 1e6,
        input_tokens: inTok + cwTok + crTok,
        output_tokens: outTok,
        served_by_anthropic: true,
      };
    }
    throw lastErr ?? new Error('Anthropic API failed after retries');
  }

  const cleanEnv = {};
  for (const k of ['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TZ']) {
    if (process.env[k] !== undefined) cleanEnv[k] = process.env[k];
  }
  cleanEnv.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';

  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await new Promise((resolve, reject) => {
        const child = spawn('claude', [
          '-p',
          '--input-format', 'stream-json',
          '--output-format', 'stream-json',
          '--verbose',
          '--model', model,
          '--tools', '',
          '--permission-mode', 'dontAsk',
          '--permission-prompts', 'none',
          '--restricted',
          '--no-session-persistence',
          '--disable-slash-commands',
        ], { env: cleanEnv, stdio: ['pipe', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} reject(new Error('Anthropic CLI vision call timed out')); }, timeoutMs);
        child.stdout.on('data', (d) => { out += d.toString('utf8'); });
        child.stderr.on('data', (d) => { err = (err + d.toString('utf8')).slice(-2000); });
        child.on('error', (e) => { clearTimeout(timer); reject(e); });
        child.on('close', (code) => {
          clearTimeout(timer);
          let servedByAnthropic = null;
          let servedModel = model;
          let resultText = null;
          let costUsd = 0;
          let inputTokens = 0;
          let outputTokens = 0;
          let isError = false;
          for (const line of out.trim().split('\n')) {
            if (!line.trim()) continue;
            let j;
            try { j = JSON.parse(line); } catch { continue; }
            if (j.type === 'system' && j.subtype === 'init') {
              servedByAnthropic = j.served_by_anthropic === true;
              if (typeof j.model === 'string') servedModel = j.model;
            } else if (j.type === 'assistant') {
              if (typeof j.message?.model === 'string') servedModel = j.message.model;
              const txt = (j.message?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
              if (txt) resultText = txt;
            } else if (j.type === 'result') {
              isError = j.is_error === true;
              if (typeof j.result === 'string' && j.result.trim()) resultText = j.result;
              if (Number.isFinite(j.total_cost_usd)) costUsd = Number(j.total_cost_usd);
              if (j.usage) {
                inputTokens = Number(j.usage.input_tokens ?? 0) + Number(j.usage.cache_creation_input_tokens ?? 0) + Number(j.usage.cache_read_input_tokens ?? 0);
                outputTokens = Number(j.usage.output_tokens ?? 0);
              }
            }
          }
          if (servedByAnthropic === false) {
            reject(new Error('Refused: non-Anthropic routing detected on cloud VLM call'));
            return;
          }
          if (code !== 0 || isError || !resultText) {
            reject(new Error(`Anthropic vision CLI failed (${code}): ${(resultText || err).slice(0, 300)}`));
            return;
          }
          resolve({
            text: resultText,
            model: servedModel,
            cost_usd: Math.round(costUsd * 1e6) / 1e6,
            input_tokens: inputTokens,
            output_tokens: outputTokens,
            served_by_anthropic: servedByAnthropic !== false,
          });
        });
        child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
      });
      return res;
    } catch (e) {
      lastErr = e;
      if (/non-Anthropic/i.test(e.message)) throw e;
      if (/429|529|overloaded|rate.?limit|timeout/i.test(e.message) && attempt < 3) {
        await sleepMs(2000 * (2 ** attempt));
        continue;
      }
      throw e;
    }
  }
  throw lastErr;
}

// Auto-managed loopback-only llama-server lifecycle for local Qwen3-VL-8B batch runs.
// Eliminates per-clip model reload (~5-8s/clip) while staying 100% offline on 127.0.0.1.
const managedServers = new Set();

function pickFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref?.();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

export async function startLocalVlmServer({
  modelsDir,
  slots = 1,
  ctxPerSlot = 8192,
  startupTimeoutMs = 60000,
  bin = 'llama-server',
  log = () => {},
} = {}) {
  if (!modelsDir) return null;
  const gguf = path.join(modelsDir, 'Qwen3-VL-8B-Instruct-Q4_K_M.gguf');
  const mmproj = path.join(modelsDir, 'mmproj-F16.gguf');
  if (!fs.existsSync(gguf) || !fs.existsSync(mmproj)) return null;

  const nSlots = Math.max(1, Math.min(4, Math.floor(Number(slots) || 1)));
  let port;
  try { port = await pickFreeLoopbackPort(); } catch { return null; }

  const args = [
    '-m', gguf,
    '--mmproj', mmproj,
    '--host', '127.0.0.1',
    '--port', String(port),
    '--no-warmup',
    '-c', String(ctxPerSlot * nSlots),
    '-np', String(nSlots),
    '--image-max-tokens', '256',
    '--alias', VLM_LOCAL_MODEL,
  ];
  let child;
  try {
    child = spawn(...nicedCmd(bin, args), { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    log(`vlm: auto llama-server unavailable (${e.message}); falling back to llama-mtmd-cli`);
    return null;
  }

  let exited = false;
  let exitInfo = '';
  let stderrTail = '';
  child.stderr.on('data', (d) => { stderrTail = (stderrTail + d.toString('utf8')).slice(-2000); });
  child.stdout.on('data', () => {});
  child.on('error', (e) => { exited = true; exitInfo = e.message; });
  child.on('close', (code) => { exited = true; exitInfo = `exited ${code}`; });

  const stop = async () => {
    managedServers.delete(handle);
    if (exited || child.killed) return;
    try { child.kill('SIGTERM'); } catch {}
    await Promise.race([
      new Promise((r) => child.once('close', r)),
      sleepMs(2000).then(() => { try { child.kill('SIGKILL'); } catch {} }),
    ]);
  };
  const url = `http://127.0.0.1:${port}`;
  const handle = { url, port, pid: child.pid ?? null, slots: nSlots, stop };
  managedServers.add(handle);

  const deadline = Date.now() + startupTimeoutMs;
  while (Date.now() < deadline) {
    if (exited) {
      await stop();
      log(`vlm: auto llama-server failed to start (${exitInfo}: ${stderrTail.split('\n').filter(Boolean).slice(-2).join(' ')}); falling back to llama-mtmd-cli`);
      return null;
    }
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) {
        log(`vlm: auto loopback llama-server ready on ${url} (${nSlots} slot${nSlots === 1 ? '' : 's'})`);
        return handle;
      }
    } catch { /* still warming up */ }
    await sleepMs(250);
  }
  await stop();
  log(`vlm: auto llama-server timed out after ${startupTimeoutMs} ms; falling back to llama-mtmd-cli`);
  return null;
}

export async function stopLocalVlmServers() {
  await Promise.all([...managedServers].map((h) => h.stop().catch(() => {})));
}

// Local 100% offline Qwen3-VL-8B-Instruct call via llama-mtmd-cli (or optional local loopback llama-server).
export async function callLocalQwenVlm({
  frames,
  prompt,
  modelsDir,
  localServerUrl = null,
  fallbackToCli = true,
  maxTokens = 1024,
  timeoutMs = 180000,
}) {
  if (!Array.isArray(frames) || !frames.length) throw new Error('no keyframes to analyze');

  if (localServerUrl) {
    const parsed = new URL(localServerUrl);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)) {
      throw new Error('localServerUrl must be loopback only');
    }
    const content = [];
    for (const fr of frames) {
      const b64 = fs.readFileSync(fr.path).toString('base64');
      content.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } });
    }
    content.push({ type: 'text', text: prompt });
    try {
      const res = await fetch(`${localServerUrl.replace(/\/$/, '')}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: VLM_LOCAL_MODEL,
          temperature: 0.1,
          max_tokens: maxTokens,
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content }],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? `local llama-server HTTP ${res.status}`);
      const text = data.choices?.[0]?.message?.content ?? '';
      return { text, model: VLM_LOCAL_MODEL, cost_usd: 0, input_tokens: data.usage?.prompt_tokens ?? 0, output_tokens: data.usage?.completion_tokens ?? 0 };
    } catch (e) {
      const canFallback = fallbackToCli && modelsDir
        && fs.existsSync(path.join(modelsDir, 'Qwen3-VL-8B-Instruct-Q4_K_M.gguf'))
        && fs.existsSync(path.join(modelsDir, 'mmproj-F16.gguf'));
      if (!canFallback) throw e;
    }
  }

  const gguf = path.join(modelsDir, 'Qwen3-VL-8B-Instruct-Q4_K_M.gguf');
  const mmproj = path.join(modelsDir, 'mmproj-F16.gguf');
  if (!fs.existsSync(gguf) || !fs.existsSync(mmproj)) {
    throw new Error(`Qwen3-VL-8B models not found in ${modelsDir}`);
  }
  const args = [
    '-m', gguf,
    '--mmproj', mmproj,
    '--no-warmup',
    '-c', '8192',
    '-n', String(maxTokens),
    '--temp', '0.1',
    '--image-max-tokens', '256',
  ];
  for (const fr of frames) args.push('--image', fr.path);
  args.push('-p', prompt);

  return new Promise((resolve, reject) => {
    const child = spawn(...nicedCmd('llama-mtmd-cli', args), { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} reject(new Error('llama-mtmd-cli timed out')); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { err = (err + d.toString('utf8')).slice(-2000); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || !out.trim()) {
        reject(new Error(`llama-mtmd-cli exited ${code}: ${err.trim().slice(-300)}`));
        return;
      }
      resolve({ text: out.trim(), model: VLM_LOCAL_MODEL, cost_usd: 0, input_tokens: 0, output_tokens: 0 });
    });
  });
}

// Run one non-destructive VLM analysis pass on ONE unheld clip (or one specific moment range) and
// append the run + time-ranged vlm.shot observations to the cut0 event log.
export async function analyseAssetVlm({
  store,
  project,
  assetId,
  file,
  backend = 'local',
  pass = 'clip',
  momentRange = null,
  capUsd = VLM_DEFAULT_CAP_USD,
  maxFrames = 6,
  workDir = os.tmpdir(),
  modelsDir = null,
  localServerUrl = null,
  force = false,
  callCloud = callAnthropicVision,
  callLocal = callLocalQwenVlm,
}) {
  if (backend !== 'cloud' && backend !== 'local') {
    throw new Refusal({ field: 'backend', fix: 'backend is "cloud" or "local".' }, 422);
  }
  if (backend === 'cloud' && store.settingOf(project, 'vlm.cloud') !== true) {
    throw new Refusal({ field: 'vlm.cloud', fix: `cloud VLM is off for project ${project}. Enable owner setting vlm.cloud to allow downscaled unheld keyframes.` }, 403);
  }

  const asset = store.getAsset(assetId);
  if (!asset || asset.type !== 'video') {
    return { status: 'skipped', reason: 'not_video', asset: assetId };
  }

  // Strict hold gate BEFORE any decoding or API calls.
  const hold = store.heldOf(asset.id);
  const pathHold = file ? store.holdOf(asset.id, file) : null;
  if (hold === true || pathHold === true) {
    return { status: 'skipped', reason: 'held', asset: assetId };
  }
  const mergedHold = Array.isArray(hold) || Array.isArray(pathHold)
    ? [...(Array.isArray(hold) ? hold : []), ...(Array.isArray(pathHold) ? pathHold : [])]
    : null;

  const targetModel = backend === 'cloud' ? VLM_CLOUD_MODEL : VLM_LOCAL_MODEL;
  if (!force) {
    const existing = hasCompletedVlmRun(store, project, asset.id, { backend, pass, model: targetModel, momentRange });
    if (existing) return { status: 'skipped', reason: 'already_done', run: existing, asset: assetId };
  }

  if (backend === 'cloud') {
    const spent = cloudVlmSpendUsd(store, project);
    if (spent >= capUsd - VLM_SAFETY_MARGIN_USD) {
      return { status: 'budget_stopped', reason: `hard spend cap $${capUsd.toFixed(2)} reached ($${spent.toFixed(4)} spent)`, spent_usd: spent, asset: assetId };
    }
  }

  const dur = Number(asset.duration) || 0;
  if (!(dur > 0)) return { status: 'skipped', reason: 'no_duration', asset: assetId };

  const moments = store.listObservations({ project, asset: asset.id, name: 'segment.moment', full: true })
    .filter((o) => o.about?.in_s != null && o.about?.out_s != null)
    .map((o) => ({ in_s: o.about.in_s, out_s: o.about.out_s }));

  const timestamps = selectUnheldTimestamps({
    durationS: dur,
    moments,
    hold: mergedHold,
    range: momentRange,
    minFrames: pass === 'moment' ? 1 : 4,
    maxFrames: pass === 'moment' ? Math.min(3, maxFrames) : maxFrames,
  });
  if (!timestamps.length) {
    return { status: 'skipped', reason: 'all_held', asset: assetId };
  }

  const extracted = await extractUnheldKeyframes({ file, hold: mergedHold, timestamps, maxPx: VLM_MAX_PX, workDir });
  if (!extracted.frames.length) {
    await extracted.cleanup();
    return { status: 'skipped', reason: 'no_keyframes', asset: assetId };
  }

  try {
    const prompt = pass === 'moment' && Array.isArray(momentRange)
      ? VLM_PROMPT_MOMENT(momentRange[0], momentRange[1], extracted.frames.map((f) => f.t))
      : VLM_PROMPT_CLIP(extracted.frames.map((f) => f.t), dur);

    const t0 = performance.now();
    const res = backend === 'cloud'
      ? await callCloud({ frames: extracted.frames, prompt, model: VLM_CLOUD_MODEL })
      : await callLocal({ frames: extracted.frames, prompt, modelsDir, localServerUrl });
    const wallMs = Math.round(performance.now() - t0);

    const parsed = parseVlmJson(res.text);
    const rawSegs = Array.isArray(parsed?.segments) && parsed.segments.length
      ? parsed.segments
      : [parsed];

    const rangeLo = momentRange ? Math.max(0, momentRange[0]) : 0;
    const rangeHi = momentRange ? Math.min(dur, momentRange[1]) : dur;
    const normSegs = [];
    for (let i = 0; i < rawSegs.length; i++) {
      const defFrom = rawSegs.length === 1 ? rangeLo : round6(rangeLo + ((rangeHi - rangeLo) * i) / rawSegs.length);
      const defTo = rawSegs.length === 1 ? rangeHi : round6(rangeLo + ((rangeHi - rangeLo) * (i + 1)) / rawSegs.length);
      const seg = normalizeVlmShot(rawSegs[i], {
        fromS: defFrom,
        toS: defTo,
        keyframesS: extracted.frames.map((f) => f.t),
        backend,
        model: res.model ?? targetModel,
        pass,
        costUsd: i === 0 ? (res.cost_usd ?? 0) : 0,
      });
      // Clamp strictly within [0, dur] and drop any segment overlapping a partial hold.
      seg.from_s = round6(Math.max(0, Math.min(dur - 0.05, seg.from_s)));
      seg.to_s = round6(Math.max(seg.from_s + 0.05, Math.min(dur, seg.to_s)));
      if (Array.isArray(mergedHold) && overlaps(seg.from_s, seg.to_s, mergedHold)) continue;
      normSegs.push(seg);
    }

    const env = backend === 'cloud'
      ? extractorActor('vlm', VLM_CLOUD_TOOL, `${res.model ?? VLM_CLOUD_MODEL}; cloud-vlm-1`)
      : extractorActor('vlm', VLM_LOCAL_TOOL, VLM_LOCAL_VERSION);

    const run = store.startRun(env, project, {
      asset: asset.id,
      params: {
        backend,
        provider: backend === 'cloud' ? 'anthropic' : 'local',
        model: res.model ?? targetModel,
        pass,
        ...(momentRange ? { moment_range: momentRange } : {}),
        max_px: VLM_MAX_PX,
        keyframes: extracted.frames.length,
        keyframes_s: extracted.frames.map((f) => f.t),
        cost_usd: res.cost_usd ?? 0,
        input_tokens: res.input_tokens ?? 0,
        output_tokens: res.output_tokens ?? 0,
        wall_ms: wallMs,
      },
    });

    const obsItems = normSegs.map((seg) => ({
      name: 'vlm.shot',
      about: { asset: asset.id, in: String(seg.from_s), out: String(seg.to_s), in_s: seg.from_s, out_s: seg.to_s },
      value: seg,
      text: vlmSearchText(seg),
      class: 'D',
    }));
    if (obsItems.length) store.observe(run, obsItems);

    return {
      status: 'done',
      run,
      asset: asset.id,
      backend,
      pass,
      model: res.model ?? targetModel,
      segments: obsItems.length,
      keyframes: extracted.frames.length,
      cost_usd: res.cost_usd ?? 0,
      wall_ms: wallMs,
    };
  } finally {
    await extracted.cleanup();
  }
}
