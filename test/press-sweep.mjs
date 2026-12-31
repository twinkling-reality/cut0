// Every control of a page, found by the DOM and pressed while no answer of cut0 comes: what a person sees within
// 100 ms, how often it was sent, and what stands there once cut0 has refused it. No list of controls is held here, so
// a new one is found as the old ones are. A control is what has a press of its own (view.js h keeps it on the element)
// or what a browser presses. Of the like ones of a list the first few are taken. Whatever a press opens is gone
// through too, from a page opened anew.

export const SOON_MS = 100;
// How many of one kind are pressed: a row of a list is as its neighbours are.
const ALIKE = 3;

// In the page before its own scripts. `wire.hold`: what is asked of cut0 waits until `wire.go('refuse' | 'pass')`.
const WIRE = String.raw`(() => {
  const real = window.fetch;
  // own: what one page reads itself, from its first read on, by the name of the window: slow: it is not answered, no: it is refused.
  const wire = window.wire = { hold: false, reads: 0, last: 0, held: [], sent: [], asked: [], own: /^(slow|no):(.+)$/.exec(window.name) };
  const writes = (u, o) => (o?.method ?? 'GET') === 'POST' && /^\/api\/(owner|session\/logout)/.test(u) && !/\/(stream|look)$/.test(u);
  const no = () => new Response(JSON.stringify({ error: 'refused', line: 'Made up for a test.' }), { status: 422, headers: { 'content-type': 'application/json' } });
  window.fetch = (u, o) => {
    const at = String(u);
    if (!at.startsWith('/api/') || at.includes('/stream') || at === '/api/session/status') return real(u, o);
    const write = writes(at, o);
    if (write) wire.sent.push(at + ' ' + (o.body ?? ''));
    const own = !write && wire.own && new RegExp('^/api/board/(' + wire.own[2] + ')').test(at) ? wire.own[1] : null;
    if (own === 'no') return Promise.resolve(no());
    wire.last = performance.now();
    if (!wire.hold && !own) { wire.reads++; return real(u, o).finally(() => { wire.reads--; wire.last = performance.now(); }); }
    wire.asked.push(at + ' ' + (o?.body ?? ''));
    return new Promise((ok, bad) => { wire.held.push((how) => { if (how === 'refuse' && write) ok(no()); else real(u, o).then(ok, bad); }); });
  };
  // What cut0 is asked while the answers to the first go out is answered the same way, until nothing is asked any more.
  wire.go = async (how) => { for (let quiet = 0; quiet < 3;) { const all = wire.held.splice(0); for (const f of all) f(how); quiet = all.length ? 0 : quiet + 1; await new Promise((r) => setTimeout(r, 40)); } wire.hold = false; };
  // Nothing of the Mac is opened by a sweep.
  window.open = () => null;
  addEventListener('click', (ev) => { const a = ev.target.closest?.('a[href]'); if (a && (a.target || a.origin !== location.origin || a.hasAttribute('download'))) ev.preventDefault(); }, true);

  const seen = (e) => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false; return e.checkVisibility({ opacityProperty: true, visibilityProperty: true }); };
  // What stands on the screen: each thing seen, its own words, where it is and how it is painted.
  wire.look = () => [...document.querySelectorAll('body *')].filter((e) => e.tagName !== 'VIDEO' && seen(e)).map((e) => {
    const r = e.getBoundingClientRect(); const s = getComputedStyle(e); const a = getComputedStyle(e, '::after'); const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('').trim();
    return [e.tagName, own, Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), s.color, s.backgroundColor, s.opacity, s.outlineStyle, s.boxShadow.length, a.content, a.translate, e.getAttribute('aria-checked') ?? '', e.getAttribute('aria-pressed') ?? '', e.value ?? ''].join('|');
  });
  // A field is filled and sent with Return. One that looks for something is not: what it finds is a page of its own.
  const FIELD = 'textarea, input[type=text], input:not([type])';
  const PRESSED = 'button, select, summary, a[href], [role=button], [role=switch], [role=tab], [role=option], [role=radio], [role=menuitem], input[type=checkbox], input[type=radio]';
  const kind = (e) => {
    const acts = Object.entries(e.dataset).filter(([k]) => /^(act|command|side|choice|ask|do|way|undo|dockView|scope)$/i.test(k)).map(([k, v]) => k + '=' + v).join(' ');
    const word = e.tagName === 'BUTTON' && !acts && !Object.keys(e.dataset).length ? (e.getAttribute('aria-label') ?? e.textContent).trim().replace(/\d+/g, '#').slice(0, 40) : '';
    return [e.tagName.toLowerCase() + (e.classList[0] ? '.' + e.classList[0] : ''), acts, word].filter(Boolean).join(' ');
  };
  const name = (e) => kind(e) + ' "' + (e.getAttribute('aria-label') ?? e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 50) + '"';
  const onTop = (e) => { const r = e.getBoundingClientRect(); const at = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2))); return !!at && (e.contains(at) || at.contains(e)); };
  // What can be pressed now: { key, name }, the key its kind and which of them it is.
  // Further down on a page or in a panel: it is brought into sight by what scrolls there, as a wheel does.
  const reach = (e) => {
    if (seen(e) && onTop(e)) return true;
    if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    for (let b = e.parentElement; b; b = b.parentElement) if (b.scrollHeight > b.clientHeight + 4 && (b === document.scrollingElement || /auto|scroll/.test(getComputedStyle(b).overflowY))) {
      const was = b.scrollTop; const r = e.getBoundingClientRect(); const box = b === document.scrollingElement ? { top: 0, height: innerHeight } : b.getBoundingClientRect();
      b.scrollTop += r.top + r.height / 2 - box.top - box.height / 2;
      if (seen(e) && onTop(e)) return true;
      b.scrollTop = was;
    }
    return false;
  };
  wire.controls = () => {
    const n = new Map();
    const out = [];
    for (const e of document.querySelectorAll('body *')) {
      if (!(e.hears?.click || e.matches(PRESSED) || e.matches(FIELD)) || e.disabled || e.getAttribute('aria-disabled') === 'true') continue;
      const k = kind(e); const i = n.get(k) ?? 0;
      if (i >= ${ALIKE} || !reach(e)) continue;
      n.set(k, i + 1);
      out.push({ e, key: k + ' #' + i, i, name: name(e) });
    }
    return out;
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // Until two looks 80 ms apart are the same, or it never stands still: a film that plays.
  wire.still = async (ms = 700) => { let was = wire.look().join('\n'); for (const t = performance.now(); performance.now() - t < ms;) { await wait(50); const is = wire.look().join('\n'); if (is === was) return true; was = is; } return false; };
  // What the page still reads because of the press before is no answer to the next one: that is pressed once nothing was asked for a while.
  wire.settled = async (most = 3000) => { for (const t = performance.now(); performance.now() - t < most && (wire.reads || performance.now() - wire.last < 200);) await wait(20); };
  const fill = (e) => { if (e.matches(FIELD) && !e.value) { e.value = 'Made up'; e.dispatchEvent(new Event('input', { bubbles: true })); } };
  const doPress = (e) => {
    if (e.matches(FIELD)) { e.focus({ preventScroll: true }); const goes = e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })); if (goes && e.form) e.form.requestSubmit(); return true; }
    if (e.tagName === 'SELECT') { const o = [...e.options].findIndex((x, i) => i !== e.selectedIndex && !x.disabled); if (o < 0) return false; e.selectedIndex = o; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; }
    e.click(); return true;
  };
  wire.press = async (key) => {
    const c = wire.controls().find((x) => x.key === key);
    if (!c) return null;
    const { e } = c;
    reach(e);
    await wire.settled();
    const still = await wire.still();
    const chosen = ['aria-current', 'aria-selected', 'aria-pressed', 'aria-checked'].some((a) => ['true', 'page'].includes(e.getAttribute(a))) || /\b(on|chosen|here|chosen-band)\b/.test(e.className);
    const role = e.getAttribute('role');
    const turns = role === 'switch' || e.tagName === 'SELECT' || role === 'radio' || e.hasAttribute('aria-pressed') || e.type === 'checkbox' || e.type === 'radio';
    e.focus?.({ preventScroll: true });
    fill(e); await wait(30);
    const stateOf = () => { const at = e.isConnected ? e : wire.controls().find((x) => x.key === key)?.e; return at ? ['aria-checked', 'aria-pressed', 'aria-selected'].map((a) => at.getAttribute(a)).join() + (at.tagName === 'SELECT' ? at.value : at.checked ?? '') : 'gone'; };
    const stood = stateOf();
    const was = wire.look();
    const held = document.activeElement === e;
    wire.sent.length = 0; wire.asked.length = 0; wire.hold = true;
    const t = performance.now();
    if (!doPress(e)) { wire.hold = false; return { ...c, e: undefined, skipped: true }; }
    await wait(${SOON_MS} - 5);
    const now = wire.look(); const turned = stateOf() !== stood;
    const ms = performance.now() - t;
    const asked = wire.asked.map((x) => x.slice(0, 120));
    // Pictures come into the places they have: what only asks for them waits for nothing.
    const asks = asked.filter((x) => !x.startsWith('/api/board/stills')).length; const writes = wire.sent.length;
    const had = new Set(was); const has = new Set(now);
    const changed = now.filter((x) => !had.has(x)).length + was.filter((x) => !has.has(x)).length;
    // Pressed again before any answer: what it is about is sent once.
    if (writes && !turns && e.isConnected) { doPress(e); await wait(20); }
    const doubled = wire.sent.length - new Set(wire.sent).size;
    const body = wire.sent[0]?.slice(0, 260) ?? null;
    return { key, name: c.name, still, chosen, turns, turned, asks, asked, writes, changed, ms: Math.round(ms), doubled, body, held };
  };
  // The same press on the way to another one: nothing is looked at.
  wire.tap = async (key) => { const c = wire.controls().find((x) => x.key === key); if (!c) return false; wire.hold = true; fill(c.e); doPress(c.e); await wait(30); await wire.go('refuse'); await wait(120); return true; };
  const words = () => new Set(document.body.innerText.split('\n').map((x) => x.trim()).filter(Boolean));
  wire.answer = async (how) => {
    const was = words();
    document.querySelector('.works-said')?.replaceChildren();
    const held = document.activeElement;
    await wire.go(how); await wait(140);
    const fresh = [...words()].filter((x) => !was.has(x));
    return { told: document.body.textContent.includes('Made up for a test'), said: fresh.filter((x) => /Made up for a test|\b(not|nothing)\b/i.test(x)).slice(0, 3), busy: [...document.querySelectorAll('[aria-busy=true]')].filter(seen).map(name).slice(0, 4), focus: held === document.body || document.activeElement !== document.body };
  };
})();`;

// Goes over the page at `url` as `ready` says it stands: one line for each control. `open()` brings the page to its
// beginning; `first`: the kinds that are pressed before the others.
export async function sweep(p, open, { most = 200, first = null, log = null } = {}) {
  const out = [];
  const done = new Set();
  // The ways to what has not been pressed yet, each the presses that lead to it.
  const ways = [];
  // What leaves the page comes last.
  const leaves = (c) => /^button\.(frame-view|place-button|phone-dock)/.test(c.key);
  const rank = (c) => (leaves(c) ? 2 : first && !first.test(c.key) ? 1 : 0);
  const page = "const q = new URLSearchParams(location.search); return location.pathname + (q.get('view') ?? '') + (q.get('project') ?? '')";
  const left = async () => (await p.ev('return wire.controls().map(({ key, i, name }) => ({ key, i, name }))')).filter((c) => !done.has(c.key) && c.i < ALIKE).sort((x, y) => rank(x) - rank(y));
  await open();
  let at = [];
  for (let round = 0; round < most; round++) {
    let next = (await left())[0];
    while (!next && ways.length) {
      const way = ways.pop();
      if (done.has(way.at(-1))) continue;
      await open();
      at = [];
      let lost = false;
      for (const key of way.slice(0, -1)) { if (!(await p.ev(`return wire.tap(${JSON.stringify(key)})`).catch(() => false))) { lost = true; break; } at.push(key); }
      const all = lost ? [] : await left();
      next = all.find((c) => c.key === way.at(-1));
      if (!next) done.add(way.at(-1));
    }
    if (!next) break;
    done.add(next.key);
    for (const c of await left()) ways.push([...at, c.key]);
    const before = await p.ev(page);
    const r = await p.ev(`return wire.press(${JSON.stringify(next.key)})`).catch((e) => ({ name: next.name, broke: String(e).slice(0, 200) }));
    if (!r) continue;
    const a = r.broke || r.skipped ? {} : await p.ev("return wire.answer('refuse')").catch((e) => ({ broke: String(e).slice(0, 200) }));
    out.push({ ...r, ...a, way: [...at] });
    log?.(out.at(-1));
    at.push(next.key);
    if (r.broke || a.broke || at.length > 12 || leaves(next) || before !== await p.ev(page).catch(() => null)) { await open(); at = []; }
  }
  return out;
}

export const wired = (p) => p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: WIRE });
