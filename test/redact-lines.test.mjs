// Redaction (secrets, paths, media file names, long text as size and hash) and the plain lines of
// activity-lines.mjs, which are made by fixed templates from a tool's name and arguments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { redactText, redactValue, noSecrets, measure, TEXT_MAX } from '../src/redact.mjs';
import { lineFor, splitTool, quote } from '../src/activity-lines.mjs';

// Secret-shaped test values, put together at run time so no file holds one whole.
const fake = {
  anthropic: ['sk', 'ant', 'api03', 'TESTONLY0000000000000000000000'].join('-'),
  github: ['ghp', 'TESTONLY000000000000000000000000000'].join('_'),
  aws: ['AKIA', 'TESTONLY00000000'].join(''),
  slack: ['xoxb', '000000000', 'TESTONLYTESTONLY'].join('-'),
  jwt: ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJ0ZXN0In0', 'TESTONLYsignature00'].join('.'),
  cut0: ['cut0', 'TESTONLYtestonly0000'].join('_'),
  random: 'Ab1'.repeat(15),
  pem: ['-----BEGIN OPENSSH', 'PRIVATE KEY-----\nAAAAB3NzaC1yc2EAAAADAQABAAABAQ\n-----END OPENSSH', 'PRIVATE KEY-----'].join(' '),
  long: `MY_${'X'.repeat(80)}_API_KEY=abcdef123456`,
};
const home = os.homedir();

test('secrets are taken out of text, whatever their shape', () => {
  const text = [
    `export ANTHROPIC_API_KEY=${fake.anthropic}`,
    `git remote add x https://user:${fake.github}@example.com/repo.git`,
    `aws ${fake.aws}`,
    `slack ${fake.slack}`,
    `curl -H "Authorization: Bearer ${fake.jwt}" https://api.example.com/v1/items?token=abc&x=1`,
    `CUT0_LANE_TOKEN="${fake.cut0}" node bin/x.mjs`,
    `password = hunter2hunter2`,
    `{"client_secret": "s3cr3t-value"}`,
    `opaque ${fake.random}`,
    fake.pem,
    fake.long,
  ].join('\n');
  const out = redactText(text);
  for (const v of [...Object.values(fake), 'hunter2hunter2', 's3cr3t-value', 'AAAAB3NzaC1yc2EAAAADAQABAAABAQ', 'token=abc', 'abcdef123456']) assert.ok(!out.includes(v), `kept: ${v}\n${out}`);
  assert.match(out, /ANTHROPIC_API_KEY=\[secret\]/);
  assert.match(out, /https:\/\/api\.example\.com\/v1\/items\?<query>/, 'a web address keeps its host and path');
  // What is not a secret stays: hex ids, small numbers, a variable's name.
  const plain = noSecrets(`git show ${'a1b2c3d4'.repeat(5)} max_tokens=4096 TOKEN=$TOKEN Basic authentication`);
  assert.equal(plain, `git show ${'a1b2c3d4'.repeat(5)} max_tokens=4096 TOKEN=$TOKEN Basic authentication`);
});

test('a Fireworks key is taken out of text, in its header and bare', () => {
  const key = ['fw', 'TESTONLY0a1B2c3D4e5F6g7'].join('_');
  const out = redactText([
    `ANTHROPIC_CUSTOM_HEADERS=X-Fireworks-Api-Key: ${key}`,
    `request failed with header x-fireworks-api-key:${key}`,
    `the key ${key} was refused`,
  ].join('\n'));
  assert.ok(!out.includes(key) && !out.includes('TESTONLY0a1B2c3D4e5F6g7'), out);
  assert.match(out, /X-Fireworks-Api-Key: \[secret\]/);
  assert.match(out, /the key \[secret\] was refused/);
});

test('paths and media file names are taken out of text; plain words with slashes stay', () => {
  const abs = path.join(home, 'Projects', 'film', 'notes.md');
  const cases = [
    [`cat ${abs}`, 'cat <path>'],
    ['ls /opt/data/reports 2>/dev/null', 'ls <path> 2><path>'],
    ['cd ~/work/film && ls', 'cd <path> && ls'],
    ['node --test test/*.test.mjs', 'node --test <path>'],
    ['open ./out', 'open <path>'],
    ['type C:\\Users\\x\\a.txt', 'type <path>'],
    ['see file:///var/tmp/a.txt now', 'see <path> now'],
    ['ffmpeg -i Birthday_Party.MOV -an out.mp4', 'ffmpeg -i <file> -an <file>'],
    ['git push origin/main and/or text/html', 'git push origin/main and/or text/html'],
    ['fetch https://docs.example.com/en/hooks#top', 'fetch https://docs.example.com/en/hooks?<query>'],
  ];
  for (const [input, want] of cases) assert.equal(redactText(input), want, input);
  assert.ok(!redactText(`${home}/x`).includes(home));
  assert.equal(redactText('ls **/*.mjs src/**'), 'ls **/*.mjs src/**');
});

test('redaction reads long text once: no pattern backtracks over a long run', () => {
  const runs = ['y'.repeat(200000), '*'.repeat(200000), 'a.'.repeat(50000), 'Ab1/'.repeat(50000), '~'.repeat(100000), '-x'.repeat(100000),
    '/a'.repeat(100000), 'a='.repeat(100000), 'x:'.repeat(100000), '"a'.repeat(100000), 'token'.repeat(40000), 'Bearer '.repeat(30000), 'a/b.'.repeat(50000),
    'https://'.repeat(25000), '<<EOF\n'.repeat(30000), 'mov.'.repeat(50000)];
  for (const s of runs) {
    const t0 = performance.now();
    redactText(s);
    assert.ok(performance.now() - t0 < 1000, `slow on a run of ${JSON.stringify(s.slice(0, 4))}`);
  }
});

test('tool inputs: paths become withheld fields with a tag, contents and prompts become sizes and hashes', () => {
  const key = crypto.randomBytes(32);
  const file = path.join(home, 'Projects', 'film', 'cut.fcpxml');
  const body = 'line one of a file\nline two';
  const kept = redactValue({ file_path: file, old_string: 'a', new_string: body, replace_all: false }, { key });
  assert.deepEqual(Object.keys(kept.file_path).sort(), ['ext', 'tag', 'withheld']);
  assert.equal(kept.file_path.ext, '.fcpxml');
  assert.equal(kept.file_path.tag, redactValue({ path: file }, { key }).path.tag, 'one file, one tag');
  assert.notEqual(kept.file_path.tag, redactValue({ path: `${file}x` }, { key }).path.tag);
  assert.deepEqual(kept.new_string, measure(body));
  assert.equal(kept.replace_all, false);
  // A here-document in a command is file contents: measured.
  const cmd = redactValue({ command: `cat > ${file} <<'EOF'\nprivate words here\nEOF\necho done` }, {});
  assert.ok(!cmd.command.includes('private words'), cmd.command);
  assert.match(cmd.command, /^cat > <path> <<'EOF'\n<text: 18 bytes, sha256 [0-9a-f]{16}>\nEOF\necho done$/);
  // Lists and nested objects; long strings of any field are measured too.
  const todo = redactValue({ todos: [{ content: 'call the venue', status: 'pending', activeForm: 'Calling the venue' }], note: 'x'.repeat(5000) }, {});
  assert.equal(todo.todos[0].content.withheld, 'text');
  assert.equal(todo.todos[0].activeForm.withheld, 'text');
  assert.equal(todo.todos[0].status, 'pending');
  assert.equal(todo.note.bytes, 5000);
});

test('full text keeps text, still without secrets and paths, and cut at its limit', () => {
  const full = redactValue({ content: `key ${fake.anthropic} in ${home}/a/b.txt`, prompt: 'look at the opening' }, { full: true });
  assert.equal(full.content, 'key [secret] in <path>');
  assert.equal(full.prompt, 'look at the opening');
  const big = redactValue({ content: 'y'.repeat(TEXT_MAX + 10) }, { full: true });
  assert.equal(big.content.text.length, TEXT_MAX);
  assert.equal(big.content.rest.bytes, 10);
  const heredoc = redactValue({ command: "cat <<EOF\nhello world\nEOF" }, { full: true });
  assert.equal(heredoc.command, 'cat <<EOF\nhello world\nEOF');
});

test('plain lines: a verb and its object from the tool and arguments', () => {
  const file = path.join(home, 'Projects', 'film', 'door.mjs');
  const cases = [
    [['Bash', { command: 'npm test', description: 'Run the tests' }], 'Ran "npm test"'],
    [['Bash', { command: `cat ${file}\necho two` }], 'Ran "cat <path> ..."'],
    [['Bash', { command: 'npm run dev', run_in_background: true }], 'Started "npm run dev" in the background'],
    [['Read', { file_path: file }], 'Read a .mjs file'],
    [['Read', { file_path: { withheld: 'path', ext: '.md' } }], 'Read a .md file'],
    [['Edit', { file_path: file, replace_all: true }], 'Replaced every match in a .mjs file'],
    [['MultiEdit', { file_path: file, edits: [{}, {}, {}] }], 'Made 3 edits to a .mjs file'],
    [['Write', { file_path: 'Makefile' }], 'Wrote a file'],
    [['Glob', { pattern: '**/*.mjs' }], 'Listed files matching "**/*.mjs"'],
    [['Grep', { pattern: 'held frame', path: file }], 'Searched file contents for "held frame"'],
    [['WebFetch', { url: 'https://docs.example.com/a?b=c', prompt: 'what' }], 'Fetched a page from docs.example.com'],
    [['WebSearch', { query: 'match cut' }], 'Searched the web for "match cut"'],
    [['Agent', { subagent_type: 'Explore', prompt: 'private words', description: 'look around' }], 'Started a subagent (Explore)'],
    [['TodoWrite', { todos: [{}, {}] }], 'Updated the to-do list (2 items)'],
    [['NotebookEdit', { notebook_path: 'a.ipynb', edit_mode: 'insert' }], 'Added a cell to a .ipynb notebook'],
    [['mcp__cut0__propose', { project: 'demo', claims: [{}, {}], decisions: [{}] }], 'Proposed 2 claims and 1 decision in demo'],
    [['propose', { project: 'demo', branches: [{}, {}] }], 'Proposed 2 branches in demo'],
    [['mcp__cut0__find', { project: 'demo', phrasings: ['slow opening', 'quiet start'] }], 'Searched the project memory for "slow opening" and 1 more phrasing'],
    [['mcp__cut0__read', { uri: 'cut0://claim/c12' }], 'Read the claim c12'],
    [['mcp__cut0__export_fcpxml', { project: 'demo', name: 'rough cut 2', ranges: ['o1', 'o2'] }], 'Exported a timeline version named "rough cut 2" (2 ranges) in demo'],
    [['preview', { project: 'demo', recipe: 'change', step: 's4', loop: true }], 'Made a preview of a change to loop in demo'],
    [['mcp__cut0__preview', { id: 'v0123456789abcdef' }], 'Checked a preview'],
    [['preview', { project: 'demo', recipe: 'grid', cells: [{ branch: 'b3' }, { decision: 'd2', option: 'B' }, { asset: 'a0123456789abcdef', in: 0, out: 2 }] }], 'Made a preview of 3 options played together (b3, d2 option B and a range) in demo'],
    [['preview', { project: 'demo', recipe: 'grid', cells: [{ branch: 'b3' }, { branch: 'b4' }], labels: ['warm', 'cool /x'] }], 'Made a preview of 2 options played together (warm and cool x) in demo'],
    [['lane_checkpoint', { done: 'x' }], 'Saved a checkpoint'],
    [['mcp__Spline__get_scene', {}], 'Used get_scene on Spline'],
    [['SomethingNew', {}], 'Used SomethingNew'],
  ];
  for (const [[tool, args], want] of cases) assert.equal(lineFor(tool, args), want, tool);
  assert.equal(lineFor('Bash', { command: 'false' }, { status: 500, kind: 'error', exit: 1 }), 'Ran "false" (exit 1)');
  assert.equal(lineFor('Read', { file_path: file }, { status: 500 }), 'Read a .mjs file (failed)');
  assert.equal(lineFor('Write', { file_path: file }, { status: 403, kind: 'declined' }), 'Wrote a .mjs file (declined)');
  assert.equal(lineFor('propose', { project: 'demo', claims: [] }, { status: 422 }), 'Proposed nothing in demo (refused)');
  assert.equal(lineFor('Bash', { command: 'sleep 9' }, { status: 499, kind: 'interrupted' }), 'Ran "sleep 9" (interrupted)');
  assert.deepEqual(splitTool('mcp__a__b__c'), { server: 'a', tool: 'b__c' });
  // Lines never carry a secret or a path, even from raw arguments, and stay short.
  const nasty = lineFor('Bash', { command: `curl -H "x-api-key: ${fake.anthropic}" ${home}/${'z'.repeat(400)}` });
  assert.ok(!nasty.includes(fake.anthropic) && !nasty.includes(home), nasty);
  assert.ok(nasty.length <= 200);
  assert.equal(quote('   '), null);
  assert.equal(lineFor('Bash', null), 'Ran a command');
  assert.ok(!/\u2014/.test(JSON.stringify(cases)));
});
