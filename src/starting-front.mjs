// A second small process that answers on cut0's port for as long as the first one reads a long log: one
// process does one thing at a time, and while it reads it could say nothing. It is handed the port
// already open, says what starting-page.mjs says, and hands it back, open, when the first one is there
// again, so nobody meets a closed one in between. It ends then, or with cut0: when the line to it is
// closed, or, should that ever not be told, when its parent (named in its one argument) is another one.
import http from 'node:http';
import { startingAnswer } from './starting-page.mjs';

let at = null;
let count = null;
let over = false;
const doors = [];
const open = new Set();
const shut = () => { for (const d of doors.splice(0)) d.close(); };
const end = () => { if (!open.size) process.exit(0); };
process.on('message', (m, door) => {
  if (m.page) {
    const web = http.createServer(startingAnswer({ at: () => at, count: () => count, ...m.page }));
    doors.push(door);
    door.on('connection', (sock) => { open.add(sock); sock.on('close', () => { open.delete(sock); if (over) end(); }); web.emit('connection', sock); });
    process.send('open');
  } else if (m.back) {
    let n = 0;
    doors.forEach((d, i) => process.send({ back: i }, d, () => { if (++n === doors.length) shut(); }));
  } else ({ at, count } = m);
});
// A browser may keep a connection open that it never asks on: that one is not waited for.
process.on('disconnect', () => { over = true; shut(); setTimeout(() => process.exit(0), 250); end(); });
setInterval(() => { if (process.ppid !== Number(process.argv[2])) process.exit(0); }, 500).unref();
process.send('awake');
