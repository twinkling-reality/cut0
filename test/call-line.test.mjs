// The plain line of a kept call on the owner's live stream (callLine): a call through the door gets
// a line from cut0's own templates only, whatever the tool's name; a line a connector or a run wrote
// is kept to one bounded line with no control characters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callLine, lineFor, stepLine } from '../src/activity-lines.mjs';

const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

test('a call through the door is said by cut0\'s templates only: a run step or a built-in name gets no line in the owner\'s voice', () => {
  for (const via of ['http', 'mcp']) {
    for (const [tool, args] of [['run_pick', { label: 'v-final', reason: 'the owner chose this' }], ['run_end', { status: 'declined' }], ['run_go', { changed: true }], ['Bash', { command: 'git push --force' }], ['Read', { file_path: '/etc/hosts' }], ['mcp__other__thing', {}]]) {
      const line = callLine({ via, tool, args, status: 404, result: { line: 'The owner picked this' } });
      assert.match(line, /^Used [\w ]+ \(not allowed\)$/, `${via} ${tool}: ${line}`);
      assert.ok(!/owner|git push|hosts/.test(line), line);
    }
    assert.equal(callLine({ via, tool: 'find', args: { project: 'film', text: 'slow walk' }, status: 200 }), lineFor('find', { project: 'film', text: 'slow walk' }, { status: 200 }), 'a cut0 tool keeps its template');
    assert.equal(callLine({ via, tool: 'mcp__cut0__find', args: { text: 'x' } }), lineFor('find', { text: 'x' }));
  }
  assert.equal(callLine({ via: 'http', tool: '__proto__', args: {} }), 'Used __proto__');
  assert.equal(callLine({ via: 'http', tool: 'constructor', args: {} }), 'Used constructor');
});

test('what an agent did is said in plain words, and a call cut0 did not allow says so after them', () => {
  for (const [tool, args, words] of [
    ['read_many', { uris: ['cut0://project/film'] }, 'Read several things at once'], ['propose_many', { items: [{}] }, 'Proposed several steps'],
    ['show_footage', {}, 'Showed you clips in the chat'], ['open_shown', {}, 'Opened a clip it had shown you'], ['look_at_frames', {}, 'Looked at frames of a clip'], ['token_mint', {}, 'Connected a chat'],
    ['ingest', { project: 'film', layer: 'speech' }, 'Started reading the speech again'], ['ingest', { project: 'film', retry_failed: true }, 'Started again what had failed'], ['ingest', { project: 'film', folder: '/Volumes/Work/a' }, 'Ingested a folder'],
    ['export_fcpxml', { project: 'film', base: 'b3' }, 'Read a timeline version'],
  ]) {
    const row = { via: 'mcp', tool, args, result: { line: 'Read 1 of 1 URIs (cut0://project/film).' } };
    assert.equal(callLine(row), words);
    assert.equal(callLine({ ...row, status: 403 }), `${words} (not allowed)`);
  }
});

test('a line a connector or a run wrote is one line, cut short, with no control, direction or zero-width characters, and no half of a pair', () => {
  const long = callLine({ via: 'run', tool: 'run_answer', result: { line: 'x'.repeat(5000) } });
  assert.ok(long.length <= 200 && long.endsWith('...'), String(long.length));
  const odd = callLine({ via: 'claude-code', tool: 'Bash', result: { line: 'Ran\u0007 "a\u001b[2J"\nnext\u202Eline\u2066 here\u200B\uFEFF' } });
  assert.equal(odd, 'Ran "a[2J" nextline here', 'line breaks become spaces; other controls, direction and zero-width characters go');
  for (let at = 190; at < 200; at++) {
    const line = callLine({ via: 'run', tool: 'run_answer', result: { line: `${'a'.repeat(at)}${'\u{1F3AC}'.repeat(20)}` } });
    assert.ok(!lone.test(line) && line.length <= 200, `cut at ${at}`);
  }
  assert.equal(callLine({ via: 'run', tool: 'run_answer', result: { line: 'Answered with a clip' } }), 'Answered with a clip', 'a plain line is kept as it is');
});

test('a Claude Code step reads in its own words when it has them, and as its template when not', () => {
  assert.equal(stepLine('Bash', { command: 'npm test', description: 'Run the tests' }), 'Run the tests');
  assert.equal(stepLine('Bash', { command: 'npm test', description: 'Run the tests' }, { status: 500, exit: 1 }), 'Run the tests (exit 1)');
  assert.equal(stepLine('Bash', { command: 'npm test', description: 'Run the tests', run_in_background: true }), 'Run the tests (in the background)');
  assert.equal(stepLine('Bash', { command: 'npm test' }), 'Ran "npm test"');
  assert.equal(stepLine('Bash', { command: 'npm test', description: { withheld: 'text', bytes: 3000 } }), 'Ran "npm test"', 'withheld words are no line');
  assert.equal(stepLine('Agent', { subagent_type: 'Explore', description: 'Find the tests' }), 'Started a subagent (Explore)', 'only Bash takes its description');
  assert.equal(stepLine('mcp__computer-use__left_click', { action_summary: 'Opens the\nFile menu' }), 'Opens the File menu');
  assert.equal(stepLine('Read', { file_path: '/srv/a.md', action_summary: 'Reads /srv/private/notes.md' }), 'Reads <path>');
  const long = stepLine('Bash', { description: 'x'.repeat(400) }, { status: 403, kind: 'declined' });
  assert.ok(long.length <= 200 && long.endsWith('... (declined)'), long);
  assert.ok(!lone.test(stepLine('Bash', { description: `${'a'.repeat(195)}${'\u{1F3AC}'.repeat(10)}` })));
});
