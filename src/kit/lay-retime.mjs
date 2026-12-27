// A shot of a list that is made longer or shorter and stays the same in all else, for `cut0 kit lay`: what of its clip is played
// then, and what is said while it is seen. Whoever wrote its row, the row is changed and not laid anew.

// The words that are heard in the film: [{ from, to, text, shot }] in frames of it, line by line in their order. any: also where only
// that somebody talks is known. film: as filmOf (lay-change.mjs) reads it.
export function wordsHeard(film, know, fps, { any = false } = {}) {
  const out = []; const from = (clip, a, b, rec, shot) => {
    const words = know.shared && clip.words?.length ? clip.words : null; /* a word of which less than half is heard is not said */
    const said = (words ?? (any ? (clip.lines ?? []).map((l) => [l.in_s, l.out_s, '', l.in_s]) : [])).filter((w) => w[1] > a + 0.05 && w[0] < b - 0.05 && (!words || any || Math.min(b, w[1]) - Math.max(a, w[0]) >= (w[1] - w[0]) / 2)); const by = new Map(); for (const w of said) by.set(w[3], [...by.get(w[3]) ?? [], w]);
    for (const l of by.values()) out.push({ from: rec + (Math.max(a, l[0][0]) - a) * fps, to: rec + (Math.min(b, l.at(-1)[1]) - a) * fps, text: l.map((w) => w[2]).join(' '), shot });
  };
  for (const s of film.shots) if (s.level && s.clip) from(s.clip, s.src_in, s.src_in + (s.to - s.from) / fps, s.from, s);
  for (const v of film.voices) if (v.clip) from(v.clip, v.src_in, v.src_out, v.from, v.shot);
  return out.sort((a, b) => a.from - b.from);
}

const speedOf = (s) => (Number(s.row.speed) > 0 ? Number(s.row.speed) : 100) / 100;
// What a shot plays when it is so many frames long: { frames, src_in, src_out, cuts, short }. Shorter: its beginning stays, unless words that are heard
// in it lie at its end. Longer: it goes on, as far as its clip does without another shot of its own and without what is held back, and
// after that it begins earlier. cuts: words it would cut in two. by_end, by_start: only that end of it moves.
export function retimed(s, frames, fps, { by_end = false, by_start = false } = {}) {
  const rate = speedOf(s) / fps; const c = s.clip ?? {}; const was = s.to - s.from; const [a, b] = [s.src_in, s.src_in + was * rate]; if (frames === was || s.row.kind !== 'pic') return { frames, src_in: a, src_out: a + frames * rate };
  const words = s.level && !by_end && !by_start ? (c.words?.length ? c.words : (c.lines ?? []).map((l) => [l.in_s, l.out_s])).filter((w) => w[0] >= a - 0.05 && w[1] <= b + 0.05) : []; const heard = s.level ? (c.words ?? []) : []; const cutsAt = (x, y) => heard.some((w) => (w[0] < x - 0.04 && w[1] > x + 0.04) || (w[0] < y - 0.04 && w[1] > y + 0.04));
  if (frames < was) {
    const need = words.length ? (words.at(-1)[1] - words[0][0]) / rate : 0; const n = Math.min(was, Math.max(frames, Math.ceil(need + (need ? 2 : 0)))); const long = n * rate; const at = by_start ? b - long : words.length && words.at(-1)[1] > a + long ? Math.min(b - long, Math.max(a, words.at(-1)[1] - long + rate)) : a;
    return { frames: n, src_in: at, src_out: at + long, short: n !== frames, cuts: cutsAt(at, at + long) };
  }
  const stops = [...(c.limits ?? []).map((l) => (typeof l === 'number' ? l : l.at_s ?? l[0])), ...(Array.isArray(c.hold) ? c.hold.flatMap(([x, y]) => [x - 0.042, y + 0.042, ...[a, b].filter((t) => t > x - 0.042 && t < y + 0.042)]) : [])].filter(Number.isFinite); /* one that shows some of that already shows no more of it */ const end = Math.min(c.seconds ?? Infinity, ...stops.filter((t) => t >= b - 0.02)) - 0.5 / fps; const start = Math.max(0, ...stops.filter((t) => t <= a + 0.02));
  const [after, before] = [by_start ? 0 : Math.max(0, Math.floor((end - b) / rate)), by_end ? 0 : Math.max(0, Math.floor((a - start) / rate))]; const more = frames - was; const x = Math.min(more, after); const y = Math.min(more - x, before); const at = a - y * rate; const n = was + x + y; return { frames: n, src_in: at, src_out: at + n * rate, short: n !== frames, cuts: cutsAt(at, at + n * rate) };
}

// How long a shot is made that is to be about `want` frames long, so that the cuts after it stay on the beats they are on: by whole beats from where
// they are. at: where it begins now; next: the shots after it, as they were; beat: frames of one; on(f): whether a cut at a frame of the film as it was is on one.
export function byBeats({ want, side = 0, exact = false, under = Infinity, beats = 0 }, s, at, next, beat, on) {
  const own = at - s.from; const was = s.to - s.from; const held = beat > 0 && next.length > 0 && next.slice(0, 8).filter((x) => on(x.from)).length >= Math.min(8, next.length) * 0.6;
  if (!held) return { frames: beats && beat ? was + Math.round(beats * beat) : want, beats: null };
  const longFor = (k) => was - own + Math.round(k * beat); const ok = (f) => f >= Math.max(4, beat * 0.5) && f < under && (!side || Math.sign(f - was) === side); const k0 = beats ? Math.round(own / beat) + beats : (want - was + own) / beat;
  const ks = beats ? [k0] : [Math.floor(k0), Math.ceil(k0), Math.round(k0) + (side || 1)]; const good = ks.map(longFor).filter(ok).sort((x, y) => Math.abs(x - want) - Math.abs(y - want) || x - y); return good.length ? { frames: good[0], beats: true } : { frames: want, beats: false, exact };
}
