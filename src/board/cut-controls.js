// What stands over the foot of the picture on the Film page: at the left Play and the sound, at the right how fast
// it plays and the full screen, each group on its own piece of glass. How loud it is opens out of the sound when it
// is pointed at, and the speeds out of the speed when it is pressed, so that at rest there are four things. While it
// plays they are there when the pointer moves, and go soon after.
//
// In full screen there is no strip, so the line to go along in it and the time stand here too. How loud and how fast
// stay as they were set, for every cut and version and the next time, in this browser.
import { h } from './view.js';
import { sign } from './icons.js';

const KEPT = 'cut0.player';
const SPEEDS = [0.5, 1, 1.5, 2];
const REST_MS = 2200;
const kept = () => { try { return JSON.parse(localStorage.getItem(KEPT)) ?? {}; } catch { return {}; } };

// `seek` goes to a share of what plays, `share` says how far in it is, `time` the same in words.
export function createControls({ box, video, play, seek, share, time }) {
  const set = { volume: 1, muted: false, speed: 1, ...kept() };
  if (!SPEEDS.includes(set.speed)) set.speed = 1;
  const keep = () => { try { localStorage.setItem(KEPT, JSON.stringify(set)); } catch { /* as it was set, for as long as the page is open */ } };
  // On an iPhone or iPad the volume is the device's own: there the sound is on or off.
  video.volume = 0.5;
  const canTurn = Math.abs(video.volume - 0.5) < 0.01;
  const button = (id, press, more = {}) => h('button', { class: 'cut-control', type: 'button', 'data-control': id, ...more, onclick: (ev) => { ev.stopPropagation(); press(); } });
  const slide = (id, label, input) => h('input', { class: `cut-slide ${id}`, type: 'range', min: '0', max: '1000', 'aria-label': label, oninput: (ev) => input(Number(ev.currentTarget.value) / 1000) });
  const el = {
    play: button('play', play),
    sound: button('sound', () => sound()),
    loud: slide('loud', 'How loud', (v) => { set.volume = v; set.muted = v === 0; put(); }),
    time: h('span', { class: 'cut-glass cut-time' }),
    speeds: SPEEDS.map((x) => button('speed', () => pace(x), { 'data-speed': String(x) })),
    full: button('full', () => full()),
    line: slide('line', 'Go to a place in it', seek),
  };
  const sounds = h('div', { class: 'cut-glass cut-sound' }, el.sound, canTurn ? h('span', { class: 'cut-loud' }, el.loud) : null);
  const rate = h('div', { class: 'cut-glass cut-rate', onpointerleave: () => open(false) }, h('span', { class: 'cut-speeds' }, ...el.speeds), el.full);
  const row = h('div', { class: 'cut-controls' }, el.line, h('div', { class: 'cut-glass' }, el.play), sounds, el.time, h('span', { class: 'cut-gap' }), rate);
  box.append(row);

  const filled = (x, share_) => { x.value = String(Math.round(share_ * 1000)); x.style.setProperty('--share', String(share_)); };
  // They fold again by themselves, also where no pointer leaves them.
  let folds = 0;
  const open = (on) => { clearTimeout(folds); if (on) folds = setTimeout(() => open(false), 4000); rate.classList.toggle('open', on); for (const b of el.speeds) if (Number(b.dataset.speed) === set.speed) b.setAttribute('aria-expanded', String(on)); };
  function pace(x) {
    if (!rate.classList.contains('open')) return open(true);
    set.speed = x;
    put();
    open(false);
  }
  function put() {
    video.volume = set.volume;
    video.muted = set.muted;
    video.defaultPlaybackRate = video.playbackRate = set.speed;
    sign(el.sound, set.muted ? 'soundOff' : set.volume < 0.5 ? 'soundLow' : 'sound', set.muted ? 'Sound on' : 'Sound off', 'M');
    filled(el.loud, set.muted ? 0 : set.volume);
    for (const b of el.speeds) {
      const on = Number(b.dataset.speed) === set.speed;
      b.textContent = `${b.dataset.speed}x`;
      b.classList.toggle('on', on);
      b.setAttribute('aria-label', `Speed ${b.dataset.speed}x`);
      b.setAttribute('aria-pressed', String(on));
      b.removeAttribute('aria-expanded');
    }
    keep();
  }
  function sound() { set.muted = !set.muted; if (!set.muted && set.volume === 0) set.volume = 1; put(); wake(); }
  function full() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (box.requestFullscreen) box.requestFullscreen().catch(() => {});
    else video.webkitEnterFullscreen?.();
  }
  el.full.hidden = !box.requestFullscreen && !video.webkitEnterFullscreen;
  const onFull = () => { open(false); const on = document.fullscreenElement === box; box.classList.toggle('full', on); sign(el.full, on ? 'fullOff' : 'full', on ? 'Leave full screen' : 'Full screen', 'F'); };
  document.addEventListener('fullscreenchange', onFull);

  let rest = 0;
  function wake() { box.classList.add('awake'); clearTimeout(rest); rest = setTimeout(() => box.classList.remove('awake'), REST_MS); }
  box.addEventListener('pointermove', wake);
  box.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'touch') return; clearTimeout(rest); box.classList.remove('awake'); });
  // A finger points at nothing before it presses: while it plays, the first touch brings them up and does no more.
  let up = false;
  box.addEventListener('pointerdown', (ev) => { up = ev.pointerType === 'touch' && !video.paused && !box.classList.contains('awake') && video.parentElement.contains(ev.target); if (ev.pointerType === 'touch') wake(); }, true);
  box.addEventListener('click', (ev) => { if (!up) return; up = false; ev.stopPropagation(); }, true);

  put();
  onFull();
  return {
    sound, full,
    // Something of the page's own between the two groups.
    beside(el) { row.querySelector('.cut-gap').after(el); },
    draw({ there }) {
      box.classList.toggle('playing', !video.paused);
      row.hidden = !there;
      sign(el.play, video.paused ? 'play' : 'pause', video.paused ? 'Play' : 'Pause', 'Space');
      this.place();
    },
    place() {
      if (document.activeElement !== el.line || !video.paused) filled(el.line, Math.min(1, Math.max(0, share() || 0)));
      const t = time();
      if (el.time.textContent !== t) el.time.textContent = t;
    },
    stop() { clearTimeout(rest); clearTimeout(folds); document.removeEventListener('fullscreenchange', onFull); if (document.fullscreenElement === box) document.exitFullscreen().catch(() => {}); },
  };
}
