// Multi-lane cut_list validation and media resolution extracted from src/door-tools.mjs.
import { Refusal, isStr, unknownFields } from '../refusal.mjs';
import { readTime, round6, ASSET_ID } from '../records.mjs';
import { FRAMING_FIELDS, checkFraming } from '../fcpxml-framing.mjs';
import { MOST_RANGES } from '../fcp/export.mjs';

export function resolveCutList(cl, { project, store, getAsset }) {
  if (!cl || typeof cl !== 'object' || Array.isArray(cl)) {
    throw new Refusal({ field: 'cut_list', fix: 'cut_list is an object { spine: [...], connected?: [...], markers?: [...] }.' });
  }
  const badTop = unknownFields(cl, ['spine', 'connected', 'markers'], { what: 'cut_list' });
  if (badTop.length) throw new Refusal(badTop);
  if (!Array.isArray(cl.spine) || !cl.spine.length || cl.spine.length > MOST_RANGES) {
    throw new Refusal({ field: 'cut_list.spine', fix: `cut_list.spine is a non-empty list of up to ${MOST_RANGES} spine items (clip, gap, or transition).` });
  }
  if (cl.connected !== undefined && (!Array.isArray(cl.connected) || cl.connected.length > MOST_RANGES)) {
    throw new Refusal({ field: 'cut_list.connected', fix: `cut_list.connected is a list of up to ${MOST_RANGES} connected clips.` });
  }
  if (cl.markers !== undefined && (!Array.isArray(cl.markers) || cl.markers.length > 500)) {
    throw new Refusal({ field: 'cut_list.markers', fix: 'cut_list.markers is a list of up to 500 markers.' });
  }

  const checkMarkers = (list, field) => {
    if (list === undefined) return [];
    if (!Array.isArray(list) || list.length > 100) throw new Refusal({ field, fix: `${field} is a list of up to 100 markers.` });
    return list.map((m, idx) => {
      const f = `${field}[${idx}]`;
      if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Refusal({ field: f, fix: 'marker is { at_s, value, duration_s?, kind? }.' });
      const bad = unknownFields(m, ['at_s', 'duration_s', 'value', 'kind'], { what: 'marker' });
      if (bad.length) throw new Refusal(bad);
      if (typeof m.at_s !== 'number' || !Number.isFinite(m.at_s) || m.at_s < 0) throw new Refusal({ field: `${f}.at_s`, fix: 'at_s is a non-negative number of seconds.' });
      if (m.duration_s !== undefined && (typeof m.duration_s !== 'number' || !Number.isFinite(m.duration_s) || m.duration_s <= 0)) {
        throw new Refusal({ field: `${f}.duration_s`, fix: 'duration_s is a positive number of seconds.' });
      }
      if (!isStr(m.value) || !m.value.trim() || m.value.length > 200) throw new Refusal({ field: `${f}.value`, fix: 'value is marker text up to 200 characters.' });
      const kind = m.kind ?? 'standard';
      if (!['standard', 'chapter', 'todo', 'todo-done'].includes(kind)) throw new Refusal({ field: `${f}.kind`, fix: 'kind is standard, chapter, todo, or todo-done.' });
      return { at_s: m.at_s, duration_s: m.duration_s, value: m.value.trim(), kind };
    });
  };

  const checkAudioOpts = (item, f) => {
    const out = {};
    if (item.volume_db !== undefined) {
      if (typeof item.volume_db !== 'number' || !Number.isFinite(item.volume_db) || item.volume_db < -96 || item.volume_db > 24) {
        throw new Refusal({ field: `${f}.volume_db`, fix: 'volume_db is a number from -96 to 24 dB.' });
      }
      out.volume_db = item.volume_db;
    }
    for (const k of ['fade_in_s', 'fade_out_s']) {
      if (item[k] !== undefined) {
        if (typeof item[k] !== 'number' || !Number.isFinite(item[k]) || item[k] < 0 || item[k] > 60) {
          throw new Refusal({ field: `${f}.${k}`, fix: `${k} is a number from 0 to 60 seconds.` });
        }
        out[k] = item[k];
      }
    }
    for (const k of ['fade_in_type', 'fade_out_type']) {
      if (item[k] !== undefined) {
        if (!['linear', 'easeIn', 'easeOut', 'easeInOut'].includes(item[k])) {
          throw new Refusal({ field: `${f}.${k}`, fix: `${k} is linear, easeIn, easeOut, or easeInOut.` });
        }
        out[k] = item[k];
      }
    }
    if (item.volume_keyframes !== undefined) {
      if (!Array.isArray(item.volume_keyframes) || item.volume_keyframes.length > 200) {
        throw new Refusal({ field: `${f}.volume_keyframes`, fix: 'volume_keyframes is a list of up to 200 { at_s, db, interp? } points.' });
      }
      out.volume_keyframes = item.volume_keyframes.map((k, idx) => {
        const kf = `${f}.volume_keyframes[${idx}]`;
        if (!k || typeof k !== 'object' || Array.isArray(k)) throw new Refusal({ field: kf, fix: 'each volume keyframe is { at_s, db, interp? }.' });
        const bad = unknownFields(k, ['at_s', 'db', 'interp'], { what: 'volume keyframe' });
        if (bad.length) throw new Refusal(bad);
        if (typeof k.at_s !== 'number' || !Number.isFinite(k.at_s) || k.at_s < 0) {
          throw new Refusal({ field: `${kf}.at_s`, fix: 'at_s is a non-negative number of seconds relative to the clip start.' });
        }
        if (typeof k.db !== 'number' || !Number.isFinite(k.db) || k.db < -96 || k.db > 24) {
          throw new Refusal({ field: `${kf}.db`, fix: 'db is a number from -96 to 24 dB.' });
        }
        if (k.interp !== undefined && !['linear', 'ease', 'easeIn', 'easeOut'].includes(k.interp)) {
          throw new Refusal({ field: `${kf}.interp`, fix: 'interp is linear, ease, easeIn, or easeOut.' });
        }
        return { at_s: round6(k.at_s), db: Math.round(k.db * 100) / 100, ...(k.interp ? { interp: k.interp } : {}) };
      }).sort((a, b) => a.at_s - b.at_s);
    }
    if (item.role !== undefined) {
      if (!isStr(item.role) || item.role.length > 40) throw new Refusal({ field: `${f}.role`, fix: 'role is a short role name like video, music, dialogue, or effects.' });
      out.role = item.role.trim();
    }
    return out;
  };

  const resolveMediaItem = (item, f) => {
    if (typeof item.asset !== 'string' || !ASSET_ID.test(item.asset)) {
      throw new Refusal({ field: `${f}.asset`, fix: 'asset is an asset id like a0123456789abcdef.' });
    }
    const asset = getAsset(item.asset);
    const src = asset && store.assetPaths(asset.id, project)[0]?.path;
    if (!asset || !src) throw new Refusal({ field: `${f}.asset`, fix: `asset ${item.asset} is not in project ${project}.` }, 404);
    const held = store.holdOf(asset.id, src);
    if (held === true) throw new Refusal({ field: f, fix: `${asset.id} is held by the owner; it is not exported.` }, 403);
    const common = {
      asset,
      src,
      held,
      name: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : undefined,
      note: typeof item.note === 'string' && item.note.trim() ? item.note.trim() : undefined,
      markers: checkMarkers(item.markers, `${f}.markers`),
      ...checkAudioOpts(item, f),
      ...checkFraming({ ...item, asset }, f),
    };
    if (asset.type === 'image') {
      const dur = item.duration ?? (item.out !== undefined && item.in !== undefined ? Number(item.out) - Number(item.in) : null);
      if (typeof dur !== 'number' || !Number.isFinite(dur) || dur <= 0 || dur > 3600) {
        throw new Refusal({ field: `${f}.duration`, fix: 'a still image item requires a positive duration in seconds.' });
      }
      return { ...common, duration: dur };
    }
    const ri = item.in !== undefined ? readTime(item.in) : readTime(0);
    const ro = item.out !== undefined ? readTime(item.out) : (item.duration !== undefined ? readTime(Number(ri?.toNumber() ?? 0) + Number(item.duration)) : readTime(asset.duration));
    if (!ri || !ro || ro.cmp(ri) <= 0) {
      throw new Refusal({ field: f, fix: 'in and out are seconds on the asset with out > in.' });
    }
    const split = {};
    for (const k of ['audioStart', 'audioDuration']) {
      if (item[k] === undefined) continue;
      split[k] = readTime(item[k]);
      if (split[k] === null) throw new Refusal({ field: `${f}.${k}`, fix: `${k} is seconds on the asset.` });
    }
    return { ...common, in: ri.toString(), out: ro.toString(), ...split };
  };

  const spine = cl.spine.map((item, i) => {
    const f = `cut_list.spine[${i}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Refusal({ field: f, fix: 'each spine item is an object.' });
    const bad = unknownFields(item, ['kind', 'asset', 'in', 'out', 'duration', 'label', 'note', 'name', 'role', 'audioStart', 'audioDuration', 'volume_db', 'volume_keyframes', 'fade_in_s', 'fade_out_s', 'fade_in_type', 'fade_out_type', 'markers', ...FRAMING_FIELDS], { what: 'spine item' });
    if (bad.length) throw new Refusal(bad);
    const kind = item.kind ?? (item.asset ? 'clip' : 'gap');
    if (!['clip', 'gap', 'transition'].includes(kind)) throw new Refusal({ field: `${f}.kind`, fix: 'kind is clip, gap, or transition.' });
    const framed = kind !== 'clip' && FRAMING_FIELDS.find((k) => item[k] !== undefined);
    if (framed) throw new Refusal({ field: `${f}.${framed}`, fix: `a ${kind} has no picture to frame: leave the field out.` });
    if (kind === 'transition') {
      const dur = item.duration ?? 0.5;
      if (typeof dur !== 'number' || !Number.isFinite(dur) || dur <= 0 || dur > 10) {
        throw new Refusal({ field: `${f}.duration`, fix: 'transition duration is a positive number up to 10 seconds.' });
      }
      return { kind: 'transition', name: item.name ?? item.label ?? 'Cross Dissolve', duration: dur };
    }
    if (kind === 'gap') {
      if (typeof item.duration !== 'number' || !Number.isFinite(item.duration) || item.duration <= 0 || item.duration > 3600) {
        throw new Refusal({ field: `${f}.duration`, fix: 'gap duration is a positive number of seconds.' });
      }
      return { kind: 'gap', duration: item.duration, label: item.label ?? 'Gap', note: item.note, markers: checkMarkers(item.markers, `${f}.markers`) };
    }
    return { kind: 'clip', ...resolveMediaItem(item, f) };
  });

  const connected = (cl.connected ?? []).map((item, i) => {
    const f = `cut_list.connected[${i}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Refusal({ field: f, fix: 'each connected item is an object.' });
    const bad = unknownFields(item, ['lane', 'at_s', 'asset', 'in', 'out', 'duration', 'label', 'note', 'role', 'volume_db', 'volume_keyframes', 'fade_in_s', 'fade_out_s', 'fade_in_type', 'fade_out_type', 'markers', ...FRAMING_FIELDS], { what: 'connected item' });
    if (bad.length) throw new Refusal(bad);
    if (!Number.isInteger(item.lane) || item.lane === 0 || item.lane < -16 || item.lane > 16) {
      throw new Refusal({ field: `${f}.lane`, fix: 'lane is a non-zero whole number (-16 to -1 for audio/music, 1 to 16 for B-roll/photos).' });
    }
    const atS = item.at_s ?? 0;
    if (typeof atS !== 'number' || !Number.isFinite(atS) || atS < 0) {
      throw new Refusal({ field: `${f}.at_s`, fix: 'at_s is a non-negative timeline time in seconds.' });
    }
    return { lane: item.lane, at_s: atS, ...resolveMediaItem(item, f) };
  });

  const markers = checkMarkers(cl.markers, 'cut_list.markers');
  return { spine, connected, markers };
}
