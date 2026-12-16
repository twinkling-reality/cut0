// Final Cut Pro multicam angle extraction, active video/audio angle resolution, and
// synchronized/compound/multicam reference sequence extraction with depth and cycle guards.
import { Fraction, pyRound, truthy, or, eqNum } from './py.mjs';
import { isMap, get, frac, pair, secs, rat, parsePixelBounds } from './effects.mjs';

export const MAX_REF_DEPTH = 8;
export const AUDIO_SOURCE_TYPES = new Set(['FFAnchoredAngleAudioComponentSource', 'FFAnchoredClipAudioComponentSource']);
const EXPLICIT_VIDEO_ANGLE_KEYS = ['activeVideoAngleID', 'mcActiveVideoAngleID', 'videoAngleID', 'videoAngle'];
const EXPLICIT_AUDIO_SINGLE_KEYS = ['activeAudioAngleID', 'mcActiveAudioAngleID', 'audioAngleID', 'audioAngle'];
const EXPLICIT_AUDIO_LIST_KEYS = ['audioAngleIDs', 'activeAudioAngleIDs', 'audioAngles', 'activeAudioComponentSources'];
const GENERIC_ANGLE_KEYS = ['angleID', 'angleId'];
const AUDIO_COMPONENT_ANGLE_KEYS = ['angleID', 'angleId', 'audioAngleID', 'sourceAngleID', 'activeAudioAngleID', 'mcActiveAudioAngleID'];

const strId = (v) => (typeof v === 'string' && v.length > 0 ? v : null);

function firstKey(map, keys) {
  if (!isMap(map)) return null;
  for (const k of keys) {
    const v = strId(get(map, k));
    if (v) return v;
  }
  const sub = get(map, 'metadata');
  if (isMap(sub)) {
    for (const k of keys) {
      const v = strId(get(sub, k));
      if (v) return v;
    }
  }
  return null;
}

function isEnabledMap(m) {
  if (!isMap(m)) return true;
  if (eqNum(get(m, 'playEnable'), 0)) return false;
  if (get(m, 'enabled') === false || eqNum(get(m, 'enabled'), 0)) return false;
  return true;
}

function collectAudioAngles(v, out, depth = 0) {
  if (depth > 4) return;
  const s = strId(v);
  if (s) { out.push(s); return; }
  if (Array.isArray(v) || v instanceof Set) {
    for (const el of v) collectAudioAngles(el, out, depth + 1);
    return;
  }
  if (isMap(v)) {
    if (!isEnabledMap(v)) return;
    const hit = firstKey(v, AUDIO_COMPONENT_ANGLE_KEYS);
    if (hit) { out.push(hit); return; }
    for (const val of v.values()) {
      if (isMap(val) || Array.isArray(val) || val instanceof Set) collectAudioAngles(val, out, depth + 1);
    }
  }
}

export function sequenceKind(rst, rpk, prim) {
  const sm = rst.meta(rpk);
  const pt = prim ? rst.type(prim) : null;
  const pm = prim ? rst.meta(prim) : new Map();
  if (
    pt === 'FFAnchoredStack'
    || truthy(get(pm, 'isMultiCamClip'))
    || truthy(get(sm, 'isMultiCamClip'))
    || (prim !== null && rst.rel(prim, 'multiCamItems').length > 0)
    || (prim !== null && rst.rel(prim, 'containedItems').some((c) => rst.type(c) === 'FFAnchoredAngle'))
  ) return 'multicam';
  if (
    truthy(get(pm, 'isSyncronized'))
    || truthy(get(sm, 'isSyncronized'))
    || truthy(get(pm, 'isSynchronized'))
    || truthy(get(sm, 'isSynchronized'))
  ) return 'sync';
  if (truthy(get(pm, 'isCompoundClip')) || truthy(get(sm, 'isCompoundClip'))) return 'compound';
  if (truthy(get(pm, 'isProject')) || truthy(get(sm, 'isProject'))) return 'project';
  return 'sequence';
}

export function extractMulticamAngles(st, pk, isMulticamRef) {
  const m = st.meta(pk);
  let videoAngle = firstKey(m, EXPLICIT_VIDEO_ANGLE_KEYS);
  const audioAngles = [];
  let hasHint = !!videoAngle;
  const pullExplicitAudio = (map) => {
    if (!isMap(map)) return;
    for (const k of EXPLICIT_AUDIO_SINGLE_KEYS) {
      const v = firstKey(map, [k]);
      if (v) { audioAngles.push(v); hasHint = true; }
    }
    for (const k of EXPLICIT_AUDIO_LIST_KEYS) {
      if (map.has(k)) { collectAudioAngles(map.get(k), audioAngles); hasHint = true; }
      const sub = get(map, 'metadata');
      if (isMap(sub) && sub.has(k)) { collectAudioAngles(sub.get(k), audioAngles); hasHint = true; }
    }
  };
  pullExplicitAudio(m);
  for (const med of st.rel(pk, 'media')) {
    const mm = st.meta(med);
    if (!isEnabledMap(mm)) continue;
    if (!videoAngle) { const v = firstKey(mm, EXPLICIT_VIDEO_ANGLE_KEYS); if (v) { videoAngle = v; hasHint = true; } }
    pullExplicitAudio(mm);
  }
  const seenComp = new Set();
  const visitAudioSource = (c) => {
    if (seenComp.has(c)) return;
    seenComp.add(c);
    const cm = st.meta(c);
    if (!isEnabledMap(cm)) return;
    hasHint = true;
    const hit = firstKey(cm, AUDIO_COMPONENT_ANGLE_KEYS);
    if (hit) { audioAngles.push(hit); return; }
    for (const med of st.rel(c, 'media')) {
      const mm = st.meta(med);
      if (!isEnabledMap(mm)) continue;
      const mh = firstKey(mm, AUDIO_COMPONENT_ANGLE_KEYS);
      if (mh) audioAngles.push(mh);
    }
  };
  for (const relName of ['activeAudioComponentSources', 'audioComponentSources']) {
    for (const c of st.rel(pk, relName)) visitAudioSource(c);
  }
  for (const c of st.rel(pk, 'anchoredItems')) {
    if (AUDIO_SOURCE_TYPES.has(st.type(c))) visitAudioSource(c);
  }
  for (const c of st.rel(pk, 'containedItems')) {
    const ct = st.type(c);
    const cm = st.meta(c);
    if (AUDIO_SOURCE_TYPES.has(ct)) { visitAudioSource(c); continue; }
    if (ct !== 'FFAnchoredMediaComponent') continue;
    if (isEnabledMap(cm)) {
      if (!videoAngle) { const v = firstKey(cm, EXPLICIT_VIDEO_ANGLE_KEYS); if (v) { videoAngle = v; hasHint = true; } }
      pullExplicitAudio(cm);
      for (const med of st.rel(c, 'media')) {
        const mm = st.meta(med);
        if (!isEnabledMap(mm)) continue;
        if (!videoAngle) { const v = firstKey(mm, EXPLICIT_VIDEO_ANGLE_KEYS); if (v) { videoAngle = v; hasHint = true; } }
        pullExplicitAudio(mm);
      }
      if (isMulticamRef) {
        const psk = String(get(cm, 'providerSourceKey') ?? '').toLowerCase();
        const isAudioComp = psk.includes('audio') || psk === 'a' || (cm.has('anchoredLane') && Number(cm.get('anchoredLane')) < 0);
        const gid = firstKey(cm, GENERIC_ANGLE_KEYS);
        if (gid) {
          if (isAudioComp) audioAngles.push(gid);
          else if (!videoAngle) videoAngle = gid;
        }
      }
    }
    for (const a of st.rel(c, 'anchoredItems')) {
      const at = st.type(a);
      if (AUDIO_SOURCE_TYPES.has(at)) { visitAudioSource(a); continue; }
      if (at === 'FFAnchoredMediaComponent') {
        const am = st.meta(a);
        if (isEnabledMap(am)) {
          pullExplicitAudio(am);
          for (const med of st.rel(a, 'media')) {
            const mm = st.meta(med);
            if (isEnabledMap(mm)) pullExplicitAudio(mm);
          }
          if (isMulticamRef) {
            const gid = firstKey(am, GENERIC_ANGLE_KEYS);
            if (gid) audioAngles.push(gid);
          }
        }
      }
    }
  }
  if (!isMulticamRef && !hasHint) return { videoAngle: null, audioAngles: [] };
  if (!videoAngle && isMulticamRef) {
    videoAngle = firstKey(m, GENERIC_ANGLE_KEYS);
    if (!videoAngle) {
      for (const med of st.rel(pk, 'media')) {
        videoAngle = firstKey(st.meta(med), GENERIC_ANGLE_KEYS);
        if (videoAngle) break;
      }
    }
  }
  return { videoAngle, audioAngles: [...new Set(audioAngles)] };
}

// Extract a referenced multicam, synchronized, or compound sequence with depth/cycle protection.
export function readReferenceSequence(lib, rst, rpk, refId) {
  if (lib.compat || lib.brief) return null;
  if (lib.references.has(refId)) return lib.references.get(refId);
  if (lib._refDepth >= MAX_REF_DEPTH || lib._refStack.has(refId)) return null;
  lib._refStack.add(refId);
  lib._refDepth++;
  try {
    const sm = rst.meta(rpk);
    const infoPk = rst.one(rpk, 'sequenceInfo');
    const im = infoPk ? rst.meta(infoPk) : new Map();
    const mr = pair(get(im, 'mediaRange'));
    const ownFd = frac(get(im, 'timecodeFrameDuration'));
    const fd = ownFd || lib.fd;
    const vp = get(im, 'videoProps');
    const format = or(get(im, 'videoFormatKey'), isMap(vp) ? get(vp, 'FFVideoFormat.name') : null);
    const pb = parsePixelBounds(vp);
    const named = /(\d{3,4})p/.exec(String(format ?? ''));
    const frameSize = pb ?? (named ? [null, Number(named[1])] : null);
    const audioRate = or(get(im, 'audioSampleRate'), get(sm, 'audioSampleRate'));
    const prim = rst.one(rpk, 'primaryObject');
    const pt = prim ? rst.type(prim) : null;
    const pm = prim ? rst.meta(prim) : new Map();
    const kind = sequenceKind(rst, rpk, prim);
    const origin = or(frac(get(pm, 'unclippedStart')), mr ? mr[0] : null) ?? new Fraction(0n);
    const displayName = get(sm, 'displayName');
    const base = {
      id: refId,
      kind,
      ...(lib.names.keep && truthy(displayName) ? { name: displayName } : {}),
      format,
      fps: truthy(fd) ? pyRound(new Fraction(1n).div(fd).toNumber(), 3) : null,
      frameDuration: truthy(fd) ? `${fd.n}/${fd.d}s` : null,
      frameSize,
      audioRate,
      originR: rat(origin),
    };
    const entry = lib.withIsolatedState(fd, () => {
      if (kind === 'multicam') {
        const mc = prim ? rst.rel(prim, 'multiCamItems') : [];
        const ci = prim ? rst.rel(prim, 'containedItems') : [];
        const anglePks = mc.length ? [...new Set([...mc, ...ci])] : ci;
        const angles = [];
        let maxEnd = new Fraction(0n);
        for (const apk of anglePks) {
          const am = rst.meta(apk);
          const at = rst.type(apk);
          const angleId = or(get(am, 'angleID'), or(get(am, 'angleId'), rst.ident(apk)));
          const angleEnabled = !eqNum(get(am, 'playEnable'), 0);
          const angleOrigin = or(frac(get(am, 'unclippedStart')), origin);
          const kids = rst.rel(apk, 'containedItems');
          const isDirectClip = at !== 'FFAnchoredAngle' && !truthy(get(am, 'isSpine')) && (
            at !== 'FFAnchoredCollection'
            || (kids.length > 0 && kids.every((c) => rst.type(c) === 'FFAnchoredMediaComponent' || rst.type(c) === 'FFAnchoredGeneratorComponent'))
          );
          let angleTimeline = [];
          let angleEnd = null;
          if (isDirectClip) {
            const aKey = `${rst.path ?? ''}\u0000${apk}`;
            lib._inlineStack.add(aKey);
            try {
              const one = lib.place(rst, apk, 0, new Fraction(0n), 0, 0);
              if (one) {
                if (one.kind === 'compound' && !one.ref && one.assetUIDs?.length) one.kind = 'clip';
                angleTimeline = [one];
                angleEnd = frac(one.durationR) ?? new Fraction(0n);
              }
            } finally {
              lib._inlineStack.delete(aKey);
            }
          } else {
            [angleTimeline, angleEnd] = lib.storyline(rst, apk, angleOrigin, new Fraction(0n), 0, 0);
            lib.placeContainerAnchored(rst, apk, angleOrigin, angleTimeline);
          }
          if (angleEnd) {
            const relEnd = angleOrigin.sub(origin).add(angleEnd);
            if (maxEnd.lt(relEnd)) maxEnd = relEnd;
          }
          angles.push({
            id: angleId,
            ...(lib.names.keep && truthy(get(am, 'displayName')) ? { name: am.get('displayName') } : {}),
            enabled: angleEnabled,
            originR: rat(angleOrigin),
            timeline: angleTimeline,
          });
        }
        const dur = mr ? mr[1] : maxEnd;
        return { ...base, durationR: rat(dur), duration: secs(dur), angles };
      }
      let timeline = [];
      let end = null;
      if (prim !== null) {
        const primKids = rst.rel(prim, 'containedItems');
        const isDirectClip = pt === 'FFAnchoredClip'
          || pt === 'FFAnchoredMediaComponent'
          || pt === 'FFAnchoredGeneratorComponent'
          || (pt === 'FFAnchoredCollection' && !truthy(get(pm, 'isSpine')) && primKids.length > 0
            && primKids.every((c) => rst.type(c) === 'FFAnchoredMediaComponent' || rst.type(c) === 'FFAnchoredGeneratorComponent'));
        if (isDirectClip) {
          const pKey = `${rst.path ?? ''}\u0000${prim}`;
          lib._inlineStack.add(pKey);
          try {
            const one = lib.place(rst, prim, 0, new Fraction(0n), 0, 0);
            if (one) {
              if (one.kind === 'compound' && !one.ref && one.assetUIDs?.length) one.kind = 'clip';
              timeline = [one];
              end = frac(one.durationR) ?? new Fraction(0n);
            }
          } finally {
            lib._inlineStack.delete(pKey);
          }
        } else {
          [timeline, end] = lib.storyline(rst, prim, origin, new Fraction(0n), 0, 0);
          lib.placeContainerAnchored(rst, prim, origin, timeline);
        }
      }
      const dur = mr ? mr[1] : (end ?? new Fraction(0n));
      return { ...base, durationR: rat(dur), duration: secs(dur), timeline };
    });
    lib.references.set(refId, entry);
    return entry;
  } finally {
    lib._refDepth--;
    lib._refStack.delete(refId);
  }
}
