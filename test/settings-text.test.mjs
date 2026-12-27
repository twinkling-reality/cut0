// A few lines put into another program's settings file and taken out again (src/setup/settings-text.mjs): the
// rest of the file, with its comments, its order and its layout, stays as it is to the last character.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gapBefore, isEmptyJson, jsonValue, putBlock, putIn, readJson, readToml, tableFree, takeBlock, takeOut } from '../src/setup/settings-text.mjs';

const OURS = { command: 'node', args: ['cut0.mjs', 'mcp'] };
const ours = (v) => v?.args?.includes('cut0.mjs') || v?.ours === true;

test('put in and taken out, each file is as it was before to the last character', () => {
  const files = [
    '{\n  "theme": "dark"\n}\n',
    '{"a":1}',
    '{ "a": 1, "mcpServers": { "other": { "command": "x" } } }',
    '// my settings\n{\n    // the look\n    "theme": "dark", // not light\n    "list": [1, 2, 3,],\n}\n',
    '{\n\t"mcpServers": {\n\t\t"other": { "command": "x" }, /* mine */\n\t},\n\t"b": null\n}',
    '{\r\n  "a": "\\u00e9 \\" // no comment",\r\n  "b": -1.5e3\r\n}\r\n',
    '{\n  "mcpServers": {\n    // none yet\n  }\n}\n',
    '{\n  "hooks": {\n    "Stop": [\n      { "hooks": [{ "type": "command", "command": "say done" }] }\n    ]\n  }\n}\n',
    '{}\n', '{\n  "a": {}\n}\n',
  ];
  for (const file of files) {
    const a = putIn(file, ['mcpServers'], { key: 'cut0', value: OURS });
    assert.deepEqual(jsonValue(a.text).mcpServers.cut0, OURS, file);
    const b = putIn(a.text, ['hooks', 'Stop'], { value: { ours: true } });
    const was = jsonValue(file);
    const now = jsonValue(b.text);
    assert.deepEqual({ ...now, mcpServers: undefined, hooks: undefined }, { ...was, mcpServers: undefined, hooks: undefined });
    for (const [k, v] of Object.entries(was.mcpServers ?? {})) assert.deepEqual(now.mcpServers[k], v);
    const c = takeOut(b.text, ['hooks', 'Stop'], ours, b.made);
    const d = takeOut(c.text, ['mcpServers'], ours, a.made);
    assert.deepEqual([c.took, d.took], [1, 1]);
    assert.equal(d.text, file);
  }
});

test('what the person wrote after cut0\'s lines stays when those go, also in what cut0 had made', () => {
  const a = putIn('{\n  "a": 1\n}\n', ['mcpServers'], { key: 'cut0', value: OURS });
  const more = a.text.replace('"mcpServers": {', '"mcpServers": {\n    "theirs": { "command": "y" },');
  const b = takeOut(more, ['mcpServers'], ours, a.made);
  assert.deepEqual(jsonValue(b.text), { a: 1, mcpServers: { theirs: { command: 'y' } } });
  const last = putIn(null, [], { key: 'cut0', value: OURS });
  assert.deepEqual(jsonValue(last.text), { cut0: OURS });
  assert.equal(isEmptyJson(takeOut(last.text, [], ours).text), true);
});

test('a file cut0 cannot read to its end, or that has something else in the place, is refused', () => {
  for (const bad of ['{', '{"a":1 "b":2}', '{"a":1,"a":2}', '[1]', '{"a": undefined}', '{"a":"x}', '{} {}', '/* {']) assert.throws(() => putIn(bad, ['mcpServers'], { key: 'cut0', value: OURS }), (e) => e.settings === true, bad);
  for (const other of ['{"mcpServers": []}', '{"mcpServers": 3}', '{"mcpServers": null}']) assert.throws(() => putIn(other, ['mcpServers'], { key: 'cut0', value: OURS }), /something else/);
  assert.throws(() => putIn('{"mcpServers":{"cut0":{}}}', ['mcpServers'], { key: 'cut0', value: OURS }), (e) => e.taken === true);
  assert.equal(readJson('{"__proto__": 1, "b": 2}').value.b, 2);
});

test('a marked block at the end of a text comes and goes without a trace', () => {
  const marks = ['# from', '# to'];
  for (const text of ['', 'a = 1', 'a = 1\n', 'a = 1\n\n', '# Notes\n\nSome words.\n']) {
    const put = putBlock(text, marks, 'x = 2');
    assert.ok(put.startsWith(text) && put.endsWith('# from\nx = 2\n# to\n'));
    assert.equal(takeBlock(put, marks, gapBefore(text)).text, text);
    // What was written after it since is a line of its own still.
    assert.equal(takeBlock(`${put}more\n`, marks, gapBefore(text)).text, `${text}${!text || text.endsWith('\n') ? '' : '\n'}more\n`);
  }
  assert.throws(() => putBlock('# from\n', marks, 'x'), (e) => e.taken === true);
});

test('the tables of a TOML file are found however they are written, and one that is not whole is refused', () => {
  const at = (text) => tableFree(text, ['mcp_servers', 'cut0']);
  for (const text of ['', '# [mcp_servers.cut0]\n', 'a = "[mcp_servers.cut0]"\n', 'a = \"\"\"\n[mcp_servers.cut0]\n\"\"\"\n', '[mcp_servers.other]\nargs = [\n  "x", # one\n  "y",\n]\n', '[mcp_servers]\nother = { command = "x" }\n', "[projects.'/a b']\nx = 1979-05-27 07:32:00Z\r\n", '[[skills]]\nn = 1\n[[skills]]\nn = 2\n']) assert.equal(at(text), 'free', text);
  for (const text of ['[mcp_servers.cut0]\nurl = "x"', '[mcp_servers]\ncut0 = { command = "x" }', '["mcp_servers".cut0]\n', "[ mcp_servers . 'cut0' ]\n", 'mcp_servers.cut0.command = "x"\n', '[mcp_servers]\ncut0.command = "x"\n', '[mcp_servers.cut0.env]\nA = "b"\n']) assert.equal(at(text), 'taken', text);
  for (const text of ['mcp_servers = { cut0 = { url = "x" } }\n', 'mcp_servers = 3\n', '[[mcp_servers]]\n']) assert.equal(at(text), 'other', text);
  for (const bad of ['a = "x', "a = 'x\nb = 1", 'a = \"\"\"\nx\n', 'a = [1, 2\n', '[a\n', 'a\n', 'a =\n', 'a = 1\n]\n', '[a] b = 1\n', '{ "a": 1 }']) assert.throws(() => readToml(bad), (e) => e.settings === true, bad);
});
