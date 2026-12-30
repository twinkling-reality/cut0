// `cut0 kit voices <dir>`: every line that somebody says in the cut as its lists stand now, and how far the voice stands
// over all that is heard with it. It is measured on the sounds as the kit mixes them (render-part.mjs), each alone, so
// nothing has to be made first. A measure and no fault: whether a voice is to be heard is the film's to say.
//
// The words are here where they are shared, and else only when somebody talks, as in `cut0 kit footage`.
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { createGraphDoor } from '../door-graph.mjs';
import { hearing } from '../film-sound.mjs';
import { projectClipProfiles } from '../footage/profile-cache.mjs';
import { marksMoved } from '../loudness-marks.mjs';
import { nobodyIn, parseInsideTsv, partsIn, saidOfPiece } from '../made-pieces.mjs';
import { ffmpeg } from '../media.mjs';
import { clipOfRow, readSentFilmTimeline } from '../sent-films.mjs';
import { speechMetaOfProject } from '../speech-meta.mjs';
import { SPEECH_ASK } from '../speech-switch.mjs';
import { versionShotsOf } from '../version-shots.mjs';
import { wordsByClip } from '../words-read.mjs';
import { laughsInLists, partsHeard } from './cut-sounds.mjs';
import { mixArgs } from './render-part.mjs';

const LEAST_S = 0.15; // of a line: a shorter piece of it is not heard as words, and no shorter end is missed
const SILENT = -70; // LUFS, under which nothing is heard
const AT_ONCE = 4;

const s1 = (x) => Math.round(x * 10) / 10;
const clock = (s) => { const t = Math.round(s * 10); return `${Math.floor(t / 600)}:${String(Math.floor((t % 600) / 10)).padStart(2, '0')}.${t % 10}`; };

// The lines of each clip that a reader may know of: [{ in_s, out_s, text? }] by asset.
function linesOf(store, project, reader) {
  const by = new Map();
  for (const l of speechMetaOfProject(store, project, { limit: Infinity, told: false }, reader).lines) by.set(l.asset, [...by.get(l.asset) ?? [], { in_s: l.in_s, out_s: l.out_s }]);
  if (!reader.speechSeen(project, 'P')) return by;
  for (const [asset, c] of projectClipProfiles(store, project, reader).clips) {
    const said = c.facts.filter((f) => f.kind === 'speech' && f.value?.text).map((f) => ({ in_s: f.from_s, out_s: f.to_s, text: f.value.text }));
    if (said.length) by.set(asset, said);
  }
  return by;
}

// How loud a sound is along the part, alone and as it is mixed: power(from_s, to_s), its mean over those seconds.
async function loudAlong(h, fps) {
  const frames = h.rec_out - h.rec_in;
  const heard = hearing();
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...mixArgs([{ ...h, rec_in: 0, rec_out: frames, row: { ...h.row, keys: marksMoved(h.row.keys, -h.rec_in) } }], frames, fps, heard.filter), '-f', 'null', '-'], { onLine: heard.onLine });
  const along = heard.along();
  const begins = h.rec_in / fps + (along?.t0 ?? 0);
  return (from, to) => {
    if (!along) return 0;
    const n = Math.max(1, Math.round((to - from) / along.step));
    let sum = 0;
    for (let i = 0; i < n; i++) { const v = along.values[Math.round((from + (i + 0.5) * along.step - begins) / along.step)]; if (v > SILENT) sum += 10 ** (v / 10); }
    return sum / n;
  };
}

// The lines that are said in a part: [{ line, asset, from, to, in_s, out_s, by }], in frames of the part. by: the sounds
// they are heard in. A line that goes on in the next shot, or is heard in two sounds at once, is one line.
function saidIn(heard, linesFor, fps) {
  const out = [];
  for (const h of heard) {
    // A shot at another speed has its sound as it was recorded: the kit slows pictures alone.
    const to_s = h.src_in + (h.rec_out - h.rec_in) / fps;
    for (const line of linesFor(h)) {
      const [a, b] = [Math.max(line.in_s, h.src_in), Math.min(line.out_s, to_s)];
      if (b - a < LEAST_S) continue;
      const [from, to] = [a, b].map((x) => h.rec_in + (x - h.src_in) * fps);
      const on = out.find((x) => x.line === line && from <= x.to + 1 && to >= x.from - 1);
      if (!on) { out.push({ line, from, to, in_s: a, out_s: b, by: [h] }); continue; }
      Object.assign(on, { from: Math.min(on.from, from), to: Math.max(on.to, to), in_s: Math.min(on.in_s, a), out_s: Math.max(on.out_s, b) });
      on.by.push(h);
    }
  }
  return out.sort((x, y) => x.from - y.from);
}

// What is inside a finished piece that a list plays: the INSIDE.tsv beside the list or in a folder over it, else what cut0 found
// (made-pieces.mjs). Gives of(file, list) -> [{ asset | media, in, out, from_s, to_s }] in seconds of the piece, or null where nothing is known.
function insideOf(store, project, root, fps) {
  const made = versionShotsOf(store).madeNamed(project); const read = new Map();
  const tableIn = (dir) => { if (!read.has(dir)) { const f = path.join(dir, 'INSIDE.tsv'); read.set(dir, fs.existsSync(f) ? parseInsideTsv(fs.readFileSync(f, 'utf8')) : null); } return read.get(dir); };
  return (file, list) => {
    for (let d = path.dirname(list); !path.relative(root, d).startsWith('..'); d = path.dirname(d)) { const said = saidOfPiece(tableIn(d), file); if (said) return said.map((x) => ({ media: x.media, in: x.in, out: x.out, from_s: x.from / fps, to_s: x.to / fps })); if (d === path.dirname(d)) break; }
    const parts = made.of(file)?.parts?.filter((p) => p.sure !== false) ?? []; return parts.length ? parts : null;
  };
}

// spans: [[from_s, to_s]] of the film, where only what is said there is asked for; since: the cut that was sent of which they are what is another.
export async function voicesIn(store, project, dir, { spans = null, since = null } = {}) {
  const root = path.resolve(dir);
  const tl = readSentFilmTimeline(store, project, { working: true, root, lists: true });
  if (!tl?.parts.some((p) => p.list)) throw new Said(`${root} has no lists of shots yet. cut0 kit lay makes them from a story in words.`);
  const reader = createGraphDoor({ store }).reader();
  const lines = linesOf(store, project, reader);
  const clipOf = clipOfRow(store, project, root);
  const found = []; const states = wordsByClip(store, project); const failed = new Map(); // clips whose words could not be read, and why
  const listened = (id) => { const x = states.get(id); return !x || !['not_read', 'no_file'].includes(x.state); }; const unheard = new Set(); // clips that are heard in it, and that nobody listened to yet
  const wanted = new Map(); // each sound that has to be measured, and what is found of it
  const insideAt = insideOf(store, project, root, tl.fps); const inside = []; const closed = new Set(); // the lines that lie in finished pieces, and the pieces nothing is known of
  const asked = (a, b) => !spans || spans.some(([x, y]) => a < y - 0.02 && b > x + 0.02);
  const parts = await partsHeard(tl, root);
  for (const { part, begins, heard } of parts) {
    // A song is no voice over itself.
    const linesFor = (h) => (h.row.role === 'music' ? [] : lines.get(clipOf(h.row.file, h.row.media)) ?? []);
    // Whether a clip was listened to for what is said in it (words-read.mjs). Of one that is held back it is not said that it was not.
    for (const h of heard) {
      const id = h.row.role === 'music' ? null : clipOf(h.row.file, h.row.media);
      if (!id || (spans && !spans.some(([a, b]) => begins + h.rec_in / tl.fps < b - 0.02 && begins + h.rec_out / tl.fps > a + 0.02))) continue;
      const file = path.basename(h.file); if (!listened(id)) unheard.add(file); if (states.get(id)?.state === 'failed') failed.set(file, states.get(id).why);
    }
    const list = tl.parts.find((p) => p.name === part).list;
    for (const h of heard) {
      const [a, b] = [begins + h.rec_in / tl.fps, begins + h.rec_out / tl.fps]; if (nobodyIn(h.row.role, h.row.file ?? h.row.media) || clipOf(h.row.file, h.row.media) || !asked(a, b)) continue;
      const file = path.basename(h.file); const known = insideAt(h.row.file ?? h.row.media, list); if (!known) { closed.add(file); continue; }
      for (const p of partsIn({ in_s: h.src_in, from_s: a, to_s: b, speed: 1 }, known)) {
        const id = p.asset ?? clipOf(null, p.media); if (!id) continue; if (!listened(id)) unheard.add(p.media ? path.basename(p.media) : file);
        const k = (p.to_s - p.from_s) / (p.out - p.in);
        for (const line of lines.get(id) ?? []) {
          const [from, to] = [Math.max(line.in_s, p.in), Math.min(line.out_s, p.out)]; if (to - from < LEAST_S) continue;
          const [from_s, to_s] = [from, to].map((x) => p.from_s + (x - p.in) * k); if (!asked(from_s, to_s)) continue;
          const was = inside.find((x) => x.line === line && from_s <= x.to_s + 1.5 / tl.fps && to_s >= x.from_s - 1.5 / tl.fps); if (was) { was.from_s = Math.min(was.from_s, from_s); was.to_s = Math.max(was.to_s, to_s); continue; }
          inside.push({ line, part, from_s, to_s, piece: file, ...(p.media ? { clip: path.basename(p.media) } : {}) });
        }
      }
    }
    for (const x of saidIn(heard, linesFor, tl.fps)) {
      if (spans && !spans.some(([a, b]) => begins + x.from / tl.fps < b - 0.02 && begins + x.to / tl.fps > a + 0.02)) continue;
      const besides = heard.filter((h) => !x.by.includes(h) && h.rec_in < x.to && h.rec_out > x.from);
      for (const h of [...x.by, ...besides]) wanted.set(h, null);
      found.push({ ...x, part, begins, besides });
    }
  }
  const left = [...wanted.keys()];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let h; (h = left.shift());) wanted.set(h, await loudAlong(h, tl.fps)); }));
  const inParts = found.map((x) => { const [from, to] = [x.from / tl.fps, x.to / tl.fps]; const power = (list) => list.reduce((n, h) => n + wanted.get(h)(from, to), 0); return { ...x, voice: power(x.by), rest: power(x.besides) }; });
  // One that goes on over the border of two parts is one line.
  const whole = []; const at = (x, k) => x.begins + x[k] / tl.fps;
  for (const x of inParts) {
    const was = whole.find((y) => y.last.part !== x.part && y.line === x.line && Math.abs(at(y.last, 'to') - at(x, 'from')) < 1 / tl.fps && Math.abs(y.out_s - x.in_s) < 1.5 / tl.fps); if (!was) { whole.push({ ...x, last: x }); continue; }
    const [a, b] = [was.out_s - was.in_s, x.out_s - x.in_s]; Object.assign(was, { voice: (was.voice * a + x.voice * b) / (a + b), rest: (was.rest * a + x.rest * b) / (a + b), out_s: x.out_s, to: was.to + x.to - x.from, last: x });
  }
  const told = whole.map((x) => {
    const [from, to] = [x.from / tl.fps, x.to / tl.fps]; const { voice, rest } = x;
    const most = x.besides.map((h) => [path.basename(h.file), wanted.get(h)(from, to)]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([n]) => n);
    const [before, after] = [x.in_s - x.line.in_s, x.line.out_s - x.out_s];
    return {
      part: x.part, from_s: s1(x.begins + from), to_s: s1(x.begins + to), clip: path.basename(x.by[0].file), ...(x.line.text ? { text: x.line.text } : {}),
      over_db: voice > 0 && rest > 0 ? s1(10 * Math.log10(voice / rest)) : null, ...(voice > 0 ? {} : { silent: true }), with: [...new Set(most)],
      ...(before > LEAST_S ? { missing_before_s: s1(before) } : {}), ...(after > LEAST_S ? { missing_after_s: s1(after) } : {}),
    };
  });
  const shared = reader.speechSeen(project, 'P');
  const within = inside.sort((a, b) => a.from_s - b.from_s).map(({ line, ...x }) => ({ ...x, from_s: s1(x.from_s), to_s: s1(x.to_s), ...(line.text ? { text: line.text } : {}) }));
  const laughs = laughsInLists(store, project, parts, { fps: tl.fps, clipOf, reader, spans });
  return { project, words_shared: shared, ...(!shared && (told.length || within.length) ? { ask_for_words: SPEECH_ASK } : {}), lines: told, ...(within.length ? { inside: within } : {}), ...(closed.size ? { not_known_inside: [...closed] } : {}), ...(unheard.size ? { not_listened_to: [...unheard] } : {}), ...(failed.size ? { could_not_be_read: Object.fromEntries(failed) } : {}), ...(laughs.found.length ? { laughs_cut: laughs.found } : {}), line: [page(told, shared, since, [...unheard], [...failed], within, [...closed]), laughs.line].filter(Boolean).join('\n') };
}

const overSaid = (x) => {
  if (x.silent) return 'the voice is not heard';
  if (x.over_db === null) return 'nothing else is heard';
  const n = Math.round(Math.abs(x.over_db));
  return `${n === 0 ? 'as loud as' : `${n} dB ${x.over_db > 0 ? 'over' : 'under'}`} ${x.with[0]}${x.with.length > 1 ? ` and ${x.with.length - 1} more` : ''}`;
};
// Where a clip was not listened to yet, somebody may well talk: that is said, and not that nobody does.
function page(told, shared, since, unheard, failed, inside, closed) {
  const shut = failed.length ? `What is said could not be read in ${failed.slice(0, 4).map(([file, why]) => `${file} (${why})`).join(', ')}${failed.length > 4 ? ` and ${failed.length - 4} more` : ''}: somebody may talk there too.` : null;
  const open = [unheard.length ? `${unheard.length === 1 ? 'One clip' : `${unheard.length} clips`} whose sound is in it ${unheard.length === 1 ? 'was' : 'were'} not listened to for words yet (${unheard.slice(0, 4).join(', ')}${unheard.length > 4 ? ` and ${unheard.length - 4} more` : ''}), so somebody may talk there too. cut0 does that while it runs: ask again then.` : null, shut].filter(Boolean).join(' ');
  const shutIn = closed.length ? `What is inside ${closed.slice(0, 4).join(', ')}${closed.length > 4 ? ` and ${closed.length - 4} more` : ''} is not known, so somebody may talk there. An INSIDE.tsv beside the lists says it (file, media, in, out, from, to).` : null;
  const pieces = inside.length ? [`${inside.length === 1 ? 'One line lies' : `${inside.length} lines lie`} in clips that a finished piece is made of. Whether each is heard in the piece, and how far over the music, is not measured: listen to it.`, ...inside.map((x) => [`${clock(x.from_s)} to ${clock(x.to_s)}`, `inside ${x.piece}`, x.clip ?? null, x.text ?? null].filter(Boolean).join('  '))] : [];
  if (!told.length && (pieces.length || shutIn)) return [...pieces, shutIn, open || null, pieces.length && !shared ? `What people say is not shared with you, so here is only when somebody talks. ${SPEECH_ASK}` : null].filter(Boolean).join('\n');
  if (!told.length) return `Nobody talks in ${since ? `what is another than in ${since}` : 'the cut'}, as far as cut0 knows.${open ? ` ${open}` : ''}`;
  const low = told.filter((x) => x.over_db !== null).sort((a, b) => a.over_db - b.over_db)[0];
  return [
    `${told.length === 1 ? 'One line is' : `${told.length} lines are`} said in ${since ? `what is another than in ${since}, as the lists stand` : 'the cut as its lists stand'} now. After each, how far the voice stands over all that is heard with it, as it is mixed.${low ? ` Lowest: ${clock(low.from_s)}, ${overSaid(low)}.` : ''} It is a measure, and no fault.`,
    ...(open ? [open] : []),
    ...(shared ? [] : [`What people say is not shared with you, so here is only when somebody talks. ${SPEECH_ASK}`]),
    ...told.map((x) => {
      const cut = [x.missing_before_s ? `its first ${x.missing_before_s} s cut off` : null, x.missing_after_s ? `its last ${x.missing_after_s} s cut off` : null].filter(Boolean).join(', ');
      return [`${clock(x.from_s)} to ${clock(x.to_s)}`, overSaid(x), x.clip, x.text ?? null, cut || null].filter(Boolean).join('  ');
    }),
    ...pieces, ...(shutIn ? [shutIn] : []),
  ].join('\n');
}
