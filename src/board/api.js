// The board's calls to its daemon: the owner session lives in an HttpOnly SameSite=Strict cookie
// (never readable by page script), surviving reloads, extra tabs, and daemon restarts. First-page
// sign-in uses a window of this Mac (POST /api/session/ask and /ask/wait), the one-time link code
// (POST /api/session) or an enrolled passkey (POST /api/session/passkey/begin and /finish). Owner writes still require the passkey via
// /api/owner/begin and /finish as before.
import { sseParser } from './model.js';
import { ANSWER_MS, opened, opens, lost, refused, whole, streaming, heard, told } from './live.js';
import { reads, sends } from './answered.js';
import { canChoose, signIn } from './mac-app.js';

const APP_PASSKEY_MSG = 'Passkeys and Touch ID are not available in the Mac app window. Choose File → Open in Browser (⌘⇧B) to sign with a passkey.';
function isPasskeyUnavailable(err) {
  if (!err) return false;
  return err.name === 'NotSupportedError' || err.name === 'SecurityError' || err.name === 'TypeError';
}
async function getPasskeyAssertion(publicKey, cancelledLine) {
  if (!globalThis.PublicKeyCredential || !navigator.credentials?.get) {
    throw new Refused(canChoose() ? APP_PASSKEY_MSG : cancelledLine);
  }
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(publicKey) });
  } catch (err) {
    if (canChoose() && isPasskeyUnavailable(err)) throw new Refused(APP_PASSKEY_MSG);
    throw new Refused(cancelledLine);
  }
  if (!cred) throw new Refused(cancelledLine);
  return cred;
}

export class Refused extends Error {
  constructor(line, status = 0, error = null, problems = [], answer = null) {
    super(line);
    this.name = 'Refused';
    this.line = line;
    this.status = status;
    this.error = error;
    this.problems = Array.isArray(problems) ? problems : [];
    this.answer = answer;
  }
  // Only this answer means the owner's session is gone; any other refusal (a 401 included, as for a
  // challenge that expired or a passkey that did not verify) leaves the board as it is.
  get gone() { return this.status === 401 && this.error === 'no owner session'; }
}

function answer(r, text) {
  let body = null;
  try { body = JSON.parse(text); } catch { /* no body */ }
  if (!r.ok) throw new Refused(body?.line ?? body?.fix ?? body?.error ?? `cut0 answered ${r.status}.`, r.status, typeof body?.error === 'string' ? body.error : null, body?.problems, body);
  return body;
}

// One request. When nothing answers it, or a cut0 that is still starting, the page asks whether cut0 is
// there at all (live.js). What only reads (`held`, told when it begins to wait) then waits until it is,
// and until it knows him, and is asked again: a view shows what it was about to show, and no "could not
// be read" stands in it. What changes something is never sent twice by itself.
async function call(path, init, held = null) {
  for (let tries = 0; ; tries++) {
    let r;
    let text;
    try {
      r = await fetch(path, init);
      text = await r.text();
      if (r.status === 503 && text.startsWith('{"error":"starting"')) answer(r, text);
    } catch (e) {
      if (!held || !opens()) { lost(); throw e; }
      if (!(await lost()) && tries) throw e;
      held();
      await whole();
      continue;
    }
    try { return answer(r, text); } catch (e) {
      if (!e.gone) throw e;
      if (canChoose() && !tries && (await signIn())) continue;
      const out = refused();
      if (!held || !opens() || (!(await out) && tries)) throw e;
      held();
      await whole();
    }
  }
}
// A read that waits is one, however often the page asks for it meanwhile.
const waiting = new Map();
function reading(path, init) {
  const key = `${path} ${init.body ?? ''}`;
  if (waiting.has(key)) return waiting.get(key);
  const p = call(path, init, () => waiting.set(key, p)).finally(() => { if (waiting.get(key) === p) waiting.delete(key); });
  return p;
}

// What changes something, by what it says: asked for again while it is on its way, by a second press or by its key, it
// is that one, and goes once.
const going = new Map();
function once(key, ask, how) {
  if (!going.has(key)) going.set(key, sends(ask().finally(() => going.delete(key)), how));
  return going.get(key);
}
// Pictures come into the places they have, and nothing waits for them. What plays is made when it is asked for.
const STILLS = '/api/board/stills';
const MADE = /^\/api\/board\/(preview|film-cut\/movie)/;

export function createApi() {
  // The reads that are sent as a POST (pictures and previews asked for) are under /api/board.
  const ask = (path, body = {}) => (path.startsWith('/api/board/') ? reading : call)(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const post = (path, body = {}, how = {}) => (path.startsWith('/api/owner/') || path === '/api/session/logout' ? once(`${path} ${JSON.stringify(body)}`, () => ask(path, body), how) : path === STILLS ? ask(path, body) : reads(ask(path, body), { made: MADE.test(path) }));
  return {
    status: () => call('/api/session/status', { credentials: 'same-origin', signal: AbortSignal.timeout(ANSWER_MS) }),
    // This Mac asks him whether this browser may come in: what stands on the window, then his answer, for
    // which is asked again as long as the window is open (sign-in-ask.mjs).
    askMac: () => ask('/api/session/ask'),
    waitMac: (id) => ask('/api/session/ask/wait', { ask: id }),
    async open(code) {
      await ask('/api/session', { code });
    },
    async signInPasskey() {
      const begin = await ask('/api/session/passkey/begin');
      const cred = await getPasskeyAssertion(begin.publicKey, 'Sign-in cancelled: the passkey was not given.');
      return ask('/api/session/passkey/finish', { assertion: cred.toJSON() });
    },
    read: (path) => reads(reading(path, { credentials: 'same-origin' }).then((x) => { opened(); return x; })),
    post,
    // One act of his, or several that are one: begun, signed where a passkey is asked for, and finished. shown: the page
    // shows it as done already, and puts it back when cut0 does not take it (answered.js).
    act(ops, { shown = false } = {}) {
      let signs = null;
      return once(JSON.stringify(ops), async () => {
        const begin = await ask('/api/owner/begin', { ops });
        const body = { challenge: begin.challenge, events: begin.events };
        if (begin.publicKey) {
          signs = 'Waiting for your passkey.';
          const cred = await getPasskeyAssertion(begin.publicKey, 'Nothing was changed: the passkey was not given.').finally(() => { signs = null; });
          body.assertion = cred.toJSON();
        }
        return ask('/api/owner/finish', body);
      }, { shown, waits: () => signs });
    },
    // The live stream: each message parsed, then given to onMessage. It reconnects after the
    // server's retry with the last id read, or once cut0 answers again where it does not; a busy
    // server (429) is tried again after 10 s; a session that is gone (401) is said (`gone`), and the
    // stream goes on once there is one again. Returns a function that stops it.
    // `after` is where the page's first read stood (the state read's `stream`): what came since is sent too.
    stream(onMessage, { after = '' } = {}) {
      let stopped = false;
      let ctrl = null;
      let last = after;
      (async () => {
        while (!stopped) {
          let wait = 2000;
          let off = null;
          try {
            const mine = ctrl = new AbortController();
            off = streaming(() => mine.abort());
            const r = await fetch('/api/owner/stream', { credentials: 'same-origin', headers: last ? { 'last-event-id': last } : {}, signal: ctrl.signal });
            if (r.status === 401) { onMessage({ event: 'gone', data: {} }); await refused(); } else if (r.status === 429) wait = 10000;
            else if (r.ok && r.body) {
              opened();
              heard();
              const p = sseParser((m) => {
                last = m.id || last;
                let data = null;
                try { data = JSON.parse(m.data); } catch { /* not JSON */ }
                told({ event: m.event, data });
                onMessage({ event: m.event, data });
              });
              const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
              for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                heard();
                p.push(value);
              }
              wait = p.retry() ?? wait;
            }
            if (r.ok || r.status === 503) lost();
          } catch { if (stopped) return; lost(); }
          off?.();
          await new Promise((res) => setTimeout(res, wait));
          await whole();
        }
      })();
      return () => { stopped = true; ctrl?.abort(); };
    },
  };
}
