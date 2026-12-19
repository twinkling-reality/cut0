// How a picture sits in the frame, in an FCPXML file: written into it, and read back from it in words
// that say what shows. Three optional fields of a clip in a cut list (buildCutListFcpxml in fcpxml.mjs):
//
//   framing    "fit" (all of the picture, with bars), "fill" (the frame is full, what stands over is cut off)
//              or "none" (the picture at its own size)                                     adjust-conform
//   transform  { scale, position: [x, y] }: scale a factor, 1 as it is; position in percent of the frame's
//              height, right and up                                                        adjust-transform
//   crop       { left, right, top, bottom }: cut off each edge, in percent of the picture's own height, the
//              rest staying where it is                                                    adjust-crop, trim-rect
//
// It follows the format's own description. No file of it has been opened in Final Cut Pro: what the
// program makes of it is for a person to look at. What the format leaves open is not written but named:
// an edge to crop of a clip stored on its side or of a still (either may be counted before or after it
// is turned), and any framing when the clips of a list do not say what frame it is of.
import { Refusal, unknownFields } from './refusal.mjs';

export const FRAMING_FIELDS = Object.freeze(['framing', 'transform', 'crop']);
const FRAMINGS = ['fit', 'fill', 'none'];
const EDGES = ['left', 'right', 'top', 'bottom'];
// Final Cut's volume control goes up to this.
export const MOST_VOLUME_DB = 12;

const r4 = (x) => Math.round(x * 1e4) / 1e4;
const r1 = (x) => Math.round(x * 10) / 10;
const shown = (v) => { const s = JSON.stringify(v) ?? String(v); return s.length > 60 ? `${s.slice(0, 57)}...` : s; };
const given = (item) => FRAMING_FIELDS.some((k) => item[k] !== undefined && item[k] !== null);

// The framing of one clip, checked: null when it has none. A wrong value is refused with the field, the
// value and what is allowed.
export function checkFraming(item, field) {
  if (!given(item)) return null;
  const refuse = (k, v, allowed) => { throw new Refusal({ field: `${field}.${k}`, fix: `${k} is ${shown(v)}: give ${allowed}.` }); };
  const number = (k, v, low, high, what) => {
    if (typeof v !== 'number' || !(v >= low && v <= high)) refuse(k, v, `a number from ${low} to ${high}, ${what}`);
    return r4(v);
  };
  const part = (k, fields, example) => {
    const v = item[k];
    if (typeof v !== 'object' || Array.isArray(v) || !Object.keys(v).length) refuse(k, v, `an object like ${example}`);
    const bad = unknownFields(v, fields, { what: k });
    if (bad.length) throw new Refusal(bad.map((b) => ({ ...b, field: `${field}.${k}.${b.field}` })));
    return v;
  };
  if (item.asset?.type === 'audio') throw new Refusal({ field: `${field}.${FRAMING_FIELDS.find((k) => item[k] !== undefined && item[k] !== null)}`, fix: 'a sound has no picture to frame: leave the field out.' });
  const out = {};
  if (item.framing !== undefined && item.framing !== null) {
    if (!FRAMINGS.includes(item.framing)) refuse('framing', item.framing, '"fit", "fill" or "none"');
    out.framing = item.framing;
  }
  if (item.transform !== undefined && item.transform !== null) {
    const t = part('transform', ['scale', 'position'], '{"scale": 1.2, "position": [0, 10]}');
    out.transform = { scale: t.scale === undefined ? 1 : number('transform.scale', t.scale, 0.01, 100, 'a factor, 1 as it is'), position: [0, 0] };
    if (t.position !== undefined) {
      if (!Array.isArray(t.position) || t.position.length !== 2) refuse('transform.position', t.position, '[right, up] in percent of the frame\'s height, e.g. [0, 10]');
      out.transform.position = t.position.map((v) => number('transform.position', v, -1000, 1000, 'percent of the frame\'s height'));
    }
  }
  if (item.crop !== undefined && item.crop !== null) {
    const c = part('crop', EDGES, '{"top": 10, "bottom": 5}');
    out.crop = Object.fromEntries(EDGES.map((k) => [k, c[k] === undefined ? 0 : number(`crop.${k}`, c[k], 0, 1000, 'percent of the picture\'s own height')]));
  }
  return out;
}

// What of a clip's framing the file can carry. frame: { width, height } of the film, or null when the
// clips do not say it. Gives { carries, rows }: what is written, and a row for each field that is not.
export function carryFraming(item, field, frame) {
  const asked = checkFraming(item, field);
  if (!asked) return { carries: null, rows: [] };
  const a = item.asset;
  const rows = [];
  const no = (k, why) => rows.push({ item: field, clip: a.id, what: k, asked: asked[k], holds: null, line: `${field} (${a.id}): its ${k} is not in the file. ${why}` });
  const carries = { ...asked };
  const drop = (k, why) => { if (carries[k]) { no(k, why); delete carries[k]; } };
  if (!frame) for (const k of FRAMING_FIELDS) drop(k, 'The clips of this list do not say what frame the film has: no size is the commonest among them. Put one more clip of the film\'s own size in the list, or frame it in Final Cut.');
  else if (!a.width || !a.height) for (const k of FRAMING_FIELDS) drop(k, 'cut0 does not know the size of its picture: frame it in Final Cut.');
  else if (a.type === 'image') drop('crop', 'cut0 does not know which way up a still is shown, so it cannot say which edge is cut: crop it in Final Cut, or use fill with a position.');
  else if (a.rotation % 360) drop('crop', 'It is stored turned, and the format does not say whether its edges are counted before or after it is turned: crop it in Final Cut, or use fill with a position.');
  return { carries: Object.keys(carries).length ? carries : null, rows };
}

// The lines of a clip's framing, in the order the format wants them: crop, conform, transform.
export function framingXml(f, indent) {
  if (!f) return [];
  const out = [];
  if (f.crop && EDGES.some((k) => f.crop[k])) out.push(`${indent}<adjust-crop mode="trim">\n${indent}  <trim-rect${['left', 'top', 'right', 'bottom'].map((k) => (f.crop[k] ? ` ${k}="${f.crop[k]}"` : '')).join('')}/>\n${indent}</adjust-crop>`);
  if (f.framing) out.push(`${indent}<adjust-conform type="${f.framing}"/>`);
  if (f.transform) {
    const { scale, position } = f.transform;
    const moved = position.some(Boolean);
    if (moved || scale !== 1) out.push(`${indent}<adjust-transform${moved ? ` position="${position.join(' ')}"` : ''}${scale !== 1 ? ` scale="${scale} ${scale}"` : ''}/>`);
  }
  return out;
}

// What shows of a picture of w by h in a frame of W by H: the stretch of its width and of its height
// that is seen, in percent from the left and from the top, and how much of the frame it covers.
export function whatShows({ framing, scale, position, crop }, { width: w, height: h }, { width: W, height: H }) {
  const k = (framing === 'none' ? 1 : framing === 'fill' ? Math.max(W / w, H / h) : Math.min(W / w, H / h)) * scale;
  const along = (size, frame, shift, cutA, cutB) => {
    // The edges of the picture on the frame, its middle at the frame's middle moved by shift.
    const from = frame / 2 + shift - (size * k) / 2;
    const a = Math.max(0, from + cutA * k);
    const b = Math.min(frame, from + (size - cutB) * k);
    return b <= a ? null : { of: [r1(((a - from) / (size * k)) * 100), r1(((b - from) / (size * k)) * 100)], on: (b - a) / frame };
  };
  const pc = h / 100;
  const x = along(w, W, (position[0] * H) / 100, crop.left * pc, crop.right * pc);
  const y = along(h, H, (-position[1] * H) / 100, crop.top * pc, crop.bottom * pc);
  return x && y ? { width: x.of, height: y.of, covers: r1(x.on * y.on * 100) } : { width: null, height: null, covers: 0 };
}

const all = ([a, b]) => a <= 0.05 && b >= 99.95;
function said(f, shows) {
  const how = [f.framing, ...(f.scale !== 1 ? [`scale ${f.scale}`] : []), ...(f.position.some(Boolean) ? [`moved ${[[f.position[0], 'right', 'left'], [f.position[1], 'up', 'down']].filter(([v]) => v).map(([v, a, b]) => `${Math.abs(v)} percent ${v > 0 ? a : b}`).join(' and ')}`] : []), ...(EDGES.some((k) => f.crop[k]) ? [`cropped ${EDGES.filter((k) => f.crop[k]).map((k) => `${f.crop[k]} percent ${k}`).join(', ')}`] : [])].join(', ');
  if (!shows) return `${how}. cut0 does not know which way up a still is shown, so it cannot say what of it shows.`;
  if (!shows.covers) return `${how}. Nothing of it shows: it is moved or cropped out of the frame.`;
  const part = all(shows.width) && all(shows.height) ? 'All of the picture shows' : `It shows ${[['width', 'from the left'], ['height', 'from the top']].map(([k, from]) => (all(shows[k]) ? `all of its ${k}` : `${shows[k][0]} to ${shows[k][1]} percent of its ${k}, ${from}`)).join(' and ')}`;
  return `${how}. ${part}, and it covers ${shows.covers >= 99.9 ? 'the whole frame' : `${shows.covers} percent of the frame`}.`;
}

// The framing that came out, read from the file itself. model: what readFcpxml gives; asked: the clips
// that asked for any, [{ item, asset, lane, at, duration }] as they were laid (at and duration as the
// file writes them). One row a clip.
export function framingRead(model, asked, frame) {
  const items = (model.timeline ?? []).flatMap((x) => [x, ...(x.connected ?? [])]);
  return asked.map((q) => {
    const i = items.findIndex((x) => x.lane === q.lane && x.startR === q.at && x.durationR === q.duration);
    const it = i < 0 ? {} : items.splice(i, 1)[0];
    const param = (name, dflt) => (it.adjusted ?? []).flatMap((x) => x.params).find((p) => p.param === name)?.value ?? dflt;
    const f = {
      framing: it.spatialConformType ?? 'fit', scale: param('Transform/Scale/X', 1), position: [param('Transform/Position/X', 0), param('Transform/Position/Y', 0)],
      crop: Object.fromEntries(EDGES.map((k) => [k, param(`Crop/${k[0].toUpperCase()}${k.slice(1)}`, 0)])),
    };
    const shows = q.asset.type === 'image' || !frame || !q.asset.width || !q.asset.height ? null : whatShows(f, q.asset, frame);
    return {
      item: q.item, clip: q.asset.id, at: q.at, framing: f.framing, transform: { scale: f.scale, position: f.position }, crop: f.crop, ...(shows ? { shows } : {}),
      line: `${q.item} (${q.asset.id}): ${!frame || !q.asset.width || !q.asset.height ? 'as Final Cut takes it, with no framing in the file.' : said(f, shows)}`,
    };
  });
}

// A volume over what Final Cut's control goes to, as a row: what was asked, and what the file holds.
export function overVolume(item, field) {
  const keys = (item.volume_keyframes ?? []).map((k) => k?.db).filter(Number.isFinite);
  const still = typeof item.volume_db === 'number' ? item.volume_db : 0;
  const top = Math.max(still, ...keys);
  if (!(top > MOST_VOLUME_DB)) return [];
  const what = still === top ? 'volume_db' : 'volume_keyframes';
  return [{ item: field, clip: item.asset.id, what, asked: top, holds: top, most: MOST_VOLUME_DB, line: `${field} (${item.asset.id}): +${top} dB was asked and the file holds +${top} dB, but Final Cut's volume ends at +${MOST_VOLUME_DB} dB: up to ${r1(top - MOST_VOLUME_DB)} dB of it may be lost there. Raise the sound in the clip's own file, or with a Gain effect in Final Cut.` }];
}
