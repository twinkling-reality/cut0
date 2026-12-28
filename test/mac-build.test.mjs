// How the Mac app is put together (mac/build.zsh, mac/ffmpeg.zsh): Node.js and FFmpeg go in only when they
// are the files that were named, they run without anything of this Mac's that macOS does not have, and
// what is inside is signed. With made-up archives and a stand-in for swiftc: nothing is fetched, no
// certificate is used, and no app is opened.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { ROOT, tmpDir } from './helpers.mjs';

// The clang in /usr/bin asks to install the developer tools when there are none: it is not run then.
const clang = spawnSync('/usr/bin/xcode-select', ['-p']).status === 0 ? '/usr/bin/clang' : null;
const skip = process.platform !== 'darwin' || process.arch !== 'arm64' || !clang ? 'a Mac with Apple silicon and developer tools' : false;
let dir;
let repo;
let vendor;
const at = (...n) => path.join(dir, ...n);
const sum = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const c = (name, text, ...more) => { fs.writeFileSync(at(`${name}.c`), text); execFileSync(clang, ['-o', at(name), at(`${name}.c`), ...more]); return at(name); };
const run = (script, ...args) => { const r = spawnSync('/bin/zsh', [path.join(repo, 'mac', script), ...args], { encoding: 'utf8', env: { PATH: `${at('programs')}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: dir, TMPDIR: dir } }); return { code: r.status, out: r.stdout, err: r.stderr }; };

before(() => {
  if (skip) return;
  dir = tmpDir('mac-build');
  repo = at('cut0');
  for (const n of ['bin', 'src', 'native', 'package.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'docs', 'skills', 'tools', 'mac']) fs.cpSync(path.join(ROOT, n), path.join(repo, n), { recursive: true, filter: (f) => !f.startsWith(path.join(ROOT, 'mac', 'vendor')) });
  vendor = path.join(repo, 'mac', 'vendor');
  fs.mkdirSync(vendor);
  // A swiftc that gives a small program, whatever it is asked to build.
  fs.mkdirSync(at('programs'));
  c('small', 'int main(void) { return 0; }');
  fs.writeFileSync(at('programs', 'swiftc'), `#!/bin/sh\nwhile [ "$1" != "-o" ]; do shift; done\ncp "${at('small')}" "$2"\n`, { mode: 0o755 });
  // FFmpeg's source, made up: what it is configured with is in the programs it makes.
  fs.mkdirSync(at('ffmpeg-1', 'x'), { recursive: true });
  fs.writeFileSync(at('ffmpeg-1', 'configure'), '#!/bin/sh\nprintf \'#include <stdio.h>\\nint main(void) { puts("configuration: %s"); return 0; }\\n\' "$*" > main.c\n', { mode: 0o755 });
  fs.writeFileSync(at('ffmpeg-1', 'Makefile'), `ffmpeg ffprobe: main.c\n\t${clang} -o $@ main.c\n`);
  fs.writeFileSync(at('ffmpeg-1', 'COPYING.LGPLv2.1'), 'a made-up licence\n');
  fs.writeFileSync(at('ffmpeg-1', 'LICENSE.md'), 'made-up licences of its parts\n');
  execFileSync('tar', ['-cf', path.join(vendor, 'ffmpeg-1.tar.xz'), '-C', dir, 'ffmpeg-1']);
  fs.mkdirSync(at('node-v1-darwin-arm64', 'bin'), { recursive: true });
  fs.copyFileSync(at('small'), at('node-v1-darwin-arm64', 'bin', 'node'));
  fs.writeFileSync(at('node-v1-darwin-arm64', 'LICENSE'), 'another made-up licence\n');
  execFileSync('tar', ['-czf', path.join(vendor, 'node-v1-darwin-arm64.tar.gz'), '-C', dir, 'node-v1-darwin-arm64']);
  fs.writeFileSync(path.join(repo, 'mac', 'vendor.sums'), ['node-v1-darwin-arm64.tar.gz', 'ffmpeg-1.tar.xz'].map((n) => `${sum(path.join(vendor, n))}  ${n}\n`).join(''));
});
after(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

test('an app has its own Node.js and FFmpeg, each checked, each signed, with their licences', { skip }, () => {
  const no = run('build.zsh', at('a'));
  assert.deepEqual([no.code, /vendor\/ffmpeg is missing: zsh mac\/ffmpeg\.zsh makes it\.$/.test(no.err.trim())], [2, true], no.err);
  const made = run('ffmpeg.zsh');
  assert.equal(made.code, 0, made.err);
  const r = run('build.zsh', at('a'));
  assert.equal(r.code, 0, r.err);
  const app = at('a', 'cut0.app');
  const inside = (...n) => path.join(app, 'Contents', 'Resources', ...n);
  for (const t of ['node', 'ffmpeg', 'ffprobe']) {
    assert.equal(spawnSync(inside('tools', t)).status, 0, t);
    const s = spawnSync('codesign', ['-d', '--entitlements', '-', '--verbose=2', inside('tools', t)], { encoding: 'utf8' });
    assert.match(s.stderr, /flags=0x\w+\([^)]*runtime/, `${t} runs as Apple's check asks`);
    assert.equal(/allow-jit/.test(s.stdout + s.stderr), t === 'node', `${t}: only Node.js makes code while it runs`);
  }
  assert.equal(spawnSync('codesign', ['--verify', '--deep', '--strict', app]).status, 0);
  assert.deepEqual(fs.readdirSync(inside('licences')).sort(), ['ffmpeg-parts.txt', 'ffmpeg-source.txt', 'ffmpeg.txt', 'node.txt']);
  assert.match(fs.readFileSync(inside('licences', 'ffmpeg-source.txt'), 'utf8'), /Built with: \.\/configure .*--enable-videotoolbox/);
  for (const f of [inside('licences', 'ffmpeg-source.txt'), inside('Credits.html')]) assert.match(fs.readFileSync(f, 'utf8'), /based in part on the work of the Independent JPEG Group/, 'FFmpeg asks for this credit');
  // The licences of what cut0 itself follows or brings ask to go with every copy.
  for (const f of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'src/board/fonts/OFL.txt']) assert.ok(fs.existsSync(inside('engine', f)) && fs.readFileSync(inside('engine', f)).equals(fs.readFileSync(path.join(ROOT, f))), f);
  assert.equal(fs.readdirSync(inside('tools')).filter((f) => /^cut0-(extract|voice|listen)-[0-9a-f]{12}$/.test(f)).length, 3);
  // A link an agent gave gets here from a browser that knows nobody.
  assert.equal(execFileSync('plutil', ['-extract', 'CFBundleURLTypes.0.CFBundleURLSchemes.0', 'raw', path.join(app, 'Contents', 'Info.plist')], { encoding: 'utf8' }).trim(), 'cut0');
  assert.deepEqual(fs.readdirSync(inside('engine', 'mac')).sort(), ['back.mjs', 'keeper.mjs', 'place.mjs', 'with-app.mjs']);
  // FFmpeg's line of options holds nothing under another licence, and nothing that reaches the network.
  const said = execFileSync(inside('tools', 'ffmpeg'), { encoding: 'utf8' });
  assert.doesNotMatch(said, /gpl|nonfree|libx26/);
  assert.match(said, /--disable-network/);
});

test('a file that is not the one named stops the build, and nothing is made', { skip }, () => {
  const node = path.join(vendor, 'node-v1-darwin-arm64.tar.gz');
  const was = fs.readFileSync(node);
  fs.appendFileSync(node, 'x');
  const a = run('build.zsh', at('b'));
  assert.deepEqual([a.code, /node-v1-darwin-arm64\.tar\.gz is not the file mac\/vendor\.sums names/.test(a.err), fs.existsSync(at('b', 'cut0.app'))], [2, true, false], a.err);
  fs.rmSync(node);
  assert.match(run('build.zsh', at('b')).err, /get it from https:\/\/nodejs\.org\/dist\/v1\/node-v1-darwin-arm64\.tar\.gz/);
  fs.writeFileSync(node, was);
  const ff = path.join(vendor, 'ffmpeg', 'ffprobe');
  fs.appendFileSync(ff, 'x');
  assert.match(run('build.zsh', at('b')).err, /is not what mac\/ffmpeg\.zsh made/);
  fs.rmSync(path.join(vendor, 'ffmpeg'), { recursive: true });
  const src = path.join(vendor, 'ffmpeg-1.tar.xz');
  fs.appendFileSync(src, 'x');
  const b = run('ffmpeg.zsh');
  assert.deepEqual([b.code, /is not the file mac\/vendor\.sums names/.test(b.err), fs.existsSync(path.join(vendor, 'ffmpeg'))], [2, true, false], b.err);
  assert.equal(run('build.zsh', at('b'), '--this-mac', '--sign', 'Somebody').code, 2, 'one without its own tools is never signed for others');
});

test('a program that needs a library of Homebrew\'s is not taken', { skip }, () => {
  execFileSync(clang, ['-dynamiclib', '-install_name', '/opt/homebrew/lib/libmade.dylib', '-o', at('libmade.dylib'), at('small.c')]);
  const r = run('fit.zsh', c('needs', 'int main(void) { return 0; }', `-L${dir}`, '-lmade'));
  assert.equal(r.code, 1);
  assert.match(r.err, /needs a library that is not part of macOS: \/opt\/homebrew\/lib\/libmade\.dylib/);
});
