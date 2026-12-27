// Shared layout geometry for the Cut player and the pre-cut screen (cut.js, before-cut.js),
// kept separate so the Film page can lay out before-cut without statically importing cut.js.
import { frameOf } from './frame.js';

export const PHONE = 720;
export const STRIP = { names: 20, high: 56, words: 22 };
export const BESIDE = { least: 360, gap: 20 };
export const HEAD = 36;
export const INSET = 8;
export const phone = () => innerWidth <= PHONE;

// Where everything stands in the window, for a picture `a` times as wide as high, with `under` kept free below the strip.
export function boxesOf(a, under = 0) {
  const fr = frameOf(innerWidth, innerHeight);
  const room = fr.right - fr.left;
  if (phone()) {
    const left = 10;
    const w = innerWidth - 2 * left;
    const pw = Math.min(w - 2 * INSET, (innerHeight * 0.5) * a);
    return { fr, phone: true, left, w, player: { x: left, y: 0, w, pw, ph: pw / a }, strip: { x: left, w } };
  }
  const low = fr.barTop - 24;
  const strip = { x: fr.left, w: room, y: low - under - STRIP.names - STRIP.high - STRIP.words };
  const high = strip.y - 20 - fr.top;
  const ph = Math.min(high - HEAD - INSET, (room - BESIDE.least - BESIDE.gap - 2 * INSET) / a);
  const pw = ph * a;
  const w = pw + 2 * INSET;
  const x = fr.left + w + BESIDE.gap;
  return { fr, player: { x: fr.left, y: fr.top, w, pw, ph }, side: { x, y: fr.top, w: Math.min(fr.right - x, 600), h: HEAD + ph + INSET }, strip };
}
