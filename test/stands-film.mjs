// A film of a running cut0 whose clips are made here, one colour each, for the tests of what stands against a cut and of its first minute.
// Everything an agent does goes through the command or a tool, as it does it. Nothing here is a test.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { mint, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { extractorActor } from '../src/store.mjs';

export const P = 'regatta';
export const COLOURS = ['navy', 'maroon', 'darkgreen', 'indigo', 'teal', 'sienna'];
export async function standsFilm(t, name, { long = 30 } = {}) {
  const dir = fs.realpathSync(tempDir(`cut0-${name}-`)); const film = path.join(dir, 'Regatta'); const footage = path.join(film, 'Footage'); fs.mkdirSync(footage, { recursive: true });
  const ff = (...a) => execFileSync('nice', ['-n', '15', 'ffmpeg', '-nostdin', '-v', 'error', '-y', ...a]);
  for (const c of COLOURS) ff('-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=25:d=${long}`, '-f', 'lavfi', '-i', `sine=${300 + COLOURS.indexOf(c) * 20}:d=${long}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25', '-c:a', 'aac', '-shortest', path.join(footage, `${c}.mp4`));
  ff('-f', 'lavfi', '-i', 'sine=440:d=120', path.join(footage, 'Blue Water.wav'));
  const d = await startTestDaemon(name, { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), workFolders: false, claudeCode: false, fcpWatch: false }); t.after(() => d.stop());
  const read = await tool(d, d.leadToken, 'ingest', { project: P, folder: film }); if (read.status !== 200) throw new Error(read.text);
  await waitFor(() => d.store.listAssets(P).length === COLOURS.length + 1);
  const id = Object.fromEntries(d.store.listAssets(P).map((a) => [path.parse(d.store.assetPaths(a.id, P)[0].path).name, a.id]));
  // Test and daemon are one process here, so the command runs beside them.
  const kit = (...args) => new Promise((done) => { execFile(process.execPath, [path.join(import.meta.dirname, '../bin/cut0.mjs'), 'kit', ...args, '--project', P, '--data', path.join(dir, 'data'), '--json'], { maxBuffer: 1e8 }, (e, out, err) => { let json = null; try { json = JSON.parse(out); } catch { /* it said no */ } done({ ok: !e, json, text: `${out}${err}` }); }); });
  const lay = (story, ...more) => { const file = path.join(dir, 'story.txt'); fs.writeFileSync(file, story); return kit('lay', film, file, ...more); };
  const moved = (clip, spans = [[0, long]]) => d.store.observe(d.store.startRun(extractorActor('moments', 'made', 'test'), P, { asset: id[clip] }), [{ name: 'clip.motion', about: { asset: id[clip] }, value: { per_s: 4, spans, left: 0, by: 'local', model: 'made' } }]);
  return { d, dir, film, id, kit, lay, moved, lane: await mint(d, 'editor', ['read', 'propose', 'export', 'relay']), relay: (args) => tool(d, d.leadToken, 'relay', { project: P, ...args }) };
}

// The board in a browser, or null where there is none. shot(name) puts a picture of it in the folder CUT0_PICTURES, where one is named.
export async function boardOf(t, d) {
  if (!fs.existsSync(CHROME) || process.env.CUT0_TEST_CHROME === '0') return null;
  const chrome = await launchChrome(); t.after(() => chrome.close()); const tab = await chrome.tab(); const errors = []; tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`); const wait = (js) => waitFor(() => ev(`return ${js}`).catch(() => null), { timeoutMs: 15000 });
  const look = async ({ width = 1380, height = 800, dark = false } = {}) => { await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 }); await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); };
  await look(); await tab.navigate(d.bootstrap); await wait('!!document.querySelector(".frame-views")');
  const shot = async (name) => { if (!process.env.CUT0_PICTURES) return; await new Promise((r) => { setTimeout(r, 700); }); const { data } = await tab.send('Page.captureScreenshot', { format: 'png' }); fs.mkdirSync(process.env.CUT0_PICTURES, { recursive: true }); fs.writeFileSync(path.join(process.env.CUT0_PICTURES, `${name}.png`), Buffer.from(data, 'base64')); };
  return { ev, wait, look, shot, errors, open: async (q = '') => { await tab.navigate(`${new URL(d.bootstrap).origin}/?project=${P}${q}`); await wait('document.querySelectorAll(".cut-part").length > 0'); }, words: (sel) => ev(`return [...document.querySelectorAll(${JSON.stringify(sel)})].filter((x) => x.offsetParent).map((x) => x.innerText.replace(/\\s+/g, ' ').trim())`) };
}
