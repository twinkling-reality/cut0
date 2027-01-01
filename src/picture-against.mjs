// How far the colours and the light of a picture that was built (drawn, rendered, made by a model) lie outside of those of real pictures of the same thing. One
// that looks made is often only too green, too even or too flat, and whoever works on it for hours sees that no more.
//
// Each picture is measured alike: how saturated each colour is that there is enough of, and how dark its darkest and how light its brightest tenth is. What lies
// outside of all the real ones is said, with how far. It is a measure of these two things and no verdict: a picture that lies among the real ones in both
// can look made for other reasons, such as leaves that are all alike.
import { ffmpeg, inputOf } from './media.mjs';

const LONG = 600; const DARK = 18; // the longer side of a picture as it is measured; of 255, a point darker than this has no colour that counts
const ENOUGH = 0.02; const OUTSIDE = 1.15; // a colour counts where it is this much of the picture, and how far outside of the real ones is said
// Where each colour begins and ends, in degrees round the circle.
export const COLOURS = { Red: [340, 15], 'Orange and yellow': [15, 50], Green: [50, 170], Blue: [170, 260], 'Purple and pink': [260, 340] };
const r1 = (x) => Math.round(x * 10) / 10; const whole = (x) => Math.round(x);

// One picture of a file, 600 dots on its longer side: { p: red, green and blue of each point, w, h }. at: its second, in a film. part: [left, top, right, bottom] in shares of the picture. first:
// the filters that bring its colours to those of an ordinary film, and device what ffmpeg is told before its input for them.
export async function pictureOf(file, { at = null, part = null, first = [], device = [] } = {}) {
  const cut = part ? `crop=iw*${(part[2] - part[0]).toFixed(4)}:ih*${(part[3] - part[1]).toFixed(4)}:iw*${part[0].toFixed(4)}:ih*${part[1].toFixed(4)},` : ''; const parts = [];
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', ...device, ...(at > 0 ? ['-ss', at.toFixed(3)] : []), ...inputOf(file), '-map', '0:v:0', '-frames:v', '1', '-vf', `${first.map((f) => `${f},`).join('')}${cut}scale=${LONG}:${LONG}:force_original_aspect_ratio=decrease:flags=area,format=rgb24`, '-f', 'image2pipe', '-c:v', 'ppm', '-'], { onData: (d) => parts.push(d) });
  const all = Buffer.concat(parts); const head = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(all.subarray(0, 40).toString('latin1')); if (!head) return null; const [w, h] = [Number(head[1]), Number(head[2])]; const p = all.subarray(head[0].length); return p.length >= w * h * 3 ? { p, w, h } : null;
}

// { dark, bright, colours: { Green: { share, saturation } } }: dark and bright of 255, saturation of 100, and of each colour how much of the picture it is, 0 to 1.
export function measured({ p, w, h }) {
  const n = w * h; const light = new Float32Array(n); const sums = Object.fromEntries(Object.keys(COLOURS).map((k) => [k, { n: 0, s: 0 }])); const bands = Object.entries(COLOURS);
  for (let i = 0; i < n; i++) {
    const [r, g, b] = [p[3 * i], p[3 * i + 1], p[3 * i + 2]]; light[i] = 0.299 * r + 0.587 * g + 0.114 * b; const most = Math.max(r, g, b); const d = most - Math.min(r, g, b); if (most <= DARK || !d) continue;
    const hue = 60 * (most === r ? ((g - b) / d + 6) % 6 : most === g ? (b - r) / d + 2 : (r - g) / d + 4); const [name] = bands.find(([, [from, to]]) => (from < to ? hue >= from && hue < to : hue >= from || hue < to)); sums[name].n++; sums[name].s += d / most;
  }
  light.sort(); return { dark: light[Math.floor(n * 0.1)], bright: light[Math.min(n - 1, Math.floor(n * 0.9))], colours: Object.fromEntries(bands.map(([k]) => [k, { share: sums[k].n / n, saturation: sums[k].n ? (100 * sums[k].s) / sums[k].n : null }])) };
}

// made, and each of reals, as measured() gives them. { outside: [{ what, made, from, to, times }], light: { ... }, inside: [colour], unsaid: [colour] }: times is how many times the most of the
// real ones, or below 1 how much of the least of them.
export function against(made, reals) {
  const range = (l) => [Math.min(...l), Math.max(...l)]; const beside = (x, [a, b]) => (x > b * OUTSIDE ? x / Math.max(b, 1) : x < a / OUTSIDE ? x / Math.max(a, 1) : 1); const outside = []; const inside = []; const unsaid = [];
  for (const k of Object.keys(COLOURS)) {
    const own = made.colours[k]; const theirs = reals.map((r) => r.colours[k]).filter((c) => c.share >= ENOUGH); if (own.share < ENOUGH || !theirs.length) { unsaid.push(k); continue; }
    const [from, to] = range(theirs.map((c) => c.saturation)); const times = beside(own.saturation, [from, to]); if (times === 1) inside.push(k); else outside.push({ what: k, made: r1(own.saturation), from: r1(from), to: r1(to), times: Math.round(times * 100) / 100 });
  }
  const spans = reals.map((r) => r.bright - r.dark); const [low, high] = range(spans); const own = made.bright - made.dark; const times = beside(own, [low, high]);
  return { outside: outside.sort((a, b) => Math.abs(Math.log(b.times)) - Math.abs(Math.log(a.times))), light: { dark: whole(made.dark), bright: whole(made.bright), darks: range(reals.map((r) => r.dark)).map(whole), brights: range(reals.map((r) => r.bright)).map(whole), times: Math.round(times * 100) / 100 }, inside, unsaid };
}

// The same in short lines. real: what the others are called, 'the real one' or 'the real ones'.
export function againstWords(x, count) {
  const many = count > 1; const real = many ? 'the real ones' : 'the real one'; const to = ([a, b]) => (a === b ? `${a}` : `${a} to ${b}`); const low = (l) => l.map((s, i) => (i ? s.toLowerCase() : s)).join(', ');
  const far = (t, a, b) => (t > 1 ? `${r1(t)} times ${many ? a : 'that'}` : `${r1(t)} times ${many ? b : 'that'}`); const L = x.light;
  return [
    ...x.outside.map((c) => `${c.what}: saturation ${whole(c.made)} of 100, and ${to([whole(c.from), whole(c.to)])} in ${real}: ${far(c.times, 'the highest of them', 'the lowest of them')}.`),
    `Light: its darkest tenth is ${L.dark} of 255 and its brightest ${L.bright}, and ${to(L.darks)} and ${to(L.brights)} in ${real}${L.times === 1 ? '' : L.times < 1 ? `: it is flatter than ${many ? 'each of them' : 'that one'}` : `: it is harder than ${many ? 'each of them' : 'that one'}`}.`,
    x.inside.length ? `As in ${real}: the saturation of ${low(x.inside).toLowerCase()}.` : null, x.unsaid.length ? `Too little of it in one or the other to say: ${low(x.unsaid).toLowerCase()}.` : null,
  ].filter(Boolean);
}
