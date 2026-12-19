// From looks at a clip every so often to the seconds something was in it.
//
// cut0 looks at a clip once a second (more often in a Live Photo, less often in a long clip whose faces
// are read by the finer of the two readers). One look stands for the time around it, half way to the
// next. Two looks no further apart than BRIDGE_S with nothing seen between them are one stretch: a head
// that turns away for a moment has not left the picture.
const BRIDGE_S = 2.1;
const ms = (x) => Math.round(x * 1000) / 1000;

// times: when it was seen, in seconds of the clip. step: how far apart the looks were. duration: how long
// the clip is, where it is known. Gives [[from, to]], in order and apart.
export function seenSpans(times, { step = 1, duration = null } = {}) {
  const half = step / 2;
  const join = Math.max(step * 1.05, BRIDGE_S);
  const out = [];
  let last = null;
  for (const t of [...times].sort((a, b) => a - b)) {
    if (last !== null && t - last <= join) out[out.length - 1][1] = Math.max(out[out.length - 1][1], t + half);
    else out.push([Math.max(0, t - half), t + half]);
    last = t;
  }
  return out.map(([a, b]) => [ms(a), ms(duration > 0 ? Math.min(duration, b) : b)]).filter(([a, b]) => b > a);
}

export const secondsIn = (spans) => spans.reduce((s, [a, b]) => s + (b - a), 0);

// How far apart the looks of one run were: what the run says of itself, else the distance of the looks
// it lists where it lists them all (every), else a second.
export function stepOf(params, { duration = null, held = null, looks = null } = {}) {
  const said = Number(params?.every_s);
  if (said > 0) return said;
  const n = Number(params?.sampled);
  const open = duration > 0 ? duration - (Array.isArray(held) ? held.reduce((s, [a, b]) => s + Math.max(0, Math.min(duration, b) - a), 0) : 0) : null;
  if (n > 0 && open > 0) return Math.max(0.1, open / n);
  if (looks?.length > 2) {
    const gaps = looks.slice(1).map((t, i) => t - looks[i]).filter((g) => g > 0).sort((a, b) => a - b);
    if (gaps.length) return gaps[Math.floor(gaps.length / 2)];
  }
  return 1;
}
