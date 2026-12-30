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
})();
