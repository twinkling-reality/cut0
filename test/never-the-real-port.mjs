// Loaded into a command under test (NODE_OPTIONS=--import): the usual port is where a person's own
// cut0 answers, so a connection to it ends before it is made, as if nothing ran there.
import net from 'node:net';

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (Number(o?.port ?? o) === 4756) {
    process.nextTick(() => this.destroy(Object.assign(new Error('a test went to port 4756'), { code: 'ECONNREFUSED' })));
    return this;
  }
  return connect.apply(this, args);
};
