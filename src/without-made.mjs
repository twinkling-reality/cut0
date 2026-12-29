// The two clips of a technique taken away (without-it.mjs), made on this Mac when they are asked for, by the film kit's
// own renderer, and kept in the data folder: small, and only the ones last looked at. Both have one gain, that brings
// them to how loud the film is there, so that going from the film to them is no jump. Where a stretch of the sound is the
// movie's own (`heard`), the rest gets that gain before the two are put together, measured where nothing is missing.
//
//   <data folder>/without/<id>/with.mp4, without.mp4
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { partSound, probeMedia, renderPartFromTsv } from './kit/render-part.mjs';
import { ffmpeg, even, isMadeAgain, withQos } from './media.mjs';
import { tableOf } from './without-it.mjs';

// How they are made: made another way before, they are made again.
const MADE = 1;
const LONG_EDGE = 960;
const KEPT = 80;
// A gain past this is no gain any more but another mix.
const MOST_DB = 12;
const QUIET = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y'];
export const SIDES = Object.freeze(['with', 'without']);
const ID = /^[0-9a-f]{24}$/;

export const smallSize = ({ width, height }) => { const s = Math.min(1, LONG_EDGE / Math.max(width, height)); return { width: even(width * s), height: even(height * s) }; };
const stampOf = (file) => { if (isMadeAgain(file)) return file; try { const st = fs.statSync(file); return `${file}|${st.size}|${Math.floor(st.mtimeMs)}`; } catch { return `${file}|gone`; } };

// How loud a stretch of a file is, as a mean in dB; null where it has no sound, or none to speak of.
async function meanOf(file, from = null, lasts = null) {
  let err = '';
  try { ({ stderr: err } = await ffmpeg(['-nostdin', '-hide_banner', ...(from === null ? [] : ['-ss', from.toFixed(3), '-t', lasts.toFixed(3)]), '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'])); } catch { return null; }
  const v = Number(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/.exec(err)?.[1]);
  return Number.isFinite(v) && v > -70 ? v : null;
}

// heavy: the one gate all heavy work goes through (heavy/gate.mjs).
export function createWithout({ dataDir, heavy }) {
  const dir = path.join(dataDir, 'without');
  const making = new Map();
  let waiting = null;
  let turn = Promise.resolve();
  const has = (id) => SIDES.every((s) => fs.existsSync(path.join(dir, id, `${s}.mp4`)));

  // plan: planOf's; lay: what it was made from; movie: the film's own movie, where pictures can be taken from it, sound: where its
  // sound can, and from_s: where in it the clips begin; size: of the picture, frame: of the film itself. parts: the list and the sound of each side are left beside it (a test).
  // Of the ones asked for while another is made only the last is made: whoever asked for it has gone on.
  async function make({ plan, lay, movie = null, sound = movie, from_s = 0, size, frame = null, parts = false }) {
    const tables = (louder) => SIDES.map((s) => tableOf(plan[s], lay, { movie: plan.film ? movie : null, film: movie ?? sound, louder }));
    const files = [...new Set([...SIDES.flatMap((s) => [...plan[s].pics, ...plan[s].sounds].flatMap((x) => [x.piece?.file ?? x.file])), movie, sound].filter(Boolean))].sort();
    const heard = SIDES.some((s) => plan[s].heard?.length);
    const meter = heard && plan.meter ? { ...plan.meter, table: tableOf({ pics: [], sounds: plan.meter.sounds }, lay) } : null;
    const id = crypto.createHash('sha256').update(JSON.stringify([MADE, tables(0), size, frame, lay.fps, from_s, files.map(stampOf), ...(meter ? [meter.table, meter.from] : [])])).digest('hex').slice(0, 24);
    const out = { id, frames: { with: plan.with.frames, without: plan.without.frames } };
    if (has(id) && !parts) { try { fs.utimesSync(path.join(dir, id), new Date(), new Date()); } catch { /* only for what is kept longest */ } return out; }
    if (!making.has(id)) {
      waiting?.drop();
      const mine = {};
      const dropped = new Promise((go) => { mine.drop = () => go('dropped'); });
      waiting = mine;
      const job = Promise.race([turn, dropped]).then((why) => {
        if (why === 'dropped') return why;
        if (waiting === mine) waiting = null;
        const work = heavy.run({ kind: 'a cut without a technique', now: true }, () => withQos('nice', () => render(id, tables, { fps: lay.fps, size, frame, movie: heard ? null : sound, sound, meter, from_s, frames: plan.with.frames, parts })));
        turn = work.then(() => {}, () => {});
        return work;
      }).finally(() => { making.delete(id); });
      making.set(id, job);
    }
    return (await making.get(id)) === 'dropped' ? null : out;
  }

  // How much louder the film is than the same sounds from their files.
  const louderBy = (film, is) => (film === null || is === null ? 0 : Math.max(-MOST_DB, Math.min(MOST_DB, film - is)));

  // movie: what both are brought to as a whole; null where a stretch of them is the movie's own.
  async function render(id, tables, { fps, size, frame, movie, sound, meter, from_s, frames, parts }) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = fs.mkdtempSync(path.join(dir, '.making-'));
    try {
      let before = 0;
      if (meter) {
        const [list, out] = ['meter.tsv', 'meter.mp4'].map((n) => path.join(tmp, n));
        fs.writeFileSync(list, meter.table);
        await renderPartFromTsv(list, out, { rootDir: tmp, fps, width: 64, height: 36, preset: 'ultrafast' });
        before = louderBy(await meanOf(sound, meter.from / fps, (meter.to - meter.from) / fps), await meanOf(partSound(out)));
        for (const f of [list, out, partSound(out)]) fs.rmSync(f, { force: true });
      }
      const drawn = tables(before);
      const picOnly = (tsv) => tsv.split('\n').filter((l) => !l.startsWith('snd\t')).join('\n');
      const samePics = picOnly(drawn[0]) === picOnly(drawn[1]);
      for (const [i, side] of SIDES.entries()) {
        const list = path.join(tmp, `${side}.tsv`);
        fs.writeFileSync(list, drawn[i]);
        await renderPartFromTsv(list, path.join(tmp, `${side}-raw.mp4`), { rootDir: tmp, fps, ...size, frame, crf: 24 });
      }
      const [film, is] = movie ? await Promise.all([meanOf(movie, from_s, frames / fps), meanOf(partSound(path.join(tmp, 'with-raw.mp4')))]) : [null, null];
      const louder = louderBy(film, is);
      const sharedVideo = samePics ? path.join(tmp, 'with-raw.mp4') : null;
      for (const side of SIDES) {
        const raw = path.join(tmp, `${side}-raw.mp4`);
        await ffmpeg([...QUIET, '-i', sharedVideo ?? raw, '-i', partSound(raw), '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', ...(Math.abs(louder) > 0.5 ? ['-af', `volume=${louder.toFixed(2)}dB,alimiter=limit=0.8:level=0:latency=1`] : []),
          '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', path.join(tmp, `${side}.mp4`)]);
      }
      if (!parts) {
        for (const side of SIDES) {
          const raw = path.join(tmp, `${side}-raw.mp4`);
          for (const f of [raw, partSound(raw), path.join(tmp, `${side}.tsv`)]) fs.rmSync(f, { force: true });
        }
      }
      fs.rmSync(path.join(dir, id), { recursive: true, force: true });
      fs.renameSync(tmp, path.join(dir, id));
      forget();
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  // Only the ones last looked at stay, and nothing half made.
  function forget() {
    const all = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => ({ name: d.name, at: fs.statSync(path.join(dir, d.name)).mtimeMs }));
    const old = [...all.filter((d) => ID.test(d.name)).sort((a, b) => b.at - a.at).slice(KEPT), ...all.filter((d) => d.name.startsWith('.making-') && Date.now() - d.at > 3600e3)];
    for (const d of old) fs.rmSync(path.join(dir, d.name), { recursive: true, force: true });
  }

  return {
    make, dir,
    // One of the two as a file, by its id; null where it is not there.
    file: (id, side) => (ID.test(id ?? '') && SIDES.includes(side) && has(id) ? path.join(dir, id, `${side}.mp4`) : null),
  };
}

// What a file holds, asked once for each: { width, height, lasts, sound, hlg }, or null where nothing can be read.
const asked = new Map();
export function mediaOf(file) {
  const key = stampOf(file);
  if (!asked.has(key)) {
    if (asked.size > 5000) asked.clear();
    asked.set(key, probeMedia(file).then((p) => {
      const v = p.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
      const turned = Math.abs(Number(v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
      const lasts = Number(v?.duration ?? p.format?.duration);
      return {
        width: (turned ? v?.height : v?.width) ?? null, height: (turned ? v?.width : v?.height) ?? null, lasts: Number.isFinite(lasts) ? lasts : null,
        sound: !!p.streams?.some((s) => s.codec_type === 'audio'), hlg: ['arib-std-b67', 'smpte2084'].includes(v?.color_transfer) || v?.color_primaries === 'bt2020',
      };
    }).catch(() => null));
  }
  return asked.get(key);
}
