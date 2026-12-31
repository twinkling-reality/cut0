// A story as it would feel, before anything is cut (story-page.js): the best seconds of each happening one after another,
// with their own sound, from anywhere in it. Nothing is made for it: two players take turns, and while one plays the
// other stands ready where the next one begins.
import { h } from './view.js';
import { createControls } from './cut-controls.js';

const clipUrl = (x) => x.url ?? `/media/asset/${encodeURIComponent(x.asset)}/file`;

// How long a clip cut0 is still making is waited for.
const WAIT_MOST = 60000;

// `list`: [{ key, asset, in_s, out_s }], or `url` in place of the asset, and `out_s` null for all of it. `at({ i, share })` as it goes, `turned()` where it is another one or it began or
// stood still, `ended()` after the last.
export function createPlayer({ at, turned, ended }) {
  const two = [0, 1].map(() => h('video', { class: 'sp-video', playsinline: '', preload: 'auto' }));
  // The still of what comes stands there until its clip has a picture.
  const still = h('span', { class: 'sp-pic' });
  const picture = h('div', { class: 'cut-picture sp-screen', onclick: () => toggle() }, still, ...two);
  const el = h('section', { class: 'cut-player sp-player', 'aria-label': 'What plays' }, picture);
  let list = [];
  let i = 0;
  let on = 0; // which of the two is in front
  let going = false;
  let looking = 0;
  let loop = false;
  const now = () => two[on];
  const long = (x) => (x && Number.isFinite(x.out_s) ? x.out_s - x.in_s : 0);
  const spent = () => list.slice(0, i).reduce((s, x) => s + long(x), 0);
  const all = () => list.reduce((s, x) => s + long(x), 0) || 1;
  const into = () => { const x = list[i]; return x ? Math.min(1, Math.max(0, (now().currentTime - x.in_s) / (long(x) || 1))) : 0; };
  // Both as one, for the controls of the Film page.
  const both = {
    set volume(v) { for (const x of two) x.volume = v; }, get volume() { return now().volume; },
    set muted(v) { for (const x of two) x.muted = v; }, get muted() { return now().muted; },
    set playbackRate(v) { for (const x of two) x.playbackRate = v; }, get playbackRate() { return now().playbackRate; },
    set defaultPlaybackRate(v) { for (const x of two) x.defaultPlaybackRate = v; }, get defaultPlaybackRate() { return now().defaultPlaybackRate; },
    get paused() { return !going; }, get parentElement() { return picture; }, get webkitEnterFullscreen() { return now().webkitEnterFullscreen?.bind(now()); },
  };
  const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t) % 60).padStart(2, '0')}`;
  const seek = (share) => { let t = share * all(); let k = 0; while (k < list.length - 1 && t > long(list[k])) { t -= long(list[k]); k++; } go(k, t); };
  const controls = createControls({ box: el, video: both, play: () => toggle(), seek, share: () => (spent() + into() * long(list[i])) / all(), time: () => `${clock(spent() + into() * long(list[i]))} / ${clock(all())}` });

  // One of the two stands at the beginning of a piece.
  function stand(v, x, plus = 0) {
    const url = x && clipUrl(x);
    v.classList.remove('has');
    if (!x) { v.removeAttribute('src'); v.piece = null; return; }
    v.piece = x;
    const to = x.in_s + plus;
    const put = () => { if (v.piece !== x) return; x.out_s ??= v.duration; v.currentTime = to; };
    if (v.dataset.url !== url) { v.dataset.url = url; v.src = url; v.addEventListener('loadedmetadata', put, { once: true }); } else put();
  }
  const anew = (v, x, plus = 0) => { delete v.dataset.url; stand(v, x, plus); };
  function go(k, plus = 0) {
    i = k;
    const x = list[k];
    if (!x) return;
    // The one that stands ready for it comes to the front. One that could not be loaded beforehand is loaded anew.
    const ready = two[1 - on];
    if (ready.piece === x && !plus) { on = 1 - on; if (ready.error) anew(ready, x); } else stand(now(), x, plus);
    two.forEach((v, n) => { v.classList.toggle('front', n === on); if (n !== on) v.pause(); });
    if (going) now().play().catch(() => {});
    stand(two[1 - on], list[k + 1] ?? (loop ? list[0] : null));
    controls.draw({ there: true });
    turned({ i, going });
    look();
  }
  function look() {
    if (looking) return;
    const step = () => {
      looking = 0;
      const x = list[i];
      const v = now();
      if (!x || !el.isConnected) return;
      at({ i, share: into() });
      controls.place();
      if (going && (v.currentTime >= (x.out_s ?? Infinity) - 0.02 || v.ended)) { if (i + 1 < list.length) return go(i + 1); if (loop) return go(0); stop(true); return; }
      if (going) looking = requestAnimationFrame(step);
    };
    looking = requestAnimationFrame(step);
  }
  function play(pieces, from = 0, { again = false } = {}) {
    list = pieces;
    loop = again;
    going = true;
    for (const v of two) v.piece = null;
    go(from);
  }
  function toggle() {
    if (!list.length) return;
    going = !going;
    if (going) { if (now().ended || now().currentTime >= (list[i].out_s ?? Infinity) - 0.02) return go(0); now().play().catch(() => {}); } else now().pause();
    controls.draw({ there: true });
    turned({ i, going });
    look();
  }
  function stop(done = false) {
    going = false;
    for (const v of two) v.pause();
    controls.draw({ there: true });
    if (done) ended();
  }
  for (const v of two) for (const type of ['seeked', 'playing']) v.addEventListener(type, () => { if (v.piece && v.readyState >= 2 && Math.abs(v.currentTime - v.piece.in_s) < v.piece.out_s - v.piece.in_s + 1) v.classList.add('has'); });
  // A clip that cannot be had is asked for twice more, the second time after a moment, and then passed over. One cut0 is still
  // making is waited for, with its still in front: passed over, the film would begin with its second clip.
  const being = async (x) => { const r = await fetch(clipUrl(x), { headers: { range: 'bytes=0-0' } }).catch(() => null); r?.body?.cancel().catch(() => {}); return r?.status === 503; };
  for (const v of two) v.addEventListener('error', async () => {
    const x = v.piece;
    const here = () => v.piece === x && v === now() && x === list[i];
    if (!x || !here() || !v.getAttribute('src')) return;
    const was = v.again?.x === x ? v.again : { x, tried: 0, since: Date.now() };
    v.again = { ...was, tried: was.tried + 1 };
    const waits = was.tried > 0 && Date.now() - was.since < WAIT_MOST && await being(x);
    if (!here()) return;
    if (waits || was.tried < 2) { setTimeout(() => { if (!here()) return; anew(v, x); if (going) v.play().catch(() => {}); }, waits ? 1000 : was.tried * 400); return; }
    if (i + 1 < list.length) go(i + 1); else stop(true);
  });
  return {
    el, still, controls, play, toggle, go, stop,
    get going() { return going; }, get i() { return i; }, get key() { return list[i]?.key ?? null; }, get there() { return list.length > 0; },
    clear() { stop(); list = []; for (const v of two) { v.piece = null; delete v.dataset.url; v.removeAttribute('src'); v.load(); } },
    end() { cancelAnimationFrame(looking); this.clear(); controls.stop(); },
  };
}
