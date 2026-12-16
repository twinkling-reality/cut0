// FCPXML 1.14: one event, one project, one sequence of clips in order, each clip a range of an
// asset. Times are exact fractions:
//   - each clip's offset and duration sit on the sequence's frame grid;
//   - each clip's start sits on its media's own frame grid (a 25p clip in a 23.976 sequence
//     starts on a 25p frame), counted from the media's timecode start;
//   - each asset's start is its media's timecode start and its duration is floored to its own grid;
//   - a clip that would run past the end of its media is moved inside it;
//   - what the owner holds of a clip is a gap, black and silent, as a preview plays it, widened to
//     whole frames so no held frame is laid.
//   - a clip whose sound starts or ends apart from its picture (a split edit: a J cut, where the
//     sound leads, or an L cut, where it runs on) says so with audioStart and audioDuration, the
//     attributes the DTD gives "to define J/L cuts (i.e., split edits) on composite A/V clips",
//     in the clip's own time, its edges on the sequence grid.
// The output passes Apple's FCPXML 1.14 DTD. Whether Final Cut keeps every value on import has
// not been tested here.
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { Refusal } from './refusal.mjs';
import { parseXml, find, findall } from './fcp/xml.mjs';
import { Names, builtInEffect } from './fcp/reader.mjs';
import {
  Q, seconds, RATES, PROJECT_RATES, isProjectRate, formatRateName, conformName, nearestFrame, frameAtOrBefore, onGrid, tv, rateOf, readTv, timecodeOf, ratOf, ratSeconds,
} from './time.mjs';

export const FCPXML_VERSION = '1.14';
const DEFAULT_RATE = RATES[30];
const FORMAT_SIZE = { '1920x1080': '1080p', '1280x720': '720p', '3840x2160': '3840x2160p' };
// ISO/IEC 23001-8 code points from ffprobe's names.
const PRIMARIES = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9 };
const TRANSFER = { bt709: 1, smpte170m: 6, 'bt2020-10': 14, 'bt2020-12': 15, smpte2084: 16, 'arib-std-b67': 18 };
const MATRIX = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020nc: 9, bt2020c: 10 };
const COLOR_NAMES = {
  '1-1-1': 'Rec. 709', '6-1-6': 'Rec. 601 (NTSC)', '6-6-6': 'Rec. 601 (NTSC)', '5-1-6': 'Rec. 601 (PAL)', '5-6-5': 'Rec. 601 (PAL)',
  '9-1-9': 'Rec. 2020', '9-14-9': 'Rec. 2020', '9-16-9': 'Rec. 2020 PQ', '9-18-9': 'Rec. 2020 HLG',
};

const NOT_XML = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu;
const esc = (s) => String(s ?? '').replace(NOT_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const attrs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');

// The colour space of a video, as Final Cut writes it, or null when the file does not say.
export function colorSpace(color = {}) {
  const p = PRIMARIES[color?.primaries];
  const t = TRANSFER[color?.transfer];
  const m = MATRIX[color?.matrix];
  if (!p || !t || !m) return null;
  const key = `${p}-${t}-${m}`;
  return COLOR_NAMES[key] ? `${key} (${COLOR_NAMES[key]})` : key;
}

// The commonest project rate among the clips' own rates, the earlier on a tie; 30 when none has one.
export function sequenceRate(clips) {
  const seen = new Map();
  for (const c of clips) {
    if (c.asset.type !== 'video' || !c.asset.rate) continue;
    const r = seconds(c.asset.rate);
    if (!isProjectRate(r)) continue;
    const k = r.toString();
    seen.set(k, { r, n: (seen.get(k)?.n ?? 0) + 1 });
  }
  let best = null;
  for (const v of seen.values()) if (!best || v.n > best.n) best = v;
  return best ? best.r : DEFAULT_RATE;
}

// Frames of a rate at or after a time.
const ceilFrames = (s, rate) => {
  const k = frameAtOrBefore(s, rate);
  return onGrid(k, rate).cmp(s) < 0 ? k + 1n : k;
};

// The held stretches of a clip of the given frames from media time tIn, as [from, to) frame pairs
// of the sequence, each widened to whole frames and joined when they touch. held: true or ranges.
function heldFrames(held, tIn, frames, seq) {
  if (!held) return [];
  if (held === true) return [[0n, frames]];
  const end = tIn.add(onGrid(frames, seq));
  const out = [];
  for (const [a, b] of held) {
    const from = seconds(a);
    const to = seconds(b);
    if (to.cmp(tIn) <= 0 || from.cmp(end) >= 0) continue;
    const g0 = from.cmp(tIn) <= 0 ? 0n : frameAtOrBefore(from.sub(tIn), seq);
    const g1 = ceilFrames(to.sub(tIn), seq);
    const last = out[out.length - 1];
    if (last && g0 <= last[1]) last[1] = g1 > last[1] ? g1 : last[1];
    else out.push([g0, g1 < frames ? g1 : frames]);
  }
  for (const r of out) if (r[1] > frames) r[1] = frames;
  return out;
}

// An asset's own grid: its frames a second for video, its samples a second for sound.
export const mediaGrid = (asset) => (asset.type === 'video' ? seconds(asset.rate) : new Q(BigInt(asset.sound?.rate ?? 48000)));
const ownGrid = mediaGrid;
const floorTo = (t, grid) => onGrid(frameAtOrBefore(t, grid), grid);

// The format and asset resources of the media a timeline plays, each made once, as resource lines
// in the order they must come (a format before the asset that names it). newId gives each its id.
// assetFor(c) takes { asset (from the store), src, name } and gives the asset's id, format, own frame
// grid, start (its timecode start) and whole length (floored to its own grid).
export function resourceMaker(newId) {
  const lines = [];
  const formats = new Map();
  const assets = new Map();
  const formatFor = (w, h, r, cs, field) => {
    const key = `${w}x${h}|${r ?? ''}|${cs ?? ''}|${field ?? ''}`;
    if (formats.has(key)) return formats.get(key);
    const id = newId();
    // Final Cut's own name for a standard progressive format; other formats are described by their attributes alone.
    const size = FORMAT_SIZE[`${w}x${h}`];
    const name = size && !field && formatRateName(r) ? `FFVideoFormat${size}${formatRateName(r)}` : undefined;
    lines.push(`    <format${attrs({ id, name, frameDuration: tv(new Q(1n).div(r)), fieldOrder: field, width: w, height: h, colorSpace: cs })}/>`);
    formats.set(key, id);
    return id;
  };
  const assetFor = (c) => {
    if (assets.has(c.asset.id)) return assets.get(c.asset.id);
    const a = c.asset;
    const grid = ownGrid(a);
    const start = a.type === 'video' && a.tc_start ? seconds(a.tc_start) : new Q(0n);
    const whole = floorTo(seconds(a.duration_exact ?? a.duration ?? 0), grid);
    const id = newId();
    // FFmpeg names field order as coded then shown (tb: top coded first, bottom shown first). Final Cut's
    // fieldOrder is the field shown first, so tt and bt are upper first, bb and tb lower first.
    const field = ['tt', 'bt'].includes(a.field_order) ? 'upper first' : ['bb', 'tb'].includes(a.field_order) ? 'lower first' : undefined;
    const fmt = a.type === 'video' ? formatFor(a.width, a.height, grid, colorSpace(a.color), field) : undefined;
    const sound = a.sound;
    lines.push(`    <asset${attrs({
      id, name: c.name ?? path.parse(c.src).name, start: tv(start), duration: tv(whole),
      hasVideo: a.type === 'video' ? '1' : undefined, format: fmt, videoSources: a.type === 'video' ? '1' : undefined,
      hasAudio: sound ? '1' : undefined, audioSources: sound ? '1' : undefined, audioChannels: sound?.channels, audioRate: sound?.rate,
    })}>\n      <media-rep${attrs({ kind: 'original-media', src: pathToFileURL(c.src).href })}/>\n    </asset>`);
    const out = { id, fmt, grid, start, whole };
    assets.set(a.id, out);
    return out;
  };
  return { formatFor, assetFor, lines };
}

// clips: [{ asset (from the store), src (the media file), in, out (exact seconds on the asset), name, note,
// held (the owner's hold on the asset: true or ranges [[s, e], ...] in its seconds),
// audioStart, audioDuration (a split edit: where its sound starts, exact seconds on the asset, and
export function buildFcpxml({ title, event, clips, rate }) {
  if (!Array.isArray(clips) || clips.length === 0) throw new Refusal({ field: 'clips', fix: 'give at least one range to export.' });
  for (const [i, c] of clips.entries()) {
    if (c.asset.type === 'image') throw new Refusal({ field: `clips[${i}]`, fix: `${c.asset.id} is a still; stills are not exported yet. Give video or sound ranges.` });
    if (c.asset.type === 'video' && !c.asset.rate) throw new Refusal({ field: `clips[${i}]`, fix: `${c.asset.id} has no frame rate in its probe.` });
  }
  let seq = rate !== undefined && rate !== null ? rateOf(rate) : sequenceRate(clips);
  if (!seq || !isProjectRate(seq)) throw new Refusal({ field: 'rate', fix: `rate must be one a Final Cut project can have: ${PROJECT_RATES.map((r) => conformName(r)).join(', ')}.` });
  seq = PROJECT_RATES.find((r) => r.eq(seq));
  const warnings = [];
  let nextId = 1;
  const { formatFor, assetFor, lines: res } = resourceMaker(() => `r${nextId++}`);
  // The sequence format first, at the commonest video size.
  const sizes = new Map();
  for (const c of clips) if (c.asset.type === 'video') { const k = `${c.asset.width}x${c.asset.height}`; sizes.set(k, (sizes.get(k) ?? 0) + 1); }
  const [sw, sh] = ([...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '1920x1080').split('x').map(Number);
  const seqFormat = formatFor(sw, sh, seq, colorSpace({ primaries: 'bt709', transfer: 'bt709', matrix: 'bt709' }));

  // An asset's own grid, its timecode start and its length on that grid.
  const measure = (a) => {
    const grid = ownGrid(a);
    return { grid, start: a.type === 'video' && a.tc_start ? seconds(a.tc_start) : new Q(0n), whole: floorTo(seconds(a.duration_exact ?? a.duration ?? 0), grid) };
  };
  const spine = [];
  const laid = [];
  let at = 0n;
  // A held stretch is a gap, black and silent, joined to a gap just before it.
  let gapEnd = null;
  const gap = (from, frames) => {
    if (gapEnd === from) {
      const g = spine.pop();
      from -= g.frames;
      frames += g.frames;
    }
    spine.push({ frames, text: `        <gap${attrs({ name: 'held', offset: tv(onGrid(from, seq)), duration: tv(onGrid(frames, seq)) })}/>` });
    gapEnd = from + frames;
  };
  for (const [i, c] of clips.entries()) {
    const a = measure(c.asset);
    // The in-point moves to the media frame at or before it; the length stays the one asked for.
    let tIn = floorTo(Q.of(c.in), a.grid);
    let frames = nearestFrame(Q.of(c.out).sub(Q.of(c.in)), seq);
    if (frames < 1n) frames = 1n;
    // Inside the asset: end on its last whole frame at the latest.
    const room = frameAtOrBefore(a.whole.sub(tIn), seq);
    if (frames > room) {
      // Rounding a range to whole sequence frames can pass the media's end by a frame: trimmed quietly.
      if (frames - room > 1n) warnings.push(`clip ${i + 1} (${c.asset.id}) ran past the end of its media and was moved inside it`);
      if (room >= 1n) frames = room;
      else {
        tIn = floorTo(a.whole.sub(new Q(1n).div(seq)), a.grid);
        if (tIn.n < 0n) tIn = new Q(0n);
        frames = 1n;
      }
    }
    const own = c.asset.type === 'video' ? a.grid : null;
    const conform = own && !own.eq(seq) ? conformName(own) : null;
    const split = splitOf(c, i, { a, tIn, at, seq, frames });
    const tc = /;|,/.test(c.asset.timecode ?? '') ? 'DF' : 'NDF';
    // One piece of the clip: n frames from the media at time from, laid at frame off.
    let pieces = 0;
    const piece = (off, from, n) => {
      if (!pieces++ && own && !own.eq(seq) && !conform) warnings.push(`clip ${i + 1} (${c.asset.id}) is ${own.toNumber().toFixed(3)} fps, a rate Final Cut cannot name in conform-rate`);
      const r = assetFor(c);
      const start = r.start.add(from);
      const body = [];
      if (c.note) body.push(`          <note>${esc(c.note)}</note>`);
      if (conform) body.push(`          <conform-rate${attrs({ scaleEnabled: '0', srcFrameRate: conform })}/>`);
      const open = `        <asset-clip${attrs({
        ref: r.id, offset: tv(onGrid(off, seq)), name: c.name ?? path.parse(c.src).name, start: tv(start), duration: tv(onGrid(n, seq)),
        ...(split ? { audioStart: tv(split.start), audioDuration: tv(split.duration) } : {}), format: r.fmt, tcFormat: tc,
      })}`;
      spine.push({ frames: n, text: body.length ? `${open}>\n${body.join('\n')}\n        </asset-clip>` : `${open}/>` });
      laid.push({ asset: c.asset.id, in: from.toString(), offset: tv(onGrid(off, seq)), start: tv(start), duration: tv(onGrid(n, seq)), frames: Number(n), conform, ...(split ? { audio: { lead: Number(split.lead), frames: Number(split.frames) } } : {}) });
    };
    // What is held of the clip, in sequence frames from its start, rounded outward. After a held
    // stretch the clip goes on from the media frame at or after its end, so no held frame is laid.
    const held = heldFrames(c.held, tIn, frames, seq);
    let k = 0n;
    for (const [g0, g1] of [...held, [frames, frames]]) {
      if (g0 > k) {
        const from = k === 0n ? tIn : onGrid(ceilFrames(tIn.add(onGrid(k, seq)), a.grid), a.grid);
        const n = k === 0n ? g0 : frameAtOrBefore(tIn.add(onGrid(g0, seq)).sub(from), seq);
        if (n >= 1n) piece(at + k, from, n);
        if (n < g0 - k) gap(at + k + (n > 0n ? n : 0n), g0 - k - (n > 0n ? n : 0n));
      }
      if (g1 > g0) {
        gap(at + g0, g1 - g0);
        warnings.push(`clip ${i + 1} (${c.asset.id}): held media at ${Number(onGrid(at + g0, seq).toNumber().toFixed(3))} s (a gap, black and silent)`);
      }
      k = g1;
    }
    at += frames;
  }
  const total = onGrid(at, seq);
  const text = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    `<fcpxml version="${FCPXML_VERSION}">`,
    '  <resources>',
    ...res,
    '  </resources>',
    `  <event${attrs({ name: event })}>`,
    `    <project${attrs({ name: title })}>`,
    `      <sequence${attrs({ format: seqFormat, duration: tv(total), tcStart: '0s', tcFormat: 'NDF', audioLayout: 'stereo', audioRate: '48k' })}>`,
    '      <spine>',
    ...spine.map((x) => x.text),
    '      </spine>',
    '      </sequence>',
    '    </project>',
    '  </event>',
    '</fcpxml>',
    '',
  ].join('\n');
  return { text, info: { rate: seq.toString(), rate_name: conformName(seq), duration: tv(total), duration_s: total.toNumber(), clips: laid, warnings } };
}

// The clips as an export lays them down, without the file: { rate, frames, clips: [{ asset, in,
// offset, frames }] }, buildFcpxml's own info (each piece of a clip, its in-point and where it lands,
// what is held of it left out as a gap) and the sequence's length in frames. clips as buildFcpxml
// takes them, held included; src may be left out.
export function layout(clips, rate) {
  const { info } = buildFcpxml({ title: 'layout', event: 'layout', clips: clips.map((c) => ({ ...c, src: c.src ?? '/layout', name: c.name ?? 'clip' })), rate });
  return { rate: info.rate, frames: Number(readTv(info.duration).mul(Q.of(info.rate)).floor()), clips: info.clips };
}

// A split edit of clip i: its sound from audioStart for audioDuration (seconds on the asset), as the
// clip's own audioStart and audioDuration: how many sequence frames the sound starts before the
function splitOf(c, i, { a, tIn, at, seq, frames }) {
  if (c.audioStart === undefined && c.audioDuration === undefined) return null;
  const field = `clips[${i}]`;
  if (c.asset.type !== 'video' || !c.asset.sound) throw new Refusal({ field, fix: `${c.asset.id} has ${c.asset.type === 'video' ? 'no sound' : 'no picture'}, so its sound cannot start or end apart from its picture: drop audioStart and audioDuration from this range.` });
  const fd = new Q(1n).div(seq);
  const aIn = c.audioStart === undefined ? Q.of(c.in) : Q.of(c.audioStart);
  const len = c.audioDuration === undefined ? Q.of(c.out).sub(aIn) : Q.of(c.audioDuration);
  const lead = nearestFrame(tIn.sub(aIn), seq);
  const n = nearestFrame(len, seq);
  if (n < 1n) throw new Refusal({ field, fix: `its sound would run ${len.toNumber().toFixed(3)} s: give an audioDuration of at least one frame (${fd.toNumber().toFixed(4)} s).` });
  const from = tIn.sub(fd.mul(lead));
  if (from.n < 0n || from.add(fd.mul(n)).cmp(a.whole) > 0) throw new Refusal({ field, fix: `its sound would run ${from.toNumber().toFixed(3)} s to ${from.add(fd.mul(n)).toNumber().toFixed(3)} s of ${c.asset.id}, which is ${a.whole.toNumber().toFixed(3)} s long: keep audioStart and audioDuration inside the media.` });
  if (at - lead < 0n) throw new Refusal({ field, fix: `its sound would start ${lead - at} frames before the timeline does (a J cut needs a clip before it): start the sound no earlier than ${tIn.sub(fd.mul(at)).toNumber().toFixed(3)} s, or put another range before this one.` });
  // a split edit is one clip: none is written where the owner holds part of what it would play,
  // picture or sound (what is held is left out as a gap, which a split edit cannot span)
  const lo = from.cmp(tIn) < 0 ? from : tIn;
  const hi = [from.add(fd.mul(n)), tIn.add(fd.mul(frames))].reduce((x, y) => (y.cmp(x) > 0 ? y : x));
  if (c.held === true || (Array.isArray(c.held) && c.held.some(([s, e]) => seconds(s).cmp(hi) < 0 && seconds(e).cmp(lo) > 0))) throw new Refusal({ field, fix: 'the owner holds part of what this range would play, picture or sound, and what is held is left out as a gap, which a split edit cannot span: drop audioStart and audioDuration from this range.' }, 403);
  return { start: a.start.add(from), duration: fd.mul(n), lead, frames: n };
}

// ---------- reading ----------
//
// readFcpxml reads a timeline as the library reader's project model (src/fcp/reader.mjs), so the
// one diff engine (src/fcp/diff.mjs) compares two FCPXML versions as it compares two library
// copies. Times are read exactly: each item has its start, duration and source in-point as
// rounded seconds (start, duration, sourceStart) and as exact fractions in the models' one
// format, "1001/30000s" (startR, durationR, sourceStartR). Per the DTD, an element's start and
// offset default to 0s; a spine has no start. The primary storyline's offsets are read as timeline
// timecode, so a project time is the offset less the sequence's tcStart. A clip's start is in its
// media's own time, which counts from the media's timecode start (an asset's start), so a clip
// keeps its media's frame rate and timecode format too (sourceRate, sourceDrop): its source times
// read as the browser shows them. A retimed clip's source runs through its time map; its own time
// at its start and the map are kept as `_retime` (not enumerable), so a piece cut from it is
// followed frame by frame.
//
// What the model leaves out is still compared: a clip's multicam angles, audio channel and role
// settings, its sub-roles, a title's or caption's text styles and a compound or multicam clip's contents are kept
// as keyed digests (`_unread`, not enumerable), so a change to them is named, if not turned into
// steps. A file that breaks the DTD where cut0 reads it (a keyframe or time point without its time
// or value, time points out of order, a frame duration of 0) is refused.
//
// Nothing private leaves: media are labelled by `label(src)` (a cut0 asset id) or a placeholder,
// their identity is that asset id or else a keyed digest, title and marker text are kept only as
// keyed digests (not enumerable) and a character count, and custom role names become placeholders.
// An effect or template of the owner's own keeps its name for this process only, marked `_own`
// or `_ownTemplate` (not enumerable) so that name is never shown. A clip's name is kept as a
// keyed digest in `_look` (not enumerable), to tell it from a clip like it. FCPXML items have no ids:
// diffFcpxml gives the items of two versions shared ids.
//
// With { at: true }, for an export over the timeline (src/fcp/export.mjs): each item, transition and
// marker keeps the element it was read from as `_el` (an audition item, the audition), each element
// with where it is in the text (xml.mjs), and the model keeps the parsed file as `_doc` (none of
// them enumerable).

const CLIPS = new Set(['asset-clip', 'clip', 'ref-clip', 'sync-clip', 'mc-clip', 'video', 'audio']);
const ITEMS = new Set([...CLIPS, 'gap', 'title', 'spine', 'audition', 'transition', 'caption', 'live-drawing']);
const MARKERS = { marker: 'marker', 'chapter-marker': 'chapter' };
const STANDARD_ROLES = new Set(['video', 'titles', 'dialogue', 'music', 'effects']);
const UNREAD = { 'mc-source': 'multicam angles', 'audio-channel-source': 'audio channels', 'audio-role-source': 'audio roles of its parts' };
const r3 = (q) => Math.round(q.toNumber() * 1000) / 1000;
const attrOf = (el, name) => (el.attrs.has(name) ? el.attrs.get(name) : null);
const kids = (el, tags) => el.children.filter((c) => tags.has(c.tag));
const broken = (fix) => new Refusal({ field: 'fcpxml', fix });

function timeAttr(el, name, dflt = null) {
  const v = attrOf(el, name);
  if (v === null) return dflt;
  try { return readTv(v); } catch { throw broken(`<${el.tag} ${name}="${String(v).slice(0, 40)}"> is not an FCPXML time like "1001/30000s".`); }
}
const needed = (el, name) => {
  if (attrOf(el, name) === null) throw broken(`a <${el.tag}> has no ${name}, which the FCPXML DTD requires.`);
  return attrOf(el, name);
};
const neededTime = (el, name) => { needed(el, name); return timeAttr(el, name); };
// A signed FCPXML time, as timept values may be.
function signedTime(el, name) {
  const m = /^(-?)(\d{1,18})(?:\/(\d{1,18}))?s$/.exec(needed(el, name));
  if (!m || BigInt(m[3] ?? 1) === 0n) throw broken(`<${el.tag} ${name}="${attrOf(el, name).slice(0, 40)}"> is not an FCPXML time like "-1001/30000s".`);
  const t = new Q(BigInt(m[2]), BigInt(m[3] ?? 1));
  return m[1] ? t.mul(-1) : t;
}
// A lane is a whole number: 0 (or none) in its storyline, above it when positive, below when negative.
function laneOf(el) {
  const v = attrOf(el, 'lane');
  if (v === null) return 0;
  if (!/^-?\d{1,4}$/.test(v)) throw broken(`<${el.tag} lane="${String(v).slice(0, 40)}"> is not a lane number like "1" or "-1".`);
  return Number(v);
}
const numberOf = (v) => (v !== null && /^-?\d+(\.\d+)?$/.test(String(v).trim()) ? Number(v) : null);
function dbOf(v) {
  const m = /^\s*(-?\d+(?:\.\d+)?|-inf)\s*dB\s*$/i.exec(String(v ?? ''));
  return m ? (m[1].toLowerCase() === '-inf' ? '-inf' : Number(m[1])) : null;
}
const allText = (el) => [el.text ?? '', ...el.children.map(allText)].join('');
const REFS = new Set(['ref', 'format']); // the attributes that name another element by its id
// Every element with this tag under el, at any depth.
const within = (el, tag, out = []) => { for (const c of el.children) { if (c.tag === tag) out.push(c); within(c, tag, out); } return out; };
const pairOf = (v) => String(v ?? '').trim().split(/\s+/).map(Number);

// Keyframes in an item's own time, from its start: times, values and interpolation.
function keysOf(anim, start) {
  const keys = findall(anim, 'keyframe');
  return { keyframes: keys.length, times: keys.map((k) => r3(neededTime(k, 'time').sub(start))), values: keys.map((k) => needed(k, 'value')), interpolation: keys.map((k) => attrOf(k, 'interp') ?? 'linear') };
}
// A parameter and the ones inside it, as named settings; base: the names around it.
function paramOf(p, start, base = '') {
  const name = `${base}${attrOf(p, 'name') ?? attrOf(p, 'key') ?? '?'}`;
  const anim = find(p, 'keyframeAnimation');
  const out = [];
  if (anim) out.push({ param: name, ...keysOf(anim, start) });
  else if (attrOf(p, 'value') !== null) out.push({ param: name, value: attrOf(p, 'value') });
  if (attrOf(p, 'enabled') === '0') out.push({ param: `${name}/Enabled`, value: '0' });
  out.push(...paramsOf(p, start, `${name}/`));
  return out;
}
const paramsOf = (el, start, base = '') => findall(el, 'param').flatMap((p) => paramOf(p, start, base));

export function readFcpxml(text, { key = crypto.randomBytes(32), names = new Names(false), label = () => null, at = false } = {}) {
  let root;
  try { root = parseXml(String(text ?? ''), { at }); } catch (e) { throw broken(e.limit ? `${e.message}.` : `the file is not XML (${e.message}).`); }
  if (root.tag !== 'fcpxml') throw broken(`the file's root is <${root.tag}>, not <fcpxml>.`);
  const version = attrOf(root, 'version');
  if (!/^1\.\d+$/.test(version ?? '')) throw broken(`FCPXML version ${JSON.stringify(version)} is not one cut0 reads (1.x).`);
  const digest = (...parts) => crypto.createHmac('sha256', key).update(parts.join('\u0000')).digest('hex');

  // What each id names, so that a digest is the same when Final Cut numbers the ids again: an
  // element as text for a digest is its tag, attributes and children, and its words unless text
  // is false, with no id and each reference written as what it names.
  const resources = find(root, 'resources')?.children ?? [];
  const assetOf = (r) => {
    const reps = findall(r, 'media-rep');
    const src = attrOf(reps.find((m) => attrOf(m, 'kind') !== 'proxy-media') ?? reps[0] ?? r, 'src');
    const uid = attrOf(r, 'uid');
    const own = src ? label(src) : null;
    return { own, id0: own ? `asset:${own}` : uid ? `uid:${uid}` : src ? `src:${src}` : `name:${attrOf(r, 'name') ?? attrOf(r, 'id')}` };
  };
  const named = new Map();
  for (const r of resources) {
    const id = attrOf(r, 'id');
    if (r.tag === 'format') named.set(id, `format ${attrOf(r, 'frameDuration')} ${attrOf(r, 'width')}x${attrOf(r, 'height')}`);
    else if (r.tag === 'asset') named.set(id, assetOf(r).id0);
    else if (r.tag === 'media') named.set(id, `media ${attrOf(r, 'uid') ?? id}`);
    else if (r.tag === 'effect') named.set(id, `effect ${attrOf(r, 'uid') ?? attrOf(r, 'name') ?? id}`);
  }
  const serial = (el, { text = true } = {}) => `<${el.tag}${[...el.attrs].filter(([k]) => k !== 'id').map(([k, v]) => [k, REFS.has(k) ? named.get(v) ?? v : v]).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => ` ${k}=${JSON.stringify(v)}`).join('')}>${text ? el.text ?? '' : ''}${el.children.map((c) => serial(c, { text })).join('')}</${el.tag}>`;
  for (const def of within(root, 'text-style-def')) named.set(attrOf(def, 'id'), `text style ${serial(def)}`);

  // Resources: formats, media files, effects and Final Cut's own media (compound and multicam clips).
  const formats = new Map();
  const media = new Map();
  const effects = new Map();
  for (const r of resources) {
    const id = attrOf(r, 'id');
    if (r.tag === 'format') {
      const fd = timeAttr(r, 'frameDuration');
      formats.set(id, { frameDuration: fd && fd.n > 0n ? fd : null, width: numberOf(attrOf(r, 'width')), height: numberOf(attrOf(r, 'height')) });
    } else if (r.tag === 'asset') {
      const { own, id0 } = assetOf(r);
      media.set(id, { key: digest('media', id0), label: own ?? names.name('media', id0, null), duration: timeAttr(r, 'duration'), kind: 'clip', format: attrOf(r, 'format') });
    } else if (r.tag === 'media') {
      const uid = attrOf(r, 'uid') ?? `id:${id}`;
      const inner = find(r, 'multicam') ?? find(r, 'sequence');
      const kind = find(r, 'multicam') ? 'multicam' : 'compound';
      media.set(id, { key: digest('media', uid), label: names.name('compound', uid, null), kind, format: inner && attrOf(inner, 'format'), tcFormat: inner && attrOf(inner, 'tcFormat'), contents: serial(r) });
    } else if (r.tag === 'effect') {
      const uid = attrOf(r, 'uid');
      effects.set(id, { id: uid ?? attrOf(r, 'name') ?? id, name: attrOf(r, 'name') ?? uid ?? id, own: !builtInEffect(uid) });
    }
  }
  const rateOfFormat = (id) => { const fd = formats.get(id)?.frameDuration; return fd ? new Q(1n).div(fd) : null; };

  const projects = [];
  const look = (el) => { for (const c of el.children) { if (c.tag === 'project') projects.push(c); else if (c.tag === 'library' || c.tag === 'event') look(c); } };
  look(root);
  if (projects.length !== 1) throw broken(projects.length ? `the file holds ${projects.length} projects; export one project at a time.` : 'the file holds no project: export a project, not a clip or an event.');
  const project = projects[0];
  const sequence = find(project, 'sequence');
  const spine = sequence && find(sequence, 'spine');
  if (!spine) throw broken('the project has no sequence with a spine.');
  const fmt = formats.get(attrOf(sequence, 'format')) ?? {};
  if (!fmt.frameDuration) throw broken('the sequence\'s format has no frameDuration longer than 0s.');
  const rate = new Q(1n).div(fmt.frameDuration);
  const drop = attrOf(sequence, 'tcFormat') === 'DF';
  const tcStart = timeAttr(sequence, 'tcStart', new Q(0n));
  const tcOf = (t) => timecodeOf(tcStart.add(t), rate, { drop });

  const markers = [];
  const roleName = (r) => {
    if (!r) return null;
    const main = String(r).split('.')[0];
    return STANDARD_ROLES.has(main.toLowerCase()) ? main.toLowerCase() : names.name('role', main, null);
  };
  const sourceOf = (el) => {
    const ref = attrOf(el, 'ref');
    if (ref && media.has(ref)) return media.get(ref);
    // a clip or sync-clip holds its media: the first contained clip with a ref names it
    for (const c of kids(el, CLIPS)) {
      if (laneOf(c) !== 0) continue;
      const s = sourceOf(c);
      if (s) return s;
    }
    return null;
  };
  const effectOf = (ref, fallback) => effects.get(ref) ?? { id: ref, name: fallback ?? ref, own: true };
  const owned = (o, own, field = '_own') => (own ? Object.defineProperty(o, field, { value: true, enumerable: false }) : o);
  const keep = (o, el) => (at ? Object.defineProperty(o, '_el', { value: el, enumerable: false, configurable: true }) : o);

  // An element's place: offset in its parent's time, its own local start, and how its local time
  // maps to project time.
  function item(el, toProject, lane) {
    const kind0 = el.tag;
    if (kind0 === 'audition') {
      const active = el.children.find((c) => ITEMS.has(c.tag));
      return active ? keep(item(Object.assign({}, active, { attrs: new Map([...active.attrs, ...el.attrs]) }), toProject, lane), el) : null;
    }
    const offset = timeAttr(el, 'offset', new Q(0n));
    const start = kind0 === 'spine' ? new Q(0n) : timeAttr(el, 'start', new Q(0n));
    const begin = toProject(offset);
    const local = (t) => begin.add(Q.of(t).sub(start));
    const src = CLIPS.has(kind0) ? sourceOf(el) : null;
    const effect = ['title', 'video'].includes(kind0) ? effects.get(attrOf(el, 'ref')) : null;
    const kind = kind0 === 'spine' ? 'storyline' : kind0 === 'gap' ? 'gap' : kind0 === 'title' ? 'title' : effect ? 'generator' : src?.kind === 'compound' ? 'compound' : CLIPS.has(kind0) ? 'clip' : kind0;
    // An asset-clip without a duration runs for its asset's (the DTD).
    const duration = timeAttr(el, 'duration') ?? (kind0 === 'asset-clip' ? src?.duration : null) ?? new Q(0n);
    const it = keep({ kind, id: null, lane, start: r3(begin), tc: tcOf(begin), duration: r3(duration), startR: ratOf(begin), durationR: ratOf(duration) }, el);
    const unread = {};
    if (src && !effect) {
      // The source in-point: the clip's start, through its time map when it is retimed.
      const map = find(el, 'timeMap');
      const points = map ? findall(map, 'timept').map((p) => ({ time: neededTime(p, 'time'), value: signedTime(p, 'value'), ramp: ['inTime', 'outTime'].some((k) => timeAttr(p, k)?.n > 0n) })) : [];
      if (points.some((p, i) => i > 0 && p.time.cmp(points[i - 1].time) <= 0)) throw broken('the time points of a timeMap are not in order: each comes later than the one before.');
      const through = (t) => {
        if (points.length < 2) return t;
        let i = points.findIndex((p, j) => j < points.length - 1 && t.cmp(points[j + 1].time) <= 0);
        if (i < 0) i = points.length - 2;
        const a = points[i]; const b = points[i + 1];
        return a.value.add(b.value.sub(a.value).mul(t.sub(a.time)).div(b.time.sub(a.time)));
      };
      const inner = kind0 === 'clip' || kind0 === 'sync-clip' ? kids(el, CLIPS).find((c) => laneOf(c) === 0) : null;
      // A reversed clip runs its source backwards: its in-point is the lower end.
      const [s0, s1] = [through(start), through(start.add(duration))];
      const shift = inner ? timeAttr(inner, 'start', new Q(0n)).sub(timeAttr(inner, 'offset', new Q(0n))) : new Q(0n);
      const sourceStart = (s0.cmp(s1) <= 0 ? s0 : s1).add(shift);
      it.sourceStart = r3(sourceStart);
      it.sourceStartR = ratOf(sourceStart);
      // A retimed clip uses more or less source than its length: where that source ends.
      if (points.length >= 2) it.sourceEndR = ratOf((s0.cmp(s1) <= 0 ? s1 : s0).add(shift));
      const own = rateOfFormat(src.format) ?? rateOfFormat(attrOf(el, 'format'));
      if (own) it.sourceRate = own.toString();
      const tcFormat = attrOf(el, 'tcFormat') ?? src.tcFormat;
      if (tcFormat) it.sourceDrop = tcFormat === 'DF';
      it.assets = [src.label];
      it.assetUIDs = [src.key];
      if (points.length >= 2) {
        // Each speed segment from its start, and whether a speed transition leads into it.
        const segs = points.slice(1).map((b, j) => ({ at: points[j].time.sub(start), speed: b.value.sub(points[j].value).div(b.time.sub(points[j].time)).mul(100), ramp: j > 0 && points[j].ramp }));
        const speed = segs.length === 1 ? { param: 'Speed', value: r3(segs[0].speed) } : { param: 'Speed', keyframes: segs.length, times: segs.map((s) => r3(s.at)), values: segs.map((s) => r3(s.speed)), interpolation: segs.map((s) => (s.ramp ? 'speed transition' : 'none')) };
        const params = [speed];
        if (attrOf(map, 'preservesPitch') === '0') params.push({ param: 'Preserve Pitch', value: '0' });
        if (attrOf(map, 'frameSampling') && attrOf(map, 'frameSampling') !== 'floor') params.push({ param: 'Frame Sampling', value: attrOf(map, 'frameSampling') });
        (it.adjusted ??= []).push({ effect: 'Retime', params });
        it.retimed = true;
        // The clip's own time at its start and its time map, for this process only: a piece cut
        // from it keeps the map and starts later in the map's time, as Final Cut writes it.
        Object.defineProperty(it, '_retime', { value: { start, through: (t) => through(t).add(shift) }, enumerable: false });
      }
      // Rate conform: the frame sampling, and "scaled" when the clip's frames are scaled to the
      // project's rate (scaleEnabled, 1 by default per the DTD, from another rate).
      const cr = find(el, 'conform-rate');
      const conform = [];
      if (cr && attrOf(cr, 'frameSampling') && attrOf(cr, 'frameSampling') !== 'floor') conform.push(attrOf(cr, 'frameSampling'));
      const crRate = cr && attrOf(cr, 'srcFrameRate');
      if (cr && attrOf(cr, 'scaleEnabled') !== '0' && (crRate ? crRate !== conformName(rate) : Boolean(own && !own.eq(rate)))) conform.push('scaled');
      if (conform.length) it.rateConform = conform;
      if (src.contents) unread[`${src.kind} clip contents`] = [src.contents];
    }
    if (effect) owned(Object.assign(it, { template: effect.name }), effect.own, '_ownTemplate');
    if (attrOf(el, 'enabled') === '0') it.enabled = false;
    const given = [attrOf(el, 'videoRole'), attrOf(el, 'audioRole'), attrOf(el, 'role')].filter(Boolean);
    const roles = given.map(roleName).filter(Boolean);
    if (roles.length) it.roles = [...new Set(roles)].sort();
    // sub-roles are the owner's own names: kept only as a keyed digest, with the parts not read
    const subs = given.filter((r) => String(r).includes('.')).sort();
    if (subs.length) unread['sub-roles'] = subs;
    // How the owner tells it from a clip like it, for this process only: audio or video only, and
    // its name as a keyed digest.
    const only = ['audio', 'video'].includes(attrOf(el, 'srcEnable')) ? attrOf(el, 'srcEnable') : null;
    Object.defineProperty(it, '_look', { value: { only, name: attrOf(el, 'name') === null ? null : digest('name', attrOf(el, 'name')) }, enumerable: false });
    // Split edits: how far the sound starts before and runs on after the picture.
    const aStart = timeAttr(el, 'audioStart');
    const aDur = timeAttr(el, 'audioDuration');
    if (aStart || aDur) {
      const lead = aStart ? start.sub(aStart) : new Q(0n);
      const trail = (aStart ?? start).add(aDur ?? duration).sub(start.add(duration));
      if (lead.n !== 0n || trail.n !== 0n) it.audio = { lead: r3(lead), trail: r3(trail), leadR: ratOf(lead), trailR: ratOf(trail) };
    }
    // Effects in order, then the built-in adjustments.
    const fx = [...findall(el, 'filter-video'), ...findall(el, 'filter-audio')].map((f) => {
      const e = effectOf(attrOf(f, 'ref'), attrOf(f, 'name'));
      const params = [...paramsOf(f, start), ...(attrOf(f, 'enabled') === '0' ? [{ param: 'Enabled', value: '0' }] : [])];
      return owned({ id: e.id, name: e.name, type: f.tag === 'filter-video' ? 'effect.video.filter' : 'effect.audio.filter', ...(params.length ? { params } : {}) }, e.own);
    });
    if (fx.length) it.effects = fx;
    const adjusted = adjustmentsOf(el, start);
    if (adjusted.length) it.adjusted = [...(it.adjusted ?? []), ...adjusted];
    const conform = find(el, 'adjust-conform');
    if (conform) it.spatialConformType = attrOf(conform, 'type') ?? 'fit';
    const vol = find(el, 'adjust-volume');
    if (vol) {
      const amount = findall(vol, 'param').find((p) => (attrOf(p, 'name') ?? '').toLowerCase() === 'amount');
      const anim = amount && find(amount, 'keyframeAnimation');
      if (anim) {
        const keys = keysOf(anim, start);
        it.volume = { keyframes: keys.keyframes, times: keys.times, values: keys.values.map((v) => dbOf(v) ?? v), unit: 'dB' };
      } else {
        const db = dbOf(attrOf(vol, 'amount') ?? '0dB');
        if (db !== 0) it.volume = { db: db ?? attrOf(vol, 'amount') };
      }
      const fades = {};
      for (const [tag, k] of [['fadeIn', 'fadeIn'], ['fadeOut', 'fadeOut']]) {
        const f = amount && find(amount, tag);
        if (!f) continue;
        const d = timeAttr(f, 'duration', new Q(0n));
        Object.assign(fades, { [k]: r3(d), [`${k}R`]: ratOf(d), [`${k}Type`]: attrOf(f, 'type') ?? (k === 'fadeIn' ? 'easeIn' : 'easeOut') });
      }
      if (Object.keys(fades).length) it.audioFades = fades;
    }
    if (kind === 'title' || kind === 'caption') {
      const words = findall(el, 'text').map(allText).join('\n');
      Object.defineProperty(it, '_textDigest', { value: digest('text', words), enumerable: false });
      const styles = [...findall(el, 'text-style-def'), ...findall(el, 'text')].map((s) => serial(s, { text: false }));
      if (styles.length) unread['text styles'] = styles;
    }
    if (kind === 'title') {
      const tp = paramsOf(el, start);
      if (tp.length) it.templateParams = tp;
    }
    for (const c of el.children) if (UNREAD[c.tag]) (unread[UNREAD[c.tag]] ??= []).push(serial(c));
    if (Object.keys(unread).length) Object.defineProperty(it, '_unread', { value: Object.fromEntries(Object.entries(unread).map(([k, v]) => [k, digest('unread', k, ...v)])), enumerable: false });
    // Markers on the item, in its own time.
    for (const m of el.children) {
      const mk = m.tag === 'marker' && attrOf(m, 'completed') !== null ? (attrOf(m, 'completed') === '1' ? 'todo-done' : 'todo') : MARKERS[m.tag];
      if (!mk) continue;
      const t = timeAttr(m, 'start', new Q(0n));
      const words = attrOf(m, 'value') ?? '';
      const entry = keep({ kind: mk, t: r3(local(t)), tc: tcOf(local(t)), duration: r3(timeAttr(m, 'duration', new Q(0n))), nameChars: [...words].length, local: r3(t.sub(start)), tR: ratOf(local(t)) }, m);
      Object.defineProperty(entry, 'owner', { value: it, enumerable: false });
      Object.defineProperty(entry, '_digest', { value: digest('marker', words), enumerable: false });
      markers.push(entry);
    }
    // Contained items (a storyline's) and connected ones (lane not 0).
    if (kind === 'storyline') it.items = storyline(el.children, local, lane);
    const connected = el.children.filter((c) => ITEMS.has(c.tag) && c.tag !== 'transition' && laneOf(c) !== 0 && kind !== 'storyline')
      .map((c) => item(c, local, laneOf(c))).filter(Boolean);
    if (connected.length) it.connected = connected;
    return it;
  }

  // The items of a storyline in order. A transition sits at the edit point it covers: the start of
  // the item after it, or the end of the one before at the end of a storyline.
  function storyline(children, toProject, lane) {
    const out = [];
    const list = children.filter((c) => ITEMS.has(c.tag) && (c.tag === 'transition' || laneOf(c) === 0));
    let index = 0;
    list.forEach((c, i) => {
      if (c.tag !== 'transition') { const it = item(c, toProject, lane); if (it) { it.index = index++; out.push(it); } return; }
      const next = list.slice(i + 1).find((x) => x.tag !== 'transition');
      const prev = out.at(-1);
      const offset = timeAttr(c, 'offset', new Q(0n));
      const edit = next ? toProject(timeAttr(next, 'offset', new Q(0n))) : prev ? ratSeconds(prev.startR).add(ratSeconds(prev.durationR)) : toProject(offset);
      const duration = timeAttr(c, 'duration', new Q(0n));
      const fx = [find(c, 'filter-video'), find(c, 'filter-audio')].filter(Boolean).map((f) => {
        const e = effectOf(attrOf(f, 'ref'), attrOf(f, 'name'));
        return owned({ id: e.id, name: e.name, type: f.tag === 'filter-video' ? 'effect.video.transition' : 'effect.audio.transition' }, e.own);
      });
      out.push(keep({ kind: 'transition', id: null, lane, at: r3(edit), tc: tcOf(edit), duration: r3(duration), atR: ratOf(edit), durationR: ratOf(duration), effects: fx, ...(next ? {} : { edge: 'end' }), ...(prev ? {} : { edge: 'start' }) }, c));
    });
    return out;
  }

  const timeline = storyline(spine.children, (t) => t.sub(tcStart), 0);
  // the primary storyline starts at the sequence's start timecode: nothing plays before it
  const early = timeline.find((x) => ratSeconds(x.startR ?? x.atR).n < 0n);
  if (early) throw broken(`a <spine> item starts at ${early.tc}, before the sequence's tcStart (${tcOf(new Q(0n))}).`);
  const total = timeAttr(sequence, 'duration') ?? timeline.filter((x) => x.kind !== 'transition').reduce((m, x) => { const e = ratSeconds(x.startR).add(ratSeconds(x.durationR)); return e.cmp(m) > 0 ? e : m; }, new Q(0n));
  const model = {
    id: attrOf(project, 'uid'), name: null, rate: rate.toString(), drop, tcStart: ratOf(tcStart), fps: r3(rate), frameDuration: ratOf(fmt.frameDuration),
    frameSize: fmt.width && fmt.height ? [fmt.width, fmt.height] : null, end: ratOf(total), durationTC: timecodeOf(tcStart.add(total), rate, { drop }), timeline, markers,
  };
  return at ? Object.defineProperty(model, '_doc', { value: { root, sequence, media, formats }, enumerable: false }) : model;
}

// Transform, crop, compositing and the other built-in adjustments, as named parameters. Position
// and anchor are percent of the frame height, scale a factor, rotation degrees (Apple's FCPXML
// reference, adjust-transform); crop edges percent of the frame height (the DTD, crop-rect). A
// transform channel or the opacity animated by keyframes has the same name as when it is still.
const TRANSFORM = { position: ['Position', 0], scale: ['Scale', 1], rotation: ['Rotation', 0], anchor: ['Anchor', 0] };
function adjustmentsOf(el, start) {
  const out = [];
  const t = find(el, 'adjust-transform');
  if (t) {
    const params = new Map();
    const put = (p) => params.set(p.param, p);
    const axes = (label) => (label === 'Rotation' ? [''] : ['/X', '/Y']);
    const still = (label, dflt, v) => {
      const values = label === 'Rotation' ? [numberOf(v) ?? dflt] : pairOf(v ?? `${dflt} ${dflt}`);
      axes(label).forEach((axis, i) => { if (Number.isFinite(values[i]) && values[i] !== dflt) put({ param: `Transform/${label}${axis}`, value: values[i] }); });
    };
    for (const [k, [label, dflt]] of Object.entries(TRANSFORM)) still(label, dflt, attrOf(t, k));
    for (const p of findall(t, 'param')) {
      const [label, dflt] = TRANSFORM[(attrOf(p, 'name') ?? '').toLowerCase()] ?? [];
      const anim = find(p, 'keyframeAnimation');
      if (!label) { paramOf(p, start, 'Transform/').forEach(put); continue; }
      if (!anim && attrOf(p, 'value') === null) continue;
      for (const axis of axes(label)) params.delete(`Transform/${label}${axis}`);
      if (!anim) { still(label, dflt, attrOf(p, 'value')); continue; }
      const keys = keysOf(anim, start);
      axes(label).forEach((axis, i) => put({ param: `Transform/${label}${axis}`, ...keys, values: keys.values.map((v) => (label === 'Rotation' ? Number(v) : pairOf(v)[i])) }));
    }
    if (attrOf(t, 'enabled') === '0') put({ param: 'Transform/Enabled', value: '0' });
    if (params.size) out.push({ effect: 'Transform', params: [...params.values()] });
  }
  const c = find(el, 'adjust-crop');
  if (c) {
    const mode = attrOf(c, 'mode') ?? 'trim';
    const rect = find(c, mode === 'crop' ? 'crop-rect' : 'trim-rect') ?? find(c, 'crop-rect') ?? find(c, 'trim-rect');
    const params = [{ param: 'Crop/Type', value: mode }];
    for (const side of ['left', 'right', 'top', 'bottom']) {
      const v = rect ? Number(attrOf(rect, side) ?? 0) : 0;
      if (v) params.push({ param: `Crop/${side[0].toUpperCase()}${side.slice(1)}`, value: v });
    }
    if (attrOf(c, 'enabled') === '0') params.push({ param: 'Crop/Enabled', value: '0' });
    out.push({ effect: 'Crop', params });
  }
  const b = find(el, 'adjust-blend');
  if (b) {
    const params = [];
    const amount = findall(b, 'param').find((p) => (attrOf(p, 'name') ?? '').toLowerCase() === 'amount' && find(p, 'keyframeAnimation'));
    if (amount) {
      const keys = keysOf(find(amount, 'keyframeAnimation'), start);
      params.push({ param: 'Compositing/Opacity', ...keys, values: keys.values.map(Number) });
    } else if (Number(attrOf(b, 'amount') ?? 1) !== 1) params.push({ param: 'Compositing/Opacity', value: Number(attrOf(b, 'amount')) });
    if (attrOf(b, 'mode')) params.push({ param: 'Compositing/Blend Mode', value: attrOf(b, 'mode') });
    params.push(...findall(b, 'param').filter((p) => p !== amount).flatMap((p) => paramOf(p, start, 'Compositing/')));
    if (params.length) out.push({ effect: 'Compositing', params });
  }
  for (const a of el.children) {
    if (!a.tag.startsWith('adjust-') || ['adjust-transform', 'adjust-crop', 'adjust-blend', 'adjust-conform', 'adjust-volume'].includes(a.tag)) continue;
    const params = [...[...a.attrs].map(([k, v]) => ({ param: `${a.tag}/${k}`, value: v })), ...paramsOf(a, start, `${a.tag}/`)];
    out.push({ effect: a.tag, params });
  }
  return out;
}
