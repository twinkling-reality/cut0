// The lead's key goes to the cut0 it belongs to and to nothing else.
//
// Any program can listen on a port of this Mac and say it is cut0. So before the command line sends
// the key in lead.token, it asks what answers to show that it knows that key already, and sends
// nothing of it: GET QUESTION with a random number. cut0 answers with an HMAC-SHA256 over the number
// and both ends of the connection it was asked on, keyed with the key itself, which it reads from
// lead.token when it starts. Its log keeps only the key's SHA-256, and that answers nothing here: a
// copy of the log, or a text that was kept as its hash, does not bring the key out. A program that
// passes the question on to the real cut0, at any address or port and at any time, asks it on another
// connection, so the answer is not one for its own: no two connections open at once have the same two
// ends. The key then goes out on that same connection, so nothing that takes the port in between gets
// it.
//
// The key of a connected chat, which cut0 keeps for that chat's own commands while its hooks are on
// (agent-loop/connection.mjs), goes out in the same way: the question names the chat (&lane=), and the
// answer is keyed with that key itself, from the file cut0 keeps it in. A chat cut0 keeps no key for gets
// an answer too, keyed with one nobody has.
import crypto from 'node:crypto';
import http from 'node:http';
import { sameText } from './own-keys.mjs';
import { startingLine } from './start-progress.mjs';

export const QUESTION = '/api/proof';
const NUMBER = /^[A-Za-z0-9_-]{43}$/;
const LOOPBACK = { '127.0.0.1': ['127.0.0.1'], '[::1]': ['::1'], localhost: ['127.0.0.1', '::1'] };
const ANSWER_MAX = 4096;
const ANSWER_MS = 15000;

// cut0's answer to the question: the proof for the connection it came in on, or null when the number
// is not one the command line sends.
// ends: the two ends of that connection as cut0 sees them, which is its socket.
export const proofFor = (leadToken, number, ends) => signed(leadToken, 'lead', number, ends);
const NOBODY = crypto.randomBytes(32);
// The same for a chat: key is the one cut0 keeps for it, or null when it keeps none.
export const proofForLane = (key, lane, number, ends) => signed(key ?? NOBODY, `lane ${lane}`, number, ends);
function signed(key, who, number, { localAddress, localPort, remoteAddress, remotePort }) {
  if (!NUMBER.test(number ?? '')) return null;
  return crypto.createHmac('sha256', key).update(`cut0 ${who}\n${number}\n${localAddress}\n${localPort}\n${remoteAddress}\n${remotePort}`).digest('base64url');
}

const fault = (code) => Object.assign(new Error(code), { code });
// One request on the agent's connection: { status, headers, text, socket }. on is the connection it
// has to go out on, when there is one: its headers are made only once that is known.
const one = (agent, { hostname, port }, { method = 'GET', path, headers = {}, body, on = null, most = Infinity, waitMs = 0 }) => new Promise((resolve, reject) => {
  let timer = null;
  const end = (e) => { clearTimeout(timer); req.destroy(); reject(e); };
  const req = http.request({ agent, host: hostname.replace(/^\[|\]$/g, ''), port, method, path }, (res) => {
    const socket = req.socket;
    const chunks = [];
    let size = 0;
    res.on('data', (c) => { size += c.length; if (size > most) end(fault('TOO_LONG')); else chunks.push(c); });
    res.on('end', () => { clearTimeout(timer); resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8'), socket }); });
    res.on('error', end);
  });
  if (waitMs) timer = setTimeout(() => end(fault('NO_ANSWER')), waitMs);
  req.on('error', end);
  if (!on) { req.end(); return; }
  req.on('socket', (s) => {
    if (s !== on) { end(fault('MOVED')); return; }
    for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
    req.end(body);
  });
});
const parsed = (text) => { try { return JSON.parse(text); } catch { return null; } };

// One request to cut0 with the lead's key, once what answers has shown that it knows it: { status,
// out }, or { why } when it was not sent, or when its answer was cut off (none):
//   elsewhere  the address is not this Mac's own
//   none       nothing answers (cause is the error's code)
//   older      a cut0 that does not know the question, or a program that answers like one
//   other      another program
//   unknown    a cut0 that does not know this key
//
// lane: the chat whose key it is, when it is not the lead's. waitMs: how long each of its two requests
// may take. headers: more of them to send, and then those of the answer come back too. none has sent when
// the request was out before its answer was lost: what it asked for may have been done.
export async function askAsLead(api, key, { method = 'GET', route, body, lane = null, waitMs = 0, headers = null } = {}) {
  const url = URL.parse(String(api));
  if (url?.protocol !== 'http:' || !Object.hasOwn(LOOPBACK, url.hostname) || url.username || url.password) return { why: 'elsewhere' };
  const at = { hostname: url.hostname, port: Number(url.port || 80) };
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  try {
    const number = crypto.randomBytes(32).toString('base64url');
    let asked;
    try { asked = await one(agent, at, { path: `${QUESTION}?n=${number}${lane ? `&lane=${encodeURIComponent(lane)}` : ''}`, most: ANSWER_MAX, waitMs: waitMs || ANSWER_MS }); } catch (e) {
      return e.code === 'TOO_LONG' ? { why: 'other' } : { why: 'none', cause: e.code === 'NO_ANSWER' ? 'it did not answer in time' : e.code ?? e.message };
    }
    if (asked.status === 401 && /realm="cut0"/.test(asked.headers['www-authenticate'] ?? '')) return { why: 'older' };
    // It can prove nothing yet: the key waits too. Only a line cut0 itself could have said is passed on.
    const starting = asked.status === 503 ? startingLine(parsed(asked.text)?.line) : null;
    if (starting) return { why: 'starting', line: starting };
    const proof = asked.status === 200 ? parsed(asked.text)?.proof : null;
    if (typeof proof !== 'string') return { why: 'other' };
    const mine = asked.socket;
    const ends = { localAddress: mine.remoteAddress, localPort: mine.remotePort, remoteAddress: mine.localAddress, remotePort: mine.localPort };
    if (!LOOPBACK[url.hostname].includes(ends.localAddress) || ends.localPort !== at.port || !sameText(proof, lane ? proofForLane(key, lane, number, ends) : proofFor(key, number, ends))) return { why: 'unknown' };
    const r = await one(agent, at, {
      method, path: route, on: asked.socket, waitMs, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...headers, 'content-type': 'application/json', authorization: `Bearer ${key}` },
    }).catch((e) => (e.code === 'MOVED' ? { why: 'other' } : { why: 'none', sent: true, cause: e.code ?? e.message }));
    return r.why ? r : { status: r.status, out: parsed(r.text) ?? {}, ...(headers ? { headers: r.headers } : {}) };
  } finally { agent.destroy(); }
}
