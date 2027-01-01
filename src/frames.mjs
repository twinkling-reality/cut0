// Frames for an agent's own eyes: look_at_frames gives small still pictures of a range of a clip, each
// with its exact time, beside the words spoken there and the loud moments. This is the one way
// pictures of the footage go to an agent, and from there to whoever runs its model, so:
//
//   the owner's setting share.frames, for each film, off until the owner turns it on. No other
//     setting turns it on, and it turns on no other: words come only with share.speech.
//   at most share.frames_call pictures a call and share.frames_day a film a day, which only the
//     owner can raise; what is being made counts, so calls side by side stay under it too.
//   nothing of a held clip or a held range, asked again once the picture is made.
//   every send is written down before it is answered: when, which clip, which times, how many, and to
//     which chat (frames-sent.jsonl in the data folder). One that cannot be written is not sent.
//   to show the person something is another tool's work (show_footage): the answer says so.
//
// The pictures are in the MCP answer alone. They are not in the facts this returns, so they are in no
// log, and no other way of calling the tool gives them. They are never written to disk.
//
//   GET /api/board/frames-sent?project=   how many have gone, and the newest sends: the owner's read
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Refusal, checkProjectId, isStr, didYouMean } from './refusal.mjs';
import { ASSET_ID, round6 } from './records.mjs';
import { seconds } from './time.mjs';
import { ffmpeg, inputOf, withQos, withReadCheck } from './media.mjs';
import { pictures, ppmOf } from './on-chip.mjs';
import { digitsKept, laid, rawOf } from './kit/sheets.mjs';
import { smallCopyOf } from './small-copies.mjs';
import { neverOf, saidOfClip } from './keep-out.mjs';
import { openRegularNoFollow } from './io-safe.mjs';
import { looksLikeFile } from './door-filter.mjs';
import { loadProjectLabelContext } from './clip-labels.mjs';
import { wordsIn, loudIn, clock } from './stretch-facts.mjs';
import { SPEECH_SWITCH } from './speech-switch.mjs';
import { openGate } from './heavy/gate.mjs';

export const FRAMES = 'share.frames';
// The settings as the owner's Settings names them.
export const FRAMES_AT = 'Settings, Permissions, "Still Pictures"';
// What an agent asks the person, once, before it looks at a still that was made on this Mac.
export const FRAMES_ASK = `Look at one only when the person allows it. Ask once, in one sentence: "May I look at still pictures of your footage? In cut0: ${FRAMES_AT.replaceAll('"', '')}."`;
export const A_CALL = 12;
export const A_DAY = 120;
const COUNT = 6;
export const EDGE = 480;
const ON_SHEET = 400; // the longer side of a still on a sheet
const AT_ONCE = 3;
const FRAME_MS = 30000;
// Answers made and not yet picked up by the MCP side; past it the oldest is dropped.
const WAITING = 8;
const LOG_MAX = 64 * 1024 * 1024;

export const FRAMES_TOOL = {
  name: 'look_at_frames',
  title: 'See frames yourself',
  description: 'Get small still pictures of a range of one clip for your own eyes, each with its exact time, beside the words and loud moments there; off until the owner allows it for the film, and counted. To show footage to the person, call show_footage instead.',
  inputSchema: {
    type: 'object', required: ['project', 'asset'], additionalProperties: false,
    properties: {
      project: { type: 'string' },
      asset: { type: 'string', description: 'the clip\'s id, its number or its whole file name' },
      in: { type: ['number', 'string'], description: 'seconds from the start of the clip; the start when left out' },
      out: { type: ['number', 'string'], description: 'seconds, later than in; the end when left out' },
      count: { type: 'integer', minimum: 1, description: `how many, spread evenly from the first frame to the last (${COUNT} when left out)` },
      every: { type: 'number', exclusiveMinimum: 0, description: 'in place of count: one every this many seconds' },
      sheet: { type: 'boolean', description: 'true: all of them side by side in one picture, each with its second on it' },
    },
  },
  annotations: { readOnlyHint: true },
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const dayOf = (ms) => { const t = new Date(ms); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };

export function createFrames({ store, dataDir, fileFor, small = null, pathOf = null, roots = () => [], log = () => {}, now = () => Date.now(), heavy = openGate }) {
  const file = path.join(dataDir, 'frames-sent.jsonl');
  const making = new Map(); // a project's pictures being made now
  const waiting = new Map(); // an answer's id: its pictures, until the MCP side takes them
  const isOn = (project) => store.settingOf(project, FRAMES) === true;
  const most = (project) => ({ call: store.settingOf(project, 'share.frames_call') ?? A_CALL, day: store.settingOf(project, 'share.frames_day') ?? A_DAY });

  // ---------- what was sent ----------

  // Every send, oldest first. A file that is there and cannot be read stops the sending.
  function sends() {
    let text;
    try { text = openRegularNoFollow(file, { maxBytes: LOG_MAX, encoding: 'utf8' }); } catch (e) {
      if (e?.code === 'ENOENT') return [];
      log(`frames sent: ${e.message}`);
      throw new Refusal({ field: 'tool', fix: 'cut0 cannot read its list of the pictures it sent, so it sends none. Say so to the owner.' }, 503);
    }
    const out = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      try { const r = JSON.parse(line); if (Number.isInteger(r?.count) && typeof r.project === 'string') out.push(r); } catch { /* a line cut short by a stop */ }
    }
    return out;
  }
  const sentToday = (project, list) => { const day = dayOf(now()); return list.filter((r) => r.project === project && r.day === day).reduce((n, r) => n + r.count, 0); };
  function writeDown(rec) {
    let fd;
    try {
      fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
      // A line a stop cut short is closed first.
      const { size } = fs.fstatSync(fd);
      const last = Buffer.alloc(1);
      if (size) fs.readSync(fd, last, 0, 1, size - 1);
      fs.writeSync(fd, `${size && last[0] !== 10 ? '\n' : ''}${JSON.stringify(rec)}\n`);
      fs.fsyncSync(fd);
    } catch (e) {
      log(`frames sent: ${e.message}`);
      throw new Refusal({ field: 'tool', fix: 'cut0 could not write down what it was about to send, so it sent nothing. Say so to the owner.' }, 503);
    } finally { if (fd !== undefined) fs.closeSync(fd); }
  }

  // ---------- the pictures ----------

  const heldAt = (asset, t) => { const h = store.heldOf(asset); return h === true || (Array.isArray(h) && h.some(([a, b]) => t >= a && t < b)); };
  // Nor is there one of what is never to be used in this film (keep-out.mjs).
  const neverAt = (project, asset, t) => { const l = neverOf(store, project).get(asset); return l === true || (Array.isArray(l) && l.some(([a, b]) => t >= a && t < b)); };
  // The first frame at or after a time, with the time it is at, as a JPEG or, for a sheet, as its dots; null where the clip shows none there.
  async function frameAt(source, t, raw = false) {
    let jpeg = [];
    const args = (way) => [
      '-nostdin', '-hide_banner', '-loglevel', 'info', ...way.first, '-copyts', '-start_at_zero', '-ss', t.toFixed(6), ...inputOf(source), '-map', '0:v:0', '-frames:v', '1',
      '-vf', `${way.vf}showinfo,scale='trunc(iw*sar/2)*2':ih,scale='if(gte(iw,ih),min(${raw ? ON_SHEET : EDGE},iw),-2)':'if(gte(iw,ih),-2,min(${raw ? ON_SHEET : EDGE},ih))',setsar=1`,
      '-map_metadata', '-1', ...(raw ? ['-c:v', 'ppm', '-pix_fmt', 'rgb24'] : ['-c:v', 'mjpeg', '-q:v', '4']), '-f', 'image2pipe', 'pipe:1',
    ];
    let said = '';
    const go = () => pictures(source, { long: EDGE, loud: true }, async (way) => {
      jpeg = [];
      const { stderr } = await ffmpeg(args(way), { signal: AbortSignal.timeout(FRAME_MS), onData: (d) => jpeg.push(d) });
      said = stderr;
      return { stderr, got: jpeg.length ? jpeg : null };
    });
    await withQos('utility', () => (pathOf ? withReadCheck({ pathOf, roots }, go) : go()));
    // The frame's own time in the file, counted from where the file starts, in the file's own units.
    const unit = /config in time_base:\s*(\d+)\/(\d+)/.exec(said);
    const at = /\bn:\s*0\s+pts:\s*(-?\d+)/.exec(said);
    const all = Buffer.concat(jpeg); const dots = raw ? ppmOf(all) : null;
    return all.length && unit && at && (!raw || dots) ? { at_s: round6(Math.max(0, (Number(at[1]) * Number(unit[1])) / Number(unit[2]))), ...(raw ? dots : { jpeg: all }) } : null;
  }
  // The stills on one sheet, each with its second in its corner.
  async function sheetFrom(frames) {
    const all = laid(frames.map((f) => ({ ...f, t: Math.round(f.at_s * 100) / 100 })), { drawn: await digitsKept(ON_SHEET) }); const parts = [];
    await ffmpeg([...rawOf(all), '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2pipe', 'pipe:1'], { input: all.sheet, signal: AbortSignal.timeout(FRAME_MS), onData: (d) => { parts.push(d); } });
    return { jpeg: Buffer.concat(parts), width: all.W, height: all.H, across: all.cols };
  }

  // ---------- the tool ----------

  async function look(ctx, a, reader) {
    const extra = Object.keys(a).find((k) => !Object.hasOwn(FRAMES_TOOL.inputSchema.properties, k));
    if (extra !== undefined) throw new Refusal({ field: looksLikeFile(extra) ? 'arguments' : extra.slice(0, 40), fix: `look_at_frames takes project, asset, in, out, sheet and one of count or every.${looksLikeFile(extra) ? '' : didYouMean(extra, Object.keys(FRAMES_TOOL.inputSchema.properties))}` });
    const project = checkProjectId(a.project, 'project');
    store.needProject(project);
    if (!isOn(project)) throw new Refusal({ field: FRAMES, fix: `still pictures for agents are off for this film, and only the owner can turn them on in cut0: ${FRAMES_AT}.` }, 403);
    if (ctx.via !== 'mcp') throw new Refusal({ field: 'tool', fix: 'pictures are given over MCP alone: call look_at_frames there.' }, 400);
    if (!isStr(a.asset) || !ASSET_ID.test(a.asset) || !store.inProject(project, a.asset)) throw new Refusal({ field: 'asset', fix: 'no such clip in this film: give its id, its number or its whole file name.' }, 404);
    const clip = store.getAsset(a.asset);
    if (clip.type !== 'video' || !(clip.duration > 0)) throw new Refusal({ field: 'asset', fix: `${clip.id} is not a clip that plays: there are no frames to take from it.` });
    if (store.heldOf(clip.id) === true) throw new Refusal({ field: 'asset', fix: `${clip.id} is held by the owner; no picture of it is given.` }, 403);
    const out = saidOfClip(store, project, clip.id, { reader }); if (neverOf(store, project).get(clip.id) === true) throw new Refusal({ field: 'asset', fix: `${clip.id} stays out of this film, so no picture of it is given. ${out?.line ?? ''}`.trim() }, 403);
    let from; let to;
    try { from = a.in === undefined ? 0 : seconds(a.in).toNumber(); to = a.out === undefined ? clip.duration : seconds(a.out).toNumber(); } catch { throw new Refusal({ field: 'in', fix: 'in and out are seconds from the start of the clip, as numbers (3.5) or exactly ("7007/2000").' }); }
    if (!(from >= 0) || !(to > from)) throw new Refusal({ field: 'in', fix: 'out is later than in, and in is 0 or more.' });
    if (to > clip.duration + 0.1) throw new Refusal({ field: 'out', fix: `${clip.id} is ${round6(clip.duration)} s long: out is at most that.` });
    to = Math.min(to, clip.duration);

    // Which times, then whether so many may go.
    if (a.count !== undefined && a.every !== undefined) throw new Refusal({ field: 'every', fix: 'give count or every, not both.' });
    if (a.count !== undefined && !(Number.isInteger(a.count) && a.count > 0)) throw new Refusal({ field: 'count', fix: 'count is a whole number, 1 or more.' });
    if (a.every !== undefined && !(Number.isFinite(a.every) && a.every > 0)) throw new Refusal({ field: 'every', fix: 'every is a number of seconds over 0.' });
    if (a.sheet !== undefined && typeof a.sheet !== 'boolean') throw new Refusal({ field: 'sheet', fix: 'sheet is true for one picture of all the stills, or left out.' });
    const limit = most(project);
    const n = a.every !== undefined ? Math.max(1, Math.ceil((to - from) / a.every - 1e-9)) : a.count ?? Math.min(COUNT, limit.call);
    const field = a.every !== undefined ? 'every' : 'count';
    if (n > limit.call) throw new Refusal({ field, fix: `that is ${n} pictures, and the owner allows ${limit.call} a call on this film. Ask for fewer.` }, 403);
    const last = Math.max(from, to - 0.05);
    const times = a.every !== undefined ? Array.from({ length: n }, (_, i) => from + i * a.every) : n === 1 ? [(from + to) / 2] : Array.from({ length: n }, (_, i) => from + (i * (last - from)) / (n - 1));
    const open = times.filter((t) => !heldAt(clip.id, t) && !neverAt(project, clip.id, t)); let shut = times.filter((t) => !heldAt(clip.id, t) && neverAt(project, clip.id, t)).length;
    const sent = sentToday(project, sends());
    const left = limit.day - sent - (making.get(project) ?? 0);
    if (open.length > left) throw new Refusal({ field, fix: `${left > 0 ? `${plural(left, 'picture is', 'pictures are')} left today` : 'none is left today'}: the owner allows ${limit.day} a day on this film. ${left > 0 ? 'Ask for fewer, or say' : 'Say'} so to the owner, who can raise it in cut0, Settings, Permissions.` }, 429);

    making.set(project, (making.get(project) ?? 0) + open.length);
    try {
      // From the small copy where there is one: every picture in it is at the second it has in the clip.
      const copy = small && smallCopyOf(store, clip.id, small); const source = copy ? { path: copy } : fileFor(clip.id);
      if (!source) throw new Refusal({ field: 'asset', fix: `cut0 cannot read the file of ${clip.id} now: the disk it is on may not be connected. Say so to the owner.` }, 409);
      const made = new Map(); // by the time each is at, so two times on one frame give it once
      let late = times.length - open.length - shut;
      for (let i = 0; i < open.length; i += AT_ONCE) {
        const got = await heavy.answer({ kind: 'pictures for an agent' }, () => Promise.all(open.slice(i, i + AT_ONCE).map((t) => frameAt(source.path, t, a.sheet === true).catch((e) => { log(`a frame of ${clip.id}: ${String(e.stderr || e.message).split('\n')[0]}`); return null; }))));
        // A frame is later than the time asked for by less than its own length: it is inside the range too.
        for (const f of got) if (f && f.at_s < to) { if (heldAt(clip.id, f.at_s)) late++; else if (neverAt(project, clip.id, f.at_s)) shut++; else made.set(f.at_s, f); }
      }
      // What the owner changed while they were made counts.
      if (!isOn(project)) throw new Refusal({ field: FRAMES, fix: `still pictures for agents were just turned off for this film, and only the owner can turn them on in cut0: ${FRAMES_AT}.` }, 403);
      const frames = [...made.values()].filter((f) => !heldAt(clip.id, f.at_s)).sort((x, y) => x.at_s - y.at_s);
      if (!frames.length) throw new Refusal({ field: 'in', fix: late ? 'the owner holds all of that range; no picture of it is given.' : shut ? `that range stays out of this film, so no picture of it is given. ${out?.line ?? ''}`.trim() : 'the clip shows no picture in that range.' }, late || shut ? 403 : 409);
      const sheet = a.sheet === true ? await heavy.answer({ kind: 'pictures for an agent' }, () => sheetFrom(frames)) : null;
      const speech = reader.speechSeen(project, 'P');
      const id = `send-${crypto.randomBytes(8).toString('hex')}`;
      const at = now();
      const who = typeof ctx.client?.name === 'string' ? ctx.client.name.slice(0, 60) : null;
      writeDown({ id, time: new Date(at).toISOString(), day: dayOf(at), project, asset: clip.id, in_s: round6(from), out_s: round6(to), count: frames.length, at_s: frames.map((f) => f.at_s), words: speech, chat: ctx.lane, client: who });
      waiting.set(id, sheet ? [sheet.jpeg] : frames.map((f) => f.jpeg));
      for (const k of [...waiting.keys()].slice(0, Math.max(0, waiting.size - WAITING))) waiting.delete(k);
      return {
        id, project, asset: clip.id, in_s: round6(from), out_s: round6(to), duration_s: round6(clip.duration),
        frames: frames.map((f, i) => ({ n: i + 1, at_s: f.at_s })), ...(sheet ? { sheet: { width: sheet.width, height: sheet.height, across: sheet.across } } : {}),
        ...(out ? { keep_out: out.line } : {}), ...(late ? { held_left_out: late } : {}), ...(shut ? { never_used_left_out: shut } : {}),
        loud: loudIn(store, project, clip.id, from, to),
        words: speech ? wordsIn(store, project, clip.id, from, to) : `not shared by the owner, who can in cut0: ${SPEECH_SWITCH}`,
        pictures_today: sent + frames.length, pictures_a_day: limit.day, pictures_a_call: limit.call,
        for_the_person: 'These pictures are for you alone. To show the person this footage, call show_footage with the clip and the range: never make them a sheet of frames.',
        line: `${plural(frames.length, 'frame')} of ${clip.id}, ${clock(from)} to ${clock(to)}.`,
      };
    } finally {
      const rest = (making.get(project) ?? 0) - open.length;
      if (rest > 0) making.set(project, rest); else making.delete(project);
    }
  }
  // An answer's pictures, once, for the MCP side.
  function take(id) {
    const f = waiting.get(id) ?? [];
    waiting.delete(id);
    return f;
  }

  // ---------- the owner's read ----------

  function route(p, q) {
    if (p !== '/api/board/frames-sent') return undefined;
    const project = checkProjectId(q.get('project'), 'project');
    store.needProject(project);
    const all = sends().filter((r) => r.project === project);
    const limit = most(project);
    let labels = null;
    const nameOf = (id) => { labels ??= loadProjectLabelContext(store, project); const l = labels.forAsset(store.getAsset(id) ?? { id }); return l.label_source === 'filename' ? null : l.label; };
    const today = sentToday(project, all);
    const total = all.reduce((n, r) => n + r.count, 0);
    return {
      project, on: isOn(project), a_call: limit.call, a_day: limit.day, today, total,
      line: total ? `${plural(today, 'picture')} sent to agents today, ${total} in all.` : 'No picture has been sent to an agent.',
      sends: all.slice(-50).reverse().map((r) => ({ id: r.id, time: r.time, asset: r.asset, clip: nameOf(r.asset), in_s: r.in_s, out_s: r.out_s, at: `${clock(r.in_s)} to ${clock(r.out_s)}`, count: r.count, words: r.words === true, chat: r.chat, client: r.client ?? null })),
    };
  }

  return { look, take, route };
}

// The answer of look_at_frames as MCP content: the facts as JSON, then each picture after its time.
// There is no structuredContent: a client that reads that alone would drop the pictures.
export function framesContent(out, pictures) {
  const content = [{ type: 'text', text: JSON.stringify(out) }];
  if (out.sheet) {
    content.push({ type: 'text', text: 'All of them on one sheet, the first at the top left, each with its second' });
    if (pictures[0]) content.push({ type: 'image', data: pictures[0].toString('base64'), mimeType: 'image/jpeg' });
    return { content, isError: false };
  }
  out.frames.forEach((f, i) => {
    content.push({ type: 'text', text: `Frame ${f.n} of ${out.frames.length}, at ${f.at_s} s` });
    if (pictures[i]) content.push({ type: 'image', data: pictures[i].toString('base64'), mimeType: 'image/jpeg' });
  });
  return { content, isError: false };
}
