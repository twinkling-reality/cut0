// The one script that waits for no other: it runs while the page's modules are still on their way, which is long on a
// Mac that is busy (index.html says so by itself, board.css .opening-slow). A one-time code leaves the address at once
// and is used right away, and the two ways out under the first line work. The page takes over from here (live-sync.js start).
(() => {
  const root = document.documentElement;
  const code = new URLSearchParams(location.hash.slice(1)).get('code');
  if (code) {
    history.replaceState(null, '', location.pathname + location.search);
    // true: he is in. false: the code was used before, or is none.
    globalThis.cut0SignsIn = fetch('/api/session', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }).then((r) => r.ok, () => false);
  }
  // Inside the app there is no app to open.
  if (globalThis.webkit?.messageHandlers?.folder) root.removeAttribute('data-app');
  // The same address in the app, as at-place.js appLink has it, which may not be here yet.
  const inApp = () => {
    const thing = /^#\/((?:see|p|x)\/[a-z0-9-]+)$/.exec(location.hash)?.[1];
    if (thing) return `cut0://${thing}`;
    const q = new URLSearchParams(location.search);
    const at = [q.get('project'), q.get('shown') ? 'shown' : q.get('view'), q.get('shown') ?? q.get('version') ?? q.get('at')];
    const none = at.indexOf(null);
    return at[0] ? `cut0://at/${at.slice(0, none < 0 ? 3 : none).map(encodeURIComponent).join('/')}` : 'cut0://open';
  };
  addEventListener('click', (e) => {
    const does = e.target.closest?.('[data-opening] [data-way]')?.dataset.way;
    if (does === 'reload') location.reload();
    if (does === 'app') location.href = inApp();
  });
  // What cut0's name ran for is there (board.css .only-through): the name goes on over it for a moment, and is gone.
  const through = (was) => {
    const name = was.querySelector('.only-runs')?.cloneNode(true);
    if (!name || document.querySelector('#board > .only')) return;
    const over = document.createElement('div');
    over.className = 'only-through';
    over.setAttribute('aria-hidden', 'true');
    const at = document.createElement('div');
    at.className = 'only waits';
    at.append(name);
    over.append(at);
    over.addEventListener('animationend', (e) => { if (e.target === over) over.remove(); });
    setTimeout(() => over.remove(), 1000);
    document.body.append(over);
  };
  // Under it one line on a technique, another every TURN_MS, by the clock (message-page.mjs has the same). Its words are in the
  // first page (index.html data-lines), so they need no answer of cut0's.
  const TURN_MS = 6000;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let next = 0;
  const tell = () => {
    clearTimeout(next);
    const all = document.querySelector('[data-lines]')?.content.children ?? [];
    const at = document.querySelector('#board > .only.waits .only-tip');
    if (!at || !all.length) return;
    const line = all[Math.floor(Date.now() / TURN_MS) % all.length];
    if (at.textContent !== line.textContent) {
      if (at.textContent && !calm.matches) at.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
      at.replaceChildren(...[...line.childNodes].map((n) => n.cloneNode(true)));
    }
    next = setTimeout(tell, TURN_MS - (Date.now() % TURN_MS) + 20);
  };
  const see = new MutationObserver((all) => {
    tell();
    const was = all.flatMap((m) => [...m.removedNodes]).find((n) => n.nodeType === 1 && n.matches('.only.waits'));
    if (was) through(was);
  });
  // This runs before the page is read to its end, and its place may not be there yet.
  const watch = () => { const at = document.getElementById('board'); if (at) see.observe(at, { childList: true }); return !!at; };
  const told = () => { if (document.querySelector('[data-lines]')) { tell(); return true; } return false; };
  let watched = watch();
  if (!(told() && watched)) { const wait = new MutationObserver(() => { watched ||= watch(); if (told() && watched) wait.disconnect(); }); wait.observe(root, { childList: true, subtree: true }); }
})();
