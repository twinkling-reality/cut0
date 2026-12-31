// The Mac app around this page, where there is one (mac/App.swift): it opens the Mac's own window for
// choosing a folder and gives the full path of the one chosen. In a browser there is none, and a
// folder's path is typed.
import { sends } from './answered.js';

const bridge = () => globalThis.webkit?.messageHandlers?.folder ?? null;
export const canChoose = () => !!bridge();
// null when none was chosen. One window at a time. what: 'chat' for the folder Claude Code works in, 'agent'
// for that of another agent, 'versions' for one agents save versions in, else the one with footage.
export const CHOOSES = 'Choose the folder in the window on this Mac.';
let open = false;
export async function chooseFolder(what = 'footage') {
  if (open || !canChoose()) return null;
  open = true;
  try {
    const p = await sends(bridge().postMessage(what), { waits: CHOOSES });
    return typeof p === 'string' && p.startsWith('/') ? p : null;
  } catch { return null; } finally { open = false; }
}
// macOS keeps a folder shut until its person lets the app read it, in System Settings. In the app one press
// opens that very page, and the folder is tried again by itself once the app is in front again. `shut` is
// whether that is what stands in the way, from the problems a read or a refusal gives.
export const SHUT = 'macOS does not let cut0 read this folder.';
export const ALLOW = 'Open System Settings';
export const shut = (problems) => canChoose() && Array.isArray(problems) && problems.some((p) => !p?.ready && (p?.code === 'denied' || p?.why === 'denied'));
export const allow = () => { bridge()?.postMessage('access')?.catch?.(() => {}); };
// The folders of the film that macOS kept shut and lets cut0 read now, tried again. Whether there were any.
export async function tryAllowed(api, project, folders) {
  if (!canChoose() || !project) return false;
  const ready = (folders ?? (await api.read(`/api/board/folders?${new URLSearchParams({ project })}`)).folders ?? [])
    .filter((f) => f.ingest?.problems?.some((p) => p.why === 'denied' && p.ready));
  for (const f of ready) await api.post('/api/owner/try-again', { project, folder: f.path });
  return ready.length > 0;
}
// Claude Code, opened in its own window, where it asks its person to sign in. Whether there was one to open.
export const openClaude = async () => { try { return (await sends(Promise.resolve(bridge()?.postMessage('claude')))) === true; } catch { return false; } };
// Open the current board in the user's default browser (e.g. for WebAuthn passkeys / Touch ID).
export const openInBrowser = async () => { try { return (await bridge()?.postMessage('browser')) === true; } catch { return false; } };
// Whether the app can go back to a copy: it started this cut0, so it can stop it and start it again. With
// the copy's name it does that, and opens this page anew on the film as it was then.
export const goBackTo = async (name = null) => { try { return (await sends(Promise.resolve(bridge()?.postMessage(name ? `back ${name}` : 'back')))) === true; } catch { return false; } };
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
