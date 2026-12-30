// A cut that ends while they still laugh, or before the answer to what was just said; and one that begins inside a laugh, after
// what they laugh at. The words end there, so nothing else says it. It is a thing to look at and no fault: at times it is meant.
//
// Told from what is stored of the clip's own sound: the laughs among its sounds (windows of a second, one every half second),
// the voice by itself (speech.voice, to some hundredths, a laugh is a voice too), and who says what when. Where the voice is known it
// says when a laugh dies down, and else the windows do, which is known to half a second: each finding says how fine (`fine_s`).
//
// Nothing is said where the film goes on with that sound: the same clip in the next shot, its sound laid on under another picture, or
// a made sound that lies over the cut. Nor of a laugh that is weaker than the music in its window, nor of one with no voice near by,
// as from a crowd far off.
import { formatClock } from '../clock.mjs';
import { overlaps, underHold } from '../holds.mjs';
import { round6 } from '../records.mjs';
import { isNear } from '../word-times.mjs';
import { SOUND_EVENT_FLOOR, SOUND_MERGE_GAP_S, SPEECH_GATE } from '../footage/common.mjs';
import { LAUGH } from '../footage/laughs.mjs';
import { rangeEntry } from './context.mjs';
import { soundEdge } from './transitions.mjs';

const MUSIC = /music|\bsinging|choir|song\b|instrument|guitar|piano|drum|orchestra/i;
const AFTER_S = 1.5; // how far after the end is looked
const REPLY_S = 0.7; // an answer to what is no question comes this soon
const ALONE_SURE = 0.6; // a laugh of which the voice is not known has to be this sure
const LEAST_S = 0.3; // of a laugh or an answer that is lost: less is the end of a breath
const WINDOW_S = 0.5; const VOICE_S = 0.05; // how fine a time is
const CAUSE_S = 3; const SLOW_S = 0.5; const SLACK_S = 0.1;
const QUESTION = /[?？؟]["'”’)]*$/;

const nearOf = new WeakMap(); const laughsOf = new WeakMap(); // of a clip that several shots are cut from, once
const near = (voice) => { if (!voice) return []; if (!nearOf.has(voice)) nearOf.set(voice, voice.filter(isNear)); return nearOf.get(voice); };
const heardIn = (voice, a, b) => near(voice).reduce((n, [x, y]) => n + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0);

// The laughs of a clip: [{ from, to, fine_s, windows }].
export function laughsHeard(clip) {
  if (laughsOf.has(clip)) return laughsOf.get(clip); const { windows = [], voice = null, duration = Infinity } = clip; const out = [];
  for (const w of windows) {
    const top = w.top ?? []; const most = (re) => Math.max(0, ...top.filter(([l]) => re.test(l)).map(([, c]) => c)); const sure = most(LAUGH); const d = w.d || 1;
    if (sure < SOUND_EVENT_FLOOR || most(MUSIC) > sure || (voice ? heardIn(voice, w.t, w.t + d) < 0.15 : sure < ALONE_SURE)) continue;
    const last = out.at(-1); if (last && w.t <= last.to + SOUND_MERGE_GAP_S) { last.to = Math.max(last.to, w.t + d); last.windows.push(w); } else out.push({ from: w.t, to: w.t + d, windows: [w] });
  }
  const all = out.map((l) => {
    // Its last window hears it somewhere in its second: the voice says where, but for one that sounds on past it, as of somebody who talks.
    const last = near(voice).filter(([a, b]) => b > l.windows.at(-1).t && a < l.to).at(-1); const told = last && last[1] <= l.to + 0.25;
    return { ...l, to: Math.min(duration, told ? last[1] : l.to), fine_s: told ? VOICE_S : WINDOW_S };
  });
  laughsOf.set(clip, all); return all;
}

// What is lost at the end of a sound that is cut at a second of its clip: { what: 'laugh' | 'answer', from_s, to_s, fine_s } or null.
export function lostAfter(clip, t) {
  if (t >= (clip.duration ?? Infinity) - LEAST_S) return null;
  const laugh = laughsHeard(clip).find((l) => l.to - t >= LEAST_S && l.windows.some((w) => w.t >= t - 0.25 && w.t <= t + AFTER_S - WINDOW_S) && (!clip.voice || heardIn(clip.voice, t, t + AFTER_S) >= 0.15));
  if (laugh) return { what: 'laugh', from_s: Math.max(laugh.from, t), to_s: laugh.to, fine_s: laugh.fine_s };
  const lines = clip.lines ?? []; const said = lines.filter((l) => l.to <= t + SLACK_S && l.to >= t - AFTER_S).sort((a, b) => b.to - a.to)[0]; const next = said && lines.filter((l) => l !== said && l.from >= Math.max(t - SLACK_S, said.to - SLACK_S)).sort((a, b) => a.from - b.from)[0];
  if (!next || next.to - t < LEAST_S || (said.by && said.by === next.by)) return null;
  return next.from - t <= (QUESTION.test(said.text ?? '') ? AFTER_S : said.by && next.by ? REPLY_S : -1) ? { what: 'answer', from_s: next.from, to_s: next.to, fine_s: next.fine_s ?? VOICE_S } : null;
}

// What is lost at its start: { what: 'cause', from_s, to_s, laugh_from_s, fine_s }, the line they laugh at, or null.
export function lostBefore(clip, t) {
  const laugh = laughsHeard(clip).find((l) => l.from <= t - 0.25 && l.to >= t + LEAST_S && l.windows.some((w) => w.t <= t && w.t + (w.d || 1) >= t + 0.5)); if (!laugh || (clip.voice && heardIn(clip.voice, t, t + 0.8) < 0.1)) return null;
  const at = (l) => l.to <= t + SLACK_S && l.to >= laugh.from - AFTER_S && l.to >= t - CAUSE_S && l.from < laugh.from + 0.9;
  const line = (clip.lines ?? []).filter(at).sort((a, b) => b.to - a.to)[0]; if (line) return { what: 'cause', from_s: line.from, to_s: line.to, laugh_from_s: laugh.from, fine_s: line.fine_s ?? VOICE_S };
  // Where what is said is not known, that somebody talked is.
  if (clip.lines?.length) return null; const talk = (clip.windows ?? []).filter((w) => w.speech >= SPEECH_GATE && w.t < laugh.from + 0.5 && w.t >= laugh.from - AFTER_S && w.t >= t - CAUSE_S);
  return talk.length ? { what: 'cause', from_s: talk[0].t, to_s: Math.min(t, talk.at(-1).t + 1), laugh_from_s: laugh.from, fine_s: WINDOW_S } : null;
}

// The sounds of a cut, each { asset, from, to: { source, film, hard } or null where it is not known, ...more }, held against the clips they
// are of. clipOf(asset): what is stored of one, or null. over: [[from, to]] of the film with a sound of which it is not known what is in it.
export function laughsCutIn(sounds, { clipOf, over = [] }) {
  const out = []; const live = sounds.filter((s) => s.from && s.to && s.asset);
  // Whether the film has that second of the clip there, or for the line of a laugh, anywhere before.
  const goesOn = (s, source, film) => live.some((x) => x !== s && x.asset === s.asset && x.from.source <= source + SLACK_S && x.to.source > source + SLACK_S && Math.abs(x.from.film - x.from.source - film + source) <= SLACK_S);
  const came = (s, l) => live.some((x) => x !== s && x.asset === s.asset && x.from.source <= l.to_s - Math.min(0.5, (l.to_s - l.from_s) / 2) && x.to.source >= l.to_s - (l.fine_s >= WINDOW_S ? 1 : SLACK_S) && x.from.film <= s.from.film + SLACK_S);
  const under = (film, by) => over.some(([a, b]) => a <= film - (by < 0 ? 0.2 : 0) + 1e-6 && b >= film + (by > 0 ? 0.2 : 0) - 1e-6 && a < film + 0.01 && b > film - 0.01);
  for (const s of live) {
    const clip = clipOf(s.asset); if (!clip) continue; const open = (a, b) => !(Array.isArray(clip.hold) && overlaps(a, b, clip.hold));
    if (s.to.hard && !goesOn(s, s.to.source, s.to.film) && !under(s.to.film, 1)) { const x = lostAfter(clip, s.to.source); if (x && open(s.to.source, x.to_s)) out.push({ ...said(x), edge: 'out', source_at_s: s.to.source, film_at_s: s.to.film, sound: s }); }
    if (s.from.hard && s.from.source > SLACK_S && !goesOn(s, s.from.source - 2 * SLACK_S, s.from.film - 2 * SLACK_S) && !under(s.from.film, -1)) { const x = lostBefore(clip, s.from.source); if (x && !came(s, x) && open(x.from_s, s.from.source)) out.push({ ...said(x), edge: 'in', source_at_s: s.from.source, film_at_s: s.from.film, sound: s }); }
  }
  return out.sort((a, b) => a.film_at_s - b.film_at_s).map((x) => ({ ...x, source_at_s: round6(x.source_at_s), film_at_s: round6(x.film_at_s) }));
}
const said = (x) => ({ ...x, from_s: Math.round(x.from_s * 100) / 100, to_s: Math.round(x.to_s * 100) / 100, ...(x.laugh_from_s === undefined ? {} : { laugh_from_s: Math.round(x.laugh_from_s * 100) / 100 }) });

// What is stored of the clips, as a reader may have it: clipOf for laughsCutIn. helpers, ctx: those of a check (context.mjs).
export function clipSounds({ ctx, helpers, isOwner, canSeeSpeech }) {
  const kept = new Map();
  return (id) => {
    if (kept.has(id)) return kept.get(id); const can = ctx.canonicalAsset(id) ?? id; const hold = isOwner ? null : ctx.mergedHoldOf(can); let out = null;
    const row = hold === true ? null : helpers.latestAssetObs(can, 'sound.windows')[0]; const a = ctx.assetOf(can);
    if (row || canSeeSpeech) {
      const { voice = null, words = [] } = canSeeSpeech ? helpers.speechInfoOf(can) : {}; const rows = canSeeSpeech && words.length ? helpers.latestAssetObs(can, 'speech.text') : [];
      const by = new Map(); for (const w of words) { const l = by.get(w[3]); if (l) { l.to = Math.max(l.to, w[1]); l.text += ` ${w[2]}`; l.fine_s = l.fine_s && w[4] ? VOICE_S : WINDOW_S; } else by.set(w[3], { from: w[0], to: w[1], text: w[2], fine_s: w[4] ? VOICE_S : WINDOW_S, by: rows[w[3]]?.value?.speaker ?? null }); }
      out = { windows: row ? underHold({ name: 'sound.windows', value: row.value }, hold)?.value?.windows ?? [] : [], voice, lines: [...by.values()].map((l) => ({ ...l, text: l.text.trim() })), duration: Number(a?.duration) || Infinity, hold };
    }
    kept.set(id, out); return out;
  };
}

// Of a version (plain-findings.mjs). laid: the sounds its list plays without a picture, and those in its made sounds (timeline-expand.mjs
// seenIn heard); made: its made pieces.
export function checkLaughsCut({ mediaActive, allAudio = [], laid = [], made = [], isOwner, canSeeSpeech, helpers, ctx, sceneNameOf }) {
  const idOf = (it) => it.audioAsset ?? it.asset; const n = (q) => q?.toNumber() ?? null;
  const shots = mediaActive.filter((it) => (isOwner || !it.held) && !it.soundSaid?.off && idOf(it)).map((it) => { const edge = (k, fade) => { const e = soundEdge(it, k, { mediaActive, helpers }); return e && { ...e, hard: e.hard || (it.soundSaid?.[fade] > 0 && it.soundSaid[fade] < SLOW_S) }; }; return { asset: ctx.canonicalAsset(idOf(it)) ?? idOf(it), from: edge('in', 'fadeIn'), to: edge('out', 'fadeOut'), it }; });
  const apart = [...laid, ...allAudio.filter((t) => !helpers.isMusicTrack(t))].filter((t) => t.asset && t.sourceIn && t.sourceOut && (isOwner || !t.held)).map((t) => ({ asset: ctx.canonicalAsset(t.asset) ?? t.asset, from: { source: n(t.sourceIn), film: n(t.at), hard: false }, to: { source: n(t.sourceOut), film: n(t.end), hard: false } }));
  return laughsCutIn([...shots, ...apart], { clipOf: clipSounds({ ctx, helpers, isOwner, canSeeSpeech }), over: made.filter((p) => p.kind === 'sound' && !p.known).map((p) => [n(p.at), n(p.end)]) })
    .filter((x) => x.sound.it).map(({ sound, ...x }) => ({ asset: sound.asset, ...x, clip: rangeEntry(sound.it, sceneNameOf) }));
}

const s1 = (x) => `${Math.round(x * 10) / 10}`;
// One of them in words. shot: how the shot is named.
export function laughCutSays(x, shot) {
  const fine = x.fine_s >= WINDOW_S ? ', to about half a second' : '';
  if (x.what === 'laugh') return `${shot} ends while they still laugh: it dies down at ${s1(x.to_s)} s of the clip, ${s1(x.to_s - x.source_at_s)} s later${fine}`;
  if (x.what === 'answer') return `${shot} ends before the answer: it is said by ${s1(x.to_s)} s of the clip, ${s1(x.to_s - x.source_at_s)} s later${fine}`;
  return `${shot} begins inside a laugh: what they laugh at begins at ${s1(x.from_s)} s of the clip, ${s1(x.source_at_s - x.from_s)} s before${fine}`;
}
const MOST_TOLD = 6;
// Those of a film made from lists (cut0 kit) in a line for the agent that made it, or null.
export function laughsCutLine(found) {
  if (!found.length) return null; const more = found.length - MOST_TOLD;
  return `To look at, and no fault where it is meant: ${found.slice(0, MOST_TOLD).map((x) => laughCutSays(x, `${x.part}, ${formatClock(x.film_at_s)}, ${x.clip}`)).join('; ')}${more > 0 ? `; and ${more} more` : ''}.`;
}
