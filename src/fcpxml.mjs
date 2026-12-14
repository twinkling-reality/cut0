// FCPXML 1.14: one event, one project, one sequence of clips in order, each clip a range of an
// asset. Times are exact fractions:
//   - each clip's offset and duration sit on the sequence's frame grid;
//   - each clip's start sits on its media's own frame grid (a 25p clip in a 23.976 sequence
//     starts on a 25p frame), counted from the media's timecode start;
//   - each asset's start is its media's timecode start and its duration is floored to its own grid;
//   - a clip that would run past the end of its media is moved inside it.
// The output passes Apple's FCPXML 1.14 DTD. Whether Final Cut keeps every value on import has
// not been tested here.
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { Refusal } from './refusal.mjs';
import {
  Q, seconds, RATES, PROJECT_RATES, isProjectRate, formatRateName, conformName, nearestFrame, frameAtOrBefore, onGrid, tv, rateOf,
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

const ownGrid = (asset) => (asset.type === 'video' ? seconds(asset.rate) : new Q(BigInt(asset.sound?.rate ?? 48000)));
const floorTo = (t, grid) => onGrid(frameAtOrBefore(t, grid), grid);

// clips: [{ asset (from the store), src (the media file), in, out (exact seconds on the asset), name, note }]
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
  const res = [];
  const formats = new Map();
  const assets = new Map();
  let nextId = 1;
  const newId = () => `r${nextId++}`;

  const formatFor = (w, h, r, cs, field) => {
    const key = `${w}x${h}|${r ?? ''}|${cs ?? ''}|${field ?? ''}`;
    if (formats.has(key)) return formats.get(key);
    const id = newId();
    // Final Cut's own name for a standard progressive format; other formats are described by their attributes alone.
    const size = FORMAT_SIZE[`${w}x${h}`];
    const name = size && !field && formatRateName(r) ? `FFVideoFormat${size}${formatRateName(r)}` : undefined;
    res.push(`    <format${attrs({ id, name, frameDuration: tv(new Q(1n).div(r)), fieldOrder: field, width: w, height: h, colorSpace: cs })}/>`);
    formats.set(key, id);
    return id;
  };
  // The sequence format first, at the commonest video size.
  const sizes = new Map();
  for (const c of clips) if (c.asset.type === 'video') { const k = `${c.asset.width}x${c.asset.height}`; sizes.set(k, (sizes.get(k) ?? 0) + 1); }
  const [sw, sh] = ([...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '1920x1080').split('x').map(Number);
  const seqFormat = formatFor(sw, sh, seq, colorSpace({ primaries: 'bt709', transfer: 'bt709', matrix: 'bt709' }));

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
    const line = `    <asset${attrs({
      id, name: c.name ?? path.parse(c.src).name, start: tv(start), duration: tv(whole),
      hasVideo: a.type === 'video' ? '1' : undefined, format: fmt, videoSources: a.type === 'video' ? '1' : undefined,
      hasAudio: sound ? '1' : undefined, audioSources: sound ? '1' : undefined, audioChannels: sound?.channels, audioRate: sound?.rate,
    })}>\n      <media-rep${attrs({ kind: 'original-media', src: pathToFileURL(c.src).href })}/>\n    </asset>`;
    // Format lines must come before the asset that names them, which formatFor() above already did.
    res.push(line);
    const out = { id, fmt, grid, start, whole };
    assets.set(a.id, out);
    return out;
  };

  const spine = [];
  const laid = [];
  let at = 0n;
  for (const [i, c] of clips.entries()) {
    const a = assetFor(c);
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
    if (own && !own.eq(seq) && !conform) warnings.push(`clip ${i + 1} (${c.asset.id}) is ${own.toNumber().toFixed(3)} fps, a rate Final Cut cannot name in conform-rate`);
    const start = a.start.add(tIn);
    const tc = /;|,/.test(c.asset.timecode ?? '') ? 'DF' : 'NDF';
    const body = [];
    if (c.note) body.push(`          <note>${esc(c.note)}</note>`);
    if (conform) body.push(`          <conform-rate${attrs({ scaleEnabled: '0', srcFrameRate: conform })}/>`);
    const open = `        <asset-clip${attrs({
      ref: a.id, offset: tv(onGrid(at, seq)), name: c.name ?? path.parse(c.src).name, start: tv(start), duration: tv(onGrid(frames, seq)),
      format: a.fmt, tcFormat: tc,
    })}`;
    spine.push(body.length ? `${open}>\n${body.join('\n')}\n        </asset-clip>` : `${open}/>`);
    laid.push({ asset: c.asset.id, in: tIn.toString(), offset: tv(onGrid(at, seq)), start: tv(start), duration: tv(onGrid(frames, seq)), frames: Number(frames), conform });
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
    ...spine,
    '      </spine>',
    '      </sequence>',
    '    </project>',
    '  </event>',
    '</fcpxml>',
    '',
  ].join('\n');
  return { text, info: { rate: seq.toString(), rate_name: conformName(seq), duration: tv(total), duration_s: total.toNumber(), clips: laid, warnings } };
}
