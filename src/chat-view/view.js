// What a chat shows the person of their footage: a few stretches that play (chat-view.mjs says what
// is in them and how they get here). One file, put into the page by the server; it draws only with
// what the host hands it and what cut0 on this Mac answers, and sets every word as text.
//
// The host and the view speak JSON-RPC over postMessage (MCP Apps, 2026-01-26): the view asks
// ui/initialize, says it is ready, then is told the tool's arguments and its answer. The answer
// holds no picture, no sound and no word spoken. For those the view asks cut0 itself, when the host
// lets it: whether this Mac can be reached, a ticket through the host, and what to show for it.
(() => {
  'use strict';
  const CUT0 = document.querySelector('meta[name="cut0"]').content;
  const SPEC = '2026-01-26';
  const MOST = 8;
  const REACH_MS = 4000;
  const sheet = document.querySelector('.sheet');

  // ---------- the host ----------

  const asked = new Map();
  let next = 0;
  const post = (m) => parent.postMessage({ jsonrpc: '2.0', ...m }, '*');
  const tell = (method, params = {}) => post({ method, params });
  function ask(method, params, ms = 30000) {
    const id = ++next;
    return new Promise((yes, no) => {
      const late = setTimeout(() => { asked.delete(id); no(new Error('no answer')); }, ms);
      asked.set(id, { yes: (v) => { clearTimeout(late); yes(v); }, no: (e) => { clearTimeout(late); no(e); } });
      post({ id, method, params });
    });
  }
  let context = {};
  function heed(more) {
    context = { ...context, ...(more ?? {}) };
    // The frame's own ground stays the chat's only while both say the same scheme.
    document.documentElement.style.colorScheme = context.theme === 'dark' ? 'dark' : 'light';
  }
  const told = {
    'ui/notifications/tool-result': (p) => show(p),
    'ui/notifications/tool-cancelled': () => { if (!what) say('Stopped before there was anything to show.'); },
    'ui/notifications/host-context-changed': (p) => heed(p),
  };
  addEventListener('message', (ev) => {
    if (ev.source !== parent || !ev.data || ev.data.jsonrpc !== '2.0') return;
    const m = ev.data;
    if (m.method === undefined) {
      const w = asked.get(m.id);
      if (!w) return;
      asked.delete(m.id);
      if (m.error) w.no(new Error(String(m.error.message ?? 'refused'))); else w.yes(m.result ?? {});
      return;
    }
    if (m.id === undefined) { told[m.method]?.(m.params ?? {}); return; }
    if (m.method === 'ui/resource-teardown') { stop(); post({ id: m.id, result: {} }); return; }
    if (m.method === 'ping') { post({ id: m.id, result: {} }); return; }
    post({ id: m.id, error: { code: -32601, message: 'Method not found' } });
  });

  // The height the sheet needs, told at each change.
  let size = '';
  const measure = () => {
    const r = sheet.getBoundingClientRect();
    const is = { width: Math.ceil(r.width), height: Math.ceil(r.height) };
    if (!ready || size === JSON.stringify(is)) return;
    size = JSON.stringify(is);
    tell('ui/notifications/size-changed', is);
  };
  let ready = false;
  new ResizeObserver(measure).observe(sheet);

  // ---------- cut0 on this Mac ----------

  // Whether the frame may reach it at all: asked at once, while the host still talks to the tool.
  const reach = (async () => {
    const stopIt = new AbortController();
    const late = setTimeout(() => stopIt.abort(), REACH_MS);
    try { await fetch(`${CUT0}/chat/hello`, { mode: 'no-cors', credentials: 'omit', cache: 'no-store', signal: stopIt.signal }); return true; } catch { return false; } finally { clearTimeout(late); }
  })();
  const answerOf = (r) => {
    if (r?.structuredContent && typeof r.structuredContent === 'object') return r.structuredContent;
    try { return JSON.parse(r.content.find((c) => c.type === 'text').text); } catch { return {}; }
  };
  // What to show with its pictures: { got } or { why: off | blocked | taken }.
  async function open(id, again = true) {
    const reached = await reach;
    let r;
    try {
      r = await ask('tools/call', { name: 'open_shown', arguments: { shown: id, reached } });
      if (r.isError) return { why: 'blocked' };
    } catch { return { why: what?.pictures === 'off' ? 'off' : 'blocked' }; }
    const a = answerOf(r);
    if (a.pictures === 'off') return { why: 'off' };
    if (!reached || typeof a.ticket !== 'string') return { why: 'blocked' };
    let res;
    try { res = await fetch(`${CUT0}/chat/take`, { method: 'POST', credentials: 'omit', cache: 'no-store', headers: { 'content-type': 'text/plain' }, body: a.ticket }); } catch { return { why: 'blocked' }; }
    if (res.ok) return { got: await res.json() };
    const why = (await res.json().catch(() => ({}))).error;
    if (why === 'late' && again) return open(id, false);
    return { why: why === 'taken' ? 'taken' : why === 'off' ? 'off' : 'blocked' };
  }
  function face() {
    try { const f = new FontFace('Inter', `url(${CUT0}/chat/font)`, { weight: '100 900' }); document.fonts.add(f); f.load().catch(() => {}); } catch { /* the system's face */ }
  }

  // ---------- drawing ----------

  function h(tag, cls, ...kids) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k);
    return e;
  }
  const isText = (x) => typeof x === 'string' && x.trim() !== '';
  const isTime = (x) => typeof x === 'number' && Number.isFinite(x);
  const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
  // 12.4 is 0:12.4, 72.25 is 1:12.25 (stretch-facts.mjs clock).
  function clock(s) {
    const c = Math.round(Math.max(0, s) * 100);
    const two = (n) => String(n).padStart(2, '0');
    const t = Math.floor(c / 100);
    const hr = Math.floor(t / 3600);
    const m = Math.floor(t / 60) % 60;
    return `${hr ? `${hr}:${two(m)}` : m}:${two(t % 60)}.${c % 10 ? two(c % 100) : Math.floor(c % 100 / 10)}`;
  }
  const span = (a, b) => `${clock(a)} to ${clock(b)}`;

  let what = null; // the tool's answer
  let got = null; // what cut0 itself answered
  let why = null; // why there are no pictures
  let rows = [];
  let playing = null;
  let inOrder = false;

  const bare = () => !got;
  function factsOf(x) {
    if (x.missing) return h('dl', 'facts', h('dt', null, 'Clip'), h('dd', 'none', 'Not in cut0'));
    const f = [];
    if (x.words?.length) f.push(h('dt', null, 'Said'), h('dd', 'said', x.words.map((w) => w.text).join(' ')));
    if (x.loud?.length) f.push(h('dt', null, 'Loud'), h('dd', null, x.loud.map((l) => span(l.in_s, l.out_s)).join(', ')));
    if (x.sound === false) f.push(h('dt', null, 'Sound'), h('dd', 'none', 'None'));
    return f.length ? h('dl', 'facts', f) : null;
  }
  // In the order of the board's version page: the name, which and where it is, the reason, the facts.
  function whereOf(x) {
    const at = [];
    if (x.n && !x.alone) at.push(h('span', null, x.shot ? `Shot ${x.n}` : String(x.n)));
    if (isTime(x.in_s) && isTime(x.out_s)) at.push(h('span', null, span(x.in_s, x.out_s)));
    return h('p', 'where', at);
  }
  function rowOf(x) {
    const name = isText(x.name) ? x.name : x.version ? 'The whole version' : null;
    const facts = factsOf(x);
    const words = h('div', `words${facts ? ' two' : ''}`, h('div', 'text', name ? h('p', 'name', name) : null, whereOf(x), isText(x.why) ? h('p', 'why', x.why) : null), facts);
    const line = name ?? x.why ?? `clip ${x.n}`;
    const row = { x, words, line, el: h('li', 'row'), open: false };
    if (bare()) { row.el.classList.add('bare'); row.el.append(words); return row; }
    const pic = h('button', 'pic');
    pic.type = 'button';
    if (x.media) {
      pic.setAttribute('aria-label', `Play: ${line}`);
      pic.addEventListener('click', () => { inOrder = false; press(row); });
      const img = h('img');
      img.alt = '';
      img.addEventListener('error', () => { img.remove(); unseen(); });
      img.src = CUT0 + x.still;
      pic.append(img);
    } else { pic.classList.add('none'); pic.disabled = true; }
    row.pic = pic;
    row.el.append(h('div', 'hold', pic, ...['tl', 'tr', 'bl', 'br'].map((c) => h('i', c))), words);
    return row;
  }
  // A picture in its own shape: in its column while closed; opened, the width there is, and never
  // taller than a chat shows at once.
  function fit() {
    const cs = getComputedStyle(sheet);
    const room = sheet.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    for (const r of rows) {
      if (!r.pic) continue;
      const a = r.x.size ? r.x.size[0] / r.x.size[1] : 16 / 9;
      const col = room >= 728 ? 192 : room >= 488 ? 160 : 120;
      const [W, H] = r.open ? [room >= 728 ? room - 300 : room, 360] : [col, Math.round(col * 0.75)];
      const w = Math.round(Math.min(W, H * a));
      const hh = Math.round(w / a);
      r.pic.style.setProperty('--w', `${w}px`);
      r.pic.style.setProperty('--h', `${hh}px`);
      r.pic.style.setProperty('--r', `${Math.min(0.35 * Math.min(w, hh), 28)}px`);
    }
    measure();
  }
  new ResizeObserver(() => fit()).observe(document.body);

  const KEYS = {
    play: [['M1.5 0.5 L9.5 5 L1.5 9.5 Z'], true],
    pause: [['M1 1 H3.8 V9 H1 Z', 'M6.2 1 H9 V9 H6.2 Z'], true],
    out: [['M2 8 L8 2', 'M3.5 2 H8 V6.5'], false],
  };
  function cap(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 10 10');
    svg.setAttribute('aria-hidden', 'true');
    if (KEYS[name][1]) svg.setAttribute('class', 'full');
    for (const d of KEYS[name][0]) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); svg.append(p); }
    return h('span', 'key', svg);
  }
  function command(key, label, run) {
    const b = h('button', 'command', cap(key), h('span', 'label', label));
    b.type = 'button';
    b.addEventListener('click', run);
    return b;
  }

  // Why nothing plays, in one line.
  const LINES = {
    off: () => `Nothing plays in chats for this film yet. Turn it on in cut0: ${what.where ?? 'Settings'}.`,
    blocked: () => 'This chat does not let cut0 play here.',
    taken: () => 'Something else on this Mac opened this first. Open it in cut0.',
  };
  let playKey = null;
  function draw() {
    stop();
    const src = got ?? what;
    const from = new Map((what.items ?? []).map((x, i) => [i, x]));
    const items = (got ? got.items.map((x) => ({ ...from.get(x.i), ...x })) : what.items ?? []);
    const missing = (what.missing ?? []).map((x) => ({ ...x, missing: true }));
    const all = [...items, ...missing].sort((a, b) => (a.n ?? 0) - (b.n ?? 0)).map((x) => ({ ...x, shot: what.of === 'version' }));
    const shown = all.slice(0, MOST);
    const more = (src.more ?? 0) + all.length - shown.length;
    if (shown.length === 1) shown[0].alone = true;
    rows = shown.map(rowOf);
    const count = items.length + (src.more ?? 0);
    const label = what.of === 'question' ? `${many(count, 'clip', 'clips')} found for "${what.question ?? ''}"`
      : what.of === 'version' ? `What changed${isText(got?.title) ? ` in ${got.title}` : ''}` : count ? many(count, 'clip', 'clips') : null;
    const lost = missing.length ? `${missing.length} not in cut0` : null;
    const notes = [];
    if (why && count) notes.push(h('p', 'line', LINES[why]()), h('p', 'small address', what.open));
    if (!count && !missing.length) notes.push(h('p', 'line', (src.held ?? 0) ? 'Everything asked for is held.' : what.of === 'question' ? 'Nothing found.' : 'There is nothing to show.'));
    if (missing.length) notes.push(h('p', 'line', `To bring ${missing.length === 1 ? 'the missing clip' : 'the missing clips'} in: cut0, Settings, Add footage.`));
    const small = [more ? `${more} more in cut0` : null, src.held && count ? `${src.held} held and left out` : null].filter(Boolean).join(', ');
    if (small) notes.push(h('p', 'small', small));
    playKey = got && shown.some((x) => x.media) ? command('play', 'Play', playAll) : null;
    sheet.replaceChildren(
      h('div', 'top', isText(what.film) ? h('p', 'film', what.film) : null, label || lost ? h('p', 'small', [label, lost].filter(Boolean).join(', ')) : null),
      h('ol', 'list', rows.map((r) => r.el)),
      h('div', 'foot', h('div', 'notes', notes), count ? h('div', 'keys', playKey, command('out', 'Open in cut0', openInCut0)) : null),
    );
    sheet.hidden = false;
    if (!rows.length) sheet.querySelector('.list').remove();
    // One stretch alone is opened from the start; it plays when pressed.
    if (rows.length === 1 && rows[0].pic && rows[0].x.media) spread(rows[0], true);
    fit();
  }
  function say(line) {
    sheet.replaceChildren(h('p', 'notes line', line));
    sheet.hidden = false;
    measure();
  }

  // ---------- playing ----------

  function spread(row, on) {
    if (row.open === on) return;
    row.open = on;
    row.el.classList.toggle('open', on);
  }
  // Beside its times, where it is now, or what is wrong.
  function at(row, text, fault = false) {
    row.now?.remove();
    row.now = text === null ? null : h('span', fault ? 'fault' : 'now', text);
    if (row.now) row.words.querySelector('.where').append(row.now);
  }
  function mark() {
    if (!playKey) return;
    const on = !!playing && !playing.video.paused;
    playKey.replaceChildren(cap(on ? 'pause' : 'play'), h('span', 'label', on ? 'Pause' : 'Play'));
  }
  function quiet(row) {
    const v = row.video;
    if (!v) return;
    row.video = null;
    v.pause();
    v.removeAttribute('src');
    v.load();
    v.remove();
    row.pic.classList.remove('moving');
    at(row, null);
  }
  function stop() {
    if (playing) quiet(playing);
    playing = null;
    mark();
  }
  function press(row) {
    if (playing === row && row.video) {
      if (row.video.paused) row.video.play().catch(() => {}); else row.video.pause();
      return;
    }
    stop();
    for (const r of rows) if (r !== row && r.pic) spread(r, false);
    spread(row, true);
    fit();
    play(row);
  }
  function play(row, again = true) {
    const v = h('video');
    v.playsInline = true;
    v.preload = 'auto';
    v.disablePictureInPicture = true;
    row.video = v;
    playing = row;
    const mine = () => row.video === v;
    const wait = setTimeout(() => { if (mine() && !row.pic.classList.contains('moving')) at(row, 'Loading'); }, 900);
    v.addEventListener('playing', () => { clearTimeout(wait); if (mine()) { row.pic.classList.add('moving'); mark(); } });
    v.addEventListener('pause', () => { if (mine()) mark(); });
    v.addEventListener('timeupdate', () => { if (mine() && row.pic.classList.contains('moving')) at(row, clock(Math.floor(Math.min(row.x.out_s, row.x.in_s + v.currentTime) * 10) / 10)); });
    v.addEventListener('ended', () => {
      if (!mine()) return;
      mark();
      const then = rows.slice(rows.indexOf(row) + 1).find((r) => r.x.media);
      if (inOrder && then) press(then); else inOrder = false;
    });
    v.addEventListener('error', async () => {
      clearTimeout(wait);
      if (!mine()) return;
      quiet(row);
      playing = null;
      // What it was given to play with lasts half an hour: asked for once more.
      const fresh = again ? (await open(what.shown)).got?.items.find((x) => x.i === row.x.i) : null;
      if (fresh?.media && playing === null) { row.x = { ...row.x, media: fresh.media, still: fresh.still }; play(row, false); return; }
      at(row, 'Does not play', true);
      mark();
    });
    v.src = CUT0 + row.x.media;
    row.pic.append(v);
    v.play().catch(() => {});
  }
  function playAll() {
    if (playing?.video) { press(playing); return; }
    const first = rows.find((r) => r.x.media);
    if (!first) return;
    inOrder = true;
    press(first);
  }
  // Pictures are stopped though cut0 answered: when none comes, the chat lets none through.
  let gone = 0;
  function unseen() {
    gone++;
    if (!got || gone < rows.filter((r) => r.x.media).length || playing) return;
    got = null;
    why = 'blocked';
    draw();
  }

  async function openInCut0() {
    try { const r = await ask('ui/open-link', { url: what.open }); if (r.isError) throw new Error('refused'); } catch {
      if (sheet.querySelector('.address')) return;
      sheet.querySelector('.notes')?.append(h('p', 'line', 'This chat does not open links. The address:'), h('p', 'small address', what.open));
      measure();
    }
  }

  // ---------- the order things happen in ----------

  async function show(result) {
    const a = answerOf(result);
    if (result.isError || !a.shown) { if (!what) say('Nothing to show yet: the chat was told what to change.'); return; }
    what = a;
    got = null;
    why = null;
    gone = 0;
    if (!what.items?.length) { draw(); return; }
    const opening = open(a.shown);
    // Pictures come at once where they come at all: the words are not drawn twice for that.
    const quick = await Promise.race([opening, new Promise((r) => { setTimeout(r, 500, null); })]);
    if (what !== a) return;
    if (!quick) draw();
    const o = quick ?? await opening;
    if (what !== a) return;
    if (o.got) { face(); got = o.got; } else why = o.why;
    draw();
  }

  (async () => {
    const r = await ask('ui/initialize', { protocolVersion: SPEC, appInfo: { name: 'cut0', version: '1' }, appCapabilities: { availableDisplayModes: ['inline'] } });
    heed(r.hostContext);
    ready = true;
    tell('ui/notifications/initialized');
    measure();
  })().catch(() => {});
})();
