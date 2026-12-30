// The model on this Mac fills the form an agent fills (form.mjs), where no agent may look or none did: what happens in a
// clip, asked about the clip alone, and then of what was filmed in one go a title and a sentence, from its lines. It is said
// to be the model's wherever it is read, and gives way to an agent's look and to the person's words.
//
// Which clips come first: of everything that was filmed the strongest one, so that all of the film is known early, then two
// more of each, and then the rest, one happening after another.
import { subtractSpanList } from '../footage/common.mjs';
import { projectClipProfiles } from '../footage/profile-cache.mjs';
import { groupsOf, lookedAt, readHappenings } from '../happenings.mjs';
import { DAEMON } from '../refusal.mjs';
import { VLM_LOCAL_MODEL, parseVlmJson } from '../vlm.mjs';
import { likeEachOther } from './persons.mjs';
import { LONG, cutAt, holdNow, sheetsOf, writeForm } from './write.mjs';

export const LOOK_HERE = 'look.here';
export const BY_MAC = Object.freeze({ ...DAEMON, tool: VLM_LOCAL_MODEL, version: 'look-here-1' });
const FIRST = [1, 3]; const AT_ONCE = 8; const MOST_WORDS = 8; const MOST_PEOPLE = 4;

// ---------- what is asked ----------

export const stillsOf = (s) => (!s ? 1 : s < 3 ? 2 : s < 5 ? 3 : s < 40 ? 4 : 6);
export const askOf = ({ times, s, before = [] }) => `${times.length === 1 ? (s ? `This picture is from a video clip of ${s} seconds.` : 'This is a photo.') : `These ${times.length} pictures are from ONE video clip of ${s} seconds, in the order of time, taken at second ${times.join(', ')}.`}${before.length ? `\nJust before it was filmed: ${before.join(' / ')}` : ''}
Say what HAPPENS${times.length === 1 ? '' : ' from the first picture to the last'}, as a friend would tell it: who does what, and what comes of it. Call people by how they look: hair, hat, beard, and the colour of what they wear. If nobody is there, say what moves or what is shown. Say only what is to be seen. No guess, no names.
Return ONLY this JSON object:
{"what":"<one sentence of at most 25 words with a verb>","at":<the second of the picture in which the most important thing happens>,"size":"<wide, medium or close>","camera":"<still, pans, follows, moves or from above>","things":["<up to 6 things in it that somebody would search for>"],"people":["<each person: the bald man with a beard in an orange jacket>"],"wrong":"<blurred, too dark, shaky, something before the lens, or empty>"}`;
export const askTitle = (lines) => `These are the clips somebody filmed in one go, in the order of time, and what happens in each:
${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}
Say what happened there, as a friend would remember it. Only what the lines say.
Return ONLY this JSON object:
{"title":"<at most 7 plain words with a verb: The kite goes up and crashes>","what":"<one or two plain sentences, with what changes from the beginning to the end>","comes_back":["<up to 4 things that could be seen again elsewhere: kite, mug>"]}`;

// ---------- what it answers ----------

const clean = (v, most) => (typeof v === 'string' ? cutAt(v.replace(/[|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim(), most) : ''); const NONE = /^(none|no|empty|nothing|n\/a|null|-|ok|fine|good|clear)?\.?$/i;
const words = (v, most) => [...new Set((Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((x) => clean(x, LONG.word).replace(/[,;]/g, ' ').toLowerCase()).filter((x) => x && !NONE.test(x)))].slice(0, most);
// The line of a clip out of the model's answer, or null where it says nothing.
export function lineFrom(text, { s, times }) {
  let o; try { o = parseVlmJson(text); } catch { return null; } const what = clean(o?.what, LONG.line); if (what.length < 8 || NONE.test(what)) return null;
  const at = Number(o.at); const near = times.length > 1 && Number.isFinite(at) ? times.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a)) : null; const [size, camera] = [clean(o.size, 20), clean(o.camera, 40)].map((x) => x.toLowerCase());
  return { what, at_s: s && near !== null ? near : null, how: [size, s ? camera : ''].filter((x) => x && !NONE.test(x)).join('; ') || null, words: words(o.things, MOST_WORDS), people: (Array.isArray(o.people) ? o.people : []).map((p) => clean(p, LONG.looks)).filter((p) => p.split(' ').length > 3).slice(0, MOST_PEOPLE), wrong: NONE.test(clean(o.wrong, LONG.wrong)) ? null : clean(o.wrong, LONG.wrong) };
}
export function titleFrom(text) {
  let o; try { o = parseVlmJson(text); } catch { return null; } const title = clean(o?.title, LONG.title).replace(/[.]+$/, ''); return title.length < 4 || NONE.test(title) ? null : { title, what: clean(o.what, LONG.what), comes_back: words(o.comes_back, 4) };
}

// ---------- which clips, and writing them down ----------

// What this Mac wrote of a clip by looking at it, or a cloud model, whose words go before its own: neither is looked at again.
const lineOf = (c) => (c.what && ((c.by === 'local' && c.fact) || c.by === 'cloud') ? c : null);
// The next of a film that this Mac has not looked at: { h, clips }, or null. open: whether a clip can be shown; skip: what could not be.
export function nextHere(store, project, reader, { open = () => true, skip = new Set() } = {}) {
  const profiles = projectClipProfiles(store, project, reader); const { happenings } = readHappenings(store, project, reader); const next = [];
  const worth = (c) => (profiles.clips.get(c.asset)?.quality?.aesthetics_mean ?? 0) * 0.8 + (c.photo ? -0.4 : 0) + (c.s !== null && c.s < 1.5 ? -0.5 : 0);
  for (const h of happenings) {
    if (lookedAt(h)) continue; const done = h.clips.filter(lineOf).length; const left = h.clips.filter((c) => !(c.what && (c.fact || c.by === 'cloud')) && !skip.has(c.asset) && open(c.asset)); if (!left.length) continue;
    const strong = [...left].sort((a, b) => worth(b) - worth(a)); const round = FIRST.findIndex((n) => done < n); const at = round < 0 ? FIRST.length : round; next[at] ??= { h, clips: strong.slice(0, round < 0 ? AT_ONCE : FIRST[round] - done) }; if (!at) break;
  }
  return next.find(Boolean) ?? null;
}
// What was seen of some clips of a happening as the form says it, with the words for all of it: the same form an agent sends.
export function formOf(h, code, rows, seen, title) {
  const people = []; for (const { people: l } of seen.values()) for (const p of l) if (!people.some((q) => likeEachOther(q, p) === 'one' || q.toLowerCase() === p.toLowerCase())) people.push(p);
  const cell = (v) => v || '-'; const out = people.map((p, i) => `N${i + 1} = ${p}`); out.push(`A ${h.id}.${code} | ${title.title} | ${cell(title.what)} | - | - | ${cell(title.comes_back.join(', '))}`);
  for (const r of rows) { const l = r.clips.map((c) => seen.get(c.asset)).find(Boolean); out.push(l ? `A${r.n} | ${l.what} | ${l.at_s ?? '-'} | ${cell(l.how)} | ${cell(l.words.join(', '))} | ${cell(l.wrong)}` : `A${r.n} | ?`); }
  return out.join('\n');
}

// Looks at the next clips of a film and writes them down. fileOf: the file of a clip, or null; stills({ file, hold, times }) gives
// { frames: [{ t, path }], cleanup }; ask({ frames, prompt }) the model's words. Gives { happening, clips } or null where nothing is left.
export async function lookNext(store, project, reader, { fileOf, stills, ask, skip = new Set(), stop = () => false }) {
  const items = new Map(); for (const x of groupsOf(store, project).items) { items.set(x.id, x); for (const f of x.files ?? []) items.set(f, x); }
  const next = nextHere(store, project, reader, { skip, open: (a) => !!fileOf(a) }); if (!next) return null; const { h, clips } = next;
  const seen = new Map(); const held = () => JSON.stringify(h.clips.map((c) => holdNow(store, items.get(c.asset), c.asset))); const before = held(); const lines = new Map(h.clips.filter(lineOf).map((c) => [c.asset, c.what])); const at = (c) => h.clips.indexOf(c);
  for (const c of [...clips].sort((a, b) => at(a) - at(b))) {
    if (stop()) break; const hold = holdNow(store, items.get(c.asset), c.asset); if (hold === true) { skip.add(c.asset); continue; } const s = c.s ? Math.round(c.s * 10) / 10 : 0;
    const free = Array.isArray(hold) ? subtractSpanList([[0, c.s ?? 0.1]], hold) : [[0, c.s ?? 0.1]]; const long = free.reduce((n, [a, b]) => n + b - a, 0); if (!long) { skip.add(c.asset); continue; }
    const n = stillsOf(c.s); const times = Array.from({ length: n }, (_, i) => { let x = (long * (i + 0.5)) / n; for (const [a, b] of free) { if (x <= b - a) return Math.round((a + x) * 10) / 10; x -= b - a; } return free.at(-1)[0]; });
    const got = await stills({ file: fileOf(c.asset), hold, times: c.s ? times : [0] });
    try {
      if (!got.frames.length) { skip.add(c.asset); continue; } const shown = got.frames.map((f) => f.t); const before = h.clips.slice(0, at(c)).map((x) => lines.get(x.asset)).filter(Boolean).slice(-2);
      const line = lineFrom(await ask({ frames: got.frames, prompt: askOf({ times: shown, s, before }) }), { s, times: shown }); if (!line) { skip.add(c.asset); continue; } seen.set(c.asset, line); lines.set(c.asset, line.what);
    } finally { await got.cleanup?.(); }
  }
  if (!seen.size) return { happening: h.id, clips: 0 };
  const told = h.clips.map((c) => lines.get(c.asset)).filter(Boolean).slice(0, 40); const title = (told.length > 1 ? titleFrom(await ask({ frames: [], prompt: askTitle(told) })) : null) ?? { title: cutAt(told[0], 60), what: told[0], comes_back: [] };
  // Somebody may have looked, or held a clip back, while the model did: then nothing of what it saw is written, as the title and the
  // lines of later clips may tell of that one too. What is still to be seen is looked at again.
  const sheet = sheetsOf(store, project, reader, { ids: [h.id] })[0]; if (!sheet || lookedAt(sheet.h) || held() !== before) return { happening: h.id, clips: 0 };
  const wrote = writeForm(store, BY_MAC, project, formOf(sheet.h, sheet.code, sheet.rows, seen, title), reader); return { happening: h.id, clips: wrote.wrote.clips };
}
