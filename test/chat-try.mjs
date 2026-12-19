// A cut0 of its own with the made-up film in it (chat-made.mjs), to try what a chat shows in a real
// Claude app: its own port, data, keys and footage, all in one folder, and the stand-in agent, so
// nothing of yours is read and no run is started. It stays up until Ctrl+C; started again with the
// same folder it is the same cut0, and a chat connected to it stays connected.
//
//   node test/chat-try.mjs [--port 4950] [--dir <folder>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT, startTestDaemon, ownerPost, mint } from './helpers.mjs';
import { fillFilm, PROJECT, TITLE } from './chat-made.mjs';
import { claudeAdd, CLAUDE_REMOVE } from '../src/connect.mjs';

const { values: a } = parseArgs({ options: { port: { type: 'string', default: '4950' }, dir: { type: 'string', default: path.join(os.tmpdir(), 'cut0-chat-try') } } });
const dir = path.resolve(a.dir);
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const dataDir = path.join(dir, 'data');
const kept = path.join(dir, 'try.json');

let d;
try { d = await startTestDaemon('chat-try', { dataDir, port: Number(a.port) }); } catch (e) {
  console.error(e.code === 'EADDRINUSE' ? `Port ${a.port} is in use. Give another: node test/chat-try.mjs --port 4951` : e.message);
  process.exit(1);
}
if (!fs.existsSync(kept)) {
  console.log('Drawing the film and reading it in: up to a minute.');
  await fillFilm(d, { dir: path.join(dir, 'footage') });
  await ownerPost(d, 'setting', { project: PROJECT, name: 'chat.pictures', value: true });
  fs.writeFileSync(kept, JSON.stringify({ url: `${d.api}/mcp`, token: await mint(d, 'lane-try') }), { mode: 0o600 });
}
const { url, token } = JSON.parse(fs.readFileSync(kept, 'utf8'));
if (url !== `${d.api}/mcp`) { console.error(`This folder was made for ${url}. Start it with that port, or give another --dir.`); await d.stop(); process.exit(1); }
const q = (s) => (/^[\w./-]+$/.test(s) ? s : `'${s}'`);
console.log(`
"${TITLE}" is up, film id ${PROJECT}. Stop it with Ctrl+C.

1. Sign your browser in to it. In another terminal:
   node ${q(path.join(ROOT, 'bin', 'cut0.mjs'))} board-link --data ${q(dataDir)} --keys ${q(`${dataDir}-keys`)}

2. Connect a Claude Code chat. In an empty folder:
   ${claudeAdd(d.api, token)}

3. Or the Claude desktop app, under "mcpServers" in its configuration file:
   ${JSON.stringify({ 'cut0-try': { command: process.execPath, args: [path.join(ROOT, 'test', 'chat-stdio.mjs'), kept] } })}

To take it out again: ${CLAUDE_REMOVE} (in that folder), the entry out of the desktop
app's file, then Ctrl+C here and: rm -r ${q(dir)}
`);
const stop = async () => { await d.stop(); process.exit(0); };
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
