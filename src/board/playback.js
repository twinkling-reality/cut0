// Preview polling, first-frame stills, chapter and whole-film video playback, and scrubbing (app.js).
import { Refused } from './api.js';
import { previewOf } from './canvas.js';
import { chosenOf, versionsRow, shotsAsk, ownStill, askedStills, partPlays, filmPlays, ready, playsOf, shotNow } from './chapters.js';
import { shotsRead, shotAt } from './shot-at.js';
import { clipLabels } from './clips.js';

const SOON_S = 3;
const WANTED_S = 0.5;
const LATER_S = 15;
const STILLS_ASKED = 24;
const REST_MS = 120;

const secondsOf = (x) => { const m = /^(-?\d+(?:\.\d+)?)(?:\/(\d+))?s?$/.exec(String(x ?? '').trim()); return m ? Number(m[1]) / (m[2] ? Number(m[2]) : 1) : NaN; };

// A still is asked only for a range with an in before its out: the daemon refuses any other, and a
// part with nothing in it, or a version not built, has nothing to show.
function ranged(q) {
  const of = q?.of;
  const m = typeof of === 'string' ? /\/([^/]+)-([^/]+)$/.exec(of) : null;
  const [tIn, tOut] = m ? [m[1], m[2]] : of && typeof of === 'object' ? [of.in, of.out] : [null, null];
  if (tIn == null && tOut == null) return true;
  const x = secondsOf(tIn);
  const y = secondsOf(tOut);
  return Number.isFinite(x) && Number.isFinite(y) && y > x;
}

// What its still is asked by: the request of the preview, else (a finished movie cut0 did not make) its own.
const stillAsk = (p) => p.ask ?? p.still ?? null;
// A movie loaded for a part that does not come next after all stops loading.
const drop = (next) => { if (next) { next.el.removeAttribute('src'); next.el.load(); } };
const go = (el) => el.play().catch(() => { el.muted = true; el.play().catch(() => {}); });

export function createPlayback({ st, root, api, draw, gone, setRead, rereadSoon, goTo, goView }) {
  const later = new Map();
  let asking = null;
  const stillLater = new Map(); // preview id: when to ask again, in ms
  let stillTimer = null;
  let stillsBusy = false;
  const deeper = new Map();
  const retried = new Set();
  let following = 0;
  let scrubbing = null;

  function remember(id, answer) {
    if (!id) return;
    const status = typeof answer?.status === 'string' ? answer.status : 'waiting';
    st.made.set(id, { status, url: typeof answer?.url === 'string' ? answer.url : null });
    const soon = id === st.chap.want ? WANTED_S : SOON_S;
    later.set(id, Date.now() + 1000 * (status === 'pending' || status === 'waiting' || status === 'not made' ? soon : LATER_S));
  }

  async function askPreviews() {
    clearTimeout(asking);
    if (st.gone || !st.project) return;
    const ch = st.chap.want ? chosenOf(st) : null;
    // And while the film plays, each of its parts still to be made.
    const film = st.chap.film ? filmPlays(st).map((x) => x.preview).filter((p) => p && !ready(p)) : [];
    const wanted = [...[ch?.preview, ch?.part && partPlays(ch.part.node)].filter((p) => p?.id === st.chap.want).slice(0, 1), ...film.filter((p) => p.id !== st.chap.want)];
    const now = Date.now();
    const due = (p) => (later.get(p.id) ?? 0) <= now
      && (p.status === 'not made' || p.status === 'pending' || p.status === 'waiting' || (p.status === 'ready' && p.exp != null && p.exp * 1000 - now < 120000));
    let changed = false;
    try {
      for (const p of wanted) {
        if (!due(p)) continue;
        later.set(p.id, now + 1000 * SOON_S);
        if (!p.ask || (p.status !== 'not made' && p.status !== 'waiting')) remember(p.id, await api.read(`/api/board/preview/${encodeURIComponent(p.id)}`).catch(() => null));
        else remember(p.id, await api.post('/api/board/preview', p.ask).catch(() => null));
        changed = true;
      }
    } catch (e) {
      if (gone(e)) return;
    }
    if (changed) { setRead(st.read); draw(); chapterReady(); }
    const waits = wanted.filter((p) => p.status !== 'failed' && p.status !== 'ready').map((p) => (later.get(p.id) ?? now) - now);
    const next = Math.min(...waits);
    if (Number.isFinite(next)) asking = setTimeout(askPreviews, Math.max(1000 * WANTED_S, next));
  }

  function askStillsSoon() { clearTimeout(stillTimer); stillTimer = setTimeout(askStills, REST_MS); }

  function inView() {
    const ch = chosenOf(st);
    const vrow = versionsRow(st, ch);
    // The first picture of what he would play, for the shape of the movie.
    const own = ownStill(st, ch, vrow);
    return [...st.row.items.map((r) => previewOf(r.it)), ...vrow.filter((x) => !x.empty).map((x) => previewOf(x.it)), ...(own ? [previewOf(own.it)] : []), ...askedStills(st, ch)];
  }

  async function askStills({ shown = true } = {}) {
    if (stillsBusy || st.gone || !st.project || document.hidden) return;
    const now = Date.now();
    // When each still in sight is next due: now for one not asked for, later for one waiting or
    // with none, and two minutes before a URL expires.
    const when = (p) => {
      if (!p?.id || !stillAsk(p) || !ranged(stillAsk(p))) return Infinity;
      const s = st.stills.get(p.id);
      const again = stillLater.get(p.id) ?? 0;
      return s?.status === 'ready' ? Math.max(again, s.exp ? s.exp * 1000 - 120000 : Infinity) : again;
    };
    const due = (p) => when(p) <= now;
    const sight = inView();
    const want = [];
    for (const p of sight) if (due(p) && !want.some((x) => x.id === p.id)) want.push(p);
    if (!want.length) {
      const next = Math.min(...sight.map(when));
      if (Number.isFinite(next)) { clearTimeout(stillTimer); stillTimer = setTimeout(askStills, Math.max(REST_MS, next - now)); }
      return;
    }
    const ask = want.slice(0, STILLS_ASKED);
    stillsBusy = true;
    for (const p of ask) stillLater.set(p.id, now + 2000);
    // A part whose start had no picture is asked further in, one step at a time.
    const askOf = (p) => (deeper.get(p.id) ? p.later[deeper.get(p.id) - 1] : stillAsk(p));
    try {
      // One refused ask refuses the whole call: then each is asked alone, so one cannot blank the film.
      let answers;
      try {
        answers = (await api.post('/api/board/stills', { stills: ask.map(askOf) }))?.stills ?? [];
      } catch (e) {
        if (!(e instanceof Refused) || e.gone || !(e.status >= 400 && e.status < 500) || ask.length < 2) throw e;
        st.stillsRefused++;
        answers = [];
        for (const p of ask) {
          try { answers.push((await api.post('/api/board/stills', { stills: [askOf(p)] }))?.stills?.[0] ?? null); } catch (e2) {
            if (e2 instanceof Refused && e2.gone) throw e2;
            if (e2 instanceof Refused) st.stillsRefused++;
            answers.push({ status: 'refused', why: 'cannot be shown' });
          }
        }
      }
      root.dataset.stillsRefused = String(st.stillsRefused);
      answers.forEach((x, i) => {
        const id = ask[i].id;
        const status = typeof x?.status === 'string' ? x.status : 'failed';
        const step = deeper.get(id) ?? 0;
        if (status === 'none' && (x.why === 'not in cut0' || x.why === 'no picture') && step < (ask[i].later?.length ?? 0)) {
          deeper.set(id, step + 1);
          stillLater.set(id, 0);
          return;
        }
        if (status === 'ready' && step > 0) retried.add(id);
        // Its movie was still being checked when the film was read: now it plays, so the film is read again.
        if (status === 'ready' && ask[i].still && ask[i].status === 'pending') rereadSoon();
        root.dataset.partsRetried = String(retried.size);
        const exp = Number(new URL(x?.url ?? '/', location.href).searchParams.get('exp')) || null;
        if (status === 'ready' && typeof x.url === 'string' && x.url.startsWith('/media/still/')) st.stills.set(id, { status, url: x.url, exp });
        else if (status !== 'ready' && st.stills.get(id)?.status !== 'ready') st.stills.set(id, { status, url: null, exp: null, why: typeof x?.why === 'string' ? x.why : null });
        stillLater.set(id, x?.final === true ? Infinity : Date.now() + (status === 'ready' ? 0 : status === 'pending' ? 250 : status === 'waiting' ? 1000 : status === 'none' || status === 'refused' ? 60000 : 15000));
      });
    } catch (e) {
      if (gone(e)) { stillsBusy = false; return; }
    }
    stillsBusy = false;
    if (shown) draw();
  }

  function stopChapterPlay() {
    const p = st.chap.play;
    drop(st.chap.film?.next);
    st.chap.film = null;
    st.chap.reads = new Map();
    cancelAnimationFrame(following);
    if (!p) return;
    p.el?.pause();
    p.el?.remove();
    st.chap.play = null;
  }

  function labelsOf() {
    if (st.labels?.project !== st.project) st.labels = Object.assign(clipLabels({ api, project: st.project, changed: () => { if (st.chap.play) draw(); } }), { project: st.project });
    return st.labels;
  }

  // His standing rules that the version that plays breaks, and at which of its shots (/api/board/rules, then
  // /api/board/rules/one of each such rule, by the version's id and the shot's number): read with its shots, kept while
  // anything plays, by shot the rules' own words. Never what an agent only suggests.
  function playsRules(ask, ids) {
    const key = `rules ${ask}`;
    const reads = st.chap.reads;
    if (reads.has(key) || !ids.length) return;
    reads.set(key, null);
    const q = (more = {}) => new URLSearchParams({ project: st.project, ...more });
    const words = (r) => (typeof r?.text === 'string' && r.text.trim() ? r.text.replace(/\s+/g, ' ').trim() : null);
    api.read(`/api/board/rules?${q()}`).then((all) => {
      const mine = (Array.isArray(all?.rules) ? all.rules : []).filter((r) => typeof r?.id === 'string' && words(r) && (Array.isArray(r.broken) ? r.broken : []).some((b) => ids.includes(b?.version)));
      return Promise.all(mine.map((r) => api.read(`/api/board/rules/one?${q({ rule: r.id })}`).then((one) => [words(r), Array.isArray(one?.shots) ? one.shots : []], () => [words(r), []])));
    }).then((found) => {
      const at = new Map();
      for (const [text, shots] of found) for (const s of shots) if (ids.includes(s?.version) && Number.isInteger(s.shot) && !at.get(s.shot)?.includes(text)) at.set(s.shot, [...(at.get(s.shot) ?? []), text]);
      return at;
    }, () => new Map()).then((at) => {
      if (reads !== st.chap.reads) return;
      reads.set(key, at);
      if (st.chap.play) draw();
    });
  }

  // What plays is read as the Shots page reads it (shot-at.js shotsRead), once when it starts and kept while anything
  // plays: its shots, and where each is in its movie (`at`, where its part starts in the film; `made`, a movie cut0
  // makes on request). The names of their clips are asked for with it.
  function playsShots(ask, node, pv, version = null) {
    if (!ask || !node) return null;
    playsRules(ask, [version?.id, version?.branch].filter((x) => typeof x === 'string' && x));
    if (!st.chap.reads.has(ask)) {
      const reads = st.chap.reads;
      reads.set(ask, null);
      api.read(`/api/board/shots?${ask}`).then(shotsRead, () => false).then((r) => {
        if (reads !== st.chap.reads) return;
        reads.set(ask, r);
        if (r) labelsOf().want(r.list.map((s) => s.clip));
        draw();
      });
    }
    return { ask, at: node.in ?? 0, made: !!pv?.ask };
  }

  // The shot on screen, as the movie goes: the place beside the player is drawn again when it changes.
  function follow() {
    cancelAnimationFrame(following);
    const step = () => {
      const p = st.chap.play;
      if (!p) return;
      const read = p.shots ? st.chap.reads.get(p.shots.ask) : null;
      const i = read && p.el ? shotAt(p.el.currentTime, { read, ...p.shots }) : -1;
      if (i !== (p.shot ?? -1)) { p.shot = i; draw(); }
      following = requestAnimationFrame(step);
    };
    following = requestAnimationFrame(step);
  }

  // Shots on the player, and Return while it plays: the Shots page, at the shot on screen of what plays.
  function shotsNow() {
    const q = new URLSearchParams(st.chap.play.shots.ask);
    const n = shotNow(st);
    goView('shots', { ...(q.get('version') ? { version: q.get('version') } : { part: q.get('part') }), shot: n ? n.s.index ?? null : null });
  }

  function movieOf(pv) {
    const el = document.createElement('video');
    Object.assign(el, { playsInline: true, preload: 'auto', muted: false, controls: false });
    el.className = 'chapter-play';
    el.dataset.preview = pv.id;
    el.src = pv.url;
    el.addEventListener('loadedmetadata', () => { if (st.chap.play?.el === el) draw(); });
    return el;
  }

  // Space pauses and plays on; Escape ends it, and an arrow ends it or goes on with the next (chapterDo).
  function pauseOrGo() {
    const p = st.chap.play;
    if (!p?.el) return;
    p.paused = !p.paused;
    if (p.paused) p.el.pause(); else p.el.play().catch(() => {});
    draw();
  }

  function playChapter() {
    const ch = chosenOf(st);
    if (!ch?.playable) return;
    if (st.chap.play) return pauseOrGo();
    playPreview(ch.preview, ch.key, ch.thing || ch.done || ch.ofHeld ? null : { ask: shotsAsk(st, ch), node: ch.part?.node, version: ch.version });
  }

  // What plays, large; one still to be made is asked for, and plays once it is. `of`: its shots read and its part.
  function playPreview(pv, key, of = null) {
    if (pv.status !== 'ready' || !pv.url) { st.chap.want = pv.id; later.delete(pv.id); askPreviews(); draw(); return; }
    st.chap.want = null;
    const el = movieOf(pv);
    el.addEventListener('ended', () => { if (st.chap.play?.el === el && !st.chap.play.held) { stopChapterPlay(); draw(); } });
    st.chap.play = { key, el, preview: pv.id, paused: false, shots: playsShots(of?.ask, of?.node, pv, of?.version) };
    go(el);
    follow();
    draw();
  }

  // The Play on a part's card: what the part plays, with nothing opened, the card in hand once it ends.
  function playPart(i) {
    const p = st.row.parts[i];
    const pv = p && partPlays(p.node);
    if (!pv) return;
    goTo({ chosen: i, open: false, keys: true });
    playPreview(pv, `part:${p.id}`, { ...playsOf(st, p), node: p.node });
  }

  // Play film: the parts in the film's order, each as its card plays it, one after the other in the one player.
  function playFilm() {
    const list = filmPlays(st);
    if (!list.some((x) => x.preview)) return;
    goTo({ open: false, keys: true });
    st.chap.film = { id: null, next: null };
    for (const x of list) if (x.preview && !ready(x.preview)) later.delete(x.preview.id);
    askPreviews();
    filmTo(0, 1);
  }

  // To the part at `k` of the film, or the next in the way `d` that has something to play, `from` seconds into it.
  function filmTo(k, d, from = 0, held = false) {
    const f = st.chap.film;
    const list = filmPlays(st);
    const passed = [];
    for (; list[k] && !list[k].preview; k += d) passed.push(list[k].name);
    st.said = passed.length ? `${passed.join(', ')}, nothing to play` : '';
    if (!list[k]) { stopChapterPlay(); draw(); return; }
    const x = list[k];
    st.chap.chosen = st.row.parts.findIndex((p) => p.id === x.id);
    f.id = x.id;
    const was = st.chap.play?.el;
    was?.pause();
    was?.remove();
    if (!ready(x.preview)) {
      st.chap.want = x.preview.id;
      st.chap.play = { key: `part:${x.id}`, el: null, preview: x.preview.id, paused: false, waits: true, held };
      askPreviews();
      draw();
      return;
    }
    st.chap.want = null;
    const el = f.next?.id === x.id ? f.next.el : (drop(f.next), movieOf(x.preview));
    f.next = null;
    el.addEventListener('ended', () => { if (st.chap.play?.el === el && !st.chap.play.held) filmTo(filmPlays(st).findIndex((y) => y.id === x.id) + 1, 1); });
    if (from > 0) el.currentTime = from;
    const part = st.row.parts.find((p) => p.id === x.id);
    st.chap.play = { key: `part:${x.id}`, el, preview: x.preview.id, paused: false, shots: part ? playsShots(playsOf(st, part).ask, part.node, x.preview, playsOf(st, part).version) : null, held };
    if (!held) go(el);
    follow();
    draw();
    filmNext();
  }

  // The next part with something made to play, loaded while this one plays.
  function filmNext() {
    const f = st.chap.film;
    const list = filmPlays(st);
    const x = list.slice(list.findIndex((y) => y.id === f.id) + 1).find((y) => y.preview);
    if (!x || !ready(x.preview) || f.next?.id === x.id) return;
    f.next = { id: x.id, el: movieOf(x.preview) };
    st.chap.play.next = f.next.el;
    draw();
  }

  function scrubTo(s, exact) {
    const p = st.chap.play;
    if (!p) return;
    if (st.chap.film) {
      const list = filmPlays(st);
      const k = list.findLastIndex((x) => x.preview && x.at <= s);
      if (k < 0) return;
      if (list[k].id !== st.chap.film.id) { filmTo(k, 1, s - list[k].at, true); return; }
      s -= list[k].at;
    }
    const el = p.el;
    if (!el) return;
    const t = Math.max(0, Number.isFinite(el.duration) ? Math.min(s, el.duration - 0.04) : s);
    if (!exact && el.fastSeek) el.fastSeek(t);
    else if (Math.abs(el.currentTime - t) > 0.001) el.currentTime = t;
  }

  // A press or a drag on the player's line (film-player.js), at `s` seconds of the line.
  const scrub = {
    begin() {
      const p = st.chap.play;
      if (!p) return;
      scrubbing = { was: !p.paused, want: null, raf: 0 };
      p.held = true;
      p.el?.pause();
    },
    to(s) {
      if (!scrubbing) return;
      scrubbing.want = s;
      scrubbing.raf ||= requestAnimationFrame(() => { if (scrubbing) { scrubbing.raf = 0; scrubTo(scrubbing.want, false); } });
    },
    end(s) {
      if (!scrubbing) return;
      cancelAnimationFrame(scrubbing.raf);
      scrubTo(s, true);
      const { was } = scrubbing;
      scrubbing = null;
      const p = st.chap.play;
      if (!p) return;
      p.held = false;
      p.paused = !was;
      if (was && p.el) go(p.el);
      draw();
    },
  };

  // The keys while the film plays: Space stands still and goes on, Left and Right go to the part before and after, Esc ends it.
  function filmDo(id) {
    const list = filmPlays(st);
    const k = list.findIndex((x) => x.id === st.chap.film.id);
    if (id === 'play') return pauseOrGo();
    if (id === 'left') { if (list.slice(0, k).some((x) => x.preview)) filmTo(k - 1, -1); else if (st.chap.play?.el) st.chap.play.el.currentTime = 0; return; }
    if (id === 'right') return filmTo(k + 1, 1);
    if (id === 'escape') { stopChapterPlay(); st.said = ''; draw(); }
  }

  // A preview asked for and now made plays at once; in the film, the part it waits at, else the next is loaded.
  function chapterReady() {
    if (st.chap.film) {
      const k = filmPlays(st).findIndex((y) => y.id === st.chap.film.id);
      if (st.chap.play?.waits && ready(filmPlays(st)[k]?.preview)) filmTo(k, 1); else if (!st.chap.play?.waits) filmNext();
      return;
    }
    if (!st.chap.want) return;
    const ch = chosenOf(st);
    const pv = [ch?.preview, ch?.part && partPlays(ch.part.node)].find((p) => p?.id === st.chap.want);
    if (ready(pv)) playPreview(pv, ch.key);
  }

  function reset() {
    stopChapterPlay();
    clearTimeout(asking);
    clearTimeout(stillTimer);
    stillsBusy = false;
  }

  return {
    askPreviews, askStillsSoon, askStills, stopChapterPlay, playsShots, playsRules, labelsOf,
    follow, shotsNow, movieOf, pauseOrGo, playChapter, playPreview, playPart, playFilm,
    filmTo, filmNext, scrub, scrubTo, filmDo, chapterReady, reset,
  };
}
