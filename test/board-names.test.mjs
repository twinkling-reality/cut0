// Every name the board's files use is made there, imported, or the browser's: one that is not fails only
// when somebody opens the view that uses it, and no file says so when it is loaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { ROOT, tmpDir } from './helpers.mjs';

const BOARD = path.join(ROOT, 'src', 'board');
// What the language has, and what the board takes from the browser. A new one is added here by hand: a name
// the window also has by accident (name, event, status, top) is then still told.
const KNOWN = new Set([...vm.runInNewContext('Object.getOwnPropertyNames(globalThis)'), ...`
  AbortController AbortSignal CSS Element HTMLButtonElement HTMLInputElement HTMLTextAreaElement HTMLVideoElement Node NodeFilter PublicKeyCredential
  TextDecoderStream URL URLSearchParams addEventListener cancelAnimationFrame clearInterval clearTimeout document fetch
  getComputedStyle getSelection history innerHeight innerWidth localStorage location matchMedia MutationObserver navigator performance queueMicrotask removeEventListener
  ResizeObserver atob requestAnimationFrame sessionStorage setInterval setTimeout structuredClone`.trim().split(/\s+/)]);
const free = (files) => JSON.parse(execFileSync(process.execPath, ['--expose-internals', path.join(ROOT, 'test', 'free-names.cjs'), ...files], { encoding: 'utf8', maxBuffer: 1 << 26 }));
const unknown = (files) => Object.entries(free(files)).flatMap(([f, names]) => Object.entries(names).filter(([n]) => !KNOWN.has(n)).map(([n, lines]) => `${path.basename(f)} ${lines[0]}: ${n}`));

test('no file of the board uses a name that is neither made, imported nor the browser\'s', () => {
  const files = fs.readdirSync(BOARD, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => path.join(BOARD, f));
  assert.ok(files.length > 30, `${files.length} files read`);
  assert.deepEqual(unknown(files), []);
});

test('the reader tells a name out of reach, and none that is in reach', () => {
  const file = path.join(tmpDir('board-names'), 'made-up.js');
  const said = (code) => { fs.writeFileSync(file, code); return unknown([file]).map((x) => x.split(': ')[1]); };
  assert.deepEqual(said(`import { a, b as c } from './x.js'; import * as d from './y.js'; export { a }; export * from './z.js';
    const { e, f: [g = a], ...rest } = c; let i; var late;
    export function one(p, { q = p } = {}, ...more) { if (p) { var v = 1; } return [q, more, v, arguments, one, two(), o.anything, { key: 1, p }]; }
    function two() { for (const x of [1]) { i = x; } try { d.go(); } catch (err) { throw err; } out: for (;;) break out; return typeof notThere; }
    const o = { m(z) { return z + g + e + rest; } }; class K extends Map { s = o; static { late = K; } } switch (i) { case 1: let w = 1; default: w; }
    new K(import.meta.url, document.title, \`\${o.x}\`);`), []);
  assert.deepEqual(said('b; { const a = 1; } a; export const f = (x = gone) => { { const inner = x; } return inner; }; (({ [key]: z }) => z)(); o?.p[q]; name;'), ['b', 'a', 'gone', 'inner', 'key', 'o', 'q', 'name']);
});
