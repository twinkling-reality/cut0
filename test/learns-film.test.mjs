// The measure of what cut0 could have told beforehand (scripts/learns-film.mjs) runs on a private film for somebody who sees only
// what it prints: nothing of the film is in that, whatever goes wrong, and the copy it was given stays as it was. And it counts right.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, tmpDir } from './helpers.mjs';
import { readTimeline } from './learns-people.mjs';
import { clipId, listFilm } from './list-film.mjs';
import { CLIPS, cutOf, faceAt, looked } from './faces-longer.mjs';
import { replay } from '../scripts/learns-eval/replay.mjs';

// Each thing a film has a word for has a marked one.
const SECRET = /qz[a-z]*q|77077/i;
const dir = tmpDir('learns-film'); const tmp = path.join(dir, 'tmp'); fs.mkdirSync(tmp);
const film = path.join(dir, 'qzfolderq'); const later = [];
const f = listFilm({ after: (x) => later.push(x) }, { root: path.join(film, 'work'), project: 'qzfilmq', title: 'Qztitleq', clips: CLIPS });
looked(f.store, 'qzfilmq');
const PARTS = { Lake: 'Qzlakeq', Car: 'Qzcarq', Evening: 'Qzeveningq' };
const cut = (k) => Object.fromEntries(Object.entries(cutOf(k)).map(([name, x]) => [PARTS[name], { ...x, sounds: [['qzsongq-77077.wav', 0, 0, 7, { level_db: -10 - k * 3 }]] }]));
const SAYS = [[1, 0, 'too short, qzoneq'], [1, 1, 'qztwoq, hold this a bit longer'], [2, 2, 'longer please, qzthreeq'], [3, 1, 'longer please, qzfourq'], [4, 0, 'stay on this longer, qzfiveq'], [4, 2, 'qzsixq is too long']];
for (let k = 1; k <= 4; k++) {
  f.send(`qzcut${k}q`, cut(k), null, { told: 'qztoldq 77077' });
  for (const [of, p, text] of SAYS) if (of === k) f.relay({ text, verdict: 'note', t: faceAt(p), version: `qzcut${k}q`, said_at: `2026-01-0${k}T01:0${p}:00.000Z`, context: 'qzcontextq', class: k === 3 ? 'P' : 'D' });
}
f.relay({ text: 'keep the qzruleq music quiet', verdict: 'rule' });
// And one shot of the last cut they took out themselves, in Final Cut.
const shots = Object.values(cut(4)).flatMap((x) => x.shots.map(([c, a, b]) => [clipId(c), a, b]));
for (const l of [shots, shots.slice(0, -1)]) readTimeline(f, 'qzprojectq', l, '2026-01-04T03:00:00.000Z', { text: 'qzprojectq' });
for (const x of later) x();
const data = path.dirname(path.join(film, 'work'));

const files = (root) => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => path.join(d.parentPath, d.name)).sort();
const stamp = () => files(film).map((x) => `${x} ${fs.statSync(x).mtimeMs} ${crypto.createHash('sha256').update(fs.readFileSync(x)).digest('hex')}`).join('\n');
let codes = 0;
// cut0 as it stands, with one of its files another.
function codeWith(name, text) {
  const root = path.join(dir, `code${++codes}`); fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  for (const x of fs.readdirSync(path.join(ROOT, 'src'))) if (x !== name) fs.symlinkSync(path.join(ROOT, 'src', x), path.join(root, 'src', x));
  fs.writeFileSync(path.join(root, 'src', name), text);
  return root;
}
function run(...args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/learns-film.mjs'), '--data', data, ...args], { encoding: 'utf8', env: { ...process.env, CUT0_FITS_TMP: tmp } });
  const all = `${r.stdout}\n${r.stderr}`;
  assert.doesNotMatch(all, SECRET, 'a word of the film was printed'); assert.doesNotMatch(all, /a[0-9a-f]{16}|\b[tdb]\d+\b/, 'a clip, a note or a version was named'); assert.ok(!all.includes(dir), 'a folder was named');
  assert.deepEqual(fs.readdirSync(tmp), [], 'something of the film was left behind');
  return { ...r, all };
}

test('numbers come out, no word of the film does, and what was given stays as it was', () => {
  const before = stamp(); const r = run();
  assert.equal(r.status, 0, r.all); assert.equal(stamp(), before);
  assert.match(r.stdout, /^cuts sent: 4\nof them with lists that could be read: 4\nshots in the newest: 12\nsaid in words, with a way to it: 6\n/);
  assert.match(r.stdout, /changed by their own hand: 1\nof those, in Final Cut Pro: 1\n/);
  // From the second cut on they said four things. Two cuts of notes were there before the last two of the longer looks and the one against them.
  assert.match(r.stdout, /longer, louder and such, as they said it; told from what they said and did:\n {2}4 from the second cut on; could have been told beforehand 2 \(50%\); told and it was the opposite 1; not known 1\n/);
  assert.match(r.stdout, /long more, of here, holds for face: 5 times, 1 against/);
  assert.match(r.stdout, /told to an agent as it starts: [1-9]\d* lines, \d+ letters/);
  assert.match(r.stdout, /nothing was written to it/);
});

test('whatever goes wrong, only a code and a place in cut0 is said of it', () => {
  const loud = "const secret = ['qz', 'loudq 77077'].join(''); console.log(secret); console.error(secret); process.stdout.write(secret);\n";
  const seen = fs.readFileSync(path.join(ROOT, 'src/learned-ways.mjs'), 'utf8');
  const thrown = run('--code', codeWith('learned-ways.mjs', `${loud}${seen.replace('export function waysOf(', 'export function waysOf() { const e = new Error(secret); e.code = secret; e.name = secret; throw e; }\nfunction was(')}`));
  assert.equal(thrown.status, 1); assert.match(thrown.stdout, /^Stopped: FAULT at replay \(src\/learned-ways\.mjs:\d+/m);
  const names = run('--code', codeWith('learned-ways.mjs', `${loud}${seen.replace('export function waysOf(', "export function waysOf() { return [{ key: secret, group: secret, axis: secret, dir: 1, of: secret, name: secret, sign: { key: secret, is: true }, sure: 9, seen: secret, against: 1, on: [{ id: secret, part: secret, cut: secret, text: secret }], not: [], from: null, last: secret }]; }\nfunction was(")}`));
  assert.match(names.stdout, /\? more, of other, holds for other: 0 times/);
  assert.match(run('--code', codeWith('learned-ways.mjs', `${loud}process.exit(3);`)).stdout, /^Stopped: ENDED at start\./m);
  assert.match(run('--project', 'qznofilmq').stdout, /cuts sent: 0|^Stopped: /m);
  assert.match(run('--code', path.join(dir, 'qznowhereq')).stdout, /^Stopped: NO_CODE/m);
  assert.match(spawnSync(process.execPath, [path.join(ROOT, 'scripts/learns-film.mjs'), '--data', path.join(dir, 'qznodataq')], { encoding: 'utf8' }).stdout, /^Stopped: NO_DATA\. There is no cut0\.db in the data folder that was given\.\n$/);
});

test('it counts what was known before the cut, and nothing that came after it', () => {
  const cuts = [1, 2, 3, 4].map((d) => ({ name: `v${d}`, time: `2026-01-0${d}T00:00:00.000Z`, long: 10, shots: [] }));
  const said = (cutNo, dir, i) => ({ id: `n${cutNo}${i}`, event: cutNo * 10 + i, how: 'said', by: 'person', time: `2026-01-0${cutNo}T01:0${i}:00.000Z`, cut: `v${cutNo}`, nth: cutNo - 1, key: `song ${cutNo}${i}`, axis: 'loud', dir, of: 'song', signs: {}, words: new Set(), then: null });
  const list = [said(1, -1, 0), said(1, -1, 1), said(2, -1, 0), said(3, -1, 0), said(3, 1, 1), said(4, -1, 0)];
  const { steps: _s, ...n } = replay({ list, cuts }, { least: 1.7 });
  // Three times in two cuts: known from the third cut on, and there once the opposite.
  assert.deepEqual([n.said, n.told, n.wrong, n.plain_told, n.plain_wrong], [4, 1, 1, 2, 2]);
});
