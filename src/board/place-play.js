// The one in hand, playing in its large picture (taste.js, ideas.js). It moves as soon as it is there, without its sound, and goes round; pressed,
// it plays from its beginning with its sound, once. Where somebody asked for no motion it waits for the press.
//
//   playerOf({ large, draw, at })   { el, show(file), play(file, { sound, at }), press(file), stop(), follow(), plays(), isOf(file), sound, end() }
//       file    { url, from, to }: a movie, and the seconds of it that are meant; null where there is none
//       large   the box of the picture: how far it is stands on it as --now, for the line along its foot
//       draw()  something changed that is drawn; at(t) is told the second it plays, by the clock of the piece
import { h } from './view.js';
import { calmNow } from './motion.js';

const keyOf = (f) => (f ? `${f.url}#${f.from}` : null);

export function playerOf({ large, draw, at = () => {} }) {
  const V = { el: h('video', { class: 'ts-video', playsinline: true, preload: 'auto' }), of: null, sound: false, frame: 0, from: 0, to: 0 };
  function stop() {
    cancelAnimationFrame(V.frame);
    V.el.pause();
    V.sound = false;
  }
  // From `second`, its own. Without its sound it goes round until somebody presses it.
  function play(f, { sound, at: second = 0 }) {
    if (!f) return;
    if (!isOf(f)) { V.of = keyOf(f); V.el.src = f.url; V.el.classList.remove('there'); }
    Object.assign(V, { sound, from: f.from, to: f.to });
    V.el.muted = !sound;
    const go = () => { V.el.currentTime = f.from + second; };
    if (V.el.readyState >= 1) go(); else V.el.addEventListener('loadedmetadata', go, { once: true });
    V.el.play().catch(() => { /* this browser lets nothing play until it is pressed */ });
    follow();
  }
  V.el.addEventListener('seeked', () => V.el.classList.add('there'));
  V.el.addEventListener('playing', () => { V.el.classList.add('there'); draw(); });
  V.el.addEventListener('pause', () => draw());
  // How far it is: the line under it, and whoever tells what happens in it.
  function follow() {
    cancelAnimationFrame(V.frame);
    const step = () => {
      const t = V.el.currentTime - V.from;
      if (V.el.currentTime >= V.to - 0.03 || V.el.ended) {
        if (V.sound) { V.el.pause(); V.el.currentTime = V.from; } else { V.el.currentTime = V.from; V.el.play().catch(() => {}); }
      }
      large.style.setProperty('--now', String(Math.min(1, Math.max(0, t / (V.to - V.from)))));
      at(t);
      if (!V.el.paused) V.frame = requestAnimationFrame(step);
    };
    V.frame = requestAnimationFrame(step);
  }
  const isOf = (f) => V.of !== null && V.of === keyOf(f);
  const plays = () => V.sound && !V.el.paused;
  return {
    el: V.el, play, stop, follow, plays, isOf,
    get sound() { return V.sound; },
    // In hand now: it moves by itself, where that is wanted (`still`: not here).
    show(f, { still = false } = {}) { if (!isOf(f)) { V.el.classList.remove('there'); if (f && !still && !calmNow()) play(f, { sound: false }); } },
    press(f) {
      if (!f) return;
      if (plays()) V.el.pause();
      else if (V.sound && isOf(f)) { V.el.play().catch(() => {}); follow(); } else play(f, { sound: true });
    },
    end() { stop(); V.el.removeAttribute('src'); },
  };
}
