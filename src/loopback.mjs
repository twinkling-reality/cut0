// The two addresses a Mac has for itself, and one port on both. The board is at http://localhost, and that
// name leads to either of them: a browser tries ::1 first. Whoever held one of the two alone would be shown
// what is meant for the other, so cut0 holds both or does not run. Only where there is no ::1 at all, which
// nobody else can hold then either, is it on the first alone.
import http from 'node:http';

export const LOOPBACK = Object.freeze(['127.0.0.1', '::1']);
// What the system says of an address it does not have: of taking it, and of going there.
const NONE = new Set(['EADDRNOTAVAIL', 'EAFNOSUPPORT', 'ENETUNREACH', 'EHOSTUNREACH']);
export const isNotHere = (e) => NONE.has(e?.code);

const listenOn = (server, port, host) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, host, () => { server.off('error', reject); resolve(server); });
});
const close = (server) => new Promise((resolve) => { server.close(resolve); });

// Any free port (0) is one that is free on both: how often another is tried.
const TRIES = 20;
// servers: where each goes as soon as it listens, so that whoever calls closes them when this throws.
export async function listenOnBoth(servers, port, { make = () => http.createServer(), listen = listenOn } = {}) {
  for (let n = 1; ; n++) {
    const first = await listen(make(), port, LOOPBACK[0]);
    servers.push(first);
    try { servers.push(await listen(make(), first.address().port, LOOPBACK[1])); } catch (e) {
      if (isNotHere(e)) return;
      if (port !== 0 || e?.code !== 'EADDRINUSE' || n === TRIES) throw e;
      servers.splice(servers.indexOf(first), 1);
      await close(first);
      continue;
    }
    return;
  }
}
