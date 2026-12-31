// Light, dark, or as the Mac is: what he chose, on the page before it is drawn (index.html waits for this one script, so
// that a dark page never opens white). In a browser the choice is kept there; in the Mac app the app keeps it and says it
// before the page starts (mac/App.swift), since its window has to have it before there is a page. Settings changes it
// (settings.js), and another open page takes it at once.
(() => {
  const KEPT = 'cut0.appearance';
  const KNOWN = ['system', 'light', 'dark'];
  const root = document.documentElement;
  const app = globalThis.cut0App ?? null;
  const good = (v) => (KNOWN.includes(v) ? v : 'system');
  const kept = () => { try { return localStorage.getItem(KEPT); } catch { return null; } };
  let now = good(app ? app.appearance : kept());
  const show = () => {
    if (now === 'system') delete root.dataset.appearance; else root.dataset.appearance = now;
    // The app's window is glass behind the page.
    root.toggleAttribute('data-glass', !!app?.glass);
  };
  const told = new Set();
  const take = (v) => { now = good(v); show(); for (const f of told) f(now); };
  show();
  addEventListener('storage', (e) => { if (!app && e.key === KEPT) take(e.newValue); });
  globalThis.cut0Appearance = {
    now: () => now,
    set(v) {
      take(v);
      try { localStorage.setItem(KEPT, now); } catch { /* for as long as the page is open */ }
      if (app) globalThis.webkit?.messageHandlers?.folder?.postMessage(`appearance ${now}`)?.catch?.(() => {});
    },
    // f(now) at every change; gives what ends it.
    heard(f) { told.add(f); return () => told.delete(f); },
  };
})();
