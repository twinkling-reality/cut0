// cut0:// addresses: what an agent is given where the Mac app is, what the app takes of them (mac/App.swift, its own
// code run by itself), and what the page makes of what the app hands over.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpDir } from './helpers.mjs';
import { APP, cutLine, fileAt, filmAt, linkTo, permissionsAt, placeAt, postAt, withPlaces } from '../src/links.mjs';
import { appHere } from '../src/app-here.mjs';
import { appLink, placeIn, placeOf, searchOf } from '../src/board/at-place.js';
import { askFor } from '../src/claude-code/hooks.mjs';

const WEB = 'http://localhost:4756';
const SWIFT = fs.readFileSync(new URL('../mac/App.swift', import.meta.url), 'utf8');
const PLACES = [
  ['island-trip', 'settings', 'permissions'], ['island-trip', 'settings', 'chat:claude'], ['winter'], ['a.b_c-1', 'watch'],
  ['island-trip', 'footage', 'Slow push in (2x) & hold'], ['island-trip', 'shown', 'show-0123456789abcdef'], ['island-trip', 'footage', 'Zoë'],
];
const NONE = [
  'cut0://see/..%2F..%2Fapi', 'cut0://else/s1', 'cut0://see/b1%0A', 'cut0://at', 'cut0://at/', 'cut0://at/New', 'cut0://at/..', 'cut0://at/x/api/owner',
  'cut0://at/x/settings/permissions/on', 'cut0://at/x/settings/permissions?set=on', 'cut0://at/x/settings/permissions#a', 'cut0://at/x/settings/%27);alert(1)//',
  "cut0://at/x/settings/a'b", 'cut0://at/x/settings/a%0Ab', 'cut0://at/x/settings/%2e%2e', 'cut0://at/x/settings/a%5Cb', 'https://at/x', 'cut0://a@at/x', 'cut0://p/b1', 'cut0://open',
];

test('an agent is given an address of the app where it is there, and one of the browser elsewhere', () => {
  assert.equal(permissionsAt(APP, 'island-trip'), 'cut0://at/island-trip/settings/permissions');
  assert.equal(permissionsAt(WEB, 'island-trip'), `${WEB}/?project=island-trip&view=settings&at=permissions`);
  assert.deepEqual([linkTo(APP, ['b3', 'b4']), postAt(APP, 'p9'), fileAt(APP, 'x4'), filmAt(APP, 'winter')], ['cut0://see/b3-b4', 'cut0://p/p9', 'cut0://x/x4', 'cut0://at/winter']);
  assert.deepEqual([linkTo(WEB, ['b3']), postAt(WEB, 'p9'), fileAt(WEB, 'x4')], [`${WEB}/#/see/b3`, `${WEB}/#/p/p9`, `${WEB}/#/x/x4`]);
  assert.equal(cutLine(APP, 'island-trip', 'Cut 12'), 'Cut 12 is ready to watch in the cut0 app: cut0://at/island-trip');
});

test('a place in Settings that cut0 names in words has its address before it', () => {
  const line = 'Turn it on in cut0: Settings, Permissions, "Spoken Words".';
  assert.equal(withPlaces(line, APP, 'island-trip'), 'Turn it on in cut0: cut0://at/island-trip/settings/permissions, or Settings, Permissions, "Spoken Words".');
  assert.equal(withPlaces(line, WEB, 'island-trip'), line);
  assert.equal(withPlaces(line, APP, null), line);
  const json = JSON.stringify({ content: [{ text: JSON.stringify({ where: 'Settings, Permissions, "Play footage in chats"', fix: 'Change it in Settings, This Mac.' }) }] });
  const out = JSON.parse(JSON.parse(withPlaces(json, APP, 'winter')).content[0].text);
  assert.deepEqual(out, { where: 'cut0://at/winter/settings/permissions, or Settings, Permissions, "Play footage in chats"', fix: 'Change it in cut0://at/winter/settings/this-mac, or Settings, This Mac.' });
});

test('the app is there only for a cut0 of the person\'s own, on the port the app shows', () => {
  const folder = tmpDir('app-here-');
  fs.mkdirSync(path.join(folder, 'cut0.app'));
  const own = { platform: 'darwin', env: {}, folders: [folder], dataDir: '/Users/somebody/cut0-data', app: null };
  assert.equal(appHere({ ...own, port: 4756 }), true);
  assert.equal(appHere({ ...own, port: 4900 }), false);
  assert.equal(appHere({ ...own, port: 4756, folders: ['/nowhere'] }), false);
  assert.equal(appHere({ ...own, port: 4756, env: { NODE_TEST_CONTEXT: 'child' } }), false);
  assert.equal(appHere({ ...own, port: 4756, dataDir: folder }), false);
  assert.equal(appHere({ ...own, port: 4900, app: '/Applications/cut0.app' }), true);
});

test('what the page takes of the app, and gives it back', () => {
  for (const [project, view = null, at = null] of PLACES) {
    const link = placeAt(APP, project, view, at);
    assert.deepEqual(placeIn(link.replace('cut0://', '#/')), { project, view, at });
    assert.deepEqual(placeOf(searchOf({ project, view, at })), { project, view, at });
    assert.equal(appLink({ search: searchOf({ project, view, at }), hash: '' }), link);
  }
  // A page there is none of is not opened by the page itself (app.js VIEWS).
  for (const x of NONE.filter((y) => !y.includes('/api/'))) assert.equal(placeIn(x.replace('cut0://', '#/')), null, x);
  assert.equal(appLink({ search: '', hash: '#/see/b3-b4' }), 'cut0://see/b3-b4');
  assert.equal(appLink({ search: '', hash: '#/x/x4' }), 'cut0://x/x4');
  assert.equal(appLink({ search: '', hash: '#code=abc' }), 'cut0://open');
});

test('the end of a turn knows an address of the app it gave', () => {
  const said = (text) => askFor({ hook_event_name: 'Stop', session_id: 's', last_assistant_message: text })?.args?.said;
  assert.equal(said('Look: cut0://see/b3-b4'), 'b3-b4');
  assert.equal(said('Cut 12 is ready to watch in the cut0 app: cut0://at/island-trip'), 'film');
});

test('the app takes these and nothing else', { skip: process.platform !== 'darwin' || spawnSync('xcrun', ['-f', 'swiftc']).status !== 0 }, () => {
  const code = /^enum Link \{[\s\S]*?^\}$/m.exec(SWIFT)[0];
  const dir = tmpDir('app-links-');
  const file = path.join(dir, 'main.swift');
  fs.writeFileSync(file, `import Foundation\n${code}\nfor a in CommandLine.arguments.dropFirst() { print(URL(string: a).flatMap(Link.place) ?? "-") }\n`);
  const made = spawnSync('xcrun', ['swiftc', '-o', path.join(dir, 'link'), file], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  const ids = ['cut0://see/b12-b13', 'cut0://p/p9', 'cut0://x/x4'];
  const links = PLACES.map((p) => placeAt(APP, ...p));
  const out = spawnSync(path.join(dir, 'link'), [...ids, ...links, ...NONE], { encoding: 'utf8' }).stdout.trim().split('\n');
  assert.deepEqual(out.slice(0, 3), ['see/b12-b13', 'p/p9', 'x/x4']);
  PLACES.forEach(([project, view = null, at = null], i) => assert.deepEqual(placeIn(`#/${out[3 + i]}`), { project, view, at }));
  NONE.forEach((x, i) => assert.equal(out[3 + PLACES.length + i], '-', x));
  // Every page an address can open today, and no other.
  const app = fs.readFileSync(new URL('../src/board/app.js', import.meta.url), 'utf8');
  const keys = (from, line) => [...app.slice(app.indexOf(from)).split('\n};')[0].matchAll(line)].map((m) => m[1]);
  const views = [...keys('const VIEWS = {', /^ {2}'?([a-z-]+)'?: \{/gm), 'library', 'breakdown', 'techniques', 'agents', 'film'];
  assert.deepEqual([...code.match(/pages: Set<String> = \[(.*)\]/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort(), views.sort());
});
