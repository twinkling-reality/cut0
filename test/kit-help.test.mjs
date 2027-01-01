// What an agent can read of `cut0 kit` before it runs it: every command says what its options are, all of them, and every
// limit that a command holds it to stands where it reads about that.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { COMMANDS, optionsOf } from '../src/cli-options.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { MOST_HOW, MOST_LETTERS, SET_UPS_ARE, setUpsGiven } from '../src/set-ups.mjs';

const at = tempDir('cut0-kit-help-');
const kit = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', ...args], { encoding: 'utf8', cwd: at, env: { PATH: process.env.PATH, HOME: at, TMPDIR: process.env.TMPDIR } });

test('every command of the kit answers --help and -h with each of its options, and does nothing', () => {
  const all = kit('--help');
  assert.equal(all.status, 0, all.stderr);
  // One that is said here and that the command line does not know would take any option without a word.
  assert.deepEqual([...all.stdout.matchAll(/^  ([a-z][a-z-]*) /gm)].map((m) => m[1]).sort(), Object.keys(COMMANDS.kit.sub).sort());
  for (const [name, takes] of Object.entries(COMMANDS.kit.sub)) {
    assert.match(all.stdout, new RegExp(`^  ${name} `, 'm'));
    const long = kit(name, '--help');
    assert.equal(long.status, 0, `${name}: ${long.stderr}`);
    assert.match(long.stdout, new RegExp(`^usage: cut0 kit ${name} `));
    for (const o of optionsOf(takes)) assert.match(long.stdout, new RegExp(`--${o}\\b`), `kit ${name} --${o}`);
    // No more than it takes, either.
    for (const [, o] of long.stdout.matchAll(/^ {2,}.*?--([a-z-]+)/gm)) assert.ok(optionsOf(takes).includes(o) || o === 'help', `kit ${name} has no --${o}`);
    for (const args of [[name, '-h'], ['--help', name], ['help', name]]) assert.deepEqual([kit(...args).status, kit(...args).stdout], [0, long.stdout], args.join(' '));
  }
  assert.deepEqual(fs.readdirSync(at), [], 'nothing was made');
  // A word that is a name is still one.
  assert.match(kit('send', '--nam', 'x').stderr, /Did you mean --name\?/);
});

test('what goes into each column of a list is said when the lists are made, and again when it is asked', () => {
  const said = kit('columns').stdout.trim();
  // Each column that a list has, and no other.
  const named = [...said.matchAll(/^  ([a-z_, ]+): /gm)].flatMap((m) => m[1].split(', '));
  assert.deepEqual([...named].sort(), [...EDIT_TABLE_COLUMNS].sort());
  for (const how of [/keys: .*frame:dB;frame:dB/, /src_in, src_out: .*in seconds/, /rec_in, rec_out: .*in frames/, /pos_x, pos_y: .*to the right and up.*dots/, /scale: .*percent/, /speed: .*50 half as fast/, /crop_l, .*percent of the clip/]) assert.match(said, how);
  assert.doesNotMatch(said, /[`*|]{2}|\*\*/);
  const film = path.join(at, 'columns');
  assert.ok(kit('init', film).stdout.includes(said));
  assert.doesNotMatch(kit('init', path.join(at, 'columns-json'), '--json').stdout, /frame:dB/);
  // The guide is named where it is, for whoever works in the folder of a film.
  const guide = /finished film: (.+)$/m.exec(kit('--help').stdout)[1];
  assert.ok(path.isAbsolute(guide) && fs.existsSync(guide), guide);
});

test('the limits of a set-up stand in the guide, in the skill, in the form and in the refusal', () => {
  const limit = (n) => new RegExp(`\\b${n} letters\\s+at most`);
  for (const [where, text] of [['the guide', fs.readFileSync(path.join(ROOT, 'docs/how-to/cut-by-cut.md'), 'utf8')], ['the skill', fs.readFileSync(path.join(ROOT, 'skills/cut0/PARTS.md'), 'utf8')], ['the form', SET_UPS_ARE]]) for (const n of [MOST_LETTERS, MOST_HOW]) assert.match(text, limit(n), `${where}: ${n}`);
  const cut = { name: 'one', duration_s: 10, shots: [{ in_s: 0, out_s: 5, kind: 'pic', clip: 'a' }, { in_s: 5, out_s: 10, kind: 'pic', clip: 'b' }] };
  assert.throws(() => setUpsGiven([{ at: '0:01', back: '0:06', text: 'The boat', how: 'x'.repeat(MOST_HOW + 1) }], cut), limit(MOST_HOW));
  assert.equal(setUpsGiven([{ at: '0:01', back: '0:06', text: 'T'.repeat(MOST_LETTERS), how: 'x'.repeat(MOST_HOW) }], cut).length, 1);
});

test('a size, a colour or a codec that is not made is said, with those that are', () => {
  const film = path.join(at, 'film');
  assert.equal(kit('init', film).status, 0);
  for (const [o, v, all] of [['--res', '8k', /720p, 1080p, 4k/], ['--codec', 'hevc', /h264 or prores/], ['--color', 'p3', /sdr or hlg/]]) { const r = kit('export', film, o, v); assert.notEqual(r.status, 0); assert.match(r.stderr, all); }
});

test('asked for the clips while the folder is still being read, it says so, and not that there are none', () => {
  const film = path.join(at, 'being-read'); fs.mkdirSync(film);
  const data = path.join(at, 'its-data'); fs.mkdirSync(data);
  const store = openStore(path.join(data, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'made', title: 'Made up' });
    const clips = () => kit('clips', film, '--project', 'made', '--data', data).stdout.trim();
    assert.match(clips(), /^None of the clips of made lies in /);
    const job = store.enqueueJob({ project: 'made', ref: film, kind: 'scan', data: { folder: film } });
    assert.equal(clips(), 'cut0 is still reading the folder, and has none of its clips yet. Ask again in a few seconds.');
    const file = path.join(fs.realpathSync(film), 'boat.mov'); fs.writeFileSync(file, 'made up');
    store.recordAsset(extractorActor('probe', 'made', 'test'), 'made', { id: 'a0000000000000001', path: file, type: 'video', probe: { duration: 20, width: 320, height: 180, rate: '25' } });
    assert.match(clips(), /^file\tmedia[^\n]*\nboat\.mov\ta0000000000000001\t[^\n]*\ncut0 is still reading the folder, so more may come\. Ask again in a few seconds\.$/);
    store.db.prepare("UPDATE jobs SET status = 'done' WHERE id = ?").run(job.id);
    assert.doesNotMatch(clips(), /still reading/);
    // One that is held back whole is told to nobody, one held in part is.
    store.hold(DAEMON, { asset: 'a0000000000000001', hold: [[2, 4]], project: 'made' });
    assert.match(clips(), /boat\.mov/);
    store.hold(DAEMON, { asset: 'a0000000000000001', hold: true, project: 'made' });
    assert.doesNotMatch(clips(), /boat|a0000000000000001/);
  } finally { store.close(); }
});
