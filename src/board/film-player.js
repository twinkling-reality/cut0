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

// `play`: app.js st.chap.play ({ key, el, paused, next }), null when nothing does; `el` null while what plays is being
// made, `next` the movie of the part after it in the film.
// `words`: { part, does, end }. `film`: while the whole film plays, where this part begins in it and its length; the foot
// is then the film's. `from`: the card it grows out of, in the window; `still`: the picture that stands until the film
// does. `scrub`: begin, to and end of a press or a drag on the line (app.js on.scrub). `shots`: what plays has shots read
// for it, which Shots opens at.
export function drawPlayer(top, play, { box, shape, words, film = null, from, still, press, scrub = null, shots: withShots = false }) {
  let el = top.querySelector(':scope > .film-player');
  if (!play) { el?.remove(); return null; }
  const { el: video } = play;
  const fresh = !el;
  if (fresh) {
    el = h('section', { class: 'film-player' }, h('header', { class: 'player-strip' }), h('div', { class: 'player-picture' }),
      h('footer', { class: 'player-foot' }, h('span', { class: 'player-now' }), h('button', { class: 'player-line', type: 'button', 'aria-label': 'Go to a place in it' }, h('i', {}), h('b', {})), h('span', { class: 'player-long' })));
    top.append(el);
  }
  const [strip, picture, foot] = el.children;
  const at = playerAt(box, video?.videoWidth > 0 ? video.videoWidth / video.videoHeight : shape ?? 16 / 9);
  Object.assign(el.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.w}px`, height: `${at.h}px` });
  Object.assign(picture.style, { left: `${PLAYER.inset}px`, top: `${PLAYER.strip}px`, width: `${at.pw}px`, height: `${at.ph}px`, backgroundImage: still ? `url("${still}")` : '' });
  fill(strip, [h('span', { class: 'player-part', text: words.part }), h('span', { class: 'player-does', text: words.does ?? '' }), h('span', { class: 'card-end', text: words.end ?? '' })]);
  // The next part's movie, while the film plays, stands under this one with its first picture ready. Over it the page's
  // Play, which stands it still and goes on as Space does; beside it, where what plays has shots (`shots`), Shots, which
  // opens the Shots page at the shot on screen as Return does.
  const button = (id) => h('button', { class: 'play-button picture-play', type: 'button', 'data-command': id, onmousedown: (ev) => ev.preventDefault(), onclick: (ev) => { ev.stopPropagation(); press(id); } });
  el._acts ??= h('span', { class: 'picture-acts' }, button('play'), button('shots'));
  const [pause, shots] = el._acts.children;
  pause.textContent = play.paused ? 'Play' : 'Pause';
  shots.textContent = 'Shots';
  shots.hidden = !withShots;
  const kids = [video, play.next, video && el._acts].filter(Boolean);
  if (kids.length !== picture.children.length || kids.some((k, i) => picture.children[i] !== k)) {
    const put = !!video && video.parentNode !== picture;
    picture.replaceChildren(...kids);
    // Put into the page it stops of itself; it goes on unless he stopped it.
    if (put && !play.paused && !play.held) video.play().catch(() => {});
  }
  picture.onclick = () => press('play');
  const [now, line, long] = foot.children;
  const length = () => { const d = film ? film.long : video?.duration; return Number.isFinite(d) && d > 0 ? d : null; };
  // The place on the line, its handle there, and the clock: what plays, or while a drag lasts where the pointer is.
  const show = (t) => {
    const d = length();
    const share = d ? Math.min(1, Math.max(0, t / d)) : 0;
    now.textContent = clock(t);
    long.textContent = d ? clock(d) : '';
    line.firstChild.style.transform = `scaleX(${share})`;
    line.lastChild.style.left = `${share * 100}%`;
  };
  const tick = () => { if (!line.classList.contains('dragging')) show((film?.at ?? 0) + (video?.currentTime ?? 0)); };
  if (video) video.ontimeupdate = tick;
  // A press goes to its place, and a drag goes on following the pointer wherever it goes until it is let go (`scrub`,
  // app.js), never standing the movie still or going on as a press on the picture does.
  line.onpointerdown = (ev) => {
    const d = length();
    if (ev.button !== 0 || !d || !scrub) return;
    ev.preventDefault();
    line.setPointerCapture(ev.pointerId);
    const at = (e) => { const r = line.getBoundingClientRect(); return r.width ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * d : 0; };
    let t = at(ev);
    line.classList.add('dragging');
    scrub.begin();
    scrub.to(t);
    show(t);
    line.onpointermove = (e) => { t = at(e); show(t); scrub.to(t); };
    line.onpointerup = line.onpointercancel = () => {
      line.onpointermove = line.onpointerup = line.onpointercancel = null;
      line.classList.remove('dragging');
      scrub.end(t);
    };
  };
  tick();
  if (fresh && from && !calmNow()) el.animate([{ transform: `translate(${from.x - at.x}px, ${from.y - at.y}px) scale(${from.w / at.w})`, opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: MOVE.open, easing: OUT });
  return el;
}
