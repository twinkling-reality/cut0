// The way from this page to the Mac app around it, where there is one (mac/App.swift), and the sign-in that goes over it. Apart from
// what the page asks of the app (mac-app.js), which waits for an answer and says so: a page signs in before it can do either.
export const bridge = () => globalThis.webkit?.messageHandlers?.folder ?? null;
export const canChoose = () => !!bridge();

// A page in the app that cut0 does not know signs itself in: the app reads the newest one-time link, which
// is its person's, and gives the code in it. Whether cut0 knows the page now.
export async function signIn() {
  if (!canChoose()) return false;
  try {
    const code = await bridge().postMessage('link');
    if (typeof code !== 'string' || !code) return false;
    return (await fetch('/api/session', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })).ok;
  } catch { return false; }
}
