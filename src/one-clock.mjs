// A stretch of a clip on one clock: a row for each second or part of one, and in it all that is known of that instant, each word
// with its own time, who says it, what is heard, how much moves, how many people are counted, what the camera does, what
// somebody saw and wrote. A joke is often only there where two of these fall on the same instant: "two" is said and eight people
// jump. Nothing here says that it is one.
//
//   read("cut0://range/<clip>/<in>-<out>?view=clock[&step=0.5]")
//
// Every field of a row is told once under `from`: which record it is of, how close its times are, and what a number is held against.
// A field that is not in a row was not measured there, or nothing was: `not_known` says which were never measured.
import { clipFrom, measuredOf } from './clip-seconds.mjs';
import { bodiesOf } from './clip-events.mjs';
import { STEP, bin } from './clip-tracks.mjs';
import { facesOfProject } from './faces.mjs';
import { canSeeSpeech, plainLabels, round2 } from './footage/common.mjs';
import { projectClipProfiles } from './footage/profile-cache.mjs';
import { seenByClip, seenTold } from './happenings.mjs';
import { saidBy } from './happenings/store.mjs';
import { newestRuns } from './newest.mjs';
import { Refusal } from './refusal.mjs';
import { speakersOf } from './speech-faces.mjs';
import { SPEECH_WITHHELD } from './speech-switch.mjs';
import { createProjectContext } from './timeline-expand.mjs';

export const STEPS = [0.2, 0.5, 1, 2]; const MOST_ROWS = 60; const SHORT_S = 12;
const num = (x) => typeof x === 'number' && Number.isFinite(x);
const HEARD = 0.3; const NOT_HEARD = /^(?:silence|speech)$/i;
// Told by the row it is in or by the words themselves.
const NOT_TOLD = new Set(['speech begins', 'speech ends', 'before a laugh']);

export function parseClock(query) {
  const step = query.get('step'); if (step === null) return { step: null };
  if (!STEPS.includes(Number(step))) throw new Refusal({ field: 'step', fix: `step is how long a row is, in seconds: ${STEPS.join(', ')}. Without it a stretch of up to ${SHORT_S} s has rows of 0.5 s, a longer one of 1 s.` });
  return { step: Number(step) };
}

// One word as it is stored: two[3.48-3.71].
const wordOf = ([a, b, w]) => `${String(w).trim()}[${round2(a)}-${round2(b)}]`;
const tenth = (x) => Math.round(x * 10) / 10;
const span = (a, b) => `${round2(a)}-${round2(b)}`;

// What the camera does for most of a row.
function cameraAt(profile, a, b) {
  let best = null; let most = 0;
  for (const f of profile?.facts ?? []) { if (f.kind !== 'camera_motion') continue; const s = Math.min(b, f.to_s) - Math.max(a, f.from_s); if (s > most) { most = s; best = f.label; } }
  return best;
}

// asset: the clip, a video. words: the owner's words of this stretch as this reader may have them.
export function tellClock(store, project, asset, [lo, hi], { step = null } = {}, reader, { words = [], address } = {}) {
  const id = asset.id; const hold = createProjectContext(store, project, reader).mergedHoldOf(id);
  if (asset.type !== 'video') throw new Refusal({ field: 'view', fix: `${id} is ${asset.type === 'image' ? 'a photo' : 'sound alone'}: view=clock lays the seconds of a video beside each other. Read the range without it.` });
  if (hold === true) throw new Refusal({ field: 'uri', fix: `${id} is held back by the owner: nothing of it is told.` }, 403);
  const long = step ?? (hi - lo <= SHORT_S ? 0.5 : 1); const end = Math.min(hi, lo + long * MOST_ROWS);
  const written = seenByClip(store, project, reader).get(id) ?? null; const m = measuredOf(store, project, id, { reader, hold, written });
  const clip = clipFrom(m); const tr = clip.tracks; const { measured } = m; const profile = projectClipProfiles(store, project, reader).clips.get(id) ?? null;
  const mayRead = canSeeSpeech(reader, project, 'P');
  const rows = []; for (let k = 0; round2(lo + k * long) < end - 1e-6; k += 1) rows.push({ a: lo + k * long, b: Math.min(end, lo + (k + 1) * long), said: [], happens: [], saw: [] });
  const rowAt = (t) => rows[Math.floor((t - lo) / long + 1e-6)]; const inside = (t) => t >= lo - 1e-6 && t < end - 1e-6;

  // ---------- words ----------
  let [timed, untimed, last] = [0, 0, null];
  const put = (t, by, text) => { const row = rowAt(t); if (!row) return; const who = by && (row.said.length === 0 || last !== by) ? `${by}: ` : ''; row.said.push(who + text); last = by; };
  for (const s of m.said) {
    const own = (Array.isArray(s.words) ? s.words : []).filter((w) => num(w?.[0]) && num(w?.[1]) && String(w[2] ?? '').trim());
    if (!(s.in_s < end && s.out_s > lo)) continue;
    if (!mayRead) { const t = Math.max(lo, s.in_s); if (inside(t)) rowAt(t).voice = [...(rowAt(t).voice ?? []), span(s.in_s, s.out_s)]; continue; }
    if (own.length) for (const w of own) { if (inside(Math.max(w[0], Math.min(lo, w[1] - 0.01)))) { put(Math.max(lo, w[0]), s.speaker, wordOf(w)); timed += 1; } }
    else if (s.text) { put(Math.max(lo, s.in_s), s.speaker, `"${String(s.text).trim()}"[${span(s.in_s, s.out_s)}, the whole line]`); untimed += 1; }
  }

  // ---------- what is measured ----------
  const usual = (() => { const l = Float32Array.from(tr.change).filter(num).sort(); return l.length ? l[l.length >> 1] : null; })();
  for (const row of rows) {
    const [ka, kb] = [Math.max(0, bin(row.a)), Math.min(tr.n, Math.max(bin(row.a) + 1, Math.ceil(row.b / STEP - 1e-6)))];
    const most = (list) => { let best = null; for (let k = ka; k < kb; k += 1) if (num(list?.[k]) && (!best || list[k] > best.v)) best = { v: list[k], k }; return best; };
    const change = most(tr.change); if (change) row.moves = `${round2(change.v)} at ${round2((change.k + 0.5) * STEP)}${usual > 0 ? `, ${tenth(change.v / usual)} x usual` : ''}`;
    if (tr.fine) { const own = most(tr.own); if (own) row.by_itself = `${round2(own.v)} at ${round2((own.k + 0.5) * STEP)}`; }
    const loud = most(tr.loud); if (loud) row.loud = tenth(loud.v);
    const looks = tr.people.filter((p) => p.t >= row.a - 1e-6 && p.t < row.b - 1e-6);
    if (looks.length) {
      const many = looks.map((p) => (tr.fine ? bodiesOf(p).length : p.many)); const [least, top] = [Math.min(...many), Math.max(...many)]; const faces = Math.max(...looks.map((p) => p.f.length));
      row.people = least === top ? top : `${least} to ${top}`; if (faces) row.faces = faces;
    }
    const heard = new Map();
    for (const w of tr.sounds) { const mid = w.t + (w.d || 1) / 2; if (mid < row.a - 1e-6 || mid >= row.b - 1e-6) continue; for (const [label, sure] of w.top ?? []) if (sure >= HEARD && !NOT_HEARD.test(label)) heard.set(label, Math.max(heard.get(label) ?? 0, sure)); }
    if (heard.size) row.heard = [...heard].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([label, sure]) => `${plainLabels([label])[0]} ${round2(sure)}`).join(', ');
    const camera = cameraAt(profile, row.a, row.b); if (camera) row.camera = camera;
    const known = [...new Set((profile?.facts ?? []).filter((f) => f.kind === 'face_appearance' && f.from_s < row.b && f.to_s > row.a).map((f) => `${f.raw?.name ?? f.raw?.person ?? f.label}${f.raw?.likely ? ' (likely)' : ''}`))]; if (known.length) row.who = known.slice(0, 6).join(', ');
  }
  for (const e of clip.events) if (!NOT_TOLD.has(e.kind) && inside(e.at_s)) rowAt(e.at_s).happens.push(`${e.at_s} ${e.what} (sure ${e.sure})`);

  // ---------- what somebody saw and wrote ----------
  const saw = (t, text) => { if (inside(t)) rowAt(t).saw.push(text); };
  for (const x of clip.named) { const [a, b] = [x.at_s ?? x.from_s, x.at_s ?? x.to_s]; if (b >= lo && a < end) saw(Math.max(lo, a), `${x.at_s === undefined ? span(a, b) : round2(a)} "${x.text}" (${saidBy(x)})`); }
  for (const w of words) { const [a, b] = [w.about?.in_s, w.about?.out_s]; if (num(a) && typeof w.text === 'string' && b >= lo && a < end) saw(Math.max(lo, a), `${span(a, b)} "${w.text}" (the owner's words)`); }

  // ---------- who says it, by the pictures ----------
  const says = mayRead && m.said.some((s) => s.speaker) && store.settingOf(project, 'vision.faces') === true ? speakersOf(store, project, facesOfProject(store, project, { reader }).clusters ?? []).get(id) ?? [] : [];
  const faceOf = Object.fromEntries(says.filter((t) => t.person_key && t.in_s < end && t.out_s > lo).map((t) => [t.speaker, t.person_key]));

  const newest = newestRuns(store.db); const run = (name) => newest(project, id, name); const of = (name, how) => `${name} (${run(name)}): ${how}`;
  const spoken = run('speech.text'); const bySound = spoken && m.said.length ? store.db.prepare("SELECT json_extract(value, '$.times') AS t FROM observations WHERE project = ? AND asset = ? AND name = 'speech.text' AND run = ? LIMIT 1").get(project, id, spoken)?.t === 'sound' : false;
  const given = (k) => rows.some((r) => (Array.isArray(r[k]) ? r[k].length : r[k] !== undefined));
  const from = {
    ...(given('said') ? { said: of('speech.text', `${timed ? `word[begins-ends], ${bySound ? 'the times set by the sound itself, right to a few hundredths' : 'the times of the recogniser, a tenth or two off, and the first word of a line may take in the silence before it'}` : 'whole lines'}${timed && untimed ? '; ' : ''}${untimed && timed ? 'a line in quotes has no times for its words' : untimed ? ': their words have no times of their own' : ''}. speaker-1 and so on are voices told apart by sound alone`) } : {}),
    ...(given('voice') ? { voice: of('speech.text', 'when somebody speaks, begins-ends') } : {}),
    ...(given('heard') ? { heard: of('sound.windows', 'windows of a second, one every half: to about half a second, with how sure') } : {}),
    ...(given('loud') ? { loud: of('loudness.momentary', 'LUFS, the loudest in the row') } : {}),
    ...(given('moves') ? { moves: of('motion.ydif', 'the most the picture changes, by the camera or by what is in it, and when, to a tenth of a second. usual is the middle of the clip') } : {}),
    ...(given('by_itself') ? { by_itself: of('clip.follow', 'the most that moves without the camera, and when, to a tenth of a second') } : {}),
    ...(given('people') ? { people: tr.fine ? of('clip.follow', 'counted five times a second, the least and the most in the row') : of('vision.frames', 'counted once a second: a row without it has no look') } : {}),
    ...(given('camera') ? { camera: of('vision.frames', 'once a second') } : {}),
    ...(given('who') ? { who: of('vision.faces', 'whose face is seen, as the faces were grouped') } : {}),
    ...(given('happens') ? { happens: `worked out from the above, ${tr.fine ? 'to about 0.2 s' : 'to about half a second, movement closer'}. sure is of that it is so, not of what it means` } : {}),
    ...(given('saw') ? { saw: 'what was written of these seconds, and by whom' } : {}),
  };
  const not_known = [
    ...(m.said.length ? [] : [spoken ? 'what is said: some of this clip is held back, and what was heard with it is left out' : profile?.analyzers.speech ? 'no words were understood in this clip' : run('sound.speech') && profile?.sound?.speech_s === 0 ? 'nobody is heard speaking in this clip' : 'what is said: it was not read yet, which is not that nothing is said']),
    ...(measured.change ? [] : ['how much moves']), ...(measured.frames || measured.follow ? [] : ['people and camera']), ...(measured.sound ? [] : ['sounds']),
    ...(tr.fine ? [] : [`people closer than once a second: ingest {"project": "${project}", "layer": "follow", "assets": ["${id}"]}`]),
  ];
  const shut = clip.closed.filter(([a, b]) => a < end && b > lo);
  const told = seenTold(store, project, reader)(id);
  return {
    asset: id, from_s: round2(lo), to_s: round2(end), row_s: long, ...(told.seen ? { clip_shows: told.seen } : {}), ...(told.person_says ? { person_says: told.person_says } : {}), ...(told.looked_at === false ? { looked_at: false } : {}),
    ...(mayRead ? {} : { words: SPEECH_WITHHELD }), ...(Object.keys(faceOf).length ? { speaker_is: faceOf } : {}),
    rows: rows.map(({ a, b: _b, said, happens, saw: seen, ...r }) => ({ s: round2(a), ...(said.length ? { said: said.join(' ') } : {}), ...r, ...(happens.length ? { happens } : {}), ...(seen.length ? { saw: seen } : {}) })),
    from, ...(shut.length ? { held_back: shut.map(([a, b]) => [round2(a), round2(b)]) } : {}), ...(not_known.length ? { not_known } : {}),
    ...(end < hi - 1e-6 ? { goes_on: address(end, hi) } : {}),
    line: 'One row an instant. What falls together here is only that: look at the pictures of these seconds before you say what happens in them.',
  };
}
