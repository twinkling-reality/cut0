// The board's calls to its daemon: the owner session lives in an HttpOnly SameSite=Strict cookie
// (never readable by page script), surviving reloads, extra tabs, and daemon restarts. First-page
// /api/owner/begin and /finish as before.
import { sseParser } from './model.js';

export class Refused extends Error {
  constructor(line, status = 0, error = null, problems = []) {
    super(line);
    this.name = 'Refused';
    this.line = line;
    this.status = status;
    this.error = error;
    this.problems = Array.isArray(problems) ? problems : [];
  }
  // Only this answer means the owner's session is gone; any other refusal (a 401 included, as for a
  // challenge that expired or a passkey that did not verify) leaves the board as it is.
  get gone() { return this.status === 401 && this.error === 'no owner session'; }
}

async function answer(r) {
  let body = null;
  try { body = await r.json(); } catch { /* no body */ }
  if (!r.ok) throw new Refused(body?.line ?? body?.fix ?? body?.error ?? `cut0 answered ${r.status}.`, r.status, typeof body?.error === 'string' ? body.error : null, body?.problems);
  return body;
}

export function createApi() {
  const post = (path, body = {}) => fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).then(answer);
  return {
    status: () => fetch('/api/session/status', { credentials: 'same-origin' }).then(answer),
    async open(code) {
      await post('/api/session', { code });
    },
    async signInPasskey() {
      const begin = await post('/api/session/passkey/begin', {});
      const cred = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(begin.publicKey) }).catch(() => null);
      if (!cred) throw new Refused('Sign-in cancelled: the passkey was not given.');
      return post('/api/session/passkey/finish', { assertion: cred.toJSON() });
    },
    async enrolPasskey(label = 'This Mac') {
      const begin = await post('/api/owner/passkey/begin', { label });
      const cred = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(begin.publicKey) }).catch(() => null);
      if (!cred) throw new Refused('Passkey setup cancelled: the passkey was not created.');
      return post('/api/owner/passkey/finish', { challenge: begin.challenge, attestation: cred.toJSON() });
    },
    read: (path) => fetch(path, { credentials: 'same-origin' }).then(answer),
    post,
    async act(ops) {
      const begin = await post('/api/owner/begin', { ops });
      const body = { challenge: begin.challenge, events: begin.events };
      if (begin.publicKey) {
        const cred = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(begin.publicKey) }).catch(() => null);
        if (!cred) throw new Refused('Nothing was changed: the passkey was not given.');
        body.assertion = cred.toJSON();
      }
      return post('/api/owner/finish', body);
    },
    // The live stream: each message parsed, then given to onMessage. It reconnects after the
    stream(onMessage) {
      let stopped = false;
      let ctrl = null;
      let last = '';
      (async () => {
        while (!stopped) {
          let wait = 2000;
          try {
            ctrl = new AbortController();
            const r = await fetch('/api/owner/stream', { credentials: 'same-origin', headers: last ? { 'last-event-id': last } : {}, signal: ctrl.signal });
            if (r.status === 401) { onMessage({ event: 'gone', data: {} }); return; }
            if (r.status === 429) wait = 10000;
            else if (r.ok && r.body) {
              const p = sseParser((m) => {
                last = m.id || last;
                let data = null;
                try { data = JSON.parse(m.data); } catch { /* not JSON */ }
                onMessage({ event: m.event, data });
              });
              const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
              for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                p.push(value);
              }
              wait = p.retry() ?? wait;
            }
          } catch { if (stopped) return; }
          await new Promise((res) => setTimeout(res, wait));
        }
      })();
      return () => { stopped = true; ctrl?.abort(); };
    },
  };
}
