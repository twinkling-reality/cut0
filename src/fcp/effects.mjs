// Final Cut Pro built-in effect/template allowlist, OZML & Motion parameter parsing, audio fade
// extraction, Class P template/effect/parameter redaction, and shared rational/plist value helpers.
import crypto from 'node:crypto';
import { parseXml, XmlError, find, findall, findtext, attr } from './xml.mjs';
import { Fraction, pyRound, pyFloat, pyInt, pyStr, or, Counter } from './py.mjs';

const IGNORE_PARAMS = new Set(['Link Dimensions', 'Can Apply Speed', 'Ease In On First Keyframe']);
const MAX_OZML_BYTES = 4 * 1024 * 1024;
const UTF8 = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });

export const isMap = (x) => x instanceof Map;
export const get = (m, k, d = null) => (isMap(m) && m.has(k) ? m.get(k) : d);
export const isBytes = (x) => x instanceof Uint8Array;
const startsWithBytes = (b, s) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).subarray(0, s.length).toString('latin1') === s;
const hasBytes = (b, s) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).indexOf(s, 0, 'latin1') >= 0;

export function frac(s) {
  if (s === null || s === undefined) return null;
  if (typeof s === 'number' || typeof s === 'boolean' || typeof s === 'bigint') return Fraction.of(s);
  if (typeof s !== 'string') return null;
  const trimmed = s.trim();
  let k = trimmed.length;
  while (k > 0 && trimmed.charCodeAt(k - 1) === 115) k--;
  const t = k === trimmed.length ? trimmed : trimmed.slice(0, k);
  if (!t || t.length > 256) return null;
  const m = /^(-?\d+)\/(\d+)$/.exec(t);
  if (m) return BigInt(m[2]) ? new Fraction(BigInt(m[1]), BigInt(m[2])) : null;
  if (/^-?\d+$/.test(t)) return new Fraction(BigInt(t));
  return null;
}

export function pair(s) {
  if (typeof s !== 'string') return null;
  const t = s.trim();
  if (!t.startsWith('{(') || !t.endsWith(')}')) return null;
  const mid = t.indexOf('),(', 2);
  if (mid < 0) return null;
  const a = t.slice(2, mid);
  const b = t.slice(mid + 3, t.length - 2);
  if (a.includes('\n') || b.includes('\n')) return null;
  return [frac(a), frac(b)];
}

export function parsePixelBounds(vp) {
  if (!isMap(vp)) return null;
  const raw = String(get(vp, 'PB') ?? '').trim();
  if (!raw || raw.length > 256) return null;
  const pb = /\{\{\s*-?\d+,\s*-?\d+\},\s*\{(\d+),\s*(\d+)\}\}/.exec(raw);
  return pb ? [Number(pb[1]), Number(pb[2])] : null;
}

export function secs(x, nd = 3) {
  if (x === null || x === undefined) return null;
  return pyRound(x instanceof Fraction ? x.toNumber() : Number(x), nd);
}

export const rat = (x) => (x instanceof Fraction ? (x.d === 1n ? `${x.n}s` : `${x.n}/${x.d}s`) : null);

export function ozTime(s) {
  const parts = (s || '').split(/\s+/).filter(Boolean);
  if (parts.length >= 2 && parts[1] !== '0') {
    const a = pyInt(parts[0]); const b = pyInt(parts[1]);
    if (a === null || b === null || b === 0n) return null;
    return new Fraction(a, b);
  }
  return null;
}

export function num(v) {
  const f = pyFloat(v);
  if (f === null) return v ?? null;
  return Number.isFinite(f) ? pyRound(f, 4) : String(v);
}

const BUILTIN_MOTION_CATEGORIES = new Set([
  '3D', '3D Cinematic', 'All', 'Backgrounds', 'Basics', 'Blur', 'Build In:Out', 'Bumper:Opener',
  'Color', 'Comic', 'Credits', 'Dissolves', 'Distortion', 'Elements', 'Keying', 'Light', 'Lights',
  'Looks', 'Lower Thirds', 'Masks', 'Movements', 'Objects', 'Social', 'Solids', 'Stylize',
  'Textures', 'Video', 'Wipes',
]);
const BUILTIN_MOTION_TEMPLATES = new Set([
  '50s TV', 'Bad TV', 'Band', 'Barndoor', 'Basic Lower Third', 'Basic Title', 'Black & White',
  'Bloom', 'Broadcast Safe', 'Camcorder', 'Center', 'Checkerboard', 'Chevron', 'Circle', 'Clock',
  'Clouds', 'Color Solid', 'Comic', 'Counting', 'Cross Blur', 'Cross Dissolve', 'Cross Zoom',
  'Custom', 'Dip to Color', 'Directional', 'Draw Mask', 'Drift', 'Fade', 'Fade to Color',
  'Film Grain', 'Flash', 'Flow', 'Focus', 'Gaussian', 'Glitch', 'Glow', 'Gradient',
  'Graduated Mask', 'Handheld', 'Keyer', 'Letterbox', 'Light Noise', 'Lower Third',
  'Lower Third Bars', 'Luma Keyer', 'Mask', 'Mosaic', 'Noise', 'Page Curl', 'Pan', 'Placeholder',
  'Prism', 'Pull Focus', 'Push', 'Reveal', 'Ripple', 'Scrolling', 'Security', 'Sepia',
  'Shape Mask', 'Shapes', 'Sharpen', 'Simple', 'Slide', 'Sliding', 'Soft Focus', 'Spin',
  'Standard', 'Star', 'Stars', 'Swap', 'Swirl', 'Ticker', 'Timecode', 'Twist', 'Underwater',
  'Vignette', 'Whirlpool', 'Wipe', 'Zoom',
]);
const BUILTIN_MOTION_ROOTS = new Set(['Titles', 'Effects', 'Generators', 'Transitions']);
const stripLocalized = (s) => s.replace(/\.localized$/i, '');

// An effect or template that comes with Final Cut Pro (or a plug-in), by its id; any other is a
// template or custom effect of the owner's own, whose name is class P.
export function builtInEffect(id) {
  if (typeof id !== 'string' || !id) return false;
  if (id === 'FFEffect' || id === 'FFMotionEffect') return false;
  if (['FxPlug:', 'AudioUnit:', 'FF', 'HE'].some((x) => id.startsWith(x)) || id.endsWith('.effectBundle')) return true;
  if (!id.startsWith('.../')) return false;
  const parts = id.slice(4).split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) return false;
  if (!BUILTIN_MOTION_ROOTS.has(stripLocalized(parts[0]))) return false;
  const leaf = parts[parts.length - 1].replace(/\.(moef|motn|moti|motr|mot)$/i, '');
  if (!BUILTIN_MOTION_TEMPLATES.has(leaf)) return false;
  if (parts.length === 3) return stripLocalized(parts[1]) === leaf;
  if (parts.length === 4) return BUILTIN_MOTION_CATEGORIES.has(stripLocalized(parts[1])) && stripLocalized(parts[2]) === leaf;
  return false;
}

// Changed parameters and keyframes in an OZML channel blob. Parameter names come from Apple.
export function ozmlParams(data, opts = {}) {
  if (!isBytes(data) || !startsWithBytes(data, '<?xml') || hasBytes(data, '<!ENTITY')) return [];
  if (data.byteLength > MAX_OZML_BYTES) return [{ param: '?', error: 'unparsed' }];
  let root;
  try {
    root = parseXml(UTF8.decode(data).replaceAll('<!DOCTYPE ozxmlscene>', ''));
  } catch (e) {
    if (e instanceof XmlError || e instanceof RangeError) return [{ param: '?', error: 'unparsed' }];
    throw e;
  }
  const out = [];
  const walk = (el, trail) => {
    for (const p of findall(el, 'parameter')) {
      const name = or(or(attr(p, 'name'), attr(p, 'id')), '?');
      const pth = [...trail, name];
      const c = find(p, 'curve');
      if (c !== null && !IGNORE_PARAMS.has(name)) {
        const kps = findall(c, 'keypoint');
        if (kps.length) {
          const ent = {
            param: pth.join('/'), keyframes: kps.length,
            times: kps.slice(0, 12).map((k) => secs(ozTime(findtext(k, 'time')))),
            values: kps.slice(0, 12).map((k) => num(findtext(k, 'value'))),
          };
          if (opts.interp) ent.interpolation = kps.slice(0, 12).map((k) => { const v = pyInt(attr(k, 'interpolation') ?? ''); return v === null ? null : Number(v); });
          out.push(ent);
        } else if (attr(c, 'value') !== null && attr(c, 'value') !== attr(c, 'default')) {
          out.push({ param: pth.join('/'), value: num(attr(c, 'value')) });
        }
      }
      walk(p, pth);
    }
  };
  walk(root, []);
  return out;
}

// Audio fade handles stored beside the volume curve (fadeInOffset, fadeOutOffset as OZML times).
export function audioFades(data) {
  if (!isBytes(data) || !startsWithBytes(data, '<?xml') || hasBytes(data, '<!ENTITY')) return null;
  let root;
  try { root = parseXml(UTF8.decode(data).replaceAll('<!DOCTYPE ozxmlscene>', '')); } catch { return null; }
  const out = {};
  const walk = (el) => {
    if (/^fade/.test(el.tag) && el.text !== null) {
      const t = ozTime(el.text);
      if (t) out[el.tag] = secs(t);
      else { const f = pyFloat(el.text); if (f !== null && Number.isFinite(f)) out[el.tag] = f; }
    }
    el.children.forEach(walk);
  };
  walk(root);
  return Object.keys(out).length ? out : null;
}

// A keyed digest of a template's value blobs, so two versions can be compared for a text change
// without the text, or any digest of it, leaving the process. The key is random per diff run.
export function textDigest(key, st, valuePks) {
  const h = crypto.createHmac('sha256', key);
  for (const v of valuePks) {
    const vm = st.meta(v);
    h.update(String(get(vm, 'key'))); h.update('\u0000');
    const d = get(vm, 'data');
    if (isBytes(d)) h.update(d);
    h.update('\u0001');
  }
  return h.digest('hex');
}

export function noteEffect(effectsUsed, ent, intrinsic) {
  const key = `${ent.class}\u0000${ent.id}`;
  if (!effectsUsed.has(key)) {
    effectsUsed.set(key, { id: ent.id, uid: ent.uid ?? null, class: ent.class, name: ent.name, type: ent.type, intrinsic, count: 0, paramsChanged: new Counter(), keyframedParams: new Counter() });
  }
  const e = effectsUsed.get(key);
  e.count += 1;
  for (const p of ent.params) if (p.param != null) ('keyframes' in p ? e.keyframedParams : e.paramsChanged).add(p.param);
}

// Motion-template parameter numbers from FFMotionEffectValue rows. Only <parameter><curve> numbers
// are read; text, fonts and scene nodes are never parsed into the output. A user's own template
// can carry its own parameter names, so those are dropped unless keepNames is set.
export function motionValues(lib, st, valuePks, userTemplate) {
  const out = [];
  for (const v of valuePks) {
    const vm = st.meta(v);
    const key = get(vm, 'key');
    for (const p of ozmlParams(get(vm, 'data'), { interp: true })) {
      if (p.error) continue;
      const nums = 'keyframes' in p ? p.values : [p.value];
      if (!nums.every((x) => typeof x === 'number')) continue;
      const ent = { ...p };
      if (userTemplate && !lib.keep) ent.param = null;
      if (typeof key === 'string' && /^[0-9/]+$/.test(key)) ent.key = key;
      out.push(ent);
    }
  }
  return out;
}

// One effect object: id, name, type, stored parameters (and, unless compat, Motion-template numbers).
export function effectEntry(lib, st, pk) {
  const m = st.meta(pk);
  const rawEid = get(m, 'effectID');
  const eid = or(rawEid, st.type(pk));
  const isBuiltIn = builtInEffect(rawEid);
  let rawShort = typeof eid === 'string' ? eid.split('/').pop() : pyStr(eid);
  rawShort = rawShort.replace(/\.(moef|motn|moti|motr|mot)$/i, '');
  const isTemplateFile = typeof rawEid === 'string' && /\.(moef|motn|moti|motr|mot)$/i.test(rawEid);
  const kindTag = isTemplateFile || st.type(pk) === 'FFMotionEffect' ? 'template' : 'effect';
  const placeholder = lib._privateNames.name(kindTag, or(rawEid, st.ident(pk), pk), rawShort);
  const short = isBuiltIn ? rawShort : (lib.keep ? rawShort : placeholder);
  const rawName = get(m, 'displayName');
  const name = isBuiltIn ? rawName : (lib.keep ? rawName : null);
  let params = ozmlParams(get(m, 'channelData'), { interp: !lib.compat });
  for (const inner of st.rel(pk, 'innerCorrection')) params = params.concat(ozmlParams(get(st.meta(inner), 'channelData'), { interp: !lib.compat }));
  if (!isBuiltIn && !lib.keep) params = params.map((p) => (p.error ? p : { ...p, param: null }));
  const parts = [];
  for (const part of st.rel(pk, 'effectBundleParts')) {
    for (const e of st.rel(part, 'effects')) {
      const pid = get(st.meta(e), 'effectID');
      parts.push(lib.keep || builtInEffect(pid) ? pid : 'user-template');
    }
  }
  const ent = { class: st.type(pk), id: short, name, type: get(m, 'effectType'), params };
  if (typeof eid === 'string' && (lib.keep || isBuiltIn)) ent.uid = eid;
  else ent.uid = 'user-template';
  // In-process only: whether its name is the owner's own, so steps and class D records never show it.
  Object.defineProperty(ent, '_own', { value: !isBuiltIn, enumerable: false });
  Object.defineProperty(ent, '_ref', { value: placeholder, enumerable: false });
  if (parts.length) ent.parts = parts;
  if (st.type(pk) === 'FFMotionEffect') {
    const vals = st.rel(pk, 'effectValues');
    ent.valueCount = vals.length;
    if (!lib.compat) ent._values = motionValues(lib, st, vals, !isBuiltIn);
    if (lib.textKey) ent._digest = textDigest(lib.textKey, st, vals);
  }
  Object.defineProperty(ent, '_oid', { value: st.ident(pk), enumerable: false });
  return ent;
}

export function customEffect(st, ownerPk) {
  for (const relname of ['effectStack', 'videoEffects', 'audioEffects']) {
    for (const s of st.rel(ownerPk, relname)) {
      const ce = st.rel(s, 'customEffect');
      if (ce.length) return ce[0];
    }
  }
  return null;
}

export function stackEffects(lib, st, stackPk) {
  const user = []; const intrinsic = []; let volume = null;
  for (const e of st.rel(stackPk, 'effects')) user.push(effectEntry(lib, st, e));
  for (const e of st.rel(stackPk, 'intrinsicEffects')) {
    const ent = effectEntry(lib, st, e);
    ent.params = ent.params.filter((p) => !['Rate Conform/', 'Rate Conform'].includes(p.param));
    if (ent.params.length) intrinsic.push(ent);
  }
  const acd = get(st.meta(stackPk), 'audioChannelsData');
  if (isMap(acd) && get(acd, 'audioLevelChannelData') !== null) {
    for (const p of ozmlParams(acd.get('audioLevelChannelData'), { interp: !lib.compat })) {
      if (String(p.param ?? '').endsWith('Volume')) {
        if ('keyframes' in p) volume = lib.compat ? { keyframes: p.keyframes } : { keyframes: p.keyframes, times: p.times, values: p.values };
        else if (p.value !== null && p.value !== undefined && typeof p.value === 'number') {
          const v = p.value;
          volume = { db: v > 0 ? pyRound(20 * Math.log10(v), 2) : '-inf' };
        }
      }
    }
  }
  const fades = !lib.compat && isMap(acd) ? audioFades(get(acd, 'audioLevelChannelData')) : null;
  return [user, intrinsic, volume, fades];
}
