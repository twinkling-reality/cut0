// Every still cut0 takes in, as every reader sees it: whole, the right way up and in its own colours. macOS writes a HEIC and
// an AVIF as a grid of tiles of 512 pixels, so the made-up picture is far larger than one, with a colour in each corner.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpDir, BIN_DIR } from './helpers.mjs';
import { ffmpeg, inputOf, inspect, makePoster, makeProxy } from '../src/media.mjs';
import { createExtractor, findOnnxPython } from '../src/extract.mjs';
import { createIngestContext } from '../src/ingest/common.mjs';
import { createEmbedHandlers } from '../src/ingest/handlers/embed.mjs';
import { createFaceHandlers, finerFacesDir } from '../src/ingest/handlers/faces.mjs';
import { closeVisualWorkers, defaultSiglipModelsDir } from '../src/visual-search.mjs';
import { extractUnheldKeyframes } from '../src/vlm.mjs';
import { buildCropSheet } from '../src/kit/helpers.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const W = 4000;
const H = 3000;
const SRGB = '/System/Library/ColorSync/Profiles/sRGB Profile.icc';
const P3 = '/System/Library/ColorSync/Profiles/Display P3.icc';
const ff = (...a) => execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...a]);
const sips = (...a) => execFileSync('sips', a, { stdio: 'ignore' });
let dir;
const at = (name) => path.join(dir, name);

// A JPEG that says how it is to be turned (EXIF orientation), as a phone writes it.
function turned(from, to, orientation) {
  const b = fs.readFileSync(from);
  const tiff = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255]);
  fs.writeFileSync(to, Buffer.concat([b.subarray(0, 2), head, body, b.subarray(2)]));
}
// The colours of the four corners by name, as a reader of plain pictures shows them.
const NAMES = { r: [255, 0, 0], l: [0, 255, 0], b: [0, 0, 255], y: [255, 255, 0], grey: [128, 128, 128] };
const nameOf = (c) => Object.entries(NAMES).sort(([, x], [, y]) => dist(x, c) - dist(y, c))[0][0];
const dist = (a, b) => a.reduce((n, v, i) => n + (v - b[i]) ** 2, 0);
const cornersOf = (raw, w, h, px = 3) => [[0.04, 0.04], [0.96, 0.04], [0.04, 0.96], [0.96, 0.96], [0.5, 0.5]].map(([x, y]) => { const i = (Math.floor(y * h) * w + Math.floor(x * w)) * px; return nameOf([...raw.subarray(i, i + 3)]); }).join(' ');
const corners = (file) => cornersOf(ff('-i', file, '-frames:v', '1', '-vf', 'scale=100:100', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'), 100, 100);
const UP = 'r l b y grey';
const TURNED = 'b r y l grey'; // a quarter to the right
const TILED = ['big.heic', 'big.avif', 'named.jpg', 'turned.heic'];
const seenAs = (name) => (name.startsWith('turned') ? TURNED : UP);

before(() => {
  dir = tmpDir('still-readers');
  const box = (x, y, c) => `drawbox=x=${x}:y=${y}:w=600:h=600:color=${c}:t=fill`;
  ff('-f', 'lavfi', '-i', `color=0x808080:s=${W}x${H}`, '-vf', ['format=rgb24', box(0, 0, 'red'), box(W - 600, 0, 'lime'), box(0, H - 600, 'blue'), box(W - 600, H - 600, 'yellow')].join(','), '-frames:v', '1', '-update', '1', at('big.png'));
  for (const kind of ['heic', 'avif', 'jpeg', 'gif', 'tiff']) sips('-s', 'format', kind, at('big.png'), '--out', at(`big.${kind === 'jpeg' ? 'jpg' : kind}`));
  turned(at('big.jpg'), at('turned.jpg'), 6);
  sips('-s', 'format', 'heic', at('turned.jpg'), '--out', at('turned.heic'));
  fs.copyFileSync(at('big.heic'), at('named.jpg'));
});

test('of a still in tiles the size is that of the whole, and the JPEG and the poster cut0 makes show all of it, the right way up', async () => {
  for (const name of [...TILED, 'big.gif', 'big.tiff']) {
    const file = at(name);
    const info = await inspect(file);
    assert.deepEqual([info.type, info.width, info.height], ['image', W, H], name);
    assert.equal(info.proxy, !['big.avif', 'big.gif'].includes(name), `${name}: a browser is given a JPEG where it cannot show the file`);
    const serve = info.proxy ? (await makeProxy({ ...info, path: file, hash: `a-${name}` }, { proxyDir: at('proxies') })).out : file;
    if (info.proxy) assert.equal(corners(serve), seenAs(name), name);
    const poster = await makePoster({ ...info, path: file, hash: `a-${name}` }, serve, { posterDir: at('posters') });
    assert.equal(corners(poster.out), seenAs(name), name);
  }
});

test('ffmpeg is given the whole picture wherever cut0 reads a still with it: contact sheets, stills, and what is looked at in words', async () => {
  for (const name of TILED) {
    const file = at(name);
    const out = at(`map-${name}.png`);
    await ffmpeg(['-nostdin', '-v', 'error', '-y', ...inputOf(file), '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=400:-2', out]);
    assert.equal(corners(out), seenAs(name), `an input cut0 opened: ${name}`);
    // The kit gives a still by its name, and shows it for as long as its shot is.
    const film = at(`loop-${name}.mp4`);
    await ffmpeg(['-nostdin', '-v', 'error', '-y', '-loop', '1', '-t', '0.2', '-i', file, '-vf', 'scale=400:400,format=yuv420p', film]);
    assert.equal(corners(film), seenAs(name), `by its name: ${name}`);
    const { frames, cleanup } = await extractUnheldKeyframes({ file, timestamps: [0], workDir: dir });
    assert.deepEqual(frames.map((f) => corners(f.path)), [seenAs(name)], `what a model is shown: ${name}`);
    await cleanup();
  }
  const sheet = at('sheet.png');
  await buildCropSheet({ clips: [{ path: at('big.heic') }], output: sheet, cols: 1, tileW: 400, tileH: 300 });
  assert.equal(corners(sheet), UP);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('cut0-still')), []);
});

test('the colours of a wide-colour still are those a person sees, not its numbers read as sRGB', async () => {
  ff('-f', 'lavfi', '-i', 'color=0x40a040:s=1200x900', '-frames:v', '1', '-update', '1', at('plain.png'));
  sips('--embedProfile', P3, at('plain.png'), '--out', at('wide.png'));
  sips('-s', 'format', 'heic', at('wide.png'), '--out', at('wide.heic'));
  sips('-s', 'format', 'jpeg', at('wide.png'), '--out', at('wide.jpg'));
  sips('-s', 'format', 'png', '--matchTo', SRGB, at('wide.png'), '--out', at('right.png'));
  const colour = (file) => [...ff('-i', file, '-vf', 'scale=1:1', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')];
  const right = colour(at('right.png'));
  const near = (c, said) => assert.ok(c.every((v, i) => Math.abs(v - right[i]) <= 6), `${said}: ${c} is not ${right}`);
  assert.ok(Math.abs(right[0] - 0x40) > 20, 'the two are told apart');
  const info = await inspect(at('wide.heic'));
  near(colour((await makeProxy({ ...info, path: at('wide.heic'), hash: 'a-wide' }, { proxyDir: at('proxies') })).out), 'the JPEG cut0 makes');
  await ffmpeg(['-nostdin', '-v', 'error', '-y', ...inputOf(at('wide.heic')), '-map', '0:v:0', '-frames:v', '1', at('wide-seen.png')]);
  near(colour(at('wide-seen.png')), 'what ffmpeg is given');
  near((await lookedAt(findOnnxPython(), at('wide.jpg'))).middle, 'the search by picture');
});

// What native/siglip2.py makes of a still before the model sees it.
async function lookedAt(py, file) {
  const out = execFileSync(py, ['-c', [
    'import importlib.util, json, sys',
    'spec = importlib.util.spec_from_file_location("siglip2", sys.argv[1])',
    'mod = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(mod)',
    'import numpy as np',
    '_, chw = mod.decode_frames(sys.argv[2], None, True)[0]',
    'x = np.clip(np.round((np.asarray(chw).reshape(3, 384, 384) + 1) * 127.5), 0, 255).astype("uint8").transpose(1, 2, 0)',
    'sys.stdout.write(json.dumps({"rgb": x.tobytes().hex()}))',
  ].join('\n'), path.resolve('native/siglip2.py'), file], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const raw = Buffer.from(JSON.parse(out).rgb, 'hex');
  const i = (192 * 384 + 192) * 3;
  return { corners: cornersOf(raw, 384, 384), middle: [...raw.subarray(i, i + 3)] };
}

test('the two readers in Python are given a picture they can open, and see it whole', async (t) => {
  const dataDir = at('data');
  for (const f of ['tokenizer.model', 'onnx/text_model.onnx']) { const p = path.join(defaultSiglipModelsDir(dataDir), f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, ''); }
  for (const f of ['glintr100.onnx', 'scrfd_10g_bnkps.onnx']) { const p = path.join(finerFacesDir(dataDir), f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, ''); }
  const store = openStore(path.join(dataDir, 'cut0.db'));
  const py = findOnnxPython();
  // In place of the search by picture: it writes down what it was given.
  const asked = at('asked.txt');
  fs.writeFileSync(at('python'), `#!/bin/sh\nexec ${process.execPath} -e 'require("readline").createInterface({ input: process.stdin }).on("line", (l) => { const r = JSON.parse(l); require("fs").appendFileSync("${asked}", r.file + "\\n"); console.log(JSON.stringify({ ok: true, id: r.id, model: "made up", dim: 1152, ms: 1, frames: [] })); })'\n`, { mode: 0o755 });
  const before = process.env.CUT0_PYTHON;
  process.env.CUT0_PYTHON = at('python');
  t.after(() => { if (before === undefined) delete process.env.CUT0_PYTHON; else process.env.CUT0_PYTHON = before; closeVisualWorkers(); store.close(); });
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  const faced = [];
  const extractor = { facesReid: async (file, { isImage }) => { faced.push(file); assert.equal(isImage, true); return { frames: [], sampled: 1 }; }, facesReidInfo: async () => ({}) };
  const on = { __proto__: store, settingOf: (project, name) => name === 'vision.faces' || store.settingOf(project, name) };
  const ctx = createIngestContext({ store: on, extractor, dataDir, keyDir: null, dirs: { proxies: at('proxies-2'), posters: at('posters-2') }, log: () => {} });
  const { facesReid } = createFaceHandlers(ctx);
  const { visualEmbed } = createEmbedHandlers(ctx);
  const plain = ['big.jpg', 'turned.jpg', 'big.png'];
  for (const [n, name] of [...TILED, 'big.gif', 'big.tiff', ...plain].entries()) {
    const id = `a${String(n + 1).padStart(16, '0')}`;
    store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id, path: at(name), type: 'image', probe: await inspect(at(name)) });
    await facesReid({ project: 'film', ref: id });
    await visualEmbed(store.enqueueJob({ project: 'film', ref: id, kind: 'visual-embed' })).catch((e) => assert.match(e.message, /no frame of this movie/));
    const file = faced.at(-1);
    assert.equal(fs.readFileSync(asked, 'utf8').trim().split('\n').at(-1), file, `both are given the same: ${name}`);
    assert.equal(corners(file), seenAs(name), name);
    assert.equal(file === at(name), plain.includes(name), `a file they open is not made again: ${name}`);
    assert.equal((await lookedAt(py, file)).corners, seenAs(name), `the search by picture: ${name}`);
  }
});

test('macOS reads each of them for faces and what is seen', { skip: process.platform !== 'darwin' }, async () => {
  const x = createExtractor({ binDir: BIN_DIR, workDir: at('work') });
  try {
    for (const name of ['big.heic', 'big.gif', 'big.avif', 'named.jpg']) {
      const { frames } = await x.vision(at(name));
      assert.equal(frames.length, 1, name);
    }
  } finally { x.closeWorkers?.(); }
});
