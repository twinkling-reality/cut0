// A film that `cut0 kit lay` goes on from: some of its lines are said again, and all that was not named stays as it is, frame
// for frame, in the pictures and in the sound, also what somebody changed in the list by hand. A shot that is replaced keeps
// its place and its length where nothing else was said. Where the film gets longer or shorter, it does so by whole beats, and
// what had to land on a place of the song still does: the song comes in that much later or earlier.
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { markAt, marksOf } from '../loudness-marks.mjs';
import { filmAt } from './lay-plan.mjs';
import { levelOf, lineOfRow, lookOf } from './lay-rows.mjs';
import { listText, markOf, othersIn, sameList } from './lay-lists.mjs';
import { readStory, tellLine, tellSong } from './lay-read.mjs';
import { BESIDE_S, clashes, itemOf, layStretch, sayOn, songMarks, keptOut } from './lay-shots.mjs';
import { SONG_SAID, layNew, refuse, rowsOf, soundsSaid } from './lay.mjs';
import { marksAlong, setAnew, underSet } from './lay-set.mjs';
import { sameRows } from './versions.mjs';
import { SPEECH_ASK } from '../speech-switch.mjs';

const OF_TIME = ['from_s', 'to_s', 'has_s', 'words', 'land', 'long', 'early_s', 'late_s', 'speed']; const OF_LOOK = ['framing', 'scale', 'keep', 'crop'];
const LEAST_S = 2; // so much is played of the first piece of a joined song, at least, or nothing of it
const plain = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().toLowerCase(); const has = (o, ks) => ks.some((k) => o[k] !== undefined);
const onlyPart = (a, b) => plain(a).replace(/[^\p{L}\p{N}]+/gu, '') === plain(b).replace(/[^\p{L}\p{N}]+/gu, '');

// ---------- what is there ----------

// The lists as shots in the order of the film, in frames of the film: { shots, voices, music, frames, heads }.
export function filmOf(lists, know) {
  const shots = []; const voices = []; const music = []; const heads = []; const loose = []; let begins = 0;
  const clipOf = (row) => (know.clip(row.media).clip ?? know.clip(row.file).clip ?? { name: row.file ?? row.media ?? row.row, clip: true, heard: false, frames: [], limits: [], marks: null, words: [], lines: [], seconds: Infinity });
  for (const p of lists.parts) {
    const { rows, said } = p.list;
    const ends = Math.max(0, ...rows.map((r) => r.rec_out ?? 0));
    let at = 0;
    heads.push(...p.list.heads.map((h) => ({ ...h, part: p.name })));
    const pics = rows.filter((r) => ['pic', 'gap', 'title'].includes(r.kind) && r.rec_out > r.rec_in).sort((a, b) => a.rec_in - b.rec_in); const of = [];
    for (const row of pics) {
      const s = said.get(row.row) ?? null; const kept = s && s.mark === markOf(row); const read = s ? readStory(s.text, know.names).lines[0] ?? null : null;
      // A hole in the list is black, and stays with the shot after it.
      const shot = { row, id: row.row, part: p.name, from: begins + row.rec_in, to: begins + row.rec_out, hole: Math.max(0, row.rec_in - at), clip: row.kind === 'pic' ? clipOf(row) : null, said: s?.text ?? null, by_hand: !kept, line: read, src_in: row.src_in ?? 0, src_out: row.src_out ?? 0, fps: lists.fps, voices: [] };
      if (row.level_db !== 'mute' && row.kind === 'pic' && shot.clip.heard && !(row.level_db <= -90)) shot.level = levelOf(shot.clip, shot.src_in, shot.src_out, row.level_db ?? 0);
      of.push(shot); at = Math.max(at, row.rec_out);
    }
    shots.push(...of);
    for (const row of rows.filter((r) => r.kind === 'snd' && r.rec_out > r.rec_in)) {
      const s = said.get(row.row) ?? null;
      const ours = !!s && s.mark === markOf(row);
      const base = { row, id: row.row, part: p.name, from: begins + row.rec_in, to: begins + row.rec_out, said_text: s?.text ?? null, ours };
      if (row.role === 'music') { music.push({ ...base, src_in: row.src_in ?? 0, level_db: Number(row.level_db) || 0, marks: marksOf(row.keys).map(([f, db]) => [f + begins, db]) }); continue; }
      const by = /with (\S+?)(?:,|$)/.exec(s?.text ?? row.note ?? '')?.[1];
      let shot = of.find((x) => x.id === by) ?? of.findLast((x) => x.from <= base.from) ?? of[0];
      if (!shot) continue;
      // A name in it may be that of another shot by now, where rows are counted from 1 in every part: the one that shows this clip while it is heard is meant.
      if (shot.clip?.media !== clipOf(row).media) shot = of.find((x) => x.clip?.media && x.clip.media === clipOf(row).media && x.from < base.to && x.to > base.from) ?? shot;
      const words = /words from ([\d.]+) to ([\d.]+) s/.exec(s?.text ?? '');
      const clip = clipOf(row);
      const [a, b] = words ? [Number(words[1]), Number(words[2])] : [row.src_in, row.src_out];
      const over = /([\d.]+) dB over/.exec(s?.text ?? '');
      // Of a shot in the part before or after: the rest of its voice.
      const elsewhere = !!by && !of.some((x) => x.id === by);
      const v = { ...base, clip, shot, src_in: row.src_in ?? 0, src_out: row.src_out ?? 0, by: base.from - shot.from, words: [a, b], over_db: over ? Number(over[1]) : null, line: /^hear /i.test(s?.text ?? '') ? readStory(s.text.split(' | words from')[0], know.names).lines[0] ?? null : null, ...levelOf(clip, a, b, Number(row.level_db) || 0) };
      if (elsewhere) loose.push({ v, by }); shot.voices.push(v); voices.push(v);
    }
    begins += ends;
  }
  for (const { v, by } of loose) joined(v, shots.find((s) => s.id === by), voices, lists.fps);
  return { shots, voices, music: chainsOf(music, lists.fps), frames: begins, heads };
}
// The piece v of a voice and the rest of it, which is with its own shot in the part beside it, as one again.
function joined(v, shot, voices, fps) {
  const on = (a, b) => a.to === b.from && Math.abs(a.src_in + (a.to - a.from) / fps - b.src_in) < 0.06;
  const main = shot?.voices.find((x) => x !== v && x.clip.media === v.clip.media && (on(v, x) || on(x, v)));
  if (!main) return;
  if (on(v, main)) Object.assign(main, { row: { ...main.row, fade_in: v.row.fade_in }, last: main.last ?? main.row, from: v.from, src_in: v.src_in, by: v.from - shot.from });
  else Object.assign(main, { last: v.row, to: v.to, src_out: v.src_out });
  main.pieces = true; voices.splice(voices.indexOf(v), 1); v.shot.voices.splice(v.shot.voices.indexOf(v), 1);
}
// By its id where both rows have one: the lists of an agent name no file.
const sameSong = (a, b) => (a.media && b.media ? a.media === b.media : a.file === b.file);
// The song across parts as one again: the pieces that go on where the one before stopped.
function chainsOf(rows, fps) {
  const out = [];
  for (const m of rows.sort((a, b) => a.from - b.from)) {
    const was = out.find((x) => x.to === m.from && sameSong(x.row, m.row) && Math.abs(x.src_in + (x.to - x.from) / fps - m.src_in) < 0.06 && x.level_db === m.level_db);
    if (was) { was.to = m.to; was.last = m.row; was.ours &&= m.ours; was.marks = marksOver(was.marks, m.marks, m.from); } else out.push({ ...m, last: m.row, marks: [...m.marks] });
  }
  return out;
}

// The marks of two rows of one song, the second from `at` on. Each row is mixed by its own marks alone, so what the first says of a frame after its end is
// not heard, nor is there a way from its last mark to the first one of the next; where they are not as loud at the edge both stand there, the first one's first.
function marksOver(a, b, at) {
  if (!a.length && !b.length) return []; const [x, y] = [markAt(a, at), markAt(b, at)];
  return [...a.filter(([f]) => f < at), [at, x], ...(Math.abs(x - y) > 0.05 ? [[at, y]] : []), ...b.filter(([f]) => f > at)];
}

const lookIn = (row) => Object.fromEntries(['framing', 'scale', 'pos_x', 'pos_y', 'crop_l', 'crop_r', 'crop_t', 'crop_b'].map((k) => [k, row[k]]).filter(([, v]) => v !== null && v !== undefined));
// What of a picture somebody set by hand, where it is another than its line asks for: its place, its crop. It goes on with the clip.
function lookByHand(s, film) {
  if (!s.clip?.width || s.row.kind !== 'pic') return null;
  const is = lookIn(s.row);
  const asked = lookIn(lookOf(s.clip, [s.src_in, s.src_out], s.line?.asks ?? {}, film).row);
  return JSON.stringify(is) === JSON.stringify(asked) ? null : is;
}
const lineNow = (s) => (s.by_hand || !s.line ? lineOfRow(s) : s.line);
// The line of a shot with what is new of it: the rest of what was said stays. What it plays is said anew as a whole.
function merged(s, line) {
  const was = lineNow(s); const now = line.asks; if (line.clip) return { ...line, kind: 'shot', why: line.why ?? null };
  const asks = { ...was.asks }; const [from, to] = [now.from_s ?? -Infinity, now.to_s ?? Infinity];
  // Words that are heard in it stay, as long as they lie in the seconds that are asked for now.
  const still = asks.words && !now.words && now.has_s === undefined && s.voices[0] && s.voices[0].words[0] >= from - 0.02 && s.voices[0].words[1] <= to + 0.02;
  if (has(now, ['from_s', 'to_s', 'has_s', 'words'])) { for (const k of ['from_s', 'to_s', 'has_s', 'long', ...(still ? [] : ['words', 'early_s', 'late_s'])]) delete asks[k]; if (asks.land?.at_s !== undefined && !(asks.land.at_s >= from && asks.land.at_s <= to)) delete asks.land; if (asks.hear && was.asks.words) delete asks.hear; }
  if (now.land) { delete asks.has_s; if (now.land.at_s !== undefined && !(now.land.at_s >= (asks.from_s ?? 0) && now.land.at_s <= (asks.to_s ?? Infinity))) { delete asks.from_s; delete asks.to_s; } }
  if (now.long) delete asks.long; if (now.hear === false) for (const k of ['words', 'hear', 'hear_db', 'over_db', 'early_s', 'late_s']) delete asks[k];
  Object.assign(asks, now); if (now.crop) asks.crop = { ...was.asks.crop, ...now.crop };
  return { ...line, kind: was.kind === 'gap' ? 'gap' : 'shot', clip: was.clip, asks, why: line.why ?? was.why ?? null };
}

// ---------- the song said anew ----------

// What was said of a song before, with what is new of it: where it begins and where it gets big are one wish.
function together(head, line, know) {
  const was = readStory(`song ${head.text}`, know.names).lines[0] ?? { asks: {} };
  const asks = { ...was.asks };
  if (line.asks.big_s !== undefined || line.asks.from_s !== undefined) { delete asks.big_s; delete asks.from_s; }
  return tellSong(was.clip, { ...asks, ...line.asks });
}

// A sound somebody put over a shot that is of another clip, such as wind: it is not the shot's own, so it stays when the shot is another.
const overIt = (v, s) => !v.ours && v.clip.media !== s.clip?.media;

// What of the sound stayed with the shots that did, in a sentence, so that nobody proves it with a program: their voices, and the
// song, where the same second of it lies under them. null where nothing is heard with them.
function soundStays({ shots, voices, was, now, fps }) {
  const under = (rows, f) => { const m = rows.find((x) => f >= x.from && f < x.to); return m ? { media: m.row.media, s: m.src_in + (f - m.from) / fps } : null; };
  const slid = shots.filter((s) => { const [a, b] = [under(was, s.was.from), under(now, s.from)]; return a?.media !== b?.media || (a && Math.abs(a.s - b.s) > 1.5 / fps); });
  const spoken = shots.some((s) => voices.some((v) => v.shot === s && !v.changed));
  const same = [spoken ? 'their voices' : null, was.length && !slid.length ? 'the song under them' : null].filter(Boolean); const names = slid.map((s) => s.id);
  return [same.length ? `So ${same.length === 1 && !spoken ? 'does' : 'do'} ${same.join(' and ')}.` : null, slid.length ? `The song lies elsewhere in itself under ${slid.length === shots.length && slid.length > 1 ? 'all of them' : names.length > 8 ? `${names.length} of them, ${names[0]} to ${names.at(-1)}` : names.join(', ')}.` : null].filter(Boolean).join(' ') || null;
}

// The parts in which one of these shots, or what is heard with them, is another than cut0 laid it.
const handIn = (film, shots = film.shots, parts = null) => new Set([...shots.filter((s) => s.by_hand), ...film.voices.filter((v) => !v.ours && shots.includes(v.shot)), ...film.music.filter((m) => !m.ours && (shots === film.shots || parts?.has(m.part)))].map((x) => x.part));

// Another song, or another place for it: every shot is laid again from its own line.
async function withSong({ line, film, lists, know, note }) {
  const heads = film.heads.filter((h) => h.kind === 'song');
  const at = heads.length < 2 ? heads[0] : heads.find((h) => line.part && onlyPart(h.part, line.part));
  if (heads.length > 1 && !at) refuse([{ line: line.n, text: `The film has ${heads.length} songs. Say which part it is of, with its heading over the line: ${heads.map((h) => `# ${h.part}`).join(', ')}.` }]);
  const own = at && !line.clip ? together(at, line, know) : line.text.replace(/^(?:song|music)\s*[:,]?\s+/i, '');
  const text = film.heads.filter((h, i, all) => h.kind === 'film' && h.part === all.find((x) => x.kind === 'film').part).map((h) => `film ${h.text}`);
  let part = null;
  let sung = false;
  const ids = new Map();
  const had = new Map();
  if (!at && line.clip) { text.push(`song ${own}`); sung = true; }
  // The parts it is heard in, and those that share a song with them: the others stay as they are.
  const on = film.shots.map((s) => heads.find((h) => h.part === s.part && h.at === s.id) ?? null);
  on.forEach((h, i) => { on[i] = h ?? on[i - 1] ?? null; });
  const parts = new Set(at ? [at.part] : film.shots.map((s) => s.part));
  const songs = new Set();
  for (let n = -1; n < parts.size + songs.size;) { n = parts.size + songs.size; film.shots.forEach((s, i) => { if (on[i] && parts.has(s.part)) songs.add(on[i]); if (songs.has(on[i])) parts.add(s.part); }); }
  const shots = film.shots.filter((s) => parts.has(s.part)); const all = shots.length === film.shots.length;
  for (const s of shots) {
    if (s.part !== part) { part = s.part; text.push(`# ${part}`); }
    const head = heads.find((h) => h.part === part && h.at === s.id) ?? null; if (head) text.push(`song ${head === at ? own : head.text}`);
    s.voices.filter((v) => v.line).forEach((v) => text.push(v.line.text));
    const l = lineNow(s);
    text.push(s.by_hand || !s.line ? tellLine(l) : s.line.text);
    ids.set(text.length, s.id);
    had.set(text.length, { row: s.row, look: lookByHand(s, lists) });
  }
  const story = readStory(text.join('\n'), know.names);
  if (story.problems.length) refuse(story.problems.map((p) => ({ line: line.n, text: `${p.text} (in what was said before: "${text[p.line - 1]}")` })));
  if (!sung && !at) refuse([{ line: line.n, text: 'No song was laid with cut0 kit lay here, so say which song: song <its file>, ...' }]);
  const made = { ...await layNew({ lines: story.lines, parts: story.parts, know, lists, note, ids, had }), by_hand: handIn(film, all ? film.shots : shots, parts) };
  const lost = film.voices.filter((v) => !v.ours && !v.line && shots.includes(v.shot)).map((v) => v.id);
  if (lost.length) note.not(line, `what was put in or changed by hand in ${lost.join(', ')} is not in it: the list with it is kept`);
  // That a shot has no music is in no line of it, only in how loud the song was there.
  const still = shots.filter((s) => film.music.some((m) => m.from <= s.from && m.to >= s.to && [s.from + 1, (s.from + s.to) / 2, s.to - 2].every((f) => markAt(m.marks, f) <= -50))).map((s) => (film.shots.filter((x) => x.id === s.id).length < 2 ? s.id : `${s.part} ${s.id}`));
  if (still.length) note.not(line, `${still.join(', ')} had no music and ${still.length === 1 ? 'has' : 'have'} it again: say "${still[0]}: no music" once more`);
  note.choose(`as the song lies elsewhere, every shot${all ? '' : ` of ${[...parts].join(' and ')}`} was laid again from its own line`);
  return made;
}

// ---------- shots said anew ----------

// A name nobody has yet, after that of a shot: V5a after V5, V5b after V5a. A letter more would be no name of a shot any longer.
function nameAfter(id, taken) {
  const base = /^[A-Za-z]{1,3}\d+(?=[a-z]?$)/.exec(id ?? '')?.[0] ?? 'V1'; const has = (x) => taken.has(plain(x)); let name = null;
  for (let k = 97; k < 123 && !name; k++) if (!has(`${base}${String.fromCharCode(k)}`)) name = `${base}${String.fromCharCode(k)}`;
  for (let n = taken.size + 1; !name; n++) if (!has(`V${n}`)) name = `V${n}`;
  taken.add(plain(name)); return name;
}

// The lines of a whole story against those that are there: which stay. Gives the list as entries, or null where most of it is new.
function against(story, film) {
  const lines = story.lines.filter((l) => l.kind !== 'film' && l.kind !== 'song');
  const parts = [...new Set(film.shots.map((s) => s.part))];
  const only = story.parts.length ? null : parts.length === 1 ? parts[0] : undefined;
  if (only === undefined || story.parts.some((p) => !parts.some((x) => onlyPart(x, p)))) return null;
  const song = story.lines.filter((l) => l.kind === 'song');
  const heads = film.heads.filter((h) => h.kind === 'song');
  if (song.some((l) => !heads.some((h) => plain(h.text) === plain(l.text.replace(/^(?:song|music)\s*[:,]?\s+/i, ''))))) return null;
  const mine = lines.map((l) => ({ l, part: parts.find((p) => onlyPart(p, l.part ?? only)) }));
  if (mine.some((m) => m.l.kind === 'hear' || m.l.kind === 'fits')) return null;
  const old = film.shots.filter((s) => mine.some((m) => m.part === s.part));
  const same = (a, b) => a.part === b.part && !!b.said && plain(a.l.text) === plain(b.said);
  if (old.some((s) => s.voices.some((v) => v.line))) return null;
  // The longest order both have.
  const n = mine.length;
  const m = old.length;
  const best = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i][j] = same(mine[i], old[j]) ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  if (best[0][0] * 2 < Math.max(n, 1)) return null;
  const out = []; let [i, j] = [0, 0];
  while (i < n || j < m) { if (i < n && j < m && same(mine[i], old[j])) { out.push({ keep: old[j++] }); i++; } else if (i < n && (j >= m || best[i + 1][j] >= best[i][j + 1])) { out.push({ line: mine[i].l, part: mine[i].part }); i++; } else out.push({ gone: old[j++] }); }
  // The parts nobody spoke of, where they are.
  const list = parts.flatMap((p) => (mine.some((x) => x.part === p) ? out.filter((e) => (e.keep ?? e.gone)?.part === p || e.part === p) : film.shots.filter((s) => s.part === p).map((keep) => ({ keep }))));
  // A new line has the name of the shot it stands in place of, and one more a letter after the one before it.
  const taken = new Set(film.shots.map((s) => plain(s.id))); const partOf = (e) => e.part ?? (e.keep ?? e.gone).part;
  for (let a = 0; a < list.length; a++) {
    if (list[a].keep) continue; let b = a; while (list[b + 1] && !list[b + 1].keep && partOf(list[b + 1]) === partOf(list[a])) b++;
    const run = list.slice(a, b + 1); const left = run.filter((e) => e.gone); let last = (list[a - 1]?.keep ?? list[a - 1]?.gone ?? list[b + 1]?.keep)?.id;
    for (const e of run) if (e.line) { const by = left.shift(); if (by) by.instead = true; last = e.id = by?.gone.id ?? nameAfter(last, taken); } a = b;
  }
  return list;
}

// The list as entries after what each line asks: { keep: shot, edit }, { line, part, slot } or { gone }.
function edited(story, film, note) {
  const problems = []; let list = film.shots.map((keep) => ({ keep })); const wrong = (l, text) => problems.push({ line: l.n, text, change: true });
  const find = (l, id) => { const of = list.map((e, i) => ({ e, i, s: e.keep ?? e.was })).filter((x) => x.s && plain(x.s.id) === plain(id)); const mine = of.length > 1 && l.part ? of.filter((x) => onlyPart(x.s.part, l.part)) : of; if (mine.length === 1) return mine[0].i; wrong(l, mine.length ? `${id} is a shot of ${mine.map((x) => x.s.part).join(' and of ')}. Say which, with "# ${mine[0].s.part}" over the line.` : `There is no shot ${id}. The film has ${film.shots.map((s) => s.id).slice(0, 3).join(', ')} to ${film.shots.at(-1)?.id}.`); return -1; };
  const taken = new Set(film.shots.map((s) => plain(s.id))); const named = (id) => nameAfter(id, taken);
  for (const l of story.lines) {
    if (l.kind === 'film' || l.kind === 'song') continue;
    if (l.id === undefined) { wrong(l, 'Say where it goes: "after V5: ..." before the line. A whole new story has no lines with V5: in it.'); continue; }
    const i = find(l, l.id); if (i < 0) continue; const e = list[i]; const s = e.keep ?? e.was;
    if (l.kind === 'drop') { list[i] = { gone: s }; continue; }
    if (l.kind === 'move') { const j = find(l.by_part ? { ...l, part: l.by_part } : l, l.by); if (j < 0) continue; if (j === i) { wrong(l, `${s.id} cannot go ${l.where} itself.`); continue; } const by = list[j]; const [x] = list.splice(i, 1); const to = list.indexOf(by); list.splice(l.where === 'after' ? to + 1 : to, 0, { ...x, moved: true, part: (list[to].keep ?? list[to].was).part }); continue; }
    if (l.kind === 'fits') { note.open.push({ line: l, [l.to === 'it' ? 'instead_of' : l.to]: s.id }); continue; } // asked, and nothing of the film changes by it
    if (l.kind === 'hear') { const k = l.to === 'after' ? i + 1 : i; if (!list[k]) wrong(l, `No shot comes after it. To have it heard over it, say: ${s.id}: hear ...`); else (list[k].hears ??= []).push(l); continue; }
    // What lay-wishes.mjs worked out: the row of another cut, or its own at another length.
    if (l.to === 'it' && (l.as || l.retime || (l.quiet && !l.clip && !has(l.asks, Object.keys(l.asks))))) { if (e.line && !e.set) { wrong(l, `Another line says something of ${s.id} too: say both on one line.`); continue; } list[i] = { ...e, keep: undefined, was: s, line: l, part: e.part ?? s.part, id: s.id, set: { ...e.set, ...(l.as ? { as: l.as, as_of: l.as_of } : {}), ...(l.retime ? { retime: l.retime } : {}) }, quiet: l.quiet || e.quiet }; continue; }
    if (l.to === 'it') { if (e.line) { wrong(l, `Another line says something of ${s.id} too: say both on one line.`); continue; } const line = merged(s, l); list[i] = { ...e, keep: undefined, was: s, line, part: e.part ?? s.part, id: s.id, timed: !!l.clip || has(l.asks, OF_TIME), looked: !!l.clip || has(l.asks, OF_LOOK), sounds: !!l.clip || has(l.asks, ['hear', 'hear_db', 'over_db']), quiet: l.quiet }; continue; }
    const id = named(s.id); let to = l.to === 'after' ? i + 1 : i; while (l.to === 'after' && list[to]?.behind === s.id) to++;
    list.splice(to, 0, { line: { ...l, kind: l.kind === 'gap' ? 'gap' : 'shot' }, part: e.part ?? s.part, id, timed: true, looked: true, sounds: true, ...(l.as ? { set: { as: l.as, as_of: l.as_of } } : {}), ...(l.to === 'after' ? { behind: s.id } : {}) });
  }
  if (problems.length) refuse(problems);
  return list;
}

export async function layAgain({ story, lists, know, note, still = false }) {
  const whole = () => { const bad = lists.parts.flatMap((p) => p.list.bad.map((x) => `  ${p.name}: ${x}`)); if (bad.length) throw new Said(`These lists cannot be gone on from as they are, so nothing was laid.\n${bad.slice(0, 8).join('\n')}${bad.length > 8 ? `\n  and ${bad.length - 8} more` : ''}\nPut that right in the list first.`); };
  if (!lists.film || !lists.parts.some((p) => p.list.rows.length)) { const l = story.lines.find((x) => x.id !== undefined); if (l) whole(); if (l) refuse([{ line: l.n, text: `There is no list in this folder yet, so there is no ${l.id}.`, change: true }]); return null; }
  const film = filmOf(lists, know);
  const { fps } = lists;
  const changes = story.lines.some((l) => l.id !== undefined);
  const shots = story.lines.some((l) => ['shot', 'gap', 'hear', 'fits'].includes(l.kind));
  const songs = story.lines.filter((l) => l.kind === 'song');
  if (changes) whole();
  if (!changes && !shots) { if (!songs.length && !still) return null; if (songs.some((l) => l.clip || has(l.asks, ['big_s', 'from_s', 'long_s', 'own_end', 'cuts']))) { whole(); return withSong({ line: songs[0], film, lists, know, note }); } }
  if (changes && songs.some((l) => l.clip || has(l.asks, ['big_s', 'from_s', 'long_s', 'own_end', 'cuts']))) refuse([{ line: songs[0].n, text: 'Another place for the song moves every shot: say it in a call of its own.' }]);
  const soundOnly = songs.length > 0 && songs.every((l) => !l.clip && !has(l.asks, ['big_s', 'from_s', 'long_s', 'own_end', 'cuts']));
  const list = changes ? edited(story, film, note) : shots ? against(story, film) : film.shots.map((keep) => ({ keep }));
  if (!list) return null;
  whole();

  // Shot by shot along the film: what stays moves as a whole, and what is new is laid into the place it has.
  const songOf = (m) => know.song(m.row.media).song ?? know.song(m.row.file).song ?? null;
  const lies = film.music.map((m) => ({ from: m.src_in, to: m.src_in + (m.to - m.from) / fps, at: m.from / fps, song: songOf(m), m }));
  // The last one goes on under what is put behind it, as far as there is song: its beats are there for that too.
  if (lies.at(-1)?.song) lies.at(-1).to = Math.max(lies.at(-1).to, lies.at(-1).song.ends_s ?? 0);
  const songAt = (f) => lies.find((x) => x.song && f >= x.m.from && f < x.m.to)?.song ?? null;
  const count = new Map();
  for (const s of film.shots) count.set(plain(s.id), (count.get(plain(s.id)) ?? 0) + 1);
  const called = (s) => (count.get(plain(s.id)) > 1 ? `${s.part} ${s.id}` : s.id);
  const out = []; const voices = []; const problems = []; let at = 0; const moved = []; // [old from, old to, by] of what stayed
  const keepShot = (s, more = {}) => { const from = at + s.hole; const to = from + (s.to - s.from); const now = { ...s, from, to, ...more, was: s }; moved.push([s.from, s.to, from - s.from]); at = to; return now; };
  // The beats a new shot under this song can end on: what was shorter before it brings its end past where the song stopped, and the song goes on to there.
  const along = (song, all = lies) => all.filter((x) => song && x.song === song).map((x, i, all) => (all[i + 1] ? x : { ...x, to: Math.max(x.to, song.ends_s ?? 0) }));
  // Where the songs lie by now, for what comes at this place: one after the first goes along with the first of its shots, which stands earlier or later
  // once something before it is shorter or longer. song: the one it is under; at: that place in the film as it was.
  const away = new Set(list.filter((e) => e.moved).map((e) => e.keep ?? e.was));
  const songs_ = [];
  for (const x of lies) { const c = songs_.at(-1); if (c && sameSong(c.of[0].m.row, x.m.row) && x.m.from <= c.of.at(-1).m.to + 1) c.of.push(x); else songs_.push({ of: [x], from: x.m.from }); }
  const songsBy = (e) => {
    const f = e.was ? e.was.from : Math.max(0, (out.findLast((s) => s.was && !away.has(s.was))?.was.to ?? 0) - 1);
    const c = songs_.findLast((x) => x.from <= f);
    if (!c || c.from <= 0) return { lies, song: songAt(Math.min(f, film.frames - 1)) };
    const first = moved.filter(([a]) => a >= c.from && a <= f && !film.shots.some((s) => s.from === a && away.has(s))).sort((x, y) => x[0] - y[0])[0];
    const by = (first ? first[0] + first[2] : at) - c.from;
    return { lies: by ? lies.map((x) => (c.of.includes(x) ? { ...x, at: x.at + by / fps } : x)) : lies, song: songAt(Math.min(f, film.frames - 1)) };
  };
  // What the person keeps to themselves takes no shot's place: the one that is there stays.
  for (const [i, e] of list.entries()) { const c = e.was && e.timed && e.line.clip ? know.clip(e.line.clip).clip : null; const kept = c ? itemOf(e.line, c, { beat_s: null, meter: 4, shared: know.shared, ask: SPEECH_ASK }).kept : null; if (kept) { note.not({ n: e.line.n }, `${kept}, so ${e.was.id} stays as it was`); list[i] = { ...e, keep: e.was, was: undefined, line: undefined }; } }
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e.gone) continue;
    if (e.keep) { const s = keepShot(e.keep, e.part ? { part: e.part } : {}); out.push(s); e.keep.voices.forEach((v) => voices.push({ ...v, shot: s, from: s.from + v.by, to: s.from + v.by + (v.to - v.from) })); await hear(e, s); continue; }
    if (e.set) { const s = setAnew(e, { list: list.slice(i + 1), at, fps, note, lies: songsBy(e).lies, songAt, voices, film, named: called }); if (e.was) moved.push([e.was.from, e.was.to, s.from - e.was.from, s.to]); at = s.to; out.push(s); await hear(e, s); continue; }
    if (e.was && !e.timed) { const s = keepShot(e.was, { row: null, had: e.was.row, line: e.line, clip: e.was.clip, part: e.part, changed: true, quiet: e.quiet, level: undefined, ...(e.looked ? {} : { look: lookIn(e.was.row) }) }); sound(e, s); out.push(s); await hear(e, s); continue; }
    // The new ones that stand side by side share the place of those they are for, unless each of them fills the place of its own.
    const group = [e];
    let k = i + 1;
    while (list[k] && !list[k].keep && (list[k].gone ? !changes : list[k].part === e.part && list[k].timed && !list[k].set)) group.push(list[k++]);
    if (changes && group.length > 1 && group.every((x) => x.was && fillsIts(x, at))) { group.length = 1; k = i + 1; } const news = group.filter((x) => !x.gone);
    let place = group.reduce((n, x) => n + ((x.was ?? x.gone) ? (x.was ?? x.gone).to - (x.was ?? x.gone).from : 0), 0);
    if (!changes) for (let b = i - 1; list[b]?.gone; b--) place += list[b].gone.to - list[b].gone.from;
    i = k - 1;
    const { lies: lie, song } = songsBy(news.find((x) => x.was) === news[0] ? news[0] : { was: null });
    const entries = news.flatMap((x) => { const clip = x.line.clip ? know.clip(x.line.clip) : {}; if (clip.problem) problems.push({ line: x.line.n, text: clip.problem }); return [{ line: { ...x.line, part: x.part }, clip: clip.clip ?? null, x }]; });
    if (problems.length) continue;
    const o = { beat_s: song?.beat_s ?? null, meter: song?.meter ?? 4, shared: know.shared, ask: SPEECH_ASK };
    const items = entries.map((y) => itemOf(y.line, y.clip, o));
    items.forEach((y, n) => { if (y.problem) problems.push({ line: entries[n].line.n, text: y.problem }); });
    if (problems.length) continue;
    // What is heard in it was named now: that says how long it is, and not the time that was there before.
    const heardNew = (l) => story.lines.some((x) => x.n === l.n && (x.asks.words || (x.asks.hear && x.asks.from_s !== undefined && x.asks.to_s !== undefined)));
    const newWords = (y) => heardNew(entries[items.indexOf(y)].line);
    const open = items.filter((y) => y.item);
    const fits = place > 0 && news.every((x) => x.was || !changes) && !entries.some((y, n) => y.line.asks.long && news[n].line.asks.long && story.lines.some((l) => l.n === y.line.n && l.asks.long)) && open.length && open.reduce((n, y) => n + y.item.min, 0) <= place / fps + 0.03 && open.reduce((n, y) => n + (y.voice && newWords(y) ? Math.min(y.item.max, y.item.want + BESIDE_S) : y.item.max), 0) >= place / fps - 0.03;
    // Beside a new one that takes no other's place, or one that is to be longer or shorter, a shot with another picture stands as long as the one before it did.
    if (!fits) entries.forEach((y) => { const { was, line } = y.x; if (was && !line.asks.long && !line.asks.words && !heardNew(line)) y.stands = (was.to - was.from) / fps; });
    if (fits && open.length === 1) { const y = open[0].item; y.min = Math.min(y.min, place / fps); }
    const made = await layStretch({ entries, song, long: fits ? place / fps : null, fps, offset: at, shared: know.shared, ask: SPEECH_ASK, note, lies: along(song, lie) });
    if (made.problems.length) { problems.push(...made.problems); continue; }
    onTheBeat(made, list.slice(k).findIndex((x) => !x.gone) < 0 ? [] : list.slice(k).filter((x) => !x.gone), at, lie);
    for (const s of made.shots) { const x = entries.find((y) => y.line === s.line).x; Object.assign(s, { id: x.id, part: x.part, changed: true, was: x.was ?? null, slot: place }); if (x.was?.clip?.media && x.was.clip.media === s.clip?.media) { s.had = x.was.row; if (!x.looked) s.look = lookByHand(x.was, lists); } if (x.was) moved.push([x.was.from, x.was.to, s.from - x.was.from, s.to]); if (x.quiet) s.quiet = true; if (x.was) x.was.voices.filter((v) => v.line || overIt(v, x.was)).forEach((v) => voices.push({ ...v, shot: s, from: s.from + v.by, to: s.from + v.by + (v.to - v.from) })); if (!s.voice) sound({ ...x, was: null, sounds: true }, s, s.line.asks.hear === undefined && x.was?.level && !x.line.asks.words ? x.was.level.db : null); out.push(s); await hear(x, s); } voices.push(...made.voices);
    if (made.shots.length) at = made.to;
    else at += 0;
  }
  // Whether what a line asks for can stand exactly as long as the shot whose place it takes.
  function fillsIts(x, from) {
    const clip = x.line.clip ? know.clip(x.line.clip).clip : null;
    const song = songAt(Math.min(from, film.frames - 1));
    const item = clip && !x.line.asks.long ? itemOf({ ...x.line, part: x.part }, clip, { beat_s: song?.beat_s ?? null, meter: song?.meter ?? 4, shared: know.shared, ask: SPEECH_ASK }).item : null;
    const long = (x.was.to - x.was.from) / fps;
    return !!item && item.min <= long + 0.03 && item.max >= long - 0.03;
  }
  // The shots that come after are on the beats as they are among themselves: the last new one is a picture longer or shorter where
  // that keeps them there, or they would be off by a little more with every change.
  function onTheBeat(made, after, from, lie) {
    const last = made.shots.at(-1);
    const next = [];
    for (const x of after) { if (!x.keep) break; next.push(x.keep); } if (!last || !next.length || last.line.kind !== 'shot' || last.voice?.late) return;
    if (lies.some((x) => x.m.from === next[0].from)) return; // a song begins with them, and goes along
    const beats = lie.flatMap((x) => (x.song?.beats ?? []).filter((t) => t >= x.from && t <= x.to).map((t) => (x.at + t - x.from) * fps));
    const by = made.to - next[0].from + next[0].hole;
    const off = next.slice(0, 8).map((s) => s.from + by).map((p) => p - beats.reduce((b, t) => (Math.abs(t - p) < Math.abs(b - p) ? t : b), Infinity)).filter((d) => Math.abs(d) <= 3);
    const more = off.length ? -Math.round(off.reduce((a, b) => a + b, 0) / off.length) : 0; if (!more || last.to + more <= Math.max(from, last.from)) return;
    last.to += more; made.to += more; last.src_out += (more / fps) * ((last.speed ?? last.line.asks.speed ?? 100) / 100); keptOut(last, note);
  }
  // Its own sound, where a line speaks of it, and as it was where none does.
  function sound(e, s, was = null) {
    const a = s.line?.asks ?? {}; const old = e.was; const heard = s.clip?.heard; const own = old?.voices ?? [];
    if (old && !e.sounds) { s.level = old.level; s.muted = old.row.level_db; own.forEach((v) => voices.push({ ...v, shot: s, from: s.from + v.by, to: s.from + v.by + (v.to - v.from) })); return; }
    if (own.length && a.hear !== false) { own.forEach((v) => { const db = a.hear_db ?? (Number(v.row.level_db) || 0); voices.push({ ...v, ...levelOf(v.clip, ...v.words, db), over_db: a.over_db ?? v.over_db, shot: s, changed: true, row: { ...v.row, level_db: db }, from: s.from + v.by, to: s.from + v.by + (v.to - v.from) }); }); return; }
    if (heard && (a.hear === true || was !== null || (a.hear !== false && !songAt(Math.min(s.from, film.frames - 1))))) s.level = levelOf(s.clip, s.src_in, s.src_out, a.hear_db ?? was ?? (a.hear ? null : 0));
    else if (a.hear && !heard && s.clip && !s.notes?.length) note.also(s, `${s.clip.name} has no sound`);
  }
  async function hear(e, s) {
    for (const l of e.hears ?? []) { const c = know.clip(l.clip); if (c.problem) { problems.push({ line: l.n, text: c.problem }); continue; } const made = await layStretch({ entries: [{ line: l, clip: c.clip }, { line: { n: l.n, kind: 'gap', asks: { long: { s: 60 } }, part: s.part }, clip: null }], song: null, long: null, fps, offset: s.from, shared: know.shared, ask: SPEECH_ASK, note }); if (made.problems.length) problems.push(...made.problems); else voices.push(...made.voices.map((v) => ({ ...v, shot: s, changed: true }))); }
  }
  if (problems.length) refuse(problems.map((p) => ({ ...p, change: changes })));
  if (!out.length) refuse([{ line: story.lines[0].n, text: 'No shot would be left in the film.' }]);
  const tail = Math.max(0, film.frames - (film.shots.at(-1)?.to ?? 0)); const ends = at + tail; const longer = ends - film.frames;

  // Where a frame of the film as it was is now.
  const nowAt = (f) => { if (f >= film.frames) return ends; const on = moved.find(([a, b]) => f >= a && f < b); if (on) return Math.min(f + on[2], on[3] ?? Infinity); const after = moved.filter(([a]) => a > f).sort((a, b) => a[0] - b[0])[0]; return after ? after[0] + after[2] : ends; };
  // One that went into another part, where a row has its name already, gets a new one, and so does what is heard with it.
  const taken = new Set(film.shots.map((s) => plain(s.id))); const gone_to = [];
  for (const e of list) { if (!e.moved) continue; const old = e.keep ?? e.was; const s = out.find((x) => x.was === old); if (!s) continue; const next = out[out.indexOf(s) - 1] ?? null; const first = next?.part === s.part ? next.id : s.id; if (out.some((x) => x !== s && x.part === s.part && plain(x.id) === plain(s.id))) { s.id = nameAfter(first, taken); s.row = { ...s.row, row: s.id }; for (const v of voices.filter((x) => x.shot === s && x.row)) v.row = { ...v.row, note: String(v.row.note ?? '').replace(new RegExp(`(\\bwith )${old.id}(?=,|$)`), `$1${s.id}`) }; } gone_to.push({ s, old, next }); }
  for (const { s, old } of gone_to) if (s.part !== old.part) for (const v of voices.filter((x) => x.shot === s)) if (voices.some((x) => x !== v && x.shot?.part === s.part && plain(x.id) === plain(v.id))) { let n = 1; while (voices.some((x) => plain(x.id) === `a${n}`)) n++; v.id = `A${n}`; v.row = { ...v.row, row: v.id }; }
  // Where a song begins and stops now: with the film, or where the shots before and after it are, but for one that was taken somewhere else.
  const lay = (s) => out.find((x) => x.was === s) ?? null; const went = new Set(list.filter((e) => e.moved).map((e) => e.keep ?? e.was));
  const beginsAt = (f) => { if (f <= 0) return 0; const i = film.shots.findIndex((s) => s.from === f); if (i < 0 || !went.has(film.shots[i])) return nowAt(f); const before = film.shots.slice(0, i).findLast((s) => !went.has(s) && lay(s)); return before ? lay(before).to : 0; };
  const stopsAt = (f) => { const s = film.shots.find((x) => x.to === f); return s && !went.has(s) && lay(s) ? lay(s).to : nowAt(f); };
  // Each song by itself, where it lies now: under the shots it was under, so one after the first begins with its own first shot.
  const chains = [];
  for (const m of film.music) { const c = chains.at(-1); if (c && sameSong(c.of[0].row, m.row) && m.from <= c.of.at(-1).to + 1) c.of.push(m); else chains.push({ of: [m], shift: 0 }); }
  // to: as far as there is song, for a place that is not played yet.
  const spansOf = (of, by, to) => of.map((m) => ({ from: m.src_in, to: Math.max(m.src_in + (m.to - m.from) / fps, m === of.at(-1) ? to ?? 0 : 0), at: (m.from + by) / fps }));
  for (const [i, c] of chains.entries()) { c.by = Math.min(beginsAt(c.of[0].from), ends) - c.of[0].from; c.song = songOf(c.of[0]); c.begins = c.of[0].from + c.by; const next = chains[i + 1]; c.ends = next ? Math.min(beginsAt(next.of[0].from), ends) : c.of.at(-1).to >= film.frames ? ends : stopsAt(c.of.at(-1).to);
    // Its pieces go into each other over a picture where it is joined: they keep their distance, or the join would be at another place of the song.
    c.tied = c.of.length > 1 && c.of.every((m, k) => !k || m.from === c.of[k - 1].to - 1); }
  const under = (f) => chains.findLast((c) => f >= c.begins - 0.5 && f < c.ends + 0.5) ?? null; const nameOf = (c) => c.song?.name ?? c.of[0].row.file;
  const placesOf = (on, c) => { if (on.song_s !== undefined) return [on.song_s]; const all = c?.song?.places?.[on.place] ?? []; return on.nth === undefined ? all : [all.at(on.nth)].filter((t) => t !== undefined); };
  // A song that comes in somewhere else in itself still has to be there for as long as its pictures.
  // Where too little would be left of the first piece of a joined one, it begins in the next piece, and there is no join any more: so many are gone.
  const usedUp = (c, by) => { let k = 0; while (c.tied && k < c.of.length - 1 && c.of[k + 1].from - c.of[0].from + by < LEAST_S * fps) k++; return k; };
  const canMove = (c, by) => { const first = c.of[usedUp(c, by)]; const from = first.src_in - (first.from - c.of[0].from + by) / fps;
    if (c.tied) { const last = c.of.at(-1); const is = c.ends - (last.from + c.by + by); return from >= -0.02 && (is < last.to - last.from + 1.5 || (c.song?.seconds ?? Infinity) - last.src_in >= is / fps - 0.1); }
    const has_s = (c.song?.seconds ?? Infinity) - from;
    const is_s = (c.ends - c.begins) / fps;
    return from >= -0.02 && (has_s >= is_s - 0.1 || has_s >= (c.song?.seconds ?? Infinity) - first.src_in);
    };
  const move = (c, by) => {
    const [first] = c.of; const cut = c.of.splice(0, usedUp(c, by)); const [m] = c.of; c.shift = by; if (!cut.length) return;
    film.music = film.music.filter((x) => !cut.includes(x));
    Object.assign(m, { src_in: m.src_in - (m.from - first.from) / fps, from: first.from, row: { ...m.row, row: first.row.row, fade_in: first.row.fade_in, note: first.row.note } });
  };
  // What had to land on a place of the song: by how much it is off it now. Where all under one song are off by the same, that song moves.
  const lands = [];
  for (const s of out) { const on = s.line?.asks?.land?.on; if (!on) continue; const l = s.line.asks.land; const edge = l.at_s === undefined && l.edge === 'out'; const c = under(edge ? s.to - 1 : s.from); const sec = l.at_s === undefined ? (edge ? s.to : s.from) / fps : s.from / fps + (l.at_s - s.src_in) / ((s.row?.speed || 100) / 100);
    const places = (by, all) => (on.film_s === undefined && c ? placesOf(on, c).map((t) => filmAt(spansOf(c.of, by, all ? c.song?.ends_s : 0), t)).filter((t) => t !== null) : []);
    const nearest = (t, list) => list.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
    // One that did not land there before has nothing to keep.
    if (!s.changed) { const before = sec + (s.was.from - s.from) / fps; const was = places(0); if (on.film_s !== undefined || (was.length && Math.abs(nearest(before, was) - before) < 0.12)) lands.push({ s, on, c, by: s.from - s.was.from - (on.film_s === undefined ? c?.by ?? 0 : 0), sec }); continue; }
    // One that is new, or is to land from now on: how far the place of the song lies from it as the song lies now.
    const now = places(c?.by ?? 0, true); if (now.length) lands.push({ s, on, c, by: (sec - nearest(sec, now)) * fps, sec, isNew: true }); }
  // The line of the story that a song was laid by, and whether its stretch is to end with it.
  const heads = film.heads.filter((h) => h.kind === 'song').map((h) => ({ from: film.shots.find((s) => s.part === h.part && s.id === h.at)?.from ?? 0, byEnd: /\bends? (?:on|with)\b|\bto its (?:end|last chord)\b/i.test(h.text) }));
  const byEnd = (c) => !!(heads.findLast((h) => h.from <= c.of[0].from + 1) ?? heads[0])?.byEnd;
  for (const c of chains) {
    const sung = lands.filter((l) => l.on.film_s === undefined && l.c === c);
    const last = byEnd(c);
    const next = chains[chains.indexOf(c) + 1];
    const more = (next ? next.by : longer) - c.by;
    const steps = [...sung.map((l) => l.by), ...(last ? [more] : [])];
    const first = c.of[0];
    if (steps.length && Math.max(...steps) - Math.min(...steps) < 1.5 && Math.abs(steps[0]) >= 1.5) {
      // By whole beats, to a hair, so that what comes before the change is on them as it was.
      const beat = (c.song?.beat_s ?? 0) * fps;
      const whole = beat ? Math.round(steps[0] / beat) * beat : 0;
      const by = beat && Math.abs(whole - steps[0]) < 2 ? whole : steps[0];
      if (canMove(c, by)) { move(c, by); for (const l of sung) if (l.s.misses) { note.could_not.splice(note.could_not.indexOf(l.s.misses), 1); l.s.misses = null; } note.choose(`${nameOf(c)} comes in ${Math.abs(by / fps).toFixed(2)} s ${by > 0 ? 'earlier' : 'later'} in itself, at ${(c.of[0].src_in - by / fps).toFixed(1)} s, so that ${sung.length ? `${sung.map((l) => l.s.id).join(', ')}${sung.every((l) => l.isNew) ? '' : ' still'} ${sung.length > 1 ? 'land' : 'lands'} on ${sayOn(sung[0].on)}` : next ? 'its shots still end with it' : 'the film still ends with it'}`); }
    }
    if (last && !c.shift && more <= -1.5) note.not({ line: null, n: story.lines[0].n }, `${nameOf(c)} goes on after ${next ? 'its shots' : 'the film'} now, and does not end with ${next ? 'them' : 'it'}: say its line again, as "song ${path.parse(nameOf(c)).name}, ${Math.round((c.ends - c.begins) / fps)} s, ends with the song"`);
    // Where the cuts were on its beats and are off them now, all by the same, as a first shot was no whole number of beats long.
    const beats = c.song?.beats ?? []; if (c.shift || sung.length || last || !beats.length || songs.length) continue;
    const near = (t) => beats.reduce((b, x) => (Math.abs(x - t) < Math.abs(b - t) ? x : b));
    const heard = (f, from) => first.src_in + (f - from) / fps;
    const inIt = (f, from) => f > from && f - from < (first.to - first.from);
    const cuts = (list, from) => list.map((s) => s.from).filter((f) => inIt(f, from)).map((f) => heard(f, from));
    const [was, now] = [cuts(film.shots, first.from), cuts(out, c.begins)];
    const on = (list, by = 0) => list.filter((t) => Math.abs(near(t - by) - (t - by)) < 1.6 / fps).length;
    if (was.length && on(was) >= was.length * 0.8 && now.length > 1 && on(now) < now.length * 0.6) {
      const ways = now.map((t) => t - near(t)).map((by) => (first.src_in - by < -0.02 ? by - (c.song.beat_s ?? 0.5) : by));
      const by = ways.reduce((b, x) => (on(now, x) > on(now, b) ? x : b), ways[0]);
      if (on(now, by) >= now.length * 0.8 && canMove(c, by * fps)) { move(c, by * fps); note.choose(`${nameOf(c)} comes in ${Math.abs(by).toFixed(2)} s ${by > 0 ? 'earlier' : 'later'} in itself, at ${(c.of[0].src_in - by).toFixed(1)} s, so that the cuts stay on its beats`); }
    }
  }
  // A piece that is joined to the one before it stands on a whole picture: what is heard there goes with it, or the join would be off by a little more with every change.
  const music = film.music.map((m, i) => {
    const { of: chain, shift, by, tied } = chains.find((c) => c.of.includes(m));
    const mine = shift !== 0 || tied;
    const first = m === chain[0];
    const from = mine && !first ? Math.round(m.from + by + shift) : Math.min(beginsAt(m.from), ends);
    let to = m.to >= film.frames ? ends : mine && chain[chain.indexOf(m) + 1] ? Math.round(m.to + by + shift) : film.music[i + 1]?.from <= m.to ? null : stopsAt(m.to);
    const src_in = mine && first ? Math.max(0, m.src_in - shift / fps) : mine ? m.src_in + (from - (m.from + by + shift)) / fps : m.src_in;
    const song = songOf(m);
    const asks = songs.at(-1)?.asks ?? {};
    return { ...m, from, to, src_in, song: song ?? { media: m.row.media, name: m.row.file, places: {}, seconds: Infinity, file: m.row.file }, level_db: asks.level_db ?? m.level_db, fade_in: m.row.fade_in, fade_out: asks.fade_s !== undefined && m.to >= film.frames ? Math.round(asks.fade_s * fps) : m.last.fade_out, note: m.row.note, id: m.row.row };
  });
  music.forEach((m, i) => { m.to ??= Math.min(ends, music[i + 1].from + (film.music[i].to > film.music[i + 1].from ? 1 : 0)); const has_s = m.song.seconds - m.src_in; if ((m.to - m.from) / fps > has_s + 0.05) { note.not({ line: null, n: story.lines[0].n }, `the song is over ${((m.to - m.from) / fps - has_s).toFixed(1)} s before the pictures are`); m.to = m.from + Math.floor(has_s * fps); } });
  const spans = music.filter((m) => m.song.loud).map((m) => ({ from: m.src_in, to: m.src_in + (m.to - m.from) / fps, at: m.from / fps, song: m.song }));
  for (const l of lands.filter((x) => !x.isNew)) {
    const off = l.on.film_s !== undefined ? (l.by ? l.sec - l.on.film_s : 0) : (() => { if (Math.abs(l.by - (l.c?.shift ?? 0)) < 2) return 0; const t = placesOf(l.on, l.c).map((x) => filmAt(spans.filter((y) => y.song.media === l.c?.song?.media), x)).filter((x) => x !== null); return t.length ? l.sec - t.sort((a, b) => Math.abs(a - l.sec) - Math.abs(b - l.sec))[0] : 0; })();
    if (Math.abs(off) > 0.06) note.not({ line: l.s.line, ...l.s }, `it lands ${Math.abs(off).toFixed(2)} s ${off > 0 ? 'after' : 'before'} ${sayOn(l.on)} now, as what comes before it is ${off > 0 ? 'longer' : 'shorter'}`);
  }
  // How far the song goes down is worked out again where cut0 worked it out, and goes with its pictures where somebody set it by hand; one that nobody
  // let go down under a voice stays so under those that are as they were.
  const all = songs.at(-1)?.asks ?? {};
  const said = film.heads.filter((h) => h.kind === 'song').map((h) => readStory(`song ${h.text}`, know.names).lines[0]?.asks ?? {}).at(-1) ?? {};
  const over_db = all.over_db ?? said.over_db ?? null;
  const heardNow = voices.map((v) => ({ ...v, words: v.words ?? [v.src_in + (v.said[0] - v.from) / fps, v.src_in + (v.said[1] - v.from) / fps], said: v.said ?? [v.from + (v.words[0] - v.src_in) * fps, v.from + (v.words[1] - v.src_in) * fps] }));
  const course = film.music.reduce((a, m, i) => (i ? marksOver(a, m.marks, m.from) : m.marks), []);
  for (const m of music) { const ours = m.ours || all.over_db !== undefined || (!m.marks.length && heardNow.some((v) => v.changed) && heardNow.every((v) => v.changed || !v.row)); m.marks = ours ? songMarks({ voices: heardNow, own: out.filter((s) => s.level), spans: spans.filter((x) => x.song === m.song), level_db: m.level_db, over_db, fps }) : marksAlong(course, moved, fps).map(([f, db]) => [f / fps, db]); m.ours = ours; }
  underSet({ music, out, voices: heardNow, spans, level: (m, v) => songMarks({ voices: v, own: [], spans: spans.filter((x) => x.song === m.song), level_db: m.level_db, over_db, fps }), fps, before: film.shots });

  for (const v of film.voices) { const [a, b] = v.words; if (!v.clip.media || heardNow.some((x) => x.clip.media === v.clip.media && Math.min(b, x.words?.[1] ?? x.src_out) - Math.max(a, x.words?.[0] ?? x.src_in) > (b - a) * 0.4)) continue; note.choose(`${v.shot.id}: what was heard with it, ${v.clip.name} ${a.toFixed(1)} to ${b.toFixed(1)} s, is not heard any more`); }
  clashes(heardNow, ends, fps, note, (v) => v.changed || !v.row);
  // The new list of every part something is new in.
  heardNow.forEach((v) => { v.fps = fps; if (!v.id) { const n = Math.max(0, ...heardNow.map((x) => Number(/^A(\d+)$/.exec(x.id ?? '')?.[1] ?? 0))); v.id = `A${n + 1}`; } });
  const laid = { shots: out, voices: heardNow, music, spans, song: null, asks: {}, way: {}, from: 0, to: ends };
  const order = lists.parts.map((p) => p.name).filter((p) => out.some((s) => s.part === p));
  const gone = lists.parts.filter((p) => p.list.rows.length && !order.includes(p.name)).map((p) => p.name);
  if (gone.length) note.choose(`${gone.join(', ')} has no shot left, so it is no part of the film any more`);
  const parts = order.map((name) => {
    const own = out.filter((s) => s.part === name);
    const { rows, frames, again } = rowsOf(name, { shots: out, voices: heardNow, songs: music, fps, film: lists, note, by_id: know.by_id, tail: name === order.at(-1) ? tail : 0 });
    const list = lists.parts.find((p) => p.name === name).list;
    const text = new Map(own.filter((s) => s.changed || (s.said && !s.by_hand)).map((s) => [s.id, s.changed ? tellLine({ ...s.line, clip: s.line.clip }) : s.said]));
    for (const [id, t] of soundsSaid({ voices: heardNow.filter((v) => v.ours || v.changed || !v.row), music: music.filter((m) => m.ours) }, name)) text.set(id, t);
    for (const [id, m] of again) if (m.ours) text.set(id, SONG_SAID);
    else text.delete(id);
    const heads = list.heads.map((h) => ({ ...h, text: h.kind === 'song' && soundOnly ? together(h, songs.at(-1), know) : h.text, at: h.at && !own.some((s) => s.id === h.at) ? own[0].id : h.at }));
    const was = lists.parts.find((p) => p.name === name).text;
    const bare = listText(rows, { heads, said: text });
    const now = listText(rows, { heads, said: text, others: othersIn(was, sameRows(was ?? '', bare)) });
    // A part in which nothing is new is not written.
    const remarks = (t) => t.split('\n').filter((l) => l.startsWith('#')).join('\n');
    return { name, text: was && (sameRows(was, now) || sameList(was, now)) && remarks(was) === remarks(now) ? null : now, frames, rows };
  });
  const names = out.filter((s) => s.changed).map((s) => called(s));
  const left = list.filter((e) => e.gone && !e.instead).map((e) => called(e.gone));
  const stays = out.length - names.length;
  const went_to = gone_to.map(({ s, old, next }) => `${called(old)}${s.id !== old.id || s.part !== old.part ? `, now ${s.part} ${s.id}` : ''}, ${next ? `after ${count.get(plain(next.id)) > 1 ? `${next.part} ${next.id}` : next.id}` : 'first of all'}`);
  const before = [[saidBefore({ names, left, went: went_to, stays, longer, fps, mixed: songs.length > 0 && parts.some((p) => p.text !== null) }), stays && !songs.length ? soundStays({ shots: out.filter((s) => !s.changed), voices: heardNow, was: film.music, now: music, fps }) : null].filter(Boolean).join(' ')];
  return { laid: [laid], parts, rate: { rate: lists.rate, fps }, film: lists, frames: ends, small: true, before, names, left, went: went_to, longer, only: (s) => s.changed, by_hand: handIn(film, changes ? [] : list.filter((e) => e.gone).map((e) => e.gone)) };
}
// The first line of the answer: what is new, what is out, and how many stay.
export function saidBefore({ names, left, went = [], stays, longer, fps, mixed = false }) {
  const rest = names.length || left.length ? `The other ${stays} ${stays === 1 ? 'shot stays as it was' : 'shots stay as they were'}, frame for frame` : went.length ? `Each of the ${stays} shots is as it was, frame for frame` : `All ${stays} shots stay as they were, frame for frame`;
  const by = longer ? `, and the film is ${(Math.abs(longer) / fps).toFixed(2)} s ${longer > 0 ? 'longer' : 'shorter'}` : '';
  return [mixed && !names.length ? 'The sound is mixed anew.' : null, names.length ? `Laid anew: ${names.join(', ')}.` : null, left.length ? `Taken out: ${left.join(', ')}.` : null, went.length ? `Moved: ${went.join('; ')}.` : null, stays ? `${rest}${by}.` : null].filter(Boolean).join(' ');
}
