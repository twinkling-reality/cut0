// Made-up clips of which every sound is known, and what cut0 would have stored of them: a word that is said, somebody who answers, a
// laugh, a crowd far off, a song. Windows of a second every half second hear what is in them as far as it fills them, and are at
// times wrong; the voice alone comes in pieces with breaths between.
import { mulberry } from './cut-clips-made.mjs';

const LABEL = { laugh: 'laughter', crowd: 'crowd', far: 'laughter', song: 'music' };
// events: [{ kind: 'line'|'laugh'|'far'|'crowd'|'song', from, to, by, text }]
export function clipOfEvents(events, { seed = 1, duration = 20, voice = true, words = true } = {}) {
  const r = mulberry(seed); const windows = [];
  for (let t = 0; t + 1 <= duration + 1e-9; t += 0.5) {
    const share = (e) => Math.max(0, Math.min(t + 1, e.to) - Math.max(t, e.from)); const top = [];
    for (const e of events) { const x = share(e); if (e.kind === 'line' || x < 0.2) continue; const c = Math.min(0.98, ({ laugh: 0.55 + r() * 0.4, far: 0.36 + r() * 0.15, crowd: 0.6, song: 0.75 + r() * 0.2 })[e.kind] * Math.min(1, x * 1.4)); if (c >= 0.3) top.push([LABEL[e.kind], Math.round(c * 1000) / 1000]); }
    const speech = Math.min(1, events.filter((e) => e.kind === 'line').reduce((n, e) => n + share(e), 0)) * (0.8 + r() * 0.2); if (speech >= 0.3) top.push(['speech', Math.round(speech * 1000) / 1000]);
    windows.push({ t, d: 1, speech, top: top.sort((a, b) => b[1] - a[1]) });
  }
  const stretches = events.filter((e) => ['line', 'laugh', 'crowd', 'far'].includes(e.kind)).flatMap((e) => { const out = []; const over = ['crowd', 'far'].includes(e.kind) ? -8 : 9; for (let a = e.from; a < e.to - 0.02;) { const b = Math.min(e.to, a + 0.15 + r() * 0.4); out.push([a, b, over]); a = b + 0.06 + r() * 0.08; } return out; }).sort((a, b) => a[0] - b[0]);
  const last = stretches.filter(([, b]) => events.some((e) => e.to - b > 0 && e.to - b < 0.2)); for (const x of last) x[1] = events.find((e) => e.to - x[1] > 0 && e.to - x[1] < 0.2).to; // a sound ends where it ends
  return { windows, voice: voice ? stretches : null, duration, hold: null, lines: words ? events.filter((e) => e.kind === 'line').map((e) => ({ from: e.from, to: e.to, by: e.by ?? null, text: e.text ?? 'and so on', fine_s: 0.05 })) : [] };
}
// A cut with one end or start to look at, as laughsCutIn takes it. The next shot is of another clip, in which they laugh too.
const place = (source, film) => ({ source, film, hard: true });
export const shot = (asset, a, b, film = 0, more = {}) => ({ asset, from: place(a, film), to: place(b, film + b - a), ...more });

// One round of planted cuts: [{ name, kind: 'planted'|'clean', what, edge, clips, sounds, over, dies_s }].
export function round(seed) {
  const r = mulberry(seed * 77 + 5); const u = (a, b) => a + r() * (b - a); const out = [];
  const L0 = u(2, 3); const L1 = L0 + u(0.8, 2); const H0 = L1 + u(-0.1, 0.4); const H1 = H0 + u(1.4, 3.5); const joke = [{ kind: 'line', from: L0, to: L1, by: 'speaker-1' }, { kind: 'laugh', from: H0, to: H1 }];
  const next = { kind: 'laugh', from: 1, to: 5 }; const make = (name, kind, what, edge, events, sounds, more = {}) => out.push({ name, kind, what, edge, clips: { a: clipOfEvents(events, { seed: seed * 13 + out.length, ...more.stored }), b: clipOfEvents([next], { seed }) }, sounds, over: more.over ?? [], dies_s: H1 });
  const then = (b) => shot('b', 0.2, 6, b);
  for (const [how, stored] of [['', {}], [', no voice known', { voice: false }], [', no words known', { words: false, voice: false }]]) {
    const end = Math.max(L1 + 0.05, H0 - 0.05); make(`ends with the words${how}`, 'planted', 'laugh', 'out', joke, [shot('a', L0 - 0.5, end), then(end)], { stored });
    const mid = u(H0 + 0.3, H1 - 0.8); make(`ends in the laugh${how}`, 'planted', 'laugh', 'out', joke, [shot('a', L0 - 0.5, mid), then(mid)], { stored });
    const late = u(H0 + 0.4, Math.min(H1 - 0.7, H0 + 1.4)); make(`begins in the laugh${how}`, 'planted', 'cause', 'in', joke, [shot('b', 6, 9), shot('a', late, H1 + 1, 3)], { stored });
    const over = H1 + u(0.1, 0.8); make(`ends when it is over${how}`, 'clean', null, 'out', joke, [shot('a', L0 - 0.5, over), then(over)], { stored });
    make(`begins before the words${how}`, 'clean', null, 'in', joke, [shot('b', 6, 9), shot('a', L0 - 0.3, H1 + 0.6, 3)], { stored });
    make(`music and a crowd far off after the words${how}`, 'clean', null, 'out', [joke[0], { kind: 'song', from: L1 - 1, to: L1 + 6 }, { kind: 'crowd', from: L1 - 1, to: L1 + 6 }, { kind: 'far', from: L1 + 0.1, to: L1 + 3 }], [shot('a', L0 - 0.5, L1 + 0.05), then(4)], { stored });
    make(`laughs far off, no song${how}`, 'clean', null, 'out', [joke[0], { kind: 'far', from: L1 + 0.1, to: L1 + 3 }], [shot('a', L0 - 0.5, L1 + 0.05), then(4)], { stored });
    make(`nothing after the words${how}`, 'clean', null, 'out', [joke[0]], [shot('a', L0 - 0.5, L1 + 0.05), then(4)], { stored });
    make(`its sound goes on under the next picture${how}`, 'clean', null, 'out', joke, [shot('a', L0 - 0.5, end), shot('a', end, H1 + 0.5, end - L0 + 0.5), then(end)], { stored });
    make(`a made sound lies over the cut${how}`, 'clean', null, 'out', joke, [shot('a', L0 - 0.5, end), then(end)], { stored, over: [[0, 30]] });
    make(`the words were heard in the shot before${how}`, 'clean', null, 'in', joke, [shot('a', L0 - 0.4, L1 + 0.05), shot('b', 6, 7, 2), shot('a', late, H1 + 1, 4)], { stored });
  }
  const ask = { kind: 'line', from: L0, to: L1, by: 'speaker-1', text: 'where is it?' }; const reply = (gap, by) => ({ kind: 'line', from: L1 + gap, to: L1 + gap + 1.2, by, text: 'over there' });
  make('ends before the answer', 'planted', 'answer', 'out', [ask, reply(u(0.2, 1.1), 'speaker-2')], [shot('a', L0 - 0.5, L1 + 0.1), then(3)]); out.at(-1).dies_s = out.at(-1).clips.a.lines[1].to;
  make('ends before the answer, who speaks not known', 'planted', 'answer', 'out', [{ ...ask, by: null }, reply(u(0.2, 1.1), null)], [shot('a', L0 - 0.5, L1 + 0.1), then(3)]); out.at(-1).dies_s = out.at(-1).clips.a.lines[1].to;
  make('ends before a reply right after', 'planted', 'answer', 'out', [{ ...ask, text: 'it is over there' }, reply(u(0.15, 0.5), 'speaker-2')], [shot('a', L0 - 0.5, L1 + 0.05), then(3)]); out.at(-1).dies_s = out.at(-1).clips.a.lines[1].to;
  make('the same one talks on after a pause', 'clean', null, 'out', [{ ...ask, text: 'it is over there' }, reply(0.8, 'speaker-1')], [shot('a', L0 - 0.5, L1 + 0.1), then(3)]);
  make('somebody says something later', 'clean', null, 'out', [{ ...ask, text: 'it is over there' }, reply(1.9, 'speaker-2')], [shot('a', L0 - 0.5, L1 + 0.1), then(3)]);
  return out;
}
