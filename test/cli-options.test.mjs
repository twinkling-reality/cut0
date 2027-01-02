// The command line's options: every command is walked. Each takes --name=value as it takes
// --name value, and refuses an option it does not know, with the nearest one it does, before it does
// anything. All in the temp folder, with a home folder of its own and a port nothing answers on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ROOT, startTestDaemon } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { COMMANDS, parse, optionsLine } from '../src/cli-options.mjs';
import { SERVE_BARE, SERVE_OPTIONS } from '../src/service.mjs';

// Each command as a person types it, with the ones within service, token and passkeys.
const EACH = Object.entries(COMMANDS).flatMap(([name, c]) => (c.sub ? Object.entries(c.sub).map(([s, d]) => [[name, s], d]) : [[[name], c]]));
const optionsOf = (c) => [...c.values, ...c.lists, ...c.flags, ...c.maybe];
const same = (a, b) => assert.deepEqual([...a].sort(), [...b].sort());

const dir = tempDir('options');
const home = path.join(dir, 'home');
fs.mkdirSync(home, { recursive: true });
const cut0 = (args, cwd = dir) => new Promise((resolve) => {
  execFile(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), ...args], { cwd, env: { HOME: home, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR ?? '/tmp', CUT0_API: 'http://127.0.0.1:9' }, timeout: 60000 },
    (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr: stderr.trim() }));
});
const filesIn = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).sort() : []);

test('every command refuses an option it does not know, says the nearest, and has done nothing', async () => {
  // A command that the program has and the table has not would not be checked.
  const has = [...fs.readFileSync(path.join(ROOT, 'bin', 'cut0.mjs'), 'utf8').matchAll(/^ {4}case '([a-z-]+)'/gm)].map((m) => m[1]);
  same(has, Object.keys(COMMANDS).filter((c) => c !== 'help'));
  const usual = path.resolve(ROOT, '..', 'cut0-data');
  const was = [fs.existsSync(usual), filesIn(dir)];
  const run = [];
  for (const [cmd, c] of EACH) {
    if (cmd[0] === 'help') continue;
    const near = c.values[0];
    run.push(async () => {
      const r = await cut0([...cmd, `--${near}z=/x`]);
      assert.deepEqual([r.code, r.stdout, r.stderr], [2, '', `--${near}z is not an option of ${cmd.join(' ')}.${near ? ` Did you mean --${near}?` : ''} Nothing was done.`], cmd.join(' '));
    });
  }
  // A few at a time.
  await Promise.all([0, 1, 2].map(async (k) => { for (let i = k; i < run.length; i += 3) await run[i](); }));
  assert.deepEqual([fs.existsSync(usual), filesIn(dir)], was);
});

test('every option of every command is taken as --name=value as it is as --name value', () => {
  for (const [cmd, c] of EACH) {
    for (const k of [...c.values, ...c.lists, ...c.maybe]) {
      const v = k === 'port' ? '4999' : `/a b/${k}=x`;
      const [joined, apart] = [parse([...cmd, `--${k}=${v}`]), parse([...cmd, `--${k}`, v])];
      assert.deepEqual(joined, apart);
      assert.deepEqual(joined[k], c.lists.includes(k) ? [v] : v);
      assert.equal(optionsLine(joined), null, `${cmd.join(' ')} --${k}`);
      if (c.maybe.includes(k)) { assert.equal(optionsLine(parse([...cmd, `--${k}`])), null); continue; }
      for (const none of [[`--${k}`], [`--${k}=`], [`--${k}`, '']]) assert.equal(optionsLine(parse([...cmd, ...none])), `--${k} needs a value.`);
    }
    for (const k of c.flags) {
      assert.equal(optionsLine(parse([...cmd, `--${k}`])), null, `${cmd.join(' ')} --${k}`);
      assert.equal(optionsLine(parse([...cmd, `--${k}=yes`])), `--${k} takes no value, and yes was given after it. Nothing was done.`);
      if (c.count === 0) assert.equal(optionsLine(parse([...cmd, `--${k}`, 'yes'])), `--${k} takes no value, and yes was given after it. Nothing was done.`);
    }
    if (c.count < 2) assert.equal(optionsLine(parse([...cmd, ...Array(c.count).fill('w'), 'extra'])), `${cmd.join(' ')} does not take the word extra. Nothing was done.`);
  }
});

test('what an option means does not hang on the command, and the usage names every one', () => {
  const kind = (k, at) => EACH.filter(([, c]) => c[at].includes(k)).map(([cmd]) => cmd.join(' '));
  for (const [, c] of EACH) for (const k of [...c.flags, ...c.lists]) assert.deepEqual([kind(k, 'values'), kind(k, 'maybe')], [[], []], k);
  const { values, lists, flags } = COMMANDS.serve;
  same([...values, ...lists, ...flags], SERVE_OPTIONS);
  same(flags, SERVE_BARE);
  const text = fs.readFileSync(path.join(ROOT, 'bin', 'cut0.mjs'), 'utf8').split('const USAGE = `')[1].split('`;')[0];
  const part = {};
  let at = null;
  for (const l of text.split('\n\n  Every command but')[0].split('\n').filter((l, i, all) => i >= all.findIndex((x) => x.startsWith('  serve ')))) {
    at = /^ {2}([a-z][a-z-]*)(?= |$)/.exec(l)?.[1] ?? at;
    part[at] = `${part[at] ?? ''}${l}\n`;
  }
  same(Object.keys(part), Object.keys(COMMANDS).filter((c) => c !== 'help'));
  // Said once for all of them: where the daemon is, the token, the folders and --json; and --part is old.
  const shared = ['api', 'port', 'token', 'data', 'keys', 'json', 'part'];
  for (const [name, said] of Object.entries(part)) {
    const mine = new Set(EACH.filter(([cmd]) => cmd[0] === name).flatMap(([, c]) => optionsOf(c)));
    const named = new Set([...said.matchAll(/--([a-z][a-z-]*)/g)].map((m) => m[1]));
    if (name === 'service' || name === 'connect') for (const k of mine) named.add(k); // "the options of serve", "of token mint"
    for (const k of named) assert.ok(mine.has(k), `the usage gives ${name} --${k}, which it does not take`);
    for (const k of mine) assert.ok(named.has(k) || shared.includes(k), `the usage does not name --${k} of ${name}`);
  }
  // Of the kit each command by itself: an option that another one of them takes too would hide that it is not named.
  const kit = Object.fromEntries(part.kit.split(/\n {13}\| |^ {2}kit +/).filter(Boolean).map((s) => [/^[a-z][a-z-]*/.exec(s)[0], s]));
  same(Object.keys(kit), Object.keys(COMMANDS.kit.sub));
  for (const [name, c] of Object.entries(COMMANDS.kit.sub)) for (const k of optionsOf(c)) assert.ok(kit[name].includes(`--${k}`) || shared.includes(k), `the usage does not name --${k} of kit ${name}`);
});

test('the docs name no option that its command refuses', () => {
  const files = [path.join(ROOT, 'README.md'), ...fs.readdirSync(path.join(ROOT, 'docs'), { recursive: true }).filter((f) => f.endsWith('.md')).map((f) => path.join(ROOT, 'docs', f))];
  let seen = 0;
  for (const f of files) {
    for (const [, said] of fs.readFileSync(f, 'utf8').matchAll(/(?:node bin\/cut0\.mjs|`cut0) ((?:[^`\n\\]|\\\n)+)/g)) {
      const a = parse(said.replace(/^run cut0 /, '').replace(/\\\n/g, ' ').replace(/[[\]]/g, ' ').split(' #')[0].split(/\s+/).filter((w) => w && w !== '...'));
      const c = COMMANDS[a._[0]];
      const own = c?.sub ? c.sub[a._[1]] : c;
      if (!own) continue;
      for (const k of Object.keys(a)) if (k !== '_' && !(Array.isArray(a[k]) && !a[k].length)) { seen++; assert.ok(optionsOf(own).includes(k.replace(/[^a-z-].*$/, '')), `${path.relative(ROOT, f)}: ${said}`); }
    }
  }
  assert.ok(seen > 30);
});

test('what cut0 itself and its docs say to run is a command that is there', () => {
  const texts = ['src', 'docs', 'mac', 'bin'].flatMap((d) => fs.readdirSync(path.join(ROOT, d), { recursive: true }).filter((f) => /\.(mjs|js|md|html|swift)$/.test(f)).map((f) => path.join(d, f)));
  const gone = []; let found = 0;
  for (const f of [...texts, 'README.md']) {
    // One with something after it to put in, an option, a folder or the end of a code word: else it is a sentence about cut0 kit.
    for (const [said, name] of fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(/cut0 kit ([a-z][a-z-]*)(?: (?:\$\{|<|--|\.)|`)/g)) { found++; if (!Object.hasOwn(COMMANDS.kit.sub, name)) gone.push(`${f}: ${said}`); }
  }
  assert.ok(found > 200, `only ${found} found`);
  assert.deepEqual(gone, []);
});

test('the folder after an = is the one used, by a daemon\'s own commands and by those without one', async (t) => {
  const at = (n) => path.join(dir, 'equals', n);
  const d = await startTestDaemon('equals', { dataDir: at('data'), keyDir: at('keys'), backupDir: at('backups'), claudeProjects: at('chats') });
  t.after(() => d.stop());
  const made = await cut0(['backup', `--data=${at('data')}`, `--keys=${at('keys')}`, `--api=http://127.0.0.1:${d.port}`]);
  assert.equal(made.code, 0, made.stderr);
  assert.equal(fs.readdirSync(at('backups')).length, 1);
  await d.stop();
  const listed = await cut0(['restore', `--data=${at('data')}`, `--keys=${at('keys')}`, `--backups=${at('backups')}`]);
  assert.match(listed.stdout, /cut0-.*-hand\.db/);
  // A flag, then the backup; and a bare word after a flag is still a word.
  const name = fs.readdirSync(at('backups'))[0];
  const back = await cut0(['restore', '--replace', name, `--data=${at('data')}`, `--keys=${at('keys')}`, `--backups=${at('backups')}`]);
  assert.equal(back.code, 0, back.stderr);
  assert.deepEqual(parse(['find', '--json', 'red', 'boat'])._, ['find', 'red', 'boat']);
  // A variable that is not set is no folder: never the one the command is run in.
  const here = path.join(dir, 'here');
  fs.mkdirSync(here, { recursive: true });
  for (const none of [['--data', ''], ['--data=']]) {
    const r = await cut0(['serve', ...none, '--port=4999'], here);
    assert.deepEqual([r.code, r.stderr], [2, '--data needs a value.']);
  }
  assert.deepEqual(filesIn(here), []);
  for (const odd of [['--_', 'x'], ['status', '--__proto__=x'], ['status', '--'], ['status', '--constructor', 'x']]) {
    const r = await cut0(odd);
    assert.equal(r.code, 2);
    assert.doesNotMatch(r.stderr, /\n\s+at /);
    assert.match(r.stderr, /^(--_ is not a cut0 command|--(__proto__|constructor)? is not an option of status)/);
  }
  const help = await cut0(['restore', '--help']);
  assert.deepEqual([help.code, /^usage: cut0 restore /.test(help.stdout)], [0, true]);
});

test('every command says how it works, and only that one, and run says it in a few lines', async () => {
  const all = (await cut0(['help'])).stderr;
  for (const name of Object.keys(COMMANDS).filter((k) => !['help', 'kit'].includes(k))) {
    const r = await cut0([name, '--help']); assert.equal(r.code, 0, name);
    assert.match(r.stdout, new RegExp(`^usage: cut0 ${name}\\b`), name); assert.ok(r.stdout.length < all.length / 4, name); assert.doesNotMatch(r.stdout.slice(6), /^usage:/m);
    if (name === 'token') assert.deepEqual([(await cut0(['help', name])).stdout, (await cut0([name, '-h'])).stdout], [r.stdout, r.stdout]);
  }
  const { stdout } = await cut0(['run', '--help']); assert.ok(stdout.split('\n').length < 18);
  for (const says of [/ffmpeg/, /takes? turns/, /Settings, This Mac/, /137/, /124/, /needs no running cut0/]) assert.match(stdout, says);
  // What follows the command is the command's own.
  const its = await cut0(['run', process.execPath, '--help']); assert.match(its.stdout, /^Usage: node/);
});
