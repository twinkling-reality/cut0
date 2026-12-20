// What plays on the Film page: one card of the page's own kind over the film, grown out of the card that was
// in hand, the page behind it a step back. On its strip the part and what the version does; the picture as
// large as the window lets it be; at its foot how far it is, where a press goes to that place.
import { h, fill } from './view.js';
import { MOVE, OUT, calmNow } from './motion.js';

const PLAYER = { strip: 36, foot: 36, inset: 8 };
const clock = (t) => { const s = Math.max(0, Math.floor(t)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// Where it stands: in the middle of the film's area (`box`), the picture of the shape `a`.
export function playerAt(box, a) {
  const ph = Math.min(box.h - PLAYER.strip - PLAYER.foot, (box.w - 2 * PLAYER.inset) / a);
  const w = ph * a + 2 * PLAYER.inset;
  return { x: box.x + (box.w - w) / 2, y: box.y, w, h: ph + PLAYER.strip + PLAYER.foot, pw: ph * a, ph };
}

// `play`: app.js st.chap.play ({ key, el, paused }), null when nothing does. `words`: { part, does, end }.
// `from`: the card it grows out of, in the window; `still`: the picture that stands until the film does.
export function drawPlayer(top, play, { box, shape, words, from, still, press }) {
  let el = top.querySelector(':scope > .film-player');
  if (!play) { el?.remove(); return null; }
  const { el: video } = play;
  const fresh = !el;
  if (fresh) {
    el = h('section', { class: 'film-player' }, h('header', { class: 'player-strip' }), h('div', { class: 'player-picture' }),
      h('footer', { class: 'player-foot' }, h('span', { class: 'player-now' }), h('button', { class: 'player-line', type: 'button', 'aria-label': 'Go to a place in it' }, h('i', {})), h('span', { class: 'player-long' })));
    top.append(el);
  }
  const [strip, picture, foot] = el.children;
  const at = playerAt(box, video.videoWidth > 0 ? video.videoWidth / video.videoHeight : shape ?? 16 / 9);
  Object.assign(el.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.w}px`, height: `${at.h}px` });
  Object.assign(picture.style, { left: `${PLAYER.inset}px`, top: `${PLAYER.strip}px`, width: `${at.pw}px`, height: `${at.ph}px`, backgroundImage: still ? `url("${still}")` : '' });
  fill(strip, [h('span', { class: 'player-part', text: words.part }), h('span', { class: 'player-does', text: words.does ?? '' }), h('span', { class: 'card-end', text: words.end ?? '' })]);
  if (video.parentNode !== picture) {
    picture.replaceChildren(video);
    // Put into the page it stops of itself; it goes on unless he stopped it.
    if (!play.paused) video.play().catch(() => {});
  }
  picture.onclick = () => press('play');
  const [now, line, long] = foot.children;
  const tick = () => {
    const d = video.duration;
    const known = Number.isFinite(d) && d > 0;
    now.textContent = clock(video.currentTime);
    long.textContent = known ? clock(d) : '';
    line.firstChild.style.transform = `scaleX(${known ? Math.min(1, video.currentTime / d) : 0})`;
  };
  video.ontimeupdate = tick;
  line.onclick = (ev) => {
    const r = line.getBoundingClientRect();
    if (Number.isFinite(video.duration) && r.width) { video.currentTime = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * video.duration; tick(); }
  };
  tick();
  if (fresh && from && !calmNow()) el.animate([{ transform: `translate(${from.x - at.x}px, ${from.y - at.y}px) scale(${from.w / at.w})`, opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: MOVE.open, easing: OUT });
  return el;
}
