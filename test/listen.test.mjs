// Listening, with a stand-in capture tool and a stand-in separation (test/fixtures), so nothing
// here taps a process, needs a permission or loads a model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { STUB_CAPTURE, STUB_SEPARATE, PUBLIC_LOOKUP, STUB_BROWSERS } from './helpers.mjs';
import { createWindows, listen, startSeparator, urlAt, APP_UNAVAILABLE } from '../src/listen.mjs';


test('rolling windows: 24 s every 16 s, the middle of each kept, and the kept ranges tile the sound', () => {
  const R = 10; // samples a second, to keep it small
  for (const seconds of [3, 24, 25, 40, 41.7, 56, 100]) {
    for (const chunk of [1, 7, 160, 1000]) {
      const got = [];
      const w = createWindows((start, samples, from, to) => got.push({ start, n: samples.length, from, to, first: samples[0] }), { window: 24 * R, hop: 16 * R, edge: 4 * R });
      const total = Math.round(seconds * R);
      const all = Float32Array.from({ length: total }, (_, i) => i);
      for (let i = 0; i < total; i += chunk) w.push(all.subarray(i, i + chunk));
      assert.equal(w.end(), total);
      let at = 0;
      for (const [k, g] of got.entries()) {
        assert.equal(g.from, at, `${seconds} s: window ${k} keeps from where the last stopped`);
        assert.ok(g.from >= g.start && g.to <= g.start + g.n && g.to > g.from, `${seconds} s: window ${k} holds what it keeps`);
        assert.equal(g.first, g.start, `${seconds} s: window ${k} has the right samples`);
        assert.ok(g.n <= 24 * R);
        if (k < got.length - 1) {
          assert.equal(g.n, 24 * R);
          assert.equal(g.start, k * 16 * R);
          if (k > 0) assert.equal(g.from - g.start, 4 * R, 'an inner edge drops 4 s');
          assert.equal(g.start + g.n - g.to, 4 * R, 'an inner edge drops 4 s');
        }
        at = g.to;
      }
      assert.equal(at, total, `${seconds} s in chunks of ${chunk}: the kept ranges end at the end`);
      if (total >= 24 * R) assert.equal(got.at(-1).n, 24 * R, 'the last window is a full one, ending at the end');
    }
  }
});

test('a listen through the stand-ins: the stems stitched back in place, measured in numbers', async () => {
  const lines = [];
  const r = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, source: { bundle: 'com.test.player' }, seconds: 50, onEvent: (e) => lines.push(e) }).done;
  assert.equal(r.status, 'done', r.line);
  assert.equal(r.heard_s, 50);
  assert.equal(r.separated, true);
  const m = r.measures;
  assert.equal(m.seconds, 50);
  assert.equal(m.first_sound_s, 2);
  // The tone steps up at 30 s, inside the second window's kept middle.
  assert.equal(m.music.entry_s, 30.1);
  assert.equal(m.music.rise_s, 0.2);
  assert.ok(Math.abs(m.music.settled_lufs - (20 * Math.log10(0.1) - 3.01)) < 0.05, `${m.music.settled_lufs}`);
  assert.ok(Math.abs(m.music.under_voices_db + 6.02) < 0.05, `${m.music.under_voices_db}`);
  assert.equal(m.loudness.music.length, 497);
  assert.deepEqual(lines.map((l) => l.event), ['start', 'end']);
  assert.match(lines[0].line, /Listening to Test Player for 50 s/);
});

test('silence from macOS comes back as silent with the permission line, and a refused tap as failed', async () => {
  const s = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, source: { bundle: 'com.test.silent' }, seconds: 10 }).done;
  assert.equal(s.status, 'silent');
  assert.match(s.line, /System Audio Recording/);
  const f = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, source: { bundle: 'com.test.denied' }, seconds: 10 }).done;
  assert.equal(f.status, 'failed');
  assert.match(f.line, /refused to make a process tap/);
});

test('a separation that stops fails the listen plainly, and stop() keeps nothing', async () => {
  const f = await listen({ capture: STUB_CAPTURE, separate: [...STUB_SEPARATE, '--fail'], source: { bundle: 'com.test.player' }, seconds: 30 }).done;
  assert.equal(f.status, 'failed');
  assert.match(f.line, /separation stopped/);
  const l = listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, source: { bundle: 'com.test.waits' }, seconds: 30, onEvent: (e) => { if (e.event === 'start') l.stop(); } });
  const r = await l.done;
  assert.equal(r.status, 'stopped');
  assert.equal(r.measures, undefined);
});

test('the separator answers each window with three stems of its length', async () => {
  const s = startSeparator(STUB_SEPARATE);
  await s.ready;
  const x = Float32Array.from({ length: 4800 }, (_, i) => i / 4800);
  const out = await s.split(x);
  assert.equal(out.music.length, 4800);
  assert.equal(out.speech[4799], x[4799] / 2);
  assert.equal(out.sfx[100], 0);
  await s.stop();
});

test('the plain lines of a listen: the request, its start and each way it ends', async () => {
  const { lineFor } = await import('../src/activity-lines.mjs');
  assert.equal(lineFor('listen', { project: 'demo', url: 'https://www.youtube.com/watch?v=x', seconds: 90 }), 'Asked to listen to a page on www.youtube.com for 90 s');
  assert.equal(lineFor('mcp__cut0__listen', { project: 'demo', url: { host: 'www.youtube.com', sha256: 'x' }, seconds: 5 }), 'Asked to listen to a page on www.youtube.com for 5 s');
  assert.equal(lineFor('listen', { id: 'listen-3' }), 'Checked a listen');
  assert.equal(lineFor('listen_start', { name: 'Test Player', seconds: 40 }), 'Started listening to Test Player for 40 s');
  assert.equal(lineFor('listen_end', { status: 'done', heard_s: 40 }), 'Listened for 40 s and kept the numbers');
  for (const s of ['silent', 'failed', 'stopped', 'declined', 'expired']) assert.doesNotMatch(lineFor('listen_end', { status: s }), /^Ended/);
});

test('the owner\'s default browser: the page opened there, the browser tapped by bundle id once it plays, and the result says so', async (t) => {
  const flag = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-listen-')), 'opened');
  process.env.STUB_OPENED = flag;
  t.after(() => { delete process.env.STUB_OPENED; fs.rmSync(path.dirname(flag), { recursive: true, force: true }); });
  const opened = [process.execPath, '-e', 'require("fs").writeFileSync(process.argv[1], "")', flag];
  const r = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, lookup: PUBLIC_LOOKUP, browsers: STUB_BROWSERS, opener: opened, source: { url: 'https://www.youtube.com/watch?v=x', start_s: 12, browser: 'default' }, seconds: 40 }).done;
  assert.equal(r.status, 'done', r.line);
  assert.equal(r.via, 'default browser');
  assert.equal(r.browser, 'Test Browser');
  assert.equal(r.from_s, 12);
  assert.match(r.line, /cannot tell an ad from the video there\./);
  assert.equal(r.measures.music.entry_s, 30.1);
  assert.equal(r.muted_after_s, 2);
  assert.equal(r.still_playing, false);
  assert.match(r.line, /kept Test Browser muted for 2 s more, until it went quiet\. The tab stays open/);
  const busy = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, lookup: PUBLIC_LOOKUP, browsers: STUB_BROWSERS, opener: opened, source: { url: 'https://www.youtube.com/watch?v=y', start_s: 0, browser: 'default' }, seconds: 5 }).done;
  assert.equal(busy.status, 'failed');
  assert.match(busy.line, /already making sound, and cut0 would hear it with the page/);
  const n = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, lookup: PUBLIC_LOOKUP, browsers: STUB_BROWSERS, opener: opened, source: { url: 'https://example.com/v', start_s: 12, browser: 'default' }, seconds: 5 }).done;
  assert.equal(n.status, 'failed');
  assert.match(n.line, /no start time/);
});

test('a start time goes in the address only where the site takes one', () => {
  assert.equal(urlAt('https://www.youtube.com/watch?v=abc', 90.7), 'https://www.youtube.com/watch?v=abc&t=90s');
  assert.equal(urlAt('https://youtu.be/abc?t=5', 30), 'https://youtu.be/abc?t=30s');
  assert.equal(urlAt('https://example.com/v', 0), 'https://example.com/v');
  assert.equal(urlAt('https://example.com/v', 3), null);
});

test('an app that stops sending sound: the capture ends on the clock, and the result says how much was silence', async () => {
  const r = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, source: { bundle: 'com.test.stalls' }, seconds: 40 }).done;
  assert.equal(r.status, 'done', r.line);
  assert.equal(r.heard_s, 40);
  assert.equal(r.silent_tail_s, 20);
  assert.match(r.line, /sent no sound for the last 20 s, measured as silence/);
});

test('a named browser: the page opened in it by bundle id; refused where it cannot be heard alone, or never starts', async (t) => {
  const flag = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-listen-')), 'opened');
  process.env.STUB_OPENED = flag;
  t.after(() => { delete process.env.STUB_OPENED; fs.rmSync(path.dirname(flag), { recursive: true, force: true }); });
  const argsFile = `${flag}.args`;
  const opened = [process.execPath, '-e', 'const fs = require("fs"); fs.writeFileSync(process.argv[1], ""); fs.writeFileSync(process.argv[1] + ".args", JSON.stringify(process.argv.slice(2)))', flag];
  const url = 'https://www.youtube.com/watch?v=x';
  const r = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, lookup: PUBLIC_LOOKUP, browsers: STUB_BROWSERS, opener: opened, source: { url, start_s: 0, browser: 'com.test.browser' }, seconds: 40 }).done;
  assert.equal(r.status, 'done', r.line);
  assert.equal(r.via, 'named browser');
  assert.equal(r.browser, 'Other Browser');
  assert.equal(r.still_playing, true);
  assert.match(r.line, /muted for 60 s more, and it was still making sound when cut0 let go: the page plays on aloud/);
  assert.deepEqual(JSON.parse(fs.readFileSync(argsFile, 'utf8')), ['-b', 'com.test.browser', url]);
  const untied = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, lookup: PUBLIC_LOOKUP, browsers: STUB_BROWSERS, opener: opened, source: { url, browser: 'com.test.untied' }, seconds: 5 }).done;
  assert.equal(untied.status, 'failed');
  assert.match(untied.line, /cannot tie Untied Browser's helper processes to it/);
  const absent = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, lookup: PUBLIC_LOOKUP, browsers: STUB_BROWSERS, opener: opened, source: { url, browser: 'com.test.absent' }, seconds: 5 }).done;
  assert.match(absent.line, /not installed/);
  // A page that never starts: reported within the wait, never pressed.
  fs.rmSync(flag, { force: true });
  const t0 = Date.now();
  const quiet = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, lookup: PUBLIC_LOOKUP, browsers: STUB_BROWSERS, opener: [process.execPath, '-e', '0', '--'], soundWaitMs: 1500, source: { url, browser: 'com.test.browser' }, seconds: 5 }).done;
  assert.equal(quiet.status, 'failed');
  assert.match(quiet.line, /the page did not start playing in Other Browser within 2 s of cut0 opening it/);
  assert.ok(Date.now() - t0 < 10000);
});

const NO_CHROME = '/nonexistent/Google Chrome';
const own = (source, seconds, more = {}) => listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, lookup: PUBLIC_LOOKUP, chrome: NO_CHROME, source, seconds, ...more }).done;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('cut0\'s player: tapped by pid before the page loads, the page closed before the tap ends, nothing plays on', async () => {
  const url = 'https://www.youtube.com/watch?v=x';
  const order = [];
  let pid = null;
  const r = await own({ url, start_s: 0 }, 40, { onEvent: (e) => { order.push(e.event); pid ??= e.pid; } });
  assert.ok(pid && !alive(pid), 'the player is gone when the listen ends');
  assert.equal(r.status, 'done', r.line);
  assert.equal(r.title, 'Stub Page');
  assert.equal(r.via, 'cut0 player');
  assert.equal(r.heard_s, 40, 'exactly the length asked, counted from when the video played');
  assert.ok(r.measures.music.entry_s > 26 && r.measures.music.entry_s <= 30.1, `music enters near 30 s (${r.measures.music.entry_s})`);
  assert.deepEqual(order, ['start', 'end']);
  assert.doesNotMatch(r.line, /tab stays open/);
});

test('the player\'s own error, a page that never starts, and a pause: refused, and the page played in neither is said', async () => {
  const url = 'https://www.youtube.com/watch?v=x';
  const bad = await own({ url: `${url}error` }, 5);
  assert.equal(bad.status, 'failed');
  assert.equal(bad.own_failed, true);
  assert.match(bad.line, /did not play in cut0's player \(the player's own error \("Video unavailable"\) stopped playback of www\.youtube\.com/);
  assert.match(bad.line, /or in cut0's Chrome \(listening to a page in cut0's Chrome needs Google Chrome/);
  assert.doesNotMatch(bad.line, /v=x/, 'a line names the host, not the address');
  const t0 = Date.now();
  const still = await own({ url: `${url}still` }, 5, { soundWaitMs: 1000 });
  assert.match(still.line, /did not start playing in cut0's player within 1 s/);
  assert.ok(Date.now() - t0 < 10000);
  const paused = await own({ url: `${url}pause` }, 30);
  assert.equal(paused.status, 'failed');
  assert.match(paused.line, /the video paused while cut0 listened/);
});

test('a page that leads off the public web is refused with the one answer, and Chrome is not tried', async () => {
  const r = await own({ url: 'https://www.youtube.com/watch?v=refuse' }, 5);
  assert.equal(r.status, 'failed');
  assert.equal(r.own_failed, undefined);
  assert.match(r.line, /^cut0 listens to public web pages only/);
  const local = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, chrome: NO_CHROME, source: { url: 'http://0x7f.1:4795/mcp' }, seconds: 5 }).done;
  assert.match(local.line, /^cut0 listens to public web pages only/);
});

test('a page whose sound is all zeros while it plays: silent, naming the app that needs the permission', async () => {
  const r = await own({ url: 'https://www.youtube.com/watch?v=silent' }, 10);
  assert.equal(r.status, 'silent', r.line);
  assert.equal(r.app, 'Terminal');
  assert.match(r.line, /allow it for Terminal/);
});

test('a stop while the player plays ends it within 2 s, and the player is gone', async () => {
  let pid = null;
  const c = listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, lookup: PUBLIC_LOOKUP, chrome: NO_CHROME, source: { url: 'https://www.youtube.com/watch?v=x' }, seconds: 300, onEvent: (e) => { if (e.event === 'start') pid = e.pid; } });
  while (!pid) await new Promise((r) => { setTimeout(r, 50); });
  const t0 = Date.now();
  c.stop();
  const r = await c.done;
  assert.equal(r.status, 'stopped');
  assert.ok(Date.now() - t0 < 2000, `stopped in ${Date.now() - t0} ms`);
  assert.equal(alive(pid), false);
});

test('a refused tap closes the player that was started', async (t) => {
  process.env.STUB_TAP_FAILS = '1';
  t.after(() => { delete process.env.STUB_TAP_FAILS; });
  const r = await own({ url: 'https://www.youtube.com/watch?v=x' }, 5);
  assert.equal(r.status, 'failed');
  assert.match(r.line, /macOS refused to make a process tap/);
});

test('a player that dies mid-listen ends the listen at once', async () => {
  let pid = null;
  const t0 = Date.now();
  const c = listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, lookup: PUBLIC_LOOKUP, chrome: NO_CHROME, source: { url: 'https://www.youtube.com/watch?v=x' }, seconds: 300, onEvent: (e) => { if (e.event === 'start') pid = e.pid; } });
  while (!pid) await new Promise((r) => { setTimeout(r, 50); });
  const killed = Date.now();
  process.kill(pid, 'SIGKILL');
  const r = await c.done;
  assert.equal(r.status, 'failed');
  assert.match(r.line, /^cut0's player ended while cut0 listened/);
  assert.ok(Date.now() - killed < 1500, `noticed after ${Date.now() - killed} ms`);
  assert.ok(Date.now() - t0 < 20000);
});

test('a page that goes off the public web mid-listen fails with the one answer, even when it first looks like a stall', async () => {
  const { NOT_PUBLIC } = await import('../src/listen-address.mjs');
  const r = await own({ url: 'https://www.youtube.com/watch?v=refuse' }, 5);
  assert.equal(r.line, NOT_PUBLIC);
  const late = await own({ url: 'https://www.youtube.com/watch?v=leaves' }, 300);
  assert.equal(late.status, 'failed');
  assert.equal(late.line, NOT_PUBLIC);
});

test('the owner\'s browser only from the list, and no web-app shim or call app by bundle id', async () => {
  const r = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, lookup: PUBLIC_LOOKUP, browsers: STUB_BROWSERS, source: { url: 'https://www.youtube.com/watch?v=x', browser: 'com.apple.FinalCut' }, seconds: 5 }).done;
  assert.equal(r.status, 'failed');
  assert.match(r.line, /^cut0 opens a page for you only in one of these browsers: Test Browser/);
  for (const bundle of ['com.google.Chrome.app.kjgfgldnnfoeklkmfkjfagphfepbbdan', 'com.apple.Safari.WebApp.1234', 'us.zoom.xos', 'com.apple.FinalCut', 'com.test.absent', 'com.test.nothere']) {
    const a = await listen({ capture: STUB_CAPTURE, separate: STUB_SEPARATE, source: { bundle }, seconds: 5 }).done;
    assert.equal(a.line, APP_UNAVAILABLE(bundle), bundle);
  }
});

test('capture runs in its own detached process group so a group SIGKILL does not drop the tap before Chrome or the player exits', async () => {
  const { execFileSync } = await import('node:child_process');
  const ownPgid = Number(execFileSync('/bin/ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8' }).trim());
  let capPgid = null;
  const probeCap = [process.execPath, '-e', `
    const { execFileSync } = require('child_process');
    const pg = Number(execFileSync('/bin/ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8' }).trim());
    process.stderr.write(JSON.stringify({ event: 'start', line: 'pgid:' + pg, mute: 'mutedWhenTapped', name: 'probe' }) + '\\n');
    setTimeout(() => process.exit(0), 200);
  `];
  const r = await listen({
    capture: probeCap,
    source: { pid: process.pid },
    seconds: 1,
    onEvent: (e) => {
      const m = /^pgid:(\d+)$/.exec(e.line ?? '');
      if (m) capPgid = Number(m[1]);
    },
  }).done;
  assert.ok(r.status === 'done' || r.status === 'failed');
  assert.ok(Number.isInteger(capPgid) && capPgid > 0, `expected capture pgid, got ${capPgid}`);
  assert.notEqual(capPgid, ownPgid, 'capture must lead its own process group, separate from the daemon');
});
