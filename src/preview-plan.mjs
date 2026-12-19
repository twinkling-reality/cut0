// What a preview plays, worked out from cut0's records alone: no media is read here.
//
// A version is a timeline of items, each with exact film times (Q, seconds):
//   an asset's own range       one item, the file itself from 0
//   a Final Cut sequence       as one read of the library places it: the fcp.placement observations
//                              of that run, with its fcp.effect, fcp.title, fcp.generator,
//                              fcp.transition, fcp.volume and fcp.audio_fades observations
//   an export                  the ranges an export_fcpxml call laid in order
//   a branch or an option      a branch's ranges, or a decision option's media, laid end to end
//
// A window of a version becomes pictures (what is seen, piece by piece, the item on the highest
// lane on top) and sounds (every item with sound, summed), plus plain lines saying what the
// preview does not show. Placements are approximated from their source ranges: cuts, order,
// trims, lanes, gaps, J and L cuts made with detached or connected audio, constant volume, audio
// fade handles, and expanded compound, multicam and synchronized clips. Effects, titles,
// generators, transitions, speed changes and unexpanded compound or reference clips are listed,
// not drawn. Held media plays black and silent.
import { Q, seconds, nearestFrame, frameAtOrBefore, onGrid, readTv, readRangeUri } from './time.mjs';
import { Refusal } from './refusal.mjs';
import { ASSET_ID, readTime, round6 } from './records.mjs';
import { fileLinks } from './newest.mjs';

export const PLAN_VERSION = 3;
export const CARD_KINDS = new Set(['generator', 'title']);
const MAX_REF_DEPTH = 8;
export const MAX_EXPANDED_ITEMS = 50000;
// The longest window of one side, in seconds: a plain range, and each side of a change or a pair.
export const MAX_RANGE_S = 60;
export const MAX_SIDE_S = 30;
// Context kept around a changed item, in seconds on each side.
export const PAD_S = 2;
// A teaching clip (loop) plays in 3 to 10 s, then repeats; around a change it keeps 1 s of context.
export const LOOP_MIN_S = 3;
export const LOOP_MAX_S = 10;
export const LOOP_PAD_S = 1;

const ZERO = new Q(0n);
const OWN_SONG = 'the song under it,';
const qmin = (a, b) => (a.cmp(b) <= 0 ? a : b);
const qmax = (a, b) => (a.cmp(b) >= 0 ? a : b);
const MEDIA_KINDS = new Set(['clip', 'component']);
const OPAQUE_KINDS = new Set(['compound', 'reference']);
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const s3 = (q) => round6(q.toNumber()).toFixed(3).replace(/\.?0+$/, '');
const itemKey = (angle, id) => `${angle ?? ''}\u0000${id}`;
function combineGain(a, b) {
  if (a === -Infinity || b === -Infinity) return -Infinity;
  if (a === null || a === undefined) return b ?? null;
  if (b === null || b === undefined) return a;
  return a + b;
}
function compareLane(a, b) {
  const pa = a.lanePath ?? [a.lane];
  const pb = b.lanePath ?? [b.lane];
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const va = i < pa.length ? pa[i] : 0;
    const vb = i < pb.length ? pb[i] : 0;
    if (va !== vb) return va - vb;
  }
  return 0;
}

// "cut0://range/<asset>/<in>-<out>" or "cut0://asset/<asset>".
export function parseRef(ref) {
  if (typeof ref !== 'string') return null;
  const r = readRangeUri(ref);
  if (r && /^a[0-9a-f]{16}$/.test(r.asset)) return { asset: r.asset, in: seconds(r.in), out: seconds(r.out) };
  const m = /^cut0:\/\/asset\/(a[0-9a-f]{16})$/.exec(ref);
  return m ? { asset: m[1], in: null, out: null } : null;
}

// A range given as an address or as { asset, in, out }: { asset, in, out } with exact times, null
// in and out for the whole file; null when it is neither.
export function rangeOf(x) {
  if (typeof x === 'string') return parseRef(x);
  if (!x || typeof x !== 'object') return null;
  const at = (t) => (t === null || t === undefined ? null : seconds(t));
  return { asset: x.asset, in: at(x.in), out: at(x.out) };
}

// What an asset holds: picture, a still, sound.
export function kindsOf(asset) {
  if (!asset) return { picture: false, still: false, sound: false };
  const t = asset.type;
  return { picture: t === 'video' || t === 'image', still: t === 'image', sound: t === 'audio' || (t === 'video' && !!(asset.sound || asset.audio)) };
}
export const lengthOf = (asset) => {
  const d = asset?.duration_exact ?? asset?.media?.duration_exact ?? asset?.duration;
  try { return d === null || d === undefined ? null : seconds(d); } catch { return null; }
};
// Displayed pixel size [width, height] of an asset, accounting for sample aspect ratio and
// 90/270-degree rotation metadata. Uses codedW/codedH when present so inspected assets are never
// double-swapped.
export function displaySizeOf(asset) {
  if (!asset || typeof asset !== 'object') return null;
  const rot = Number(asset.rotation);
  const turned = Number.isFinite(rot) && (((Math.round(rot) % 180) + 180) % 180 === 90);
  const sar = Number(asset.plan?.sar) > 0 ? Number(asset.plan.sar) : 1;
  const codedW = Number(asset.plan?.codedW);
  const codedH = Number(asset.plan?.codedH);
  let w = codedW > 0 && codedH > 0 ? codedW : Number(asset.width);
  let h = codedW > 0 && codedH > 0 ? codedH : Number(asset.height);
  if (!(w > 0 && h > 0)) return null;
  if (sar !== 1) w = Math.max(2, 2 * Math.round((w * sar) / 2));
  if (turned) [w, h] = [h, w];
  return [w, h];
}

function blankItem(over) {
  return {
    id: null, kind: 'clip', lane: 0, at: ZERO, end: ZERO, tc: null, enabled: true, connected_to: null,
    file: null, src: null, fileEnd: null, picture: false, still: false, sound: false, opaque: false, missing: false,
    gain: null, keyframed: false, fades: null, effects: [], adjusted: [], retimed: false, conform: null, template: null, files: 0,
    ...over,
  };
}

// One item that plays a file: what it holds, and whether cut0 can play it (playable(id) says so).
function withFile(it, asset, src, { playable, fallback = null }) {
  const k = kindsOf(asset ?? fallback);
  if (asset && playable(asset.id)) return { ...it, ...k, file: asset.id, src, fileEnd: asset.type === 'image' ? null : lengthOf(asset) };
  return { ...it, ...k, missing: true };
}

// A range of one asset (video, sound or a still shown for its length).
export function assetVersion(asset, { playable = () => true } = {}) {
  const length = lengthOf(asset) ?? ZERO;
  const item = withFile(blankItem({ id: asset.id, at: ZERO, end: length }), asset, ZERO, { playable });
  return { kind: 'asset', rate: asset.rate ? seconds(asset.rate) : null, size: displaySizeOf(asset), length, items: [item] };
}

// The ranges of an export, in order on one lane, from its record (store.getExport): its clips,
// rate and duration.
export function exportVersion(store, x, { playable = () => true } = {}) {
  const clips = Array.isArray(x.clips) ? x.clips : [];
  let size = null;
  const items = clips.map((c, i) => {
    const asset = ASSET_ID.test(String(c.asset)) ? store.getAsset(c.asset) : null;
    if (!size) size = displaySizeOf(asset);
    const at = readTv(c.offset);
    return withFile(blankItem({ id: `${x.id}.${i + 1}`, at, end: at.add(readTv(c.duration)), tc: null }), asset, seconds(c.in), { playable });
  });
  const length = x.duration ? readTv(x.duration) : items.reduce((m, it) => qmax(m, it.end), ZERO);
  // what an export over the owner's timeline plays that the preview does not, said (not_laid)
  const notes = Array.isArray(x.not_laid) ? x.not_laid.filter((l) => typeof l === 'string') : [];
  return { kind: 'export', rate: x.rate ? seconds(x.rate) : null, size, length, items, ...(notes.length ? { notes } : {}) };
}

// The rate most of a list have, the earlier on a tie; null for none.
function mostOf(rates) {
  const seen = new Map();
  for (const r of rates) seen.set(r.toString(), { r, n: (seen.get(r.toString())?.n ?? 0) + 1 });
  return [...seen.values()].reduce((m, x) => (!m || x.n > m.n ? x : m), null)?.r ?? null;
}

// Ranges laid end to end on one lane from 0: a branch's cut in order, or the media of a decision's
// option. Each is an address or { asset, in, out } (null in and out: the whole file). A range of a
// Final Cut sequence plays as sequence(asset) lays it out (a read of the library), its items cut to
// the range; with no read it plays black and silent. A still or a file of unknown length given
// whole has no length to lay: it is left out. A song under it is not laid in, as its in-point is a
// film time. notes says what is left out.
// sounds: for each range, where its own sound starts and ends in its file ({ in, out }, each null where
// it is with the picture): that sound plays over its own time, under the ranges beside it too, as a
// split edit of a sequence does.
// said: for each range, the in and out its version gives it, where the range itself was put on the frames of
// its clip: it lasts as long as they say. rate: the frame rate the version counts in. With none it is the rate
// of a Final Cut sequence it plays, else film, the film's, else the one most of its clips have.
export function rangesVersion(store, ranges, { playable = () => true, song = null, sequence = () => null, sounds = null, said = null, rate = null, film = null } = {}) {
  let at = ZERO;
  let size = null;
  let sequenceRate = null;
  const rates = [];
  const items = [];
  const notes = [];
  const apart = [];
  ranges.forEach((x, i) => {
    const r = rangeOf(x);
    const asset = r && ASSET_ID.test(String(r.asset)) ? store.getAsset(r.asset) : null;
    const laid = asset?.type === 'sequence' ? sequence(asset.id) : null;
    const from = r?.in ?? ZERO;
    const own = said?.[i] ? { in: seconds(said[i].in), out: seconds(said[i].out) } : null;
    const to = own ? from.add(own.out.sub(own.in)) : r?.out ?? laid?.length ?? lengthOf(asset) ?? ZERO;
    if (to.cmp(from) <= 0) {
      const what = asset?.type === 'image' ? `the still ${asset.id}` : asset ? `${asset.id}` : 'an unknown file';
      notes.push(`range ${i + 1}, ${what} with no in and out (left out: give it in and out to show it)`);
      return;
    }
    const v = laid ?? (asset ? { size: displaySizeOf(asset), rate: asset.rate ? seconds(asset.rate) : null } : {});
    if (!size && v.size) size = v.size;
    if (laid?.rate) sequenceRate ??= laid.rate;
    else if (v.rate) rates.push(v.rate);
    if (laid) items.push(...cutTo(laid, from, to, at, `${i + 1}/`));
    else {
      const span = blankItem({ id: String(i + 1), at, end: at.add(to.sub(from)) });
      items.push(asset?.type === 'sequence' ? { ...span, kind: 'sequence', opaque: true, sequence: asset.id } : withFile(span, asset, from, { playable }));
      if (sounds?.[i] && items.at(-1).sound) apart.push({ it: items.at(-1), asset, from: own?.in ?? from, to: own?.out ?? to, sound: sounds[i] });
    }
    at = at.add(to.sub(from));
  });
  for (const { it, asset, from, to, sound } of apart) {
    const a = sound.in === null ? from : seconds(sound.in);
    const b = qmin(sound.out === null ? to : seconds(sound.out), lengthOf(asset) ?? to);
    const start = qmax(ZERO, it.at.add(a.sub(from)));
    const end = qmin(at, it.at.add(b.sub(from)));
    if (end.cmp(start) <= 0) continue;
    const part = withFile(blankItem({ id: `${it.id}#sound`, kind: 'component', at: start, end }), asset, from.add(start.sub(it.at)), { playable });
    items.push({ ...part, picture: false, still: false, splitOf: it.id });
    Object.assign(it, { sound: false, split: true });
  }
  if (song) notes.push(`${OWN_SONG} ${song.asset} from ${s3(seconds(song.song_in))} s (preview the song on its own)`);
  return { kind: 'ranges', rate: rate ?? sequenceRate ?? film ?? mostOf(rates), size, length: at, items, notes };
}

// A version with a song under it: from `from` in the song's file, coming in at `at` on the version's own
// clock, to the song's end (or `to` in its file) or the version's. The version's own sound plays as it is.
export function songUnder(version, asset, { from, to = null, at }, { playable = () => true } = {}) {
  const notes = (version.notes ?? []).filter((l) => !l.startsWith(OWN_SONG));
  const last = to ?? lengthOf(asset);
  const end = last ? qmin(version.length, at.add(last.sub(from))) : version.length;
  if (end.cmp(at) <= 0) return { ...version, notes: [...notes, `the song ${asset.id}: it would come in after these pictures end`] };
  const item = { ...withFile(blankItem({ id: 'song', kind: 'component', lane: -1, at, end }), asset, from, { playable }), picture: false, still: false };
  return { ...version, items: [...version.items, item], notes: [...notes, 'a mix of the song and the pictures\' own sound (each plays at its own level)'] };
}

// The items of a version inside [from, to), moved to start at at, their ids prefixed. A fade keeps
// the span of its whole item.
function cutTo(version, from, to, at, prefix) {
  const shift = at.sub(from);
  const id = (x) => (typeof x === 'string' ? `${prefix}${x}` : x);
  return version.items.filter((it) => it.at.cmp(to) < 0 && it.end.cmp(from) > 0).map((it) => {
    const a = qmax(it.at, from);
    return {
      ...it, id: id(it.id), connected_to: id(it.connected_to), splitOf: id(it.splitOf), detachedFrom: id(it.detachedFrom),
      at: a.add(shift), end: qmin(it.end, to).add(shift), src: it.src ? it.src.add(a.sub(it.at)) : it.src,
      fadeSpan: it.fadeSpan ? { at: it.fadeSpan.at.add(shift), end: it.fadeSpan.end.add(shift) } : { at: it.at.add(shift), end: it.end.add(shift) },
    };
  });
}

// A sequence as one read (run) of a Final Cut library places it. Null when the run has no such sequence.
export function sequenceVersion(store, project, sequence, run, opts = {}) {
  const { playable = () => true, _depth = 0, _seen = null, _maxDepth = MAX_REF_DEPTH, maxExpandedItems = MAX_EXPANDED_ITEMS, _budget = null, _cache = null } = opts;
  const seen = _seen ? new Set(_seen) : new Set([sequence]);
  const cache = _cache ?? new Map();
  const budget = _budget ?? { count: 0, limit: maxExpandedItems, exceeded: false };
  let hitGuard = false;
  const list = (name) => store.listObservations({ project, asset: sequence, name, run, latest: false, full: true, limit: 200000 });
  const info = list('fcp.sequence')[0]?.value;
  if (!info) return null;
  const items = [];
  const byId = new Map();
  const findItem = (v) => byId.get(itemKey(v?.angle_id, v?.item)) ?? byId.get(itemKey(null, v?.item));
  // When a placement carries a library asset ref without an inline resolved file (e.g. a
  // database-only automatic backup read or a partially resolved bundle), fall back to the newest
  // prior fcp.file mapping for that library asset in this project.
  let fallbackFiles = null;
  const fallbackFor = (libAssetId) => {
    if (!libAssetId || !store.db) return null;
    if (fallbackFiles === null) {
      const fbKey = `\u0000fallbackFiles\u0000${project}`;
      fallbackFiles = cache.get(fbKey);
      if (!fallbackFiles) {
        fallbackFiles = new Map([...fileLinks(store, project).newest].filter(([, file]) => file !== null && ASSET_ID.test(file)));
        cache.set(fbKey, fallbackFiles);
      }
    }
    return fallbackFiles.get(libAssetId) ?? null;
  };
  for (const o of list('fcp.placement')) {
    const v = o.value ?? {};
    if (!o.about?.in || !o.about?.out) continue;
    const angleId = typeof v.angle_id === 'string' && v.angle_id ? v.angle_id : null;
    let it = blankItem({
      id: typeof v.item === 'string' ? v.item : o.id, kind: String(v.kind ?? 'clip'), lane: Number.isInteger(v.lane) ? v.lane : 0,
      at: seconds(o.about.in), end: seconds(o.about.out), tc: typeof v.tc === 'string' ? v.tc : null, enabled: v.enabled !== false,
      connected_to: typeof v.connected_to === 'string' ? v.connected_to : null, retimed: !!v.retimed,
      conform: Array.isArray(v.rate_conform) ? v.rate_conform.map(String) : null, files: Array.isArray(v.files) ? v.files.length : 0,
      ...(angleId ? { angle_id: angleId } : {}),
    });
    if (typeof v.ref_sequence === 'string' && ASSET_ID.test(v.ref_sequence)) {
      it._ref = {
        seq: v.ref_sequence,
        sourceStart: v.source_start !== undefined && v.source_start !== null ? String(v.source_start) : null,
        videoAngle: typeof v.video_angle === 'string' && v.video_angle ? v.video_angle : null,
        audioAngles: Array.isArray(v.audio_angles) ? v.audio_angles.filter((x) => typeof x === 'string' && x) : null,
      };
    }
    if (MEDIA_KINDS.has(it.kind)) {
      let file = (v.files ?? []).map(parseRef).find(Boolean);
      const lib = (v.sources ?? []).map(parseRef).find(Boolean);
      const libAsset = lib ? store.getAsset(lib.asset) : null;
      if (!file && lib) {
        const fbId = fallbackFor(lib.asset);
        if (fbId) file = { asset: fbId, in: lib.in, out: lib.out };
      }
      const asset = file ? store.getAsset(file.asset) : null;
      if (file && asset) it = withFile(it, asset, file.in ?? ZERO, { playable, fallback: libAsset });
      else it = { ...it, ...kindsOf(libAsset), missing: true };
      if (lib?.asset) it.libAsset = lib.asset;
      if (!lib && !file) it = { ...it, picture: true, sound: false, missing: true };
    } else if (OPAQUE_KINDS.has(it.kind)) it = { ...it, opaque: true };
    else if (it.kind === 'generator' && it.lane === 0) it = { ...it, opaque: true };
    // A split edit (a J or an L cut inside the clip): its sound plays over its own range, from its
    // own source range, and the clip's picture plays without it.
    const sp = v.audio;
    if (it.sound && sp && typeof sp.in === 'string' && typeof sp.out === 'string') {
      let af = (sp.files ?? []).map(parseRef).find(Boolean);
      const aLib = (sp.sources ?? []).map(parseRef).find(Boolean);
      if (!af && aLib) {
        const fbId = fallbackFor(aLib.asset);
        if (fbId) af = { asset: fbId, in: aLib.in, out: aLib.out };
      }
      const asset = af ? store.getAsset(af.asset) : null;
      let part = blankItem({
        id: `${it.id}#sound`, kind: 'component', lane: it.lane, at: seconds(sp.in), end: seconds(sp.out), tc: it.tc,
        enabled: it.enabled, connected_to: it.connected_to, ...(angleId ? { angle_id: angleId } : {}),
      });
      part = af && asset ? withFile(part, asset, af.in ?? ZERO, { playable }) : { ...part, sound: true, missing: true };
      if (aLib?.asset) part.libAsset = aLib.asset;
      part = { ...part, picture: false, still: false, splitOf: it.id };
      it = { ...it, sound: false, split: true };
      items.push(part);
      byId.set(itemKey(angleId, part.id), part);
    }
    items.push(it);
    byId.set(itemKey(angleId, it.id), it);
  }
  // A transition's effects come in fcp.transition (the connector writes them as fcp.effect too).
  for (const o of list('fcp.effect')) {
    const it = findItem(o.value);
    if (it && it.kind !== 'transition') (o.value.intrinsic ? it.adjusted : it.effects).push(String(o.value.name ?? o.value.effect ?? 'an effect').slice(0, 80));
  }
  for (const name of ['fcp.title', 'fcp.generator']) {
    for (const o of list(name)) { const it = findItem(o.value); if (it && typeof o.value.template === 'string') it.template = o.value.template.slice(0, 80); }
  }
  for (const o of list('fcp.transition')) {
    const it = findItem(o.value);
    if (it) it.effects.push(...(o.value.effects ?? []).map((e) => String(e?.name ?? e?.id ?? 'a transition').slice(0, 80)));
  }
  for (const o of list('fcp.volume')) {
    const it = findItem(o.value);
    if (!it) continue;
    if (o.value.db === '-inf') it.gain = -Infinity;
    else if (num(o.value.db) !== null) it.gain = o.value.db;
    else if (o.value.keyframes !== undefined) it.keyframed = true;
  }
  for (const o of list('fcp.audio_fades')) {
    const it = findItem(o.value);
    const fin = num(o.value?.fadeInOffset);
    const fout = num(o.value?.fadeOutOffset);
    if (it && ((fin ?? 0) > 0 || (fout ?? 0) > 0)) it.fades = { in: Math.max(0, fin ?? 0), out: Math.max(0, fout ?? 0) };
  }
  for (const it of items) { it.effects = [...new Set(it.effects)]; it.adjusted = [...new Set(it.adjusted)]; }
  // The clip's level and fade handles apply to its split sound.
  for (const part of items.filter((x) => x.splitOf)) {
    const of = byId.get(itemKey(part.angle_id, part.splitOf));
    if (of) Object.assign(part, { gain: of.gain, keyframed: of.keyframed, fades: of.fades });
  }
  // Audio detached from a clip is connected to it, below it, from the same file at the same sync:
  // the clip's own sound then plays from the detached part only, and the detached part shows no picture.
  const frame = info.frame_duration ? seconds(info.frame_duration) : new Q(1n, 30n);
  for (const y of items) {
    const x = y.connected_to ? byId.get(itemKey(y.angle_id, y.connected_to)) : null;
    if (!x || !x.file || x.file !== y.file || y.lane >= 0 || !x.src || !y.src) continue;
    const sync = y.src.sub(y.at).sub(x.src.sub(x.at));
    if (sync.cmp(frame) <= 0 && sync.cmp(ZERO.sub(frame)) >= 0) {
      x.sound = false;
      x.detached = true;
      y.picture = false;
      y.detachedFrom = x.id;
    }
  }
  const spine = items.filter((it) => it.lane === 0 && it.kind !== 'transition');
  const length = spine.length ? spine.reduce((m, it) => qmax(m, it.end), ZERO) : seconds(num(info.duration) ?? 0);
  const rate = info.frame_duration ? new Q(1n).div(seconds(info.frame_duration)) : null;
  const size = Array.isArray(info.frame_size) && info.frame_size[0] > 0 ? [info.frame_size[0], info.frame_size[1]] : null;
  const origin = info.origin !== undefined && info.origin !== null ? seconds(info.origin) : ZERO;
  const refKind = typeof info.ref_kind === 'string' ? info.ref_kind : null;
  const angles = Array.isArray(info.angles) ? info.angles : null;

  // Expand compound, multicam and synchronized items whose referenced sequence is in this read.
  const finalItems = [];
  for (const it of items) {
    const ref = it._ref;
    delete it._ref;
    if (!ref) { finalItems.push(it); continue; }
    const fallbackOpaque = (x) => (x.opaque ? x : { ...x, kind: OPAQUE_KINDS.has(x.kind) ? x.kind : 'reference', opaque: true, missing: false });
    if (_depth >= _maxDepth || seen.has(ref.seq) || budget.exceeded) {
      hitGuard = true;
      finalItems.push(fallbackOpaque(it));
      continue;
    }
    let inner;
    if (cache.has(ref.seq)) {
      inner = cache.get(ref.seq);
    } else {
      const nextSeen = new Set(seen);
      nextSeen.add(ref.seq);
      inner = sequenceVersion(store, project, ref.seq, run, { ...opts, playable, _depth: _depth + 1, _seen: nextSeen, _maxDepth, maxExpandedItems, _budget: budget, _cache: cache });
      if (!inner || !inner._guarded) cache.set(ref.seq, inner ?? null);
      if (inner?._guarded) hitGuard = true;
    }
    if (!inner || !inner.items.length || budget.exceeded) {
      if (budget.exceeded) hitGuard = true;
      finalItems.push(fallbackOpaque(it));
      continue;
    }
    const isMulticam = inner.refKind === 'multicam' || inner.items.some((x) => x.angle_id);
    let candidates = inner.items;
    if (isMulticam) {
      const knownAngles = new Set([
        ...(inner.angles ?? []).map((a) => a.id),
        ...inner.items.map((x) => x.angle_id).filter(Boolean),
      ]);
      const activeVideo = ref.videoAngle && knownAngles.has(ref.videoAngle)
        ? ref.videoAngle
        : (inner.angles?.find((a) => a.enabled !== false)?.id ?? inner.angles?.[0]?.id ?? inner.items.find((x) => x.angle_id)?.angle_id ?? null);
      const givenAudio = ref.audioAngles ? ref.audioAngles.filter((a) => knownAngles.has(a)) : [];
      const activeAudio = new Set(givenAudio.length ? givenAudio : (activeVideo ? [activeVideo] : []));
      candidates = [];
      for (const x of inner.items) {
        if (!x.angle_id) { candidates.push(x); continue; }
        const keepVideo = x.angle_id === activeVideo;
        const keepAudio = activeAudio.has(x.angle_id);
        if (!x.picture && !x.sound && !x.opaque) {
          if (keepVideo || keepAudio) candidates.push(x);
          continue;
        }
        const picture = keepVideo ? x.picture : false;
        const still = keepVideo ? x.still : false;
        const opaque = keepVideo ? x.opaque : false;
        const sound = keepAudio ? x.sound : false;
        if (!picture && !sound && !opaque) continue;
        candidates.push({ ...x, picture, still, opaque, sound });
      }
    }
    const angleOrigins = new Map();
    for (const a of inner.angles ?? []) {
      if (a.origin !== undefined && a.origin !== null) angleOrigins.set(a.id, seconds(a.origin));
    }
    const outerDur = it.end.sub(it.at);
    const prefix = `${it.id}/`;
    const pid = (x) => (typeof x === 'string' ? `${prefix}${x}` : x);
    const outerLanePath = it.lanePath ?? [it.lane];
    const expanded = [];
    let over = false;
    for (const x of candidates) {
      const innerOrigin = (x.angle_id && angleOrigins.get(x.angle_id)) ?? inner.origin ?? ZERO;
      const outerSrcStart = ref.sourceStart !== null ? seconds(ref.sourceStart) : innerOrigin;
      const srcStart = outerSrcStart.sub(innerOrigin);
      const srcEnd = srcStart.add(outerDur);
      if (x.at.cmp(srcEnd) >= 0 || x.end.cmp(srcStart) <= 0) continue;
      if (budget.count + expanded.length + 1 > budget.limit) { over = true; break; }
      const shift = it.at.sub(srcStart);
      const a = qmax(x.at, srcStart);
      const b = qmin(x.end, srcEnd);
      const at = a.add(shift);
      const end = b.add(shift);
      const innerFadeSpan = x.fadeSpan
        ? { at: x.fadeSpan.at.add(shift), end: x.fadeSpan.end.add(shift) }
        : { at: x.at.add(shift), end: x.end.add(shift) };
      const fades = x.fades ?? it.fades;
      const fadeSpan = x.fades ? innerFadeSpan : (it.fades ? { at: it.at, end: it.end } : innerFadeSpan);
      const effLane = it.lane !== 0 ? it.lane : x.lane;
      expanded.push({
        ...x,
        id: pid(x.id),
        connected_to: pid(x.connected_to),
        splitOf: pid(x.splitOf),
        detachedFrom: pid(x.detachedFrom),
        expandedFrom: [it.id, ...(x.expandedFrom ?? [])],
        lane: effLane,
        lanePath: [...outerLanePath, ...(x.lanePath ?? [x.lane])],
        at,
        end,
        tc: at.eq(it.at) ? it.tc : null,
        src: x.src ? x.src.add(a.sub(x.at)) : x.src,
        enabled: it.enabled && x.enabled,
        retimed: it.retimed || x.retimed,
        gain: combineGain(it.gain, x.gain),
        keyframed: it.keyframed || x.keyframed,
        fades,
        fadeSpan,
        angle_id: it.angle_id ?? null,
      });
    }
    const extraCarrier = it.effects.length || it.adjusted.length || it.conform ? 1 : 0;
    const cost = Math.max(1, expanded.length + extraCarrier);
    if (over || budget.count + cost > budget.limit) {
      budget.exceeded = true;
      hitGuard = true;
      finalItems.push(fallbackOpaque(it));
      continue;
    }
    budget.count += cost;
    finalItems.push(...expanded);
    if (extraCarrier) {
      finalItems.push(blankItem({
        id: it.id, kind: 'expanded', lane: it.lane, at: it.at, end: it.end, tc: it.tc, enabled: it.enabled,
        effects: it.effects, adjusted: it.adjusted, conform: it.conform,
        ...(it.angle_id ? { angle_id: it.angle_id } : {}),
      }));
    }
  }
  return {
    kind: 'sequence', rate, size, length, items: finalItems,
    ...(info.is_reference ? { origin, refKind, angles } : {}),
    ...(hitGuard ? { _guarded: true } : {}),
  };
}

const where = (it) => it.tc ?? `${s3(it.at)} s`;
// The lines a window says it does not show, one per kind of thing and item.
function linesFor(it, { onTop }) {
  const at = where(it);
  const out = [];
  if (it.kind === 'title') out.push(`title${it.template ? ` ${it.template}` : ''} at ${at} (not drawn)`);
  else if (it.kind === 'generator') out.push(`generator${it.template ? ` ${it.template}` : ''} at ${at} (${it.opaque ? 'black' : 'not drawn'})`);
  else if (it.kind === 'transition') out.push(`transition${it.effects.length ? ` ${it.effects.join(', ')}` : ''} at ${at} (played as a cut)`);
  else if (it.kind === 'compound') out.push(`compound clip at ${at} (black and silent: its contents are not expanded)`);
  else if (it.kind === 'reference') out.push(`clip reference at ${at} (black and silent: its contents are not expanded)`);
  else if (it.kind === 'sequence') out.push(`range of sequence ${it.sequence} at ${at} (black and silent: preview the sequence range on its own)`);
  if (it.kind !== 'transition') for (const e of it.effects) out.push(`effect ${e} at ${at} (not applied)`);
  if (it.adjusted.length) out.push(`${it.adjusted.join(', ')} adjustments at ${at} (not applied)`);
  if (it.missing) out.push(`clip at ${at}: cut0 has no playable file for it (${it.picture ? 'black and silent' : 'silent'})`);
  if (it.retimed) out.push(`speed change at ${at} (plays at normal speed)`);
  if (it.conform) out.push(`frame rate conform at ${at} (not applied)`);
  if (it.keyframed) out.push(`volume keyframes at ${at} (plays at a steady level)`);
  if (it.fades) out.push(`audio fade shape at ${at} (played as linear fades)`);
  if (it.files > 1) out.push(`clip at ${at} plays ${it.files} files (only the first is used)`);
  if (onTop && it.lane !== 0 && it.picture && !it.still) out.push(`connected clip on lane ${it.lane} at ${at} (covers the whole frame: its size, position, crop, opacity and blend are not read)`);
  if (onTop && it.lane !== 0 && it.still) out.push(`connected still on lane ${it.lane} at ${at} (covers the whole frame)`);
  return out;
}

// The film time where an item's file reaches source time s.
const filmOf = (it, s) => it.at.add(seconds(s).sub(it.src));

// One window [t0, t1) of a version: pictures and sounds with times from 0 at t0, and the lines.
// holdOf(file) gives the owner's hold on a file now: true, ranges [[s, e], ...] or null.
export function cutWindow(version, t0, t1, { holdOf = () => null } = {}) {
  const live = version.items.filter((it) => it.enabled && it.at.cmp(t1) < 0 && it.end.cmp(t0) > 0);
  const holds = new Map();
  const holdFor = (f) => {
    if (!f) return null;
    if (!holds.has(f)) holds.set(f, holdOf(f) ?? null);
    return holds.get(f);
  };
  const holdForItem = (it) => {
    const h1 = holdFor(it.file);
    const h2 = it.libAsset && it.libAsset !== it.file ? holdFor(it.libAsset) : null;
    if (h1 === true || h2 === true) return true;
    if (Array.isArray(h1) && Array.isArray(h2)) return [...h1, ...h2];
    return h1 ?? h2 ?? null;
  };
  const cuts = [t0, t1];
  for (const it of live) {
    cuts.push(it.at, it.end);
    if (!it.file || !it.src) continue;
    const h = holdForItem(it);
    if (Array.isArray(h)) for (const [a, b] of h) cuts.push(filmOf(it, a), filmOf(it, b));
    if (it.fileEnd) cuts.push(filmOf(it, it.fileEnd));
  }
  const pts = [];
  for (const t of cuts.filter((x) => x.cmp(t0) >= 0 && x.cmp(t1) <= 0).sort((a, b) => a.cmp(b))) if (!pts.length || !pts[pts.length - 1].eq(t)) pts.push(t);
  const heldAt = (it, t) => {
    const h = holdForItem(it);
    if (h === true) return true;
    if (!Array.isArray(h)) return false;
    const s = it.src.add(t.sub(it.at)).toNumber();
    return h.some(([a, b]) => s >= a && s < b);
  };
  const heldVideoAt = (t) => live.find((it) => it.picture && it.file && it.at.cmp(t) <= 0 && it.end.cmp(t) > 0 && heldAt(it, t)) ?? null;
  const pastEnd = (it, t) => !!it.fileEnd && it.src.add(t.sub(it.at)).cmp(it.fileEnd) >= 0;
  const lines = new Set();
  const tops = new Set();
  const pictures = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const m = a.add(b).div(2n);
    let top = null;
    for (const it of live) {
      if (!(it.picture || it.opaque) || it.at.cmp(m) > 0 || it.end.cmp(m) <= 0) continue;
      const cmp = top ? compareLane(it, top) : 1;
      if (!top || cmp > 0 || (cmp === 0 && it.at.cmp(top.at) > 0)) top = it;
    }
    let piece;
    if (!top) {
      let card = null;
      for (const it of live) {
        if (!CARD_KINDS.has(it.kind) || it.at.cmp(m) > 0 || it.end.cmp(m) <= 0) continue;
        const cmp = card ? compareLane(it, card) : 1;
        if (!card || cmp > 0 || (cmp === 0 && it.at.cmp(card.at) > 0)) card = it;
      }
      piece = card ? { from: a, to: b, black: 'not expanded', kind: card.kind } : { from: a, to: b, black: 'nothing' };
    } else if (top.opaque && CARD_KINDS.has(top.kind)) {
      const held = heldVideoAt(m);
      if (held) { piece = { from: a, to: b, black: 'held' }; lines.add(`held media at ${where(held)} (black and silent)`); }
      else piece = { from: a, to: b, black: 'not expanded', kind: top.kind };
    } else if (top.opaque || top.missing || !top.file) piece = { from: a, to: b, black: top.opaque ? 'not expanded' : 'no file', ...(top.opaque ? { kind: top.kind } : {}) };
    else if (heldAt(top, m)) { piece = { from: a, to: b, black: 'held' }; lines.add(`held media at ${where(top)} (black and silent)`); }
    else if (pastEnd(top, m)) { piece = { from: a, to: b, black: 'past the end' }; lines.add(`clip at ${where(top)} runs past the end of its file (black after it)`); }
    else piece = { from: a, to: b, file: top.file, src: top.still ? ZERO : top.src.add(a.sub(top.at)), still: top.still };
    if (top) tops.add(top);
    const prev = pictures[pictures.length - 1];
    const joins = prev && prev.to.eq(a) && ((prev.black && piece.black && prev.black === piece.black && prev.kind === piece.kind)
      || (!prev.black && !piece.black && prev.file === piece.file && prev.still === piece.still && (piece.still || prev.src.add(prev.to.sub(prev.from)).eq(piece.src))));
    if (joins) prev.to = b;
    else pictures.push(piece);
  }
  const sounds = [];
  for (const it of live) {
    if (!it.sound || !it.file || it.missing) continue;
    const h = holdForItem(it);
    if (h === true) { lines.add(`held media at ${where(it)} (black and silent)`); continue; }
    let parts = [[qmax(it.at, t0), qmin(it.end, t1)]];
    if (it.fileEnd) parts = parts.map(([x, y]) => [x, qmin(y, filmOf(it, it.fileEnd))]);
    if (Array.isArray(h)) {
      for (const [ha, hb] of h) {
        const fa = filmOf(it, ha);
        const fb = filmOf(it, hb);
        parts = parts.flatMap(([x, y]) => {
          if (!(x.cmp(fb) < 0 && y.cmp(fa) > 0)) return [[x, y]];
          lines.add(`held media at ${where(it)} (black and silent)`);
          return [[x, qmin(y, fa)], [qmax(x, fb), y]];
        });
      }
    }
    for (const [x, y] of parts) {
      if (y.cmp(x) <= 0) continue;
      sounds.push({
        from: x, to: y, file: it.file, src: it.src.add(x.sub(it.at)), gain: it.gain,
        fade: it.fades ? { start: it.fadeSpan?.at ?? it.at, end: it.fadeSpan?.end ?? it.end, in: it.fades.in, out: it.fades.out } : null,
      });
    }
  }
  for (const it of live) for (const l of linesFor(it, { onTop: tops.has(it) })) lines.add(l);
  const shift = (t) => t.sub(t0);
  return {
    length: t1.sub(t0),
    pictures: pictures.map((p) => ({ ...p, from: shift(p.from), to: shift(p.to) })),
    sounds: sounds.map((s) => ({ ...s, from: shift(s.from), to: shift(s.to), ...(s.fade ? { fade: { ...s.fade, start: shift(s.fade.start), end: shift(s.fade.end) } } : {}) })),
    lines: [...lines],
    detached: live.some((it) => it.detachedFrom),
    split: live.some((it) => it.splitOf),
    connected: live.some((it) => it.lane !== 0),
  };
}

// ---------- windows of a version ----------

// A time on a version's frame grid (its rate), or as it is when the version has none.
export const onFrames = (t, rate) => (rate ? onGrid(nearestFrame(t, rate), rate) : t);

// A window [in, out) of a version, checked: inside it, at least one frame, at most max seconds.
export function windowOf(version, tIn, tOut, { field = 'range', max = MAX_RANGE_S } = {}) {
  const a = readTime(tIn);
  const b = readTime(tOut);
  if (!a || !b) throw new Refusal({ field, fix: 'in and out are seconds from the start, as numbers (3.5) or exactly ("7007/2000"), with out after in.' });
  const t0 = onFrames(a, version.rate);
  let t1 = onFrames(b, version.rate);
  if (t0.cmp(version.length) >= 0) throw new Refusal({ field, fix: `in ${s3(t0)} s is at or past the end (${s3(version.length)} s).` });
  if (t1.cmp(version.length) > 0) t1 = version.length;
  if (t1.cmp(t0) <= 0) throw new Refusal({ field, fix: 'the range is empty: out must be at least one frame after in.' });
  // A window asked at max seconds or less is never refused for its rounding: past max, it ends on the
  // last frame at or before in plus max.
  if (version.rate && t1.sub(t0).toNumber() > max && b.sub(a).toNumber() <= max + 1e-6) t1 = onGrid(frameAtOrBefore(t0.add(seconds(max)), version.rate), version.rate);
  if (t1.sub(t0).toNumber() > max + 1e-6) throw new Refusal({ field, fix: `the range is ${s3(t1.sub(t0))} s; a preview shows at most ${max} s here. Pick a shorter range.` });
  return [t0, t1];
}

// The windows before and after a change to one item: the item with PAD_S around it in each
// version (or, where it is in one version only, the same place in the other), each cut to MAX_SIDE_S.
export function changeWindows(before, after, itemId, { pad = PAD_S, max = MAX_SIDE_S, at = null } = {}) {
  // An item with a split edit spans its picture and its sound.
  const span = (v) => {
    const own = v.items.filter((it) => it.id === itemId || it.splitOf === itemId || it.expandedFrom?.includes(itemId));
    return own.length ? { at: own.reduce((m, x) => qmin(m, x.at), own[0].at), end: own.reduce((m, x) => qmax(m, x.end), own[0].end) } : null;
  };
  const ib = span(before);
  const ia = span(after);
  const ref = ib ?? ia;
  const base = ref ? null : seconds(at ?? 0);
  const win = (v, it) => {
    const r = it ?? ref;
    let a = r ? r.at.sub(seconds(pad)) : base.sub(seconds(pad));
    let b = r ? r.end.add(seconds(pad)) : base.add(seconds(pad));
    if (a.cmp(ZERO) < 0) a = ZERO;
    if (b.sub(a).toNumber() > max) b = a.add(seconds(max));
    if (b.cmp(v.length) > 0) b = v.length;
    if (a.cmp(b) >= 0) a = qmax(ZERO, b.sub(seconds(Math.min(max, 2 * pad))));
    return [onFrames(a, v.rate), onFrames(b, v.rate)];
  };
  return { before: win(before, ib), after: win(after, ia), found: { before: !!ib, after: !!ia } };
}

export const secondsText = s3;
