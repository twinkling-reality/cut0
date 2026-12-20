// Lines that end in a laugh: where somebody says something and a laugh comes on it, for an agent that looks
// for what was funny in a few hundred clips it has never seen. Made from what was measured: the laughs
// among the sounds, and the times at which something was said. The places and the seconds are for every
// reader; the words only for one who may have what is said.
import { heardHeld, mutedBy, overlaps } from '../holds.mjs';
import { newestRuns } from '../newest.mjs';
import { OWNER_READER, SOUND_EVENT_FLOOR, SOUND_MERGE_GAP_S, SPEECH_GATE, canSeeSpeech, mergeSpans, n, round2, safeJson } from './common.mjs';

const LAUGH = /laugh|giggl|chuckl|snicker|cackle/i;
// Sounds are heard in windows of a second, one every half second, so a laugh is known to about half a
// second: one that starts in the window a line ends in comes on that line.
const IN_WINDOW_S = 0.9;
const AFTER_S = 1.5;
const RIGHT_AFTER_S = 0.7;
// A pause between two words that ends a line, as the end of a sentence does.
const PAUSE_S = 0.7;
const TALK_OVER_S = 0.3;
// Under this a line is a word or two, and stands after the longer ones that are as clean.
const SHORT_S = 0.8;

// What a voice makes: none of these speaks against a line.
const VOICE = /speech|talk|babble|chatter|whisper|shout|yell|scream|sing|hum|choir|rap|crowd|cheer|cry|sob|sigh|gasp|cough|laugh|giggl|chuckl|snicker|cackle/i;

// What a clip's profile keeps of its sound for this: every window, with how sure a voice was heard speaking
// in it, a laugh, and what else. The pieces in a held part are gone by then. Null where there is no laugh.
export function laughWindows(windows) {
  const out = [];
  const surest = (top, which) => top.filter(which).sort((a, b) => b[1] - a[1])[0] ?? null;
  for (const w of Array.isArray(windows) ? windows : []) {
    if (!Number.isFinite(Number(w.t))) continue;
    const top = Array.isArray(w.top) ? w.top : [];
    const laugh = surest(top, ([label, conf]) => LAUGH.test(label) && conf >= SOUND_EVENT_FLOOR);
    const other = surest(top, ([label]) => !VOICE.test(label));
    out.push({ t: Number(w.t), d: Number(w.d) > 0 ? Number(w.d) : 1, speech: Number(w.speech) || 0, ...(laugh ? { sure: laugh[1] } : {}), ...(other ? { other } : {}) });
  }
  return out.some((w) => w.sure) ? out.sort((a, b) => a.t - b.t) : null;
}
function laughsOf(windows) {
  const out = [];
  for (const w of windows) {
    if (!w.sure) continue;
    const last = out.at(-1);
    if (last && w.t <= last.to + SOUND_MERGE_GAP_S) { last.to = Math.max(last.to, w.t + w.d); last.windows.push(w); } else out.push({ from: w.t, to: w.t + w.d, windows: [w] });
  }
  return out;
}

// A laugh that was written down as if it were a word.
const WRITTEN = /^a?(?:ha|he|hee|hi|ho){2,}h?$|^(?:ja){3,}$|^а?(?:ха|хе|хи){2,}$|^哈{2,}$|^ㅋ{2,}$/;
const bare = (w) => String(w ?? '').toLowerCase().replace(/[^\p{L}]/gu, '');

// What is said in a clip, word by word in its order, from the newest time it was written down.
function wordsSaid(rows) {
  const out = [];
  for (const r of rows) {
    const v = safeJson(r.value) ?? {};
    const by = /^speaker-\d+$/i.test(v.speaker ?? '') ? v.speaker : null;
    const words = (Array.isArray(v.words) ? v.words : []).filter((w) => Number.isFinite(w?.[0]) && Number.isFinite(w?.[1]) && w[1] >= w[0]);
    if (words.length) words.forEach(([a, b, w], i) => out.push({ from: a, to: b, text: String(w ?? ''), by, starts: i === 0 }));
    else out.push({ from: Number(r.in_s), to: Number(r.out_s), text: String(v.text ?? ''), by, starts: true });
  }
  out.sort((a, b) => a.from - b.from || a.to - b.to);
  out.forEach((w, i) => { const x = bare(w.text); w.laugh = WRITTEN.test(x) || (/^(?:ha|he)$/.test(x) && [out[i - 1], out[i + 1]].some((n) => n && bare(n.text) === x && n.by === w.by)); });
  return out;
}
// The lines in it: up to a pause, the end of a sentence or another voice.
function linesOf(words) {
  const out = [];
  for (const w of words) {
    if (w.laugh) continue;
    const line = out.at(-1);
    const last = line?.words.at(-1);
    if (last && !w.starts && line.by === w.by && w.from - last.to < PAUSE_S && !/[.!?…。！？]["'”’)]*$/.test(last.text)) { line.words.push(w); line.to = Math.max(line.to, w.to); } else out.push({ from: w.from, to: w.to, by: w.by, words: [w] });
  }
  return out;
}

const covered = (spans, a, b) => mergeSpans(spans.map((x) => [Math.max(a, x.from), Math.min(b, x.to)])).reduce((n, [x, y]) => n + y - x, 0);

// The line a laugh comes on, or null: the last that ended before it or in its first moment, or the one
// that was still being said when it began and that it outlasts.
function lineBefore(lines, laugh) {
  const ended = lines.filter((l) => l.to <= laugh.from + IN_WINDOW_S && l.to >= laugh.from - AFTER_S).sort((a, b) => b.to - a.to)[0];
  return ended ?? lines.filter((l) => l.from < laugh.from + IN_WINDOW_S && l.to > laugh.from && l.to <= laugh.to - 0.5).sort((a, b) => b.to - a.to)[0] ?? null;
}

// What was written down as a line may be nothing anybody said: wind and water are taken for words at times.
// The sound under it tells, in the windows before the laugh where there are any: over a whole line a voice is
// heard as speech at 0.9 in the middle, and at 0.66 when the wind is three times as loud as it, where wind alone
// comes to 0.02 at most (12 lines and 24 winds made up for this). One window alone may be mistaken, and is
// enough for a line to be written down, so the middle of them all counts. Null where speech is heard.
function nothingSaid(line, laugh, windows) {
  const over = windows.filter((w) => Math.min(w.t + w.d, line.to) - Math.max(w.t, line.from) >= Math.min(0.5, (line.to - line.from) / 2));
  const before = over.filter((w) => w.t + w.d <= laugh.from + 0.5);
  const on = before.length ? before : over;
  if (!on.length || on.reduce((x, w) => x + w.speech, 0) / on.length >= SPEECH_GATE) return null;
  const [label, sure] = on.map((w) => w.other).filter(Boolean).sort((a, b) => b[1] - a[1])[0] ?? [];
  return `${on.some((w) => w.speech >= SPEECH_GATE) ? 'speech is hardly heard' : 'no speech is heard'} where the line is${sure >= SOUND_EVENT_FLOOR ? `, ${String(label).replace(/_/g, ' ')} is` : ''}`;
}

// Who laughs, where that can be told at all: by a laugh that was written down with a voice of its own, or
// because the one who spoke goes on speaking through it. Voices are told apart by their sound alone.
function whoLaughs(line, laugh, words) {
  const written = words.filter((w) => w.laugh && w.by && w.to > laugh.from - 0.5 && w.from < laugh.to + 0.5);
  if (line.by && written.length) {
    const same = written.some((w) => w.by === line.by);
    const others = written.some((w) => w.by !== line.by);
    return { who: same && others ? 'the speaker and others' : same ? 'the speaker' : 'others', who_by: 'the voice the laugh was written down with' };
  }
  const from = Math.max(laugh.from, line.to);
  const on = words.filter((w) => !w.laugh && w.by && w.by === line.by && !line.words.includes(w));
  if (line.by && laugh.to - from >= 1 && covered(on, from, laugh.to) >= (laugh.to - from) * 0.6) return { who: 'others', who_by: 'the speaker talks on through it' };
  return { who: 'not known' };
}

// Each laugh of one clip that comes on a line, and how many come on none.
function ofClip(c, windows, words, { text }) {
  const lines = linesOf(words);
  const length = Number(c.asset.duration) || Infinity;
  const out = [];
  let alone = 0;
  for (const laugh of laughsOf(windows)) {
    const line = lineBefore(lines, laugh);
    if (!line) { alone += 1; continue; }
    const from = Math.max(laugh.from, Math.min(line.to, laugh.to));
    const gap = Math.max(0, laugh.from - line.to);
    const others = words.filter((w) => !w.laugh && !line.words.includes(w));
    const over = covered(others, from, laugh.to);
    const unwritten = laugh.windows.filter((w) => w.t >= line.to && w.speech >= SPEECH_GATE).length;
    const doubt = nothingSaid(line, laugh, windows);
    const because = [
      ...(doubt ? [doubt] : []),
      ...(line.from < 0.15 ? ['the line may start before the clip does'] : []),
      ...(covered(others, line.from, Math.min(line.to, laugh.from)) >= TALK_OVER_S ? ['somebody talks over the line'] : []),
      ...(gap > RIGHT_AFTER_S ? ['the laugh comes late'] : line.to > laugh.from + IN_WINDOW_S ? ['the laugh starts in the line'] : []),
      ...(over >= TALK_OVER_S ? ['talk over the laugh'] : unwritten ? ['talk is heard in the laugh, though none is written down'] : []),
      ...(laugh.to >= length - 0.05 && length - from < 1 ? ['the clip ends in the laugh'] : []),
    ];
    out.push({
      asset: c.asset.id, from_s: round2(line.from), to_s: round2(Math.min(laugh.to, length)),
      line: { from_s: round2(line.from), to_s: round2(line.to), ...(line.by ? { speaker: line.by } : {}) },
      laugh: { from_s: round2(from), to_s: round2(Math.min(laugh.to, length)), sure: round2(Math.max(...laugh.windows.map((w) => w.sure))) },
      gap_s: round2(gap), clean: !because.length, ...(doubt ? { doubtful: true } : {}), ...(because.length ? { not_clean: because } : {}), ...whoLaughs(line, laugh, words),
      ...(text ? { said: lastOf(line.words.map((w) => w.text).join(' ')) } : {}),
    });
  }
  return { out, alone };
}
// The end of a long line: that is what is laughed at.
const MOST = 150;
function lastOf(text) {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length <= MOST ? s : `...${s.slice(s.indexOf(' ', s.length - MOST + 3))}`;
}

// The times something was said in a clip, as this reader may have them: none of a held part, and none of a
// transcript that was made with a held part in it, for which there is null.
function rowsFor(store, project, isOwner) {
  const newest = newestRuns(store.db);
  const rows = store.db.prepare("SELECT run, in_s, out_s, value FROM observations WHERE project = ? AND asset = ? AND name = 'speech.text' AND run = ? AND in_s IS NOT NULL AND out_s IS NOT NULL ORDER BY in_s");
  const muted = mutedBy(store);
  return (asset) => {
    const run = newest(project, asset, 'speech.text');
    if (!run) return [];
    const hold = store.heldOf(asset);
    if (hold === true || (!isOwner && heardHeld(hold, muted(run)))) return null;
    return rows.all(project, asset, run).filter((r) => !Array.isArray(hold) || !overlaps(r.in_s, r.out_s, hold));
  };
}

const memo = new WeakMap();
// Every line of a film that ends in a laugh, the cleanest first: { lines, clips }, clips being what there is
// to say of each clip that has a laugh. prof: the film's profiles as this reader has them.
export function laughsOfFilm(store, project, prof, reader = OWNER_READER) {
  const kept = memo.get(prof);
  if (kept) return kept;
  const rows = rowsFor(store, project, !!reader.owner);
  const text = canSeeSpeech(reader, project, 'P');
  const lines = [];
  const clips = new Map();
  for (const [id, windows] of prof.laughs) {
    const c = prof.clips.get(id);
    if (!c) continue;
    const said = rows(id);
    const found = said ? ofClip(c, windows, wordsSaid(said), { text }) : { out: [], alone: 0 };
    for (const l of found.out) lines.push({ ...l, ...(c.day ? { day: c.day } : {}), ...(c.device ? { camera: c.device } : {}) });
    clips.set(id, { alone: found.alone, written: !!c.analyzers.speech });
  }
  const wrong = (l) => l.not_clean?.length ?? 0;
  const short = (l) => Number(l.line.to_s - l.line.from_s < SHORT_S);
  // A line that may be none stands after all that are.
  lines.sort((a, b) => Number(!!a.doubtful) - Number(!!b.doubtful) || wrong(a) - wrong(b) || short(a) - short(b) || b.laugh.sure - a.laugh.sure || a.gap_s - b.gap_s || a.asset.localeCompare(b.asset) || a.from_s - b.from_s);
  const out = { lines, clips, text };
  memo.set(prof, out);
  return out;
}

export const LAUGHS_TAKE = Object.freeze(['asset', 'device', 'day', 'from', 'to', 'in_film', 'folder', 'since', 'version', 'sort', 'limit']);
export const WORDS_LEFT_OUT = 'The words are left out, the places and the seconds stand: the owner has not shared what is said with agents. The switch is in cut0, Settings, "Read what is said in the footage" (share.speech).';

// The answer to view=laughs. fits: among.mjs's test of a clip.
export function laughsView(store, project, prof, reader, { fits, some, has, against }, { limit, sort } = {}) {
  const { lines, clips, text } = laughsOfFilm(store, project, prof, reader);
  const all = lines.filter((l) => fits(prof.clips.get(l.asset)));
  if (sort === 'time') all.sort((a, b) => String(prof.clips.get(a.asset).taken_time ?? '9').localeCompare(String(prof.clips.get(b.asset).taken_time ?? '9')) || a.asset.localeCompare(b.asset) || a.from_s - b.from_s);
  const asked = [...prof.clips.values()].filter((c) => fits(c) && ['video', 'audio'].includes(c.asset.type));
  const heard = asked.filter((c) => c.analyzers.sound).length;
  const among = [...clips].filter(([id]) => fits(prof.clips.get(id))).map(([, c]) => c);
  const alone = among.filter((c) => c.written).reduce((x, c) => x + c.alone, 0);
  const unwritten = among.filter((c) => !c.written).length;
  const looked = [
    heard ? `Listened to ${n(heard, 'clip')}; a laugh was heard in ${among.length || 'none'}.` : 'No clip was listened to.',
    asked.length - heard ? `${n(asked.length - heard, 'clip')} ${asked.length - heard === 1 ? 'is' : 'are'} not listened to yet.` : null,
    alone ? `${n(alone, 'more laugh')} ${alone === 1 ? 'follows' : 'follow'} no line: sound=laughter finds ${alone === 1 ? 'it' : 'them'}.` : null,
    unwritten ? `In ${n(unwritten, 'clip')} with a laugh what is said is not written down yet.` : null,
  ].filter(Boolean).join(' ');
  const clean = all.filter((l) => l.clean).length;
  const doubtful = all.filter((l) => l.doubtful).length;
  // What the film plays changes while the lines stay as they are.
  const given = all.slice(0, limit).map((l) => ({ ...l, in_film: has(prof.clips.get(l.asset)) }));
  return {
    project, view: 'laughs', sort: sort === 'time' ? 'time' : 'clean', total: all.length, clean, ...(doubtful ? { doubtful } : {}), count: given.length, looked, in_film_means: against.means, ...(text ? {} : { words: WORDS_LEFT_OUT }),
    laughs: given,
    line: `${given.length} of ${n(all.length, 'line')} that ${all.length === 1 ? 'ends' : 'end'} in a laugh${some ? ' in the clips asked for' : ''}, ${clean} of them clean: the line whole, the laugh right after it, no talk over it.${doubtful ? ` ${doubtful} ${doubtful === 1 ? 'is' : 'are'} doubtful: hardly any speech is heard where ${doubtful === 1 ? 'it was' : 'they were'} written down, so it may be wind or water; ${doubtful === 1 ? 'it stands' : 'they stand'} last.` : ''} sure is how sure the sound was a laugh, of 1. Laughs are heard a second at a time, so their seconds are good to about half a second. Held against ${against.said}.`,
  };
}
