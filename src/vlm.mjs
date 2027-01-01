// Progressive VLM footage understanding layer (cut0.vlm) supporting BOTH:
//   - Pass 1 (Cloud, opt-in): a model of Anthropic's (stills-sent.mjs), strictly gated on project setting
//     `vlm.cloud: true` (default false), strictly first-party Anthropic (never third-party routes,
//     checked before a picture is sent), downscaled max-768px UNHELD video keyframes only (never held
//     assets/ranges, audio, or transcripts), at most as many a clip and up to the spend the owner set
//     (vlm.stills_max, vlm.cap_usd: whoever asks may ask for less, never more); what left is
//     written down before it leaves (stills-sent.mjs).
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
import { inputOf, jobSignalNow, killOnAbort, nicedCmd, tookTooLong } from './media.mjs';
import { picturesTo } from './on-chip.mjs';
import { adopt } from './heavy/job.mjs';
import { staysOnThisMac, wordsToCome } from './asks-out.mjs';
import { neverOf } from './keep-out.mjs';
import { overlaps, spansOutside } from './holds.mjs';
import { round6 } from './records.mjs';
import { readClip, stretchesOf } from './clip-seconds.mjs';
import { addressHere, postHere } from './this-mac.mjs';
import { agentCommand, trialOf } from './agent-program.mjs';
import { MANAGED_SETTINGS, providerOf } from './runner-route.mjs';
import { ANSWER_MS, REFUSED_MS, WHO_SERVES, keepRefusal, notAnthropic, payerOf, refusalOf, standingOf } from './who-serves.mjs';
import { CLOUD_MODEL, STILLS_CALL_MAX_USD, STILLS_MAX_PX, beginSend, cloudCostOf, cloudModel, cloudModelOf, declinedBefore, roomUnder, sameQuestion, sendAnswered, sendFailed, stillTokens, stillsLimits, stillsSpentUsd, undated, within } from './stills-sent.mjs';

export const VLM_CLOUD_TOOL = 'Anthropic Claude Vision';
export const VLM_LOCAL_MODEL = 'Qwen3-VL-8B-Instruct-Q4_K_M';
export const VLM_LOCAL_TOOL = 'Qwen3-VL-8B-Instruct (llama-mtmd-cli)';
export const VLM_LOCAL_VERSION = 'qwen3-vl-8b-q4_k_m; local-vlm-1';
export const VLM_MAX_PX = STILLS_MAX_PX;

const VLM_STR_FIELDS = [
  'shot_description', 'action', 'framing', 'camera_motion',
  'place_setting', 'lighting', 'expression', 'wardrobe', 'quality_notes',
];

// Static instruction blocks cached across repeated clip passes with Anthropic ephemeral prompt caching.
export const VLM_SYSTEM_CLIP = [
  "You are a film editor's visual footage logger.",
  'Do NOT guess private personal names or specific proper place names unless printed directly on a visible sign.',
  'Return ONLY a single valid JSON object (no markdown fences, no commentary) with this exact schema:',
  '{"segments":[{"from_s":<number>,"to_s":<number>,"shot_description":"<1-2 concise sentences of what is visible>","action":"<what subjects/elements are doing>","framing":"<extreme_closeup|closeup|medium_closeup|medium|medium_wide|wide|extreme_wide|aerial|pov|insert>","camera_motion":"<locked|handheld|pan|tilt|push_in|pull_back|tracking|orbit|whip_pan|drone_glide>","place_setting":"<visual environment/location type>","ocr_signs":["<exact readable text on signs/labels, empty array if none>"],"lighting":"<lighting quality & time of day>","expression":"<visible facial expressions/mood or none>","wardrobe":"<visible clothing/gear/colors or none>","quality_notes":"<sharpness, exposure, shake, lens flare, occlusion notes>"}]}',
  'Produce 1 segment if the shot is continuous, or 2 to 4 chronological non-overlapping segments covering [0, duration] if framing, action, or setting changes clearly across the keyframes.',
].join('\n');

export const VLM_SYSTEM_MOMENT = [
  "You are a film editor's visual footage logger analyzing a specific moment of a video clip.",
  'Do NOT guess private personal names or specific proper place names unless printed directly on a visible sign.',
  'Return ONLY a single valid JSON object (no markdown fences, no commentary):',
  '{"shot_description":"<1-2 vivid, concrete sentences of what happens in this moment>","action":"<specific physical action/interaction>","framing":"<extreme_closeup|closeup|medium_closeup|medium|medium_wide|wide|extreme_wide|aerial|pov|insert>","camera_motion":"<locked|handheld|pan|tilt|push_in|pull_back|tracking|orbit|whip_pan|drone_glide>","place_setting":"<visual environment/setting>","ocr_signs":["<exact readable text on signs/labels, empty array if none>"],"lighting":"<lighting quality & mood>","expression":"<visible facial expressions/energy or none>","wardrobe":"<visible clothing/gear/colors or none>","quality_notes":"<focus, sharpness, exposure, shake, composition notes>"}',
].join('\n');

export const VLM_SYSTEM_BETWEEN = [
  'Say what happens between the first picture and the last: who does what. Say only what can be seen. If nobody does anything, say what moves. If only the light, the focus or the camera changes, or if it cannot be told from the pictures, leave action empty.',
  'Do NOT guess names of people or places, and do NOT name any times.',
  'Return ONLY one JSON object (no markdown fences, no commentary):',
  '{"action":"<at most ten words with a verb, as: a man pulls a boat onto the beach>","shot_description":"<one plain sentence of what is seen>","expression":"<the look on a face, or none>"}',
].join('\n');

const VLM_USER_CLIP = (timestamps, durationS) => `You are given ${timestamps.length} downscaled keyframes from ONE video clip (duration ${durationS.toFixed(1)} s) sampled at timestamps (seconds): ${timestamps.map((t) => t.toFixed(1)).join(', ')}.`;
const VLM_USER_MOMENT = (inS, outS, timestamps) => `Analyze moment [${inS.toFixed(1)}s - ${outS.toFixed(1)}s] from keyframes at ${timestamps.map((t) => t.toFixed(1)).join(', ')}s.`;
const VLM_USER_BETWEEN = (n, long) => `You are given ${n} picture${n === 1 ? '' : 's'} of ONE stretch of ${long.toFixed(1)} seconds of a video, in the order of time.${n === 3 ? ' The first is as it begins, the second where the most moves, the last as it ends.' : ''}`;

const VLM_PROMPT_CLIP = (timestamps, durationS) => `${VLM_USER_CLIP(timestamps, durationS)}\n${VLM_SYSTEM_CLIP}`;
const VLM_PROMPT_MOMENT = (inS, outS, timestamps) => `${VLM_USER_MOMENT(inS, outS, timestamps)}\n${VLM_SYSTEM_MOMENT}`;
const VLM_PROMPT_BETWEEN = (n, long) => `${VLM_USER_BETWEEN(n, long)}\n${VLM_SYSTEM_BETWEEN}`;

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

export function hasCompletedVlmRun(store, project, assetId, { backend, pass = 'clip', model = null, momentRange = null } = {}) {
  const rows = store.db.prepare(`
    SELECT id, params FROM runs
    WHERE project = ? AND asset = ? AND extractor = 'cut0.vlm'
    ORDER BY event DESC
  `).all(project, assetId);
  for (const r of rows) {
    let p = {};
    try { p = JSON.parse(r.params ?? '{}'); } catch {}
    if (p.backend !== backend || !sameQuestion(p, { model, pass, momentRange })) continue;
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
// Pictures of one clip that lie within so many seconds are taken in one pass.
const CLOSE_S = 4;
export async function extractUnheldKeyframes({ file, hold = null, timestamps = [], maxPx = VLM_MAX_PX, close = CLOSE_S, workDir = os.tmpdir() }) {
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
    // Pictures that lie close together are taken in one pass: each by itself is read again from the last whole picture before it, which
    // in many files is seconds back. Where one is missing then, all are taken one by one.
    const [first, last] = [safeTs[0], safeTs.at(-1)];
    if (safeTs.length > 1 && last - first <= close && safeTs.every((t, i) => !i || t > safeTs[i - 1])) {
      const since = safeTs.map((t) => Math.max(0, t - first - 0.0005).toFixed(4));
      const pick = ['isnan(prev_selected_t)', ...since.slice(1).map((s) => `gte(t,${s})*lt(prev_selected_t,${s})`)].join('+');
      const outs = safeTs.map((_, i) => path.join(dir, `f${i + 1}.jpg`));
      await picturesTo(file, outs, { long: maxPx }, (way) => [
        '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...way.first,
        '-ss', String(first),
        ...inputOf(file),
        '-t', String(Math.round((last - first + 1) * 1000) / 1000), '-vf', `select='${pick}',${way.vf}${scaleExpr}`, '-fps_mode', 'passthrough',
        '-frames:v', String(safeTs.length), '-q:v', '4',
        path.join(dir, 'f%d.jpg'),
      ]);
      for (const [i, t] of safeTs.entries()) { const p = path.join(dir, `f${i + 1}.jpg`); const st = await fsp.stat(p).catch(() => null); if (st?.size > 0) frames.push({ t, path: p, bytes: st.size }); }
      if (frames.length === safeTs.length) return { frames, cleanup };
      frames.length = 0;
    }
    for (let i = 0; i < safeTs.length; i++) {
      const t = safeTs[i];
      const outPath = path.join(dir, `f${i}.jpg`);
      await picturesTo(file, [outPath], { long: maxPx }, (way) => [
        '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...way.first,
        '-ss', String(t),
        ...inputOf(file),
        '-frames:v', '1',
        '-vf', `${way.vf}${scaleExpr}`,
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

// One call to Anthropic with a clip's stills, over its API with ANTHROPIC_API_KEY, else through
// Claude Code. `before()` is called with nothing in between before the stills go, and throws when they
// may not go any more. A call that fails throws with what is known of it: `why` in a word or two,
// `left`, whether the stills had gone, `cost_usd` when it is known, `most_usd` the most it could have
// been, `again` when it is worth another try, `declined` when the model would not say.
const ANTHROPIC_API = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2026-10-21';
const STILL_TOKENS = stillTokens(STILLS_MAX_PX, STILLS_MAX_PX); // the most a still can be
const ANSWER_TOKENS = 8000; // the most it may write: an answer is about a tenth of it, and what it thinks before that counts too
// What an error says when the connection never stood, so nothing went over it.
const NEVER_LEFT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID']);
export const OTHER_PROVIDER = 'another provider';
const failed = (message, { why, left, cost_usd = null, most_usd = null, again = false, declined = false }) => Object.assign(new Error(message), { why, left, cost_usd, most_usd, again, declined });
// Why the model stopped (`stop_reason`, which Claude Code hands on). Only what came to its end is an answer: of one
// that was cut off the last stretch is missing, or half of it, and asked the same it would be cut off again.
const ENDED = new Set(['end_turn', 'stop_sequence']);
function ofItsEnd(reason, cost) {
  if (reason === null || reason === undefined || ENDED.has(reason)) return null;
  if (reason === 'refusal') return failed('Claude declined to describe these stills', { why: 'it declined', left: true, ...cost, declined: true });
  return failed('The answer was cut off before its end, so nothing of it is kept', { why: 'its answer was cut off', left: true, ...cost });
}

// The program that is asked where there is no key for the API, and the key, are those cut0 was started with,
// as for its runs (agent-program.mjs): none in a trial that names none, so no test spends the money of
// whoever runs it. A test that gives a key names its own address for the API too.
const programOf = (agent) => { try { return agentCommand(agent); } catch (e) { throw failed(e.message, { why: 'no agent program', left: false }); } };

export async function callAnthropicVision({ frames, prompt, system = null, model = CLOUD_MODEL, agent = null, apiKey = agent?.key ?? null, maxTokens = ANSWER_TOKENS, timeoutMs = 180000, before = () => {}, answerMs, last = true, apiUrl = null, managedSettings = MANAGED_SETTINGS }) {
  if (!Array.isArray(frames) || !frames.length) throw failed('no keyframes to analyze', { why: 'no stills', left: false });
  const images = frames.map((fr) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(fr.path).toString('base64') } }));
  if (hasKey(apiKey)) {
    const content = [...images, { type: 'text', text: prompt }];
    return askAnthropic({ content, system, model, apiKey: apiKey.trim(), maxTokens, timeoutMs, before, apiUrl });
  }
  const combined = system ? `${prompt}\n${system}` : prompt;
  return askClaudeCode({ content: [...images, { type: 'text', text: combined }], model, timeoutMs, answerMs, last, before, managedSettings, program: programOf(agent) });
}

async function askAnthropic({ content, system = null, model, apiKey, maxTokens, timeoutMs, before, apiUrl }) {
  if (!apiUrl && trialOf()) throw failed('A test named no address for the API, and cut0 never takes the real one in a test', { why: 'none named in a test', left: false });
  const effort = cloudModel(model)?.effort;
  const payload = {
    model,
    max_tokens: maxTokens,
    ...(effort ? { output_config: { effort } } : {}),
    ...(system ? { system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] } : {}),
    messages: [{ role: 'user', content }],
  };
  const body = JSON.stringify(payload);
  // A still is at most STILL_TOKENS, and a token of text is a byte or more.
  const most_usd = round6(cloudCostOf(model, { input: (content.length - 1) * STILL_TOKENS + Buffer.byteLength(content.at(-1).text) + 100, cache_write: system ? Buffer.byteLength(system) : 0, output: maxTokens }) ?? STILLS_CALL_MAX_USD);
  let res;
  let data;
  before();
  try {
    res = await fetch(apiUrl ?? ANTHROPIC_API, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': API_VERSION }, body, signal: AbortSignal.timeout(timeoutMs) });
    data = await res.json().catch((e) => { if (res.ok) throw e; return null; });
  } catch (e) {
    const code = e.cause?.code ?? e.code;
    throw failed(`Anthropic could not be asked: ${code ?? e.cause?.message ?? e.message}`, { why: e.name === 'TimeoutError' ? 'no answer in time' : 'no answer', left: !NEVER_LEFT.has(code), most_usd });
  }
  if (!res.ok) throw failed(data?.error?.message ?? `Anthropic HTTP ${res.status}`, { why: `HTTP ${res.status}`, left: true, most_usd, again: res.status === 429 || res.status >= 500 });
  const u = data?.usage ?? null;
  const [input, output, write, read] = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].map((k) => Number(u?.[k] ?? 0));
  // A refusal says how much it read whether that is paid for or not: it is counted as if it were.
  const known = u ? cloudCostOf(data?.model ?? model, { input, output, cache_write: write, cache_read: read }) : null;
  // One that is not known here answered in its place: neither is the most it could have cost.
  const cost = { cost_usd: known === null ? null : round6(known), most_usd: cloudModel(data?.model ?? model) ? most_usd : STILLS_CALL_MAX_USD };
  const unfinished = ofItsEnd(data?.stop_reason, cost);
  if (unfinished) throw unfinished;
  return {
    text: (data?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n'),
    model: data?.model ?? model,
    ...cost,
    input_tokens: input + write + read,
    output_tokens: output,
    cache_creation_input_tokens: write,
    cache_read_input_tokens: read,
  };
}

// What that program is given of cut0's own environment: nothing that says where its calls go.
function envForStills() {
  const env = { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  for (const k of ['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TZ']) if (process.env[k] !== undefined) env[k] = process.env[k];
  return env;
}
const LATE = 'Claude Code did not say in time who serves it';
const hasKey = (apiKey) => typeof apiKey === 'string' && apiKey.trim().length > 10;
// By which way a clip's stills go: straight to Anthropic's API with the person's key, through Claude Code, or none.
export const stillsRoute = (agent) => (hasKey(agent?.key) ? 'api' : agent?.command?.length ? 'claude' : null);

// Who pays for the stills that go: { by: 'api' } with the end of the key that is used, or what Claude Code says of the account it
// is signed in to: { by: 'plan' | 'api' | null }, null where it does not say, or not in time, with `why` where it may be sent none
// at all. With `ask` it is asked, at most once in REFUSED_MS for the program as it stands, and `asking` is true until it has
// answered: no still goes with that, and no question to a model.
const payers = new Map(); // standing -> { said, until }
export function whoPays(agent, { ask = false, answerMs = ANSWER_MS, managedSettings = MANAGED_SETTINGS } = {}) {
  const route = stillsRoute(agent);
  if (route === 'api') return { by: 'api', key_ends: agent.key.trim().slice(-4) };
  if (!route) return { by: null, why: agent?.why ?? 'cut0 starts no agent here: whatever started it named none' };
  const standing = standingOf({ program: agent.command, env: envForStills(), managedSettings });
  const known = payers.get(standing);
  if (!ask || known?.until > Date.now()) return known?.said ?? { by: null };
  const keep = (said, ms) => { payers.set(standing, { said, until: Date.now() + ms }); return said; };
  askClaudeCode({ content: null, model: CLOUD_MODEL, timeoutMs: answerMs * 2, answerMs, last: false, before: () => {}, managedSettings, program: agent.command })
    .then((said) => keep(said, REFUSED_MS), (e) => keep({ by: null, ...(e.again ? {} : { why: e.message }) }, REFUSED_MS));
  return keep({ by: null, asking: true }, answerMs * 3);
}

// Whether the program the stills would go to was refused a moment ago, as it stands now. Starts nothing.
function refusedNow(agent) {
  if (hasKey(agent?.key) || !agent?.command?.length) return false;
  return refusalOf(standingOf({ program: agent.command, env: envForStills(), managedSettings: MANAGED_SETTINGS })) !== null;
}

// Claude Code says who serves it before a still goes to it (who-serves.mjs), and the stills go to that
// same program. Where this Mac's managed settings send its calls elsewhere it is not even started
// (--restricted leaves out the user's own settings, not those). With no content it is asked no more than that.
// One that does not say it in time gets none either, but a busy Mac may only have started it late: that is a refusal,
// which stands for the next clip, `last` alone, when the same clip will not be asked about again.
async function askClaudeCode({ content, model, timeoutMs, answerMs = ANSWER_MS, last = true, before, managedSettings, program }) {
  const env = envForStills();
  const standing = standingOf({ program, env, managedSettings });
  const refusal = (why, left = false) => failed(`${why}${left ? '' : ', so no still was sent'}`, { why: OTHER_PROVIDER, left });
  // A refusal is said once: whoever comes after it in the time it stands is told that it was.
  const refuse = (why, left) => Object.assign(refusal(why, left), { said: !keepRefusal(standing, why) });
  const stands = refusalOf(standing);
  if (stands) throw Object.assign(refusal(stands), { said: true });
  const to = providerOf(env, managedSettings);
  if (!to.anthropic) throw refuse(`This Mac's ${to.source} send Claude Code's calls to ${to.host ?? to.via}, not to Anthropic`);
  return new Promise((resolve, reject) => {
    const child = spawn(program[0], [
      ...program.slice(1),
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
      '--max-budget-usd', String(STILLS_CALL_MAX_USD),
    ], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    adopt(child);
    const say = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
    const ask = (n) => say({ type: 'control_request', request_id: `cut0-${n}`, request: { subtype: WHO_SERVES[n] } });
    const answers = [];
    let left = false;
    let cost = null;
    let servedModel = model;
    let said = null;
    let answer = null;
    let err = '';
    let rest = '';
    let over = false;
    const end = (e, value) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      clearTimeout(slow);
      if (e) { try { child.kill('SIGKILL'); } catch { /* it has ended */ } reject(e); } else resolve(value);
    };
    const fail = (message, why, { again = /\b(?:429|529)\b|overloaded|rate.?limit|timeout/i.test(message), known = false } = {}) => end(failed(message, { why, left, cost_usd: known || !left ? cost : null, again }));
    const timer = setTimeout(() => fail('Claude Code took too long to answer', 'no answer in time', { again: false }), timeoutMs);
    const no = (why) => end(refuse(why, left));
    const slow = setTimeout(() => (last ? no(LATE) : end(failed(`${LATE}, so no still was sent`, { why: 'no answer in time', left: false, again: true }))), answerMs);
    const read = (j) => {
      if (j.type === 'control_response' && !left && j.response?.request_id === `cut0-${answers.length}`) {
        if (j.response.subtype !== 'success') return no('Claude Code is too old to say who serves it: update it');
        answers.push(j.response.response ?? null);
        if (answers.length < WHO_SERVES.length) return ask(answers.length);
        const against = notAnthropic(answers, { env, managedSettings });
        if (against) return no(against);
        clearTimeout(slow);
        if (!content) { child.kill(); return end(null, { by: payerOf(answers[0]) }); }
        try { before(); } catch (e) { return end(Object.assign(e, { left: false })); }
        left = true;
        say({ type: 'user', message: { role: 'user', content } });
        child.stdin.end();
      } else if (j.type === 'system' && j.subtype === 'init') {
        // Said again as the stills are read. A no now is too late for these, not for the next clip's.
        if (j.served_by_anthropic === false) return no('Claude Code says that Anthropic does not serve it');
        if (typeof j.model === 'string') servedModel = j.model;
      } else if (j.type === 'assistant') {
        if (typeof j.message?.model === 'string') servedModel = j.message.model;
        const text = (j.message?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
        if (text) said = text;
      } else if (j.type === 'result') {
        if (Number.isFinite(j.total_cost_usd)) cost = Number(j.total_cost_usd);
        const unfinished = left ? ofItsEnd(j.stop_reason, { cost_usd: Number.isFinite(j.total_cost_usd) ? round6(cost) : null }) : null;
        if (unfinished) return end(unfinished);
        const text = typeof j.result === 'string' && j.result.trim() ? j.result : said;
        if (j.is_error === true || !text) return fail(`Claude Code could not answer: ${String(text ?? err).slice(0, 300)}`, 'it could not answer', { known: Number.isFinite(j.total_cost_usd) });
        if (!left) return no('Claude Code answered before it was asked anything');
        const n = (k) => Number(j.usage?.[k] ?? 0);
        answer = { text, model: servedModel, cost_usd: Number.isFinite(j.total_cost_usd) ? round6(cost) : null, input_tokens: n('input_tokens') + n('cache_creation_input_tokens') + n('cache_read_input_tokens'), output_tokens: n('output_tokens') };
      }
      return undefined;
    };
    child.stdin.on('error', () => { /* it ended before it was asked all: its end says so */ });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      rest += d;
      for (let i = rest.indexOf('\n'); i >= 0 && !over; i = rest.indexOf('\n')) {
        const line = rest.slice(0, i).trim();
        rest = rest.slice(i + 1);
        let j = null;
        try { j = line ? JSON.parse(line) : null; } catch { /* not one of its events */ }
        if (j && typeof j === 'object') read(j);
      }
    });
    child.stderr.on('data', (d) => { err = (err + d.toString('utf8')).slice(-2000); });
    child.on('error', (e) => fail(e.code === 'ENOENT' ? 'Claude Code was not found on this Mac' : `Claude Code could not be started: ${e.code ?? e.message}`, 'not started', { again: false }));
    child.on('close', (code) => {
      if (answer && code === 0) end(null, answer);
      else fail(`Claude Code ended (${code}) ${answer ? 'after its answer' : 'before it had answered'}: ${err.trim().slice(-300)}`, 'it ended early', { known: !!answer });
    });
    ask(0);
  });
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
    adopt(child);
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

  const deadline = Date.now() + startupTimeoutMs; const signal = jobSignalNow();
  while (Date.now() < deadline) {
    // To load it takes a minute on a busy Mac, and cut0 is not kept from stopping by that.
    if (signal?.aborted) { await stop(); throw Object.assign(new Error('llama-server aborted'), { name: 'AbortError' }); }
    if (exited) {
      await stop();
      log(`vlm: auto llama-server failed to start (${exitInfo}: ${stderrTail.split('\n').filter(Boolean).slice(-2).join(' ')}); falling back to llama-mtmd-cli`);
      return null;
    }
    try {
      const res = await fetch(`${url}/health`, { redirect: 'error', signal: AbortSignal.timeout(1500) });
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
  numbered = false, // the number of each picture before it, so that it can name one (moments-read.mjs)
}) {
  // Words alone, about what it wrote itself (happenings/by-mac.mjs), are asked of the server.
  if (!Array.isArray(frames) || (!frames.length && !localServerUrl)) throw new Error('no keyframes to analyze');
  // An answer takes up to minutes. A job that is stopped waits for none, and is taken up again at the next start.
  const signal = jobSignalNow();

  // Optional fast path: a llama-server on this Mac, kept up for a bulk batch. The stills go to it alone
  // (this-mac.mjs), whoever named it.
  if (localServerUrl) {
    if (!addressHere(localServerUrl)) throw new Error('localServerUrl must be loopback only');
    const content = [];
    for (const [i, fr] of frames.entries()) {
      const b64 = fs.readFileSync(fr.path).toString('base64');
      if (numbered) content.push({ type: 'text', text: String(i + 1) });
      content.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } });
    }
    content.push({ type: 'text', text: prompt });
    try {
      const res = await postHere(`${localServerUrl.replace(/\/$/, '')}/v1/chat/completions`, {
        model: VLM_LOCAL_MODEL,
        temperature: 0.1,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content }],
      }, { timeoutMs, signal });
      const data = JSON.parse(res.text);
      if (res.status !== 200) throw new Error(data?.error?.message ?? `local llama-server HTTP ${res.status}`);
      const text = data.choices?.[0]?.message?.content ?? '';
      return { text, model: VLM_LOCAL_MODEL, cost_usd: 0, input_tokens: data.usage?.prompt_tokens ?? 0, output_tokens: data.usage?.completion_tokens ?? 0 };
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      const canFallback = fallbackToCli && frames.length && modelsDir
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

  const aborted = () => Object.assign(new Error('llama-mtmd-cli aborted'), { name: 'AbortError' });
  if (signal?.aborted) throw aborted();
  return new Promise((resolve, reject) => {
    const child = spawn(...nicedCmd('llama-mtmd-cli', args), { stdio: ['ignore', 'pipe', 'pipe'] });
    adopt(child);
    const doneAbort = killOnAbort(child, signal, () => reject(aborted()));
    let out = '';
    let err = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} reject(tookTooLong('llama-mtmd-cli timed out')); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { err = (err + d.toString('utf8')).slice(-2000); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer); doneAbort();
      if (code !== 0 || !out.trim()) {
        reject(new Error(`llama-mtmd-cli exited ${code}: ${err.trim().slice(-300)}`));
        return;
      }
      resolve({ text: out.trim(), model: VLM_LOCAL_MODEL, cost_usd: 0, input_tokens: 0, output_tokens: 0 });
    });
  });
}

// As a stretch begins, where it is strongest, and as it ends; none within half a second of what is held back.
function threeOf({ from_s, to_s, at_s }, hold) {
  const long = to_s - from_s; const [a, z] = [from_s + long * 0.06, to_s - long * 0.06];
  const mid = at_s - a > long * 0.15 && z - at_s > long * 0.15 ? at_s : (a + z) / 2;
  return [a, mid, z].map((t) => Math.round(t * 100) / 100).filter((t) => !Array.isArray(hold) || !overlaps(Math.max(0, t - 0.5), t + 0.5, hold));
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
  model = null,
  fallbackToLocal = false,
  momentRange = null,
  capUsd = null,
  maxFrames = null,
  workDir = os.tmpdir(),
  modelsDir = null,
  localServerUrl = null,
  force = false,
  callCloud = callAnthropicVision,
  agent = null,
  callLocal = callLocalQwenVlm,
  waitMs = 1500,
  edges = null,
  stopped = () => false,
}) {
  if (backend !== 'cloud' && backend !== 'local') {
    throw new Refusal({ field: 'backend', fix: 'backend is "cloud" or "local".' }, 422);
  }
  if (backend === 'cloud' && store.settingOf(project, 'vlm.cloud') !== true) {
    if (fallbackToLocal) backend = 'local';
    else throw new Refusal({ field: 'vlm.cloud', fix: `cloud VLM is off for project ${project}. Enable owner setting vlm.cloud to allow downscaled unheld keyframes.` }, 403);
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
  // Somebody in it asks that it stays out, and the person has not said that it may be used: nothing of it leaves this Mac.
  if (backend === 'cloud' && staysOnThisMac(store).has(asset.id)) return { status: 'skipped', reason: 'asks_to_stay_out', asset: assetId };
  if (backend === 'cloud' && wordsToCome(store).has(asset.id)) return { status: 'skipped', reason: 'words_not_read', asset: assetId };
  // Nor does anything of what is never to be used in this film (keep-out.mjs).
  const never = backend === 'cloud' ? neverOf(store, project).get(asset.id) ?? null : null; if (never === true) return { status: 'skipped', reason: 'never_to_be_used', asset: assetId };
  const mergedHold = Array.isArray(hold) || Array.isArray(pathHold) || never
    ? [...(Array.isArray(hold) ? hold : []), ...(Array.isArray(pathHold) ? pathHold : []), ...(never ?? [])]
    : null;

  // Moments with no range named: the stretches in which something happens by what was measured of the clip, each asked about
  // by itself. Only by the model on this Mac: whoever sends pictures away says which.
  if (backend === 'local' && pass === 'moment' && !Array.isArray(momentRange)) {
    const clip = readClip(store, project, assetId); const list = clip ? stretchesOf(clip, maxFrames ? { most: Math.max(1, Math.floor(maxFrames / 3)) } : {}) : [];
    if (!list.length) return { status: 'skipped', reason: 'nothing_measured', asset: assetId };
    const all = { status: 'skipped', reason: 'already_done', asset: assetId, backend, pass, model: VLM_LOCAL_MODEL, stretches: list.length, segments: 0, keyframes: 0, cost_usd: 0, wall_ms: 0 };
    for (const s of list) {
      const r = await analyseAssetVlm({ store, project, assetId, file, backend, pass, momentRange: [s.from_s, s.to_s], edges: s, workDir, modelsDir, localServerUrl, force, callLocal });
      if (r.status !== 'done') { if (r.reason !== 'already_done' && all.status !== 'done') all.reason = r.reason; continue; }
      Object.assign(all, { status: 'done', run: r.run, segments: all.segments + r.segments, keyframes: all.keyframes + r.keyframes, wall_ms: all.wall_ms + r.wall_ms }); delete all.reason;
    }
    return all;
  }

  const askedModel = backend === 'cloud' ? cloudModelOf(store, project, model) : null;
  if (!force) {
    const existing = hasCompletedVlmRun(store, project, asset.id, { backend, pass, model: askedModel ?? VLM_LOCAL_MODEL, momentRange });
    if (existing) return { status: 'skipped', reason: 'already_done', run: existing, asset: assetId };
    if (askedModel && declinedBefore(store, project, asset.id, { model: askedModel, pass, momentRange })) return { status: 'skipped', reason: 'declined', asset: assetId, model: askedModel };
  }

  // What holds is the owner's number, as it stands when a call is made; less when less was asked for.
  const capOf = () => within(capUsd, stillsLimits(store, project).cap_usd);
  const mostStills = () => within(maxFrames, stillsLimits(store, project).stills_max, 1);
  const atStop = () => {
    const spent = stillsSpentUsd(store, project);
    return { status: 'budget_stopped', reason: `stopped at $${capOf().toFixed(2)}: $${spent.toFixed(2)} of it is spent, and a call may cost up to $${STILLS_CALL_MAX_USD.toFixed(2)}`, spent_usd: spent, asset: assetId };
  };
  if (backend === 'cloud' && roomUnder(store, project, capOf()) === 'stop') {
    if (fallbackToLocal) backend = 'local';
    else return atStop();
  }
  // Refused a moment ago: nothing is cut out of this clip for it, and it is not said again.
  const refusedBefore = { status: 'skipped', reason: 'not_served_by_anthropic', asset: assetId };
  if (backend === 'cloud' && refusedNow(agent)) {
    if (fallbackToLocal) backend = 'local';
    else return refusedBefore;
  }

  const dur = Number(asset.duration) || 0;
  if (!(dur > 0)) return { status: 'skipped', reason: 'no_duration', asset: assetId };

  const moments = store.listObservations({ project, asset: asset.id, name: 'segment.moment', full: true })
    .filter((o) => o.about?.in_s != null && o.about?.out_s != null)
    .map((o) => ({ in_s: o.about.in_s, out_s: o.about.out_s }));

  const most = Math.floor(backend === 'cloud' ? mostStills() : Number(maxFrames) >= 1 ? Number(maxFrames) : 6);
  const timestamps = edges ? threeOf(edges, mergedHold) : selectUnheldTimestamps({
    durationS: dur,
    moments,
    hold: mergedHold,
    range: momentRange,
    minFrames: pass === 'moment' ? 1 : 4,
    maxFrames: pass === 'moment' ? Math.min(3, most) : most,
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
    const systemPrompt = edges ? VLM_SYSTEM_BETWEEN : pass === 'moment' && Array.isArray(momentRange)
      ? VLM_SYSTEM_MOMENT
      : VLM_SYSTEM_CLIP;
    const userPrompt = edges ? VLM_USER_BETWEEN(extracted.frames.length, momentRange[1] - momentRange[0]) : pass === 'moment' && Array.isArray(momentRange)
      ? VLM_USER_MOMENT(momentRange[0], momentRange[1], extracted.frames.map((f) => f.t))
      : VLM_USER_CLIP(extracted.frames.map((f) => f.t), dur);
    const prompt = edges ? VLM_PROMPT_BETWEEN(extracted.frames.length, momentRange[1] - momentRange[0]) : pass === 'moment' && Array.isArray(momentRange)
      ? VLM_PROMPT_MOMENT(momentRange[0], momentRange[1], extracted.frames.map((f) => f.t))
      : VLM_PROMPT_CLIP(extracted.frames.map((f) => f.t), dur);

    const frames = extracted.frames;

    // The answer as time-ranged segments; throws when it cannot be read.
    const segmentsOf = (res) => {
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
        // Its seconds are the measured ones, whatever the model says.
        const seg = normalizeVlmShot(edges ? { ...rawSegs[i], from_s: momentRange[0], to_s: momentRange[1] } : rawSegs[i], {
          fromS: defFrom,
          toS: defTo,
          keyframesS: frames.map((f) => f.t),
          backend,
          model: res.model ?? (backend === 'cloud' ? askedModel : VLM_LOCAL_MODEL),
          pass,
          costUsd: i === 0 ? (res.cost_usd ?? 0) : 0,
        });
        // Clamp strictly within [0, dur], and say nothing of seconds that are held. Of a whole clip that is held in part, what is
        // said of a stretch over the hold stands for its open seconds with a still in them: only those stills were shown.
        seg.from_s = round6(Math.max(0, Math.min(dur - 0.05, seg.from_s)));
        seg.to_s = round6(Math.max(seg.from_s + 0.05, Math.min(dur, seg.to_s)));
        const shut = Array.isArray(mergedHold) && overlaps(seg.from_s, seg.to_s, mergedHold);
        if (shut && momentRange) continue;
        const open = shut ? spansOutside([[seg.from_s, seg.to_s]], mergedHold).filter(([a, b]) => frames.some((f) => f.t >= a && f.t <= b)) : [[seg.from_s, seg.to_s]];
        const timed = [rawSegs[i]?.from_s, rawSegs[i]?.to_s].every((v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)));
        for (const [k, [from_s, to_s]] of open.entries()) normSegs.push({ ...seg, from_s: round6(from_s), to_s: round6(to_s), ...(k ? { cost_usd: 0 } : {}), ...(edges ? { at_s: edges.at_s } : rawSegs.length > 1 && !timed ? { seconds_shared: true } : {}) });
        if (edges) break;
      }
      return normSegs;
    };

    // The run and its observations; `sent` is the record of the stills that left for it.
    const written = (res, normSegs, wallMs, sent = null) => {
      const usedModel = res.model ?? (backend === 'cloud' ? askedModel : VLM_LOCAL_MODEL);
      const env = backend === 'cloud'
        ? extractorActor('vlm', VLM_CLOUD_TOOL, `${usedModel}; cloud-vlm-1`)
        : extractorActor('vlm', VLM_LOCAL_TOOL, VLM_LOCAL_VERSION);
      const run = store.startRun(env, project, {
        asset: asset.id,
        params: {
          backend,
          provider: backend === 'cloud' ? 'anthropic' : 'local',
          model: usedModel, ...(backend === 'cloud' && undated(usedModel) !== undated(askedModel) ? { asked: askedModel } : {}),
          pass,
          ...(momentRange ? { moment_range: momentRange } : {}), ...(edges ? { edges: 'measured', at_s: edges.at_s } : {}),
          max_px: VLM_MAX_PX,
          keyframes: frames.length,
          keyframes_s: frames.map((f) => f.t),
          ...(sent && !Number.isFinite(res.cost_usd) ? { most_usd: res.most_usd ?? STILLS_CALL_MAX_USD } : { cost_usd: res.cost_usd ?? 0 }),
          input_tokens: res.input_tokens ?? 0,
          output_tokens: res.output_tokens ?? 0,
          ...(res.cache_creation_input_tokens ? { cache_creation_input_tokens: res.cache_creation_input_tokens } : {}),
          ...(res.cache_read_input_tokens ? { cache_read_input_tokens: res.cache_read_input_tokens } : {}),
          wall_ms: wallMs,
          ...(sent ? { sent } : {}),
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
        model: usedModel,
        segments: obsItems.length,
        keyframes: frames.length,
        cost_usd: res.cost_usd ?? 0,
        ...(res.cache_read_input_tokens ? { cache_read_input_tokens: res.cache_read_input_tokens } : {}),
        wall_ms: wallMs,
      };
    };

    if (backend === 'local') {
      const t0 = performance.now();
      const res = await callLocal({ frames, prompt, modelsDir, localServerUrl });
      return written(res, segmentsOf(res), Math.round(performance.now() - t0));
    }

    // Whether these stills may still leave: asked again right before they do, since the owner may have
    // turned it off, held the clip or lowered a number in the meantime.
    const may = () => {
      if (store.settingOf(project, 'vlm.cloud') !== true) return 'off';
      if (stopped()) return 'stopped';
      const held = (h) => h === true || (Array.isArray(h) && frames.some((f) => overlaps(Math.max(0, f.t - 0.5), f.t + 0.5, h)));
      if (held(store.heldOf(asset.id)) || (file && held(store.holdOf(asset.id, file)))) return 'held';
      return frames.length > mostStills() ? 'too_many_stills' : null;
    };
    const before = () => {
      const no = may() ?? (stillsSpentUsd(store, project) + STILLS_CALL_MAX_USD > capOf() ? 'stop' : null);
      if (no) throw Object.assign(new Error(`not sent: ${no}`), { skip: no, why: 'not sent', left: false });
    };
    for (let n = 0; ; n++) {
      const sent = await beginSend({ store, project, asset: asset.id, stills: frames.length, params: { model: askedModel, pass }, capOf, may });
      if (sent.stopped) return atStop();
      if (sent.no) return { status: 'skipped', reason: sent.no, asset: assetId };
      const t0 = performance.now();
      let res = null;
      let segs;
      try {
        res = await callCloud({ frames, prompt: userPrompt, system: systemPrompt, model: askedModel, before, agent, last: n >= 3 });
        segs = segmentsOf(res);
      } catch (e) {
        const known = res ?? e;
        sendFailed({ store, project, asset: asset.id, id: sent.id, stills: frames.length, why: res ? 'its answer could not be read' : e.why ?? 'it failed', left: e.left !== false, cost_usd: known.cost_usd, most_usd: known.most_usd, declined: e.declined ? { model: askedModel, pass, ...(momentRange ? { moment_range: momentRange } : {}) } : null });
        if (e.declined) return { status: 'skipped', reason: 'declined', asset: assetId, model: askedModel };
        if (e.skip) return e.skip === 'stop' ? atStop() : { status: 'skipped', reason: e.skip, asset: assetId };
        if (e.said) return refusedBefore;
        if (!e.again || n >= 3) throw e;
        await sleepMs(waitMs * (2 ** n));
        continue;
      }
      return sendAnswered({ store, project, id: sent.id, write: (id) => written(res, segs, Math.round(performance.now() - t0), id) });
    }
  } finally {
    await extracted.cleanup();
  }
}
