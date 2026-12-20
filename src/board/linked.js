// What an address an agent gave opens (#/see/b12, a comparison #/see/b3-b4, a question #/see/d7 or
// #/see/p9; #/p/p9 for a post; #/x/x4 for the version a file is of; src/links.mjs): the thing itself in
// hand on the film, its part chosen, the versions compared beside the one in the film; or a connection that
// waits for his yes (#/see/s4, in the one panel, one-place.js), which comes before the rest. What else the address
// names, and what has come since, comes first in the corner (J). The address holds ids alone; it waits in
// this browser while he signs in, an hour at most, and nowhere else.
const KEPT = 'cut0.linked';
const KEPT_MS = 3600000;
const ANY = /(?<![A-Za-z0-9])[bdps]\d{1,12}(?![A-Za-z0-9])/g;
const ONE = /^(?:[bdps]|file:x)\d{1,12}$/;

// The ids an address names; null for an address that names none of this kind, [] for one that is broken.
export function idsIn(hash) {
  const m = /^#\/(?:see|p)\/(.*)$/.exec(hash ?? '');
  const file = /^#\/x\/(x\d{1,12})$/.exec(hash ?? '');
  return file ? [`file:${file[1]}`] : m ? [...new Set(m[1].match(ANY) ?? [])] : null;
}
// Kept while he signs in, and taken once.
export function keepLinked(ids) { try { localStorage.setItem(KEPT, JSON.stringify({ ids, at: Date.now() })); } catch { /* it opens on the film */ } }
export function takeLinked() {
  try {
    const was = JSON.parse(localStorage.getItem(KEPT));
    localStorage.removeItem(KEPT);
    return was && Date.now() - was.at < KEPT_MS && Array.isArray(was.ids) ? was.ids.filter((x) => ONE.test(x)) : null;
  } catch { return null; }
}

// One stop for each part's versions together, and one for each question, in the address's own order.
export function stopsOf(things) {
  const out = [];
  for (const x of things) {
    const same = x.kind === 'version' ? out.find((s) => s.kind === 'version' && s.scene === x.scene) : null;
    if (same) same.ids.push(x.id); else out.push({ kind: x.kind, scene: x.scene ?? null, place: x.place ?? null, time: x.time ?? null, ids: [x.id], ...(x.answer ? { question: x.question, answer: x.answer } : {}) });
  }
  return out.sort((a, b) => (b.kind === 'setup') - (a.kind === 'setup'));
}

// What the page does with one, through its own ways to a part, a version and a question (app.js `ways`).
export function createLinked({ read, ways }) {
  let ids = null;
  let now = null;
  let stops = [];
  const keyOf = (s) => `link:${s.ids.join('-')}`;
  const questionKeys = (s) => (s.kind === 'question' ? [`question:${s.ids[0]}`] : s.kind === 'post' ? [`post:${s.ids[0]}`] : []);
  function go(stop) {
    stops = stops.filter((s) => s !== stop);
    if (stop.kind === 'version') ways.versions(stop.scene, stop.ids);
    else if (stop.kind === 'post') return ways.post(stop.ids[0]);
    else if (stop.kind === 'file') return ways.versionOfFile(stop.ids[0]);
    else if (stop.kind === 'setup') return ways.setup(stop.ids[0]);
    else ways.question(stop);
    return null;
  }
  // A cut0 from before these addresses, still running after an update, knows a post by itself.
  async function postAlone() {
    const id = ids.find((x) => x[0] === 'p');
    const p = id ? await read(`/api/board/post/${id}`).catch(() => null) : null;
    return p ? { project: p.project ?? null, things: [{ id, kind: 'post' }], gone: [], newer: [], line: null } : null;
  }
  // Which film a file is in; its own way on the page says the rest.
  async function fileAlone(id) {
    const x = await read(`/api/board/export/${id}/about`).catch(() => null);
    return { project: x?.project ?? null, things: [{ id, kind: 'file' }], gone: [], newer: [], line: null };
  }
  return {
    take(list) { ids = list; now = null; stops = []; },
    get ids() { return ids; },
    // What the ids are now; asked once. Null without an address, and where cut0 cannot say.
    async read() {
      if (!ids) return null;
      if (ids[0]?.startsWith('file:')) return (now ??= await fileAlone(ids[0].slice(5)));
      now ??= await read(`/api/board/link?${new URLSearchParams({ to: ids.join('-') })}`).catch(() => null) ?? await postAlone();
      return now;
    },
    // The thing itself in hand, and the one line there is to say of it.
    async open() {
      const x = await this.read();
      if (!x) return;
      // What was turned on without a press is the film itself: its page says what was taken in (claude-once.js).
      stops = stopsOf(x.things.filter((t) => !t.alone));
      const first = stops[0];
      // One whose connection is gone: the panel says how to ask for it again.
      const lost = first ? null : x.gone.find((id) => id[0] === 's');
      if (lost) return ways.setup(lost);
      for (const n of x.newer) stops.push({ kind: 'version', scene: n.scene, place: n.label, time: n.time, ids: [n.id] });
      if (first) await go(first);
      // A connection stands in the panel, over what else the address names.
      if (first?.kind === 'setup' && stops[0]) await go(stops[0]);
      if (x.line) ways.say(x.line);
      ways.waits();
    },
    // What is left of the address, before all that waits: a question that waits by itself in its own place.
    waiting(list) {
      if (!stops.length) return list;
      const first = [];
      for (const s of stops) {
        const own = list.find((x) => questionKeys(s).includes(x.key));
        if (own) first.push(own);
        else if (s.kind === 'version') first.push({ key: keyOf(s), kind: 'link', act: 'look', part: null, scene: null, place: s.place, version: null, who: null, time: s.time, stopped: false, stale: false, of: null });
      }
      return [...first, ...list.filter((x) => !first.includes(x))];
    },
    // J on one of them; false when the key is none of its own.
    goKey(key) {
      const s = stops.find((y) => keyOf(y) === key);
      if (!s) return false;
      go(s);
      ways.waits();
      return true;
    },
  };
}
