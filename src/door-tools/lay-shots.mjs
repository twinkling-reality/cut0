// `lay_shots`: what `cut0 kit lay` does, for an agent that has cut0's tools and no shell. A story in words goes in, the lists of
// the film come back as text, and as the cut list that export_fcpxml takes. Clips are named by their ids, as everywhere in what
// cut0's tools say; nothing is written, and no file is read but the sound of a song that has to be joined.
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { CHANGE_IS, LINE_IS } from '../kit/lay-read.mjs';
import { looksLikeFile } from '../door-filter.mjs';
import { spansOutside } from '../holds.mjs';
import { marksOf } from '../loudness-marks.mjs';
import { Refusal, checkProjectId, isStr, unknownFields } from '../refusal.mjs';

const MOST = 200000; // letters of a story, and of all lists together
const MOST_LINES = 500; // of a story: twenty thousand shots would take cut0's memory for minutes
const listShape = { type: 'object', required: ['part', 'text'], additionalProperties: false, properties: { part: { type: 'string' }, text: { type: 'string', description: 'the list as it was given to you, with the lines that begin with #' } } };
export const LAY_SHOTS_TOOL = {
  name: 'lay_shots', title: 'Lay out a film from a story in words',
  description: `The first cut from a story: one line for each shot, and cut0 works out the frames (cuts on beats, whole sentences, what has to land, the song down under voices, faces in the frame). It picks no clip: name each by its asset id. ${LINE_IS} Over them: song <asset id>, 90 s, big at 52 s, ends with the song. A part: # its name. `
    + `With lists, as this tool gave them, it changes only what the story names: ${CHANGE_IS} V5 may be 0:26 or "words said in it", and what is new half as long, 1 s shorter or no music. Also: Monday on the beat; film at most 4:20; last words "...". Gives lists, one for each part, to hand in again; cut_list, for export_fcpxml, when that is true; what could not be had; and what was chosen where nothing was said. Nothing is written. With a shell in the film's folder, use cut0 kit lay.`,
  inputSchema: {
    type: 'object', required: ['project', 'story'], additionalProperties: false,
    properties: { project: { type: 'string' }, story: { type: 'string' }, lists: { type: 'array', items: listShape, description: 'the lists that are there, in the order of the film. To change shots of one part its list alone is enough' }, cut_list: { type: 'boolean', description: 'true to have the whole film as export_fcpxml takes it' } },
  },
  annotations: { readOnlyHint: true },
};

export async function layShots(a, { store, reader }) {
  checkProjectId(a.project); const bad = unknownFields(a, Object.keys(LAY_SHOTS_TOOL.inputSchema.properties), { what: 'lay_shots' }); if (bad.length) throw new Refusal(bad);
  if (!isStr(a.story) || !a.story.trim()) throw new Refusal({ field: 'story', fix: `story is the film in words, one line for each shot. ${LINE_IS}` });
  const lists = a.lists ?? []; if (!Array.isArray(lists) || lists.some((l) => !l || !isStr(l.part) || !isStr(l.text) || unknownFields(l, ['part', 'text']).length)) throw new Refusal({ field: 'lists', fix: 'lists is [{"part": "Ending", "text": "<the list>"}], in the order of the film.' });
  if (a.story.length + lists.reduce((n, l) => n + l.text.length, 0) > MOST) throw new Refusal({ field: 'story', fix: `the story and the lists together are at most ${MOST} letters: send the parts one after the other.` }, 413);
  const said = a.story.split(/\r?\n/).filter((l) => l.trim()).length; if (said > MOST_LINES) throw new Refusal({ field: 'story', fix: `the story has ${said} lines, and at most ${MOST_LINES} are laid at once: send the parts one after the other.` }, 413);
  // What an agent is told holds no file's name: a list with one in it would come back as a blank.
  for (const [field, texts] of [['story', [a.story]], ['lists', lists.flatMap((l) => [l.part, l.text])]]) for (const text of texts) { const n = text.split(/\r?\n/).findIndex((l) => looksLikeFile(l)); if (n >= 0) throw new Refusal({ field, fix: `line ${n + 1} looks as if it named a file. Name a clip by its asset id, and in a reason say it in words, without a file's name or a path.` }); }
  const { layTold } = await import('../kit/lay.mjs'); // when it is asked for: what it reads by needs the list of tools itself
  try {
    const { made, know, ...out } = await layTold({ store, project: a.project, root: path.parse(process.cwd()).root, reader, story: a.story, lists });
    if (a.cut_list !== true) return out;
    const not = []; const cut_list = cutListOf(made.parts.map((p) => ({ name: p.name, frames: p.frames, rows: p.rows ?? parseEditTableTsv(lists.find((l) => l.part === p.name).text).rows })), { fps: made.rate.fps, film: made.film, clip: (id) => know.clip(id).clip ?? null, not });
    return { ...out, cut_list, rate: made.rate.rate, ...(not.length ? { not_in_cut_list: not } : {}) };
  } catch (e) { if (e instanceof Said) throw new Refusal({ field: 'story', fix: e.message }); throw e; }
}

const r4 = (x) => Math.round(x * 1e4) / 1e4;
// The rows of the parts, one after another, as a cut list: the pictures in a line, every sound under them at its second. not: what a
// cut list has no word for, a line for each.
export function cutListOf(parts, { fps, film, clip = () => null, not = [] }) {
  const size = (id) => { const c = clip(id); return c?.width ? [c.width, c.height] : null; };
  const spine = []; const connected = []; let begins = 0; const s = (f) => r4(f / fps); const sound = (r) => ({ ...(typeof r.level_db === 'number' ? { volume_db: r.level_db } : {}), ...(r.fade_in ? { fade_in_s: s(r.fade_in) } : {}), ...(r.fade_out ? { fade_out_s: s(r.fade_out) } : {}) });
  // No two sounds at once in one lane.
  const busy = new Map(); const laneFor = (first, from, to) => { let lane = first; while ((busy.get(lane) ?? 0) > from && lane > -15) lane -= 2; busy.set(lane, to); return lane; };
  for (const p of parts) {
    let at = 0; const of = { fps, clip, not: (r, text) => not.push(`${r.row}${parts.length > 1 ? ` of ${p.name}` : ''} ${text}`) };
    for (const r of p.rows.filter((x) => x.kind !== 'snd').sort((x, y) => x.rec_in - y.rec_in)) {
      if (r.rec_in > at) spine.push({ kind: 'gap', duration: s(r.rec_in - at) }); at = r.rec_out; if (r.kind !== 'pic') { if (r.kind === 'title') of.not(r, `is a title${r.note ? ` (${r.note})` : ''}, which a cut list has no word for: it is black there`); spine.push({ kind: 'gap', duration: s(r.rec_out - r.rec_in) }); continue; }
      const [, how, n] = /^(dissolve|fade):(\d+)$/.exec(r.trans_out ?? '') ?? []; const [from, to] = atFullSpeed(r, of); spine.push({ asset: r.media, in: from, out: to, ...(r.note ? { note: r.note } : {}), ...(r.level_db === 'mute' ? { volume_db: -96 } : sound(r)), ...framed(r, size(r.media), film) });
      const left = r.rec_out - r.rec_in - Math.round((to - from) * fps); if (left > 1) spine.push({ kind: 'gap', duration: s(left) });
      if (how === 'dissolve') spine.push({ kind: 'transition', duration: s(Number(n)) });
      if (how === 'fade') of.not(r, 'does not go to black there');
    }
    if (p.frames > at) spine.push({ kind: 'gap', duration: s(p.frames - at) });
    for (const r of p.rows.filter((x) => x.kind === 'snd')) connected.push({ lane: laneFor(r.role === 'music' ? -2 : -1, begins + r.rec_in, begins + r.rec_out), at_s: s(begins + r.rec_in), asset: r.media, in: r.src_in, out: r.src_out, role: r.role, ...sound(r), ...(r.keys ? { volume_keyframes: marksOf(r.keys).filter(([f]) => f >= r.rec_in && f <= r.rec_out).map(([f, db]) => ({ at_s: s(f - r.rec_in), db: r4(db + (Number(r.level_db) || 0)) })) } : {}) });
    begins += p.frames;
  }
  return { spine, connected };
}
// The seconds of a shot at another speed, which a cut list cannot say, at full speed: as many as its place is long, or all after it
// would come at another time than its sound. Nothing the person keeps to themselves is among them.
function atFullSpeed(r, { fps, clip, not }) {
  if (!r.speed || r.speed === 100) return [r.src_in, r.src_out];
  const c = clip(r.media); const long = (r.rec_out - r.rec_in) / fps; const hold = (Array.isArray(c?.hold) ? c.hold : []).map(([a, b]) => [a - 0.042, b + 0.042]);
  const [a, b] = spansOutside([[0, c?.seconds ?? r.src_out]], hold).find(([x, y]) => r.src_in >= x - 0.05 && r.src_in < y) ?? [r.src_in, r.src_out];
  const from = Math.max(a, Math.min(r.src_in, b - long)); const to = Math.min(b, from + long); not(r, `plays at full speed there and not at ${Math.round(r.speed)}%: ${r4(from)} to ${r4(to)} s of its clip${to - from < long - 1.5 / fps ? ', and black after it, as the clip has no more there' : ''}`);
  return [r4(from), r4(to)];
}

// How a picture sits in the frame: the list crops first and fills the frame with what is left, a cut list fills it with the whole.
function framed(r, is, { width: W, height: H }) {
  const [l, right, t, b] = ['crop_l', 'crop_r', 'crop_t', 'crop_b'].map((k) => (Number(r[k]) || 0) / 100); const moved = r.scale > 100 || r.pos_x || r.pos_y; if (!is || (!moved && !l && !right && !t && !b)) return r.framing === 'fit' ? { framing: 'fit' } : { framing: 'fill' };
  const [w, h] = is; const by = r.framing === 'fit' ? Math.min : Math.max; const k = by(W / (w * (1 - l - right)), H / (h * (1 - t - b))) * ((r.scale || 100) / 100); const whole = by(W / w, H / h);
  const x = (Number(r.pos_x) || 0) - ((l - right) / 2) * w * k; const y = (Number(r.pos_y) || 0) + ((t - b) / 2) * h * k; const crop = Object.fromEntries([['left', l * w], ['right', right * w], ['top', t * h], ['bottom', b * h]].filter(([, v]) => v > 0).map(([side, v]) => [side, r4((v / h) * 100)]));
  return { framing: r.framing === 'fit' ? 'fit' : 'fill', transform: { scale: r4(k / whole), position: [r4((x / H) * 100), r4((y / H) * 100)] }, ...(Object.keys(crop).length ? { crop } : {}) };
}
