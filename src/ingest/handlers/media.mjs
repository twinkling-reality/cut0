// Media scan, proxy/poster/remux, post-media, metadata, full hash, and asset job queuing.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  contentId, fullHash, inspect, makeProxy, makePoster, withHold, inputOf,
  probeOf, resolveAsset, remuxable, makeRemux, run, nicedCmd, metaOfTags,
  soundInfoOf, decodableCodec, isNoDecoderError, inside, jobSignalNow, toolVersion, holdTag,
} from '../../media.mjs';
import { extractorActor } from '../../store.mjs';
import { defaultSiglipModelsDir, siglipLooks } from '../../visual-search.mjs';
import {
  listMedia, HELD, NO_DECODER, IMAGEIO_STILLS, META_READER,
} from '../common.mjs';
import { sidecarTaken } from '../sidecar.mjs';
import { finerFacesHere } from './faces.mjs';
import { LOOK_HERE } from '../../happenings/by-mac.mjs';
import { filesSaid, ownNumbers } from '../../clip-numbers.mjs';
import { NAMES_MAX, codeWhy, folderSaid, shutWhy } from '../why.mjs';
import { settled } from '../count-here.mjs';

// Why a scan could not read its folder: an error with the cause (why.mjs) and the plain words for it,
// with no path in them. What a failed scan keeps.
export function scanRefusal(e) {
  const why = codeWhy(e?.code);
  const f = why ? folderSaid(why) : null;
  if (f) return Object.assign(new Error(`${f.line} Fix: ${f.fix}`), { why, said: true });
  return Object.assign(new Error(`The folder could not be read${typeof e?.code === 'string' ? ` (${e.code})` : ''}.`), { why: 'other', said: true });
}

export function createMediaHandlers(ctx) {
  const {
    store, extractor, dataDir, keyDir, dirs, log, remuxHevc,
    actor, progress, explain, sourceFile, localFile, canMeta,
  } = ctx;

  // again: every step once more. Else only those that are not done in this film, as another file of a clip it has
  // comes in. What a step skipped is asked again, since what stood in its way may be gone, and so is what the file says
  // of itself where none said when it was taken.
  const undated = (project, id) => !store.listObservations({ project, asset: id, name: 'meta.taken' }).length;
  const onlyLeft = (id) => Object.assign(Object.create(store), {
    enqueueJob(job) {
      const was = job.ref === id ? store.jobFor(job.kind, id, job.project) : null;
      return was?.status === 'done' && !(job.kind === 'meta' && undated(job.project, id)) ? was : store.enqueueJob(job);
    },
  });

  function queueAsset(project, asset, after, { reference = false, from = null, again = false } = {}) {
    queueSteps(again ? store : onlyLeft(asset.id), project, asset, after, reference, from);
  }
  function queueSteps(store, project, asset, after, reference, from) {
    const ref = asset.id;
    // from: the film it was moved out of: each step first asks what was found there (moved.mjs).
    const queue = (job) => store.enqueueJob({ project, ref, ...(from ? { data: { from } } : {}), ...job });
    // A clip of the length and shape of one that is here may be another file of it: that is looked at
    // before anything is analysed (copy.mjs), but for what is heard and said in it: that is read in seconds, and the looks
    // at a big folder take hours. One that turns out to be a copy after that keeps its own words, and is listed once all the same.
    const first = asset.type === 'video' && ctx.candidates(project, asset).length ? queue({ kind: 'twin', after: [after] }).id : after;
    if (canMeta(project, asset)) queue({ kind: 'meta', after: [after] });
    const proxyJob = queue({ kind: 'proxy', after: [after] });
    const ids = [proxyJob.id];
    const audio = asset.type === 'audio' || (asset.type === 'video' && asset.sound && asset.sound_status !== 'no decoder' && (!asset.sound.codec || decodableCodec(asset.sound.codec)));
    let sound = null;
    if (audio) {
      ids.push(queue({ kind: 'loudness', after: [first] }).id);
      sound = queue({ kind: 'sound', after: [after] });
      ids.push(sound.id);
      ids.push(queue({ kind: 'speech', after: [sound.id] }).id);
    }
    const isRef = reference || store.assetPaths(ref, project).some((p) => p.reference);
    if (asset.type === 'audio' || (isRef && audio)) {
      const mJob = queue({ kind: 'music', after: sound ? [sound.id] : [first] });
      if (isRef && asset.type === 'video') ids.push(mJob.id);
    }
    if (asset.type === 'video') ids.push(queue({ kind: 'motion', after: [first] }).id);
    if (asset.type === 'video' || asset.type === 'image') {
      const seen = queue({ kind: 'vision', after: [proxyJob.id, first] }).id;
      ids.push(seen);
      // The frames that were looked at, made searchable by what is in the picture, where the model for it is here.
      if (siglipLooks(defaultSiglipModelsDir(dataDir))) queue({ kind: 'visual-embed', after: [seen] });
    }
    if ((asset.type === 'video' || asset.type === 'image') && store.settingOf(project, 'vision.faces') === true) {
      const faces = queue({ kind: 'faces', after: [proxyJob.id, first] }).id;
      // Who is who is told by the finer reader, where its model is here.
      if (finerFacesHere(dataDir)) queue({ kind: 'faces-reid', after: [faces] });
    }
    // What happens in it, by the model on this Mac, where the owner turned that on: one step for the film, behind all else.
    if ((asset.type === 'video' || asset.type === 'image') && store.settingOf(project, LOOK_HERE) === true) store.enqueueJob({ project, ref: project, kind: 'look-here', later: true });
    // Frame prints, for finding where a screenshot came from (frame-lookup.mjs).
    if (asset.type === 'video' || asset.type === 'image') queue({ kind: 'prints', after: [proxyJob.id] });
    // Where its shots end, for footage that is edited already; nothing waits for it.
    if (asset.type === 'video') { const shots = queue({ kind: 'shots', after: [first] }).id; queue({ kind: 'marks', after: [shots] }); }
    // What moves in it, ten times a second (follow.mjs): what happens when, to the half second.
    if (asset.type === 'video') queue({ kind: 'follow', after: [proxyJob.id, first] });
    let seg = null;
    if (asset.type !== 'image') seg = queue({ kind: 'segment', after: ids });
    queue({ kind: 'hash', after: seg ? [seg.id] : ids });
  }

  async function scan(job) {
    const { folder, reference, skip: names = [], derived = false, from = null, still = false } = job.data;
    const skipped = [];
    const closed = [];
    const unread = [];
    let files;
    let top;
    // A folder that went since it was added, or one cut0 may not read, fails the scan with why: it is
    // never read as an empty one. A folder inside it that cannot be read is counted and named.
    // Nor is another folder a link put in its place since.
    try {
      if (shutWhy(folder, { dir: true }) === 'link') throw Object.assign(new Error('a link'), { code: 'ELOOP' });
      top = await fsp.realpath(folder);
      files = await listMedia(folder, { skip: [dataDir, keyDir].filter(Boolean), names, derived, skipped, closed, unread });
      if (still) files = await settled(store, job.project, files);
    } catch (e) { throw scanRefusal(e); }
    const report = progress(job);
    const probe = await actor('probe', 'ffprobe');
    let added = 0; // clips the film did not have
    let failed = 0;
    // What was left out, with why, named for the owner (why.mjs): the first NAMES_MAX of them.
    const left = closed.slice(0, NAMES_MAX).map((c) => ({ ...c, folder: true }));
    const kept = () => ({
      files: files.length, added, failed, skipped: skipped.length, closed: closed.length, kinds: unread.length,
      left: left.slice(0, NAMES_MAX), kind_names: unread.slice(0, NAMES_MAX),
    });
    const numbers = ownNumbers(store, job.project, files);
    try { for (const [i, file] of files.entries()) {
      // The folder was taken out of the film, or cut0 stops.
      if (jobSignalNow()?.aborted) throw Object.assign(new Error('stopped'), { name: 'AbortError' });
      // How many files were looked at, of how many: kept as the job's live progress too.
      report(i / Math.max(1, files.length), `probing ${i + 1} of ${files.length}`, { done: i, total: files.length });
      try {
        const real = await fsp.realpath(file);
        // The folder, or one in it, was made a link while its clips were read in.
        if (!inside(real, [top])) throw Object.assign(new Error('a link out of the folder: it is not read'), { why: 'link' });
        const sampled = (await contentId(real)).id;
        if (store.assetPaths(sampled, job.project).some((p) => p.path === real)) continue;
        const { id, full, known, split } = await resolveAsset(store, real, sampled, { project: job.project });
        if (split && store.assetPaths(id, job.project).some((p) => p.path === real)) continue;
        const here = store.inProject(job.project, id);
        const info = await inspect(real, 'path', { id });
        const { asset, added: isNew } = await ctx.takeIn(probe, job.project, { id, path: real, reference, type: info.type, probe: probeOf(info), own: numbers.of(file) });
        if (split) log(`scan: two files share content id ${sampled} but not their bytes: ${id} is its own asset`);
        if (full && !asset.full_hash && (!known || known === full)) store.assetHash(await actor('hash', 'sha256'), id, full);
        if (!here) added++;
        if (isNew) queueAsset(job.project, asset, job.id, { reference: !!reference, from });
      } catch (e) {
        // With ffprobe missing no file can be looked at: the scan stops and says that, not that the
        // files are at fault.
        if (e.missing || e.broken) throw Object.assign(e, { data: { ...kept(), failed: files.length - i } });
        failed++;
        const { why, error, saw } = await explain(e, { file });
        if (left.length < NAMES_MAX) left.push({ name: path.relative(folder, file), why, ...(saw ? { saw } : {}), ...(why === 'other' ? { said: error } : {}) });
        log(`scan: ${JSON.stringify(path.basename(file))}: ${e.message.split('\n')[0]}`);
      }
    } } finally { numbers.done(); }
    if (files.length) report(1, undefined, { done: files.length, total: files.length });
    return {
      note: `${filesSaid({ files: files.length, fresh: added, failed })}${skipped.length ? `; ${skipped.length} folders skipped` : ''}${closed.length ? `; ${closed.length} folder${closed.length === 1 ? '' : 's'} inside could not be read` : ''}${unread.length ? `; ${unread.length} of a kind cut0 does not read` : ''}`,
      data: kept(),
    };
  }

  async function proxy(job) {
    let asset = store.getAsset(job.ref);
    const file = sourceFile(job.project, asset.id);
    const hold = store.holdOf(asset.id, file);
    // A still in tiles that an older cut0 took one tile of for the whole (backfillTiles): its size is read again, and its pictures are made again.
    const anew = job.data?.whole === true && asset.type === 'image' && hold !== true; let probe = null;
    if (anew) {
      const { width, height, proxy: made, reasons, whole } = await inspect(file, 'path', { id: asset.id });
      if (whole) { probe = { width, height, proxy: made, reasons, whole }; asset = { ...asset, ...probe }; }
    }
    let m = withHold({ ...asset, path: file, hash: asset.id, hold: hold ?? undefined, reasons: asset.reasons ?? [], proxy: !!asset.proxy, plan: asset.plan });
    const env = await actor('proxy', 'ffmpeg');
    if (hold === true) {
      store.assetMedia(env, asset.id, { status: 'held', poster_status: 'held' });
      return { note: 'held: no proxy or poster is made' };
    }
    let soundStatus = asset.sound_status ?? asset.media?.sound_status ?? null;
    if (asset.type === 'video' || asset.type === 'audio') {
      const probed = await soundInfoOf(m);
      if (probed.undecodable) {
        soundStatus = 'no decoder';
        const reasons = m.reasons.includes('sound cannot be decoded') ? m.reasons : [...m.reasons, 'sound cannot be decoded'];
        m = { ...m, soundStream: null, sound_status: 'no decoder', reasons, proxy: true };
      } else if (m.soundStream === undefined) {
        m = { ...m, soundStream: probed.index };
      }
    }
    if (asset.type === 'audio' && soundStatus === 'no decoder') {
      store.assetMedia(env, asset.id, { status: 'no decoder', sound_status: 'no decoder', proxy: false, remux: false, reasons: m.reasons, note: 'sound cannot be decoded', poster_status: 'none' });
      return NO_DECODER;
    }
    let serve = file;
    let note = null;
    let tag = null;
    const remux = m.proxy && remuxHevc && remuxable(m);
    try {
      if (remux) {
        const made = await makeRemux(m, { proxyDir: dirs.proxies, log, onProgress: progress(job) });
        serve = made.out;
        note = made.note;
        if (made.sound_status) soundStatus = made.sound_status;
      } else if (m.proxy) {
        const proxySize = store.settingsOf?.(job.project)?.['proxy.size'] === '720p' ? '720p' : '1080p';
        const made = await makeProxy(m, { proxyDir: dirs.proxies, log, onProgress: progress(job), proxySize, anew });
        serve = made.out;
        note = made.note;
        tag = made.held_tag ?? null;
        if (made.sound_status) soundStatus = made.sound_status;
      }
    } catch (e) {
      if (asset.type === 'audio' && (isNoDecoderError(e) || /no sound stream ffmpeg can decode/i.test(e.message))) {
        const reasons = m.reasons.includes('sound cannot be decoded') ? m.reasons : [...m.reasons, 'sound cannot be decoded'];
        store.assetMedia(env, asset.id, { status: 'no decoder', sound_status: 'no decoder', proxy: false, remux: false, reasons, note: 'sound cannot be decoded', poster_status: 'none' });
        return NO_DECODER;
      }
      throw e;
    }
    const reasons = soundStatus === 'no decoder' && !m.reasons.includes('sound cannot be decoded') ? [...m.reasons, 'sound cannot be decoded'] : m.reasons;
    const update = {
      ...(probe ? { probe } : {}), status: 'ready', serve, proxy: !!m.proxy, remux: !!remux, reasons, note, held_tag: tag, poster_status: 'none',
      ...(soundStatus ? { sound_status: soundStatus } : {}),
    };
    if (asset.type !== 'audio') {
      try {
        const p = await makePoster({ ...m, hold: hold ?? undefined }, serve, { posterDir: dirs.posters, anew });
        Object.assign(update, { poster: p.out, poster_at: p.at, poster_status: 'ready' });
      } catch (e) {
        Object.assign(update, { poster_status: 'failed', poster_error: e.message.split('\n')[0] });
        // With no ffmpeg there is no still of any clip: the step failed for that, and can be tried again.
        if (e.missing || e.broken) { store.assetMedia(env, asset.id, update); throw e; }
      }
    }
    const holdNow = store.holdOf(asset.id, file);
    if (holdNow === true) {
      store.assetMedia(env, asset.id, { status: 'held', poster_status: 'held' });
      return { note: 'held: no proxy or poster is made' };
    }
    const wantTag = Array.isArray(holdNow) ? holdTag(holdNow) : null;
    if (tag !== wantTag) return { note: 'skipped stale proxy after hold changed' };
    store.assetMedia(env, asset.id, update);
    return { note: remux ? `remuxed (${reasons.join(', ')})` : m.proxy ? `proxy made (${reasons.join(', ')})` : 'plays as it is' };
  }

  async function hash(job) {
    const asset = store.getAsset(job.ref);
    if (asset.full_hash) return { status: 'skipped', note: 'already hashed' };
    const sha = await fullHash(sourceFile(job.project, asset.id));
    store.assetHash(await actor('hash', 'sha256'), asset.id, sha);
    return { note: 'hashed' };
  }

  // A post's media item: its proxy and poster, made with the hold on its file as it is now.
  async function postMedia(job) {
    const post = store.getPost(job.ref);
    const m = post?.media.find((x) => x.n === job.data.n);
    if (!m) return { status: 'skipped', note: 'the post or its media is gone' };
    const hold = store.holdOf(m.asset, m.source ?? m.path);
    if (hold === true) {
      store.postMediaUpdate(post.id, m.n, { status: 'held', poster_status: 'held' });
      return { note: 'held' };
    }
    const item = withHold({ ...m, hash: m.asset, hold: hold ?? undefined });
    const update = {};
    let served = m.path;
    try {
      if (item.proxy) {
        const made = await makeProxy(item, { proxyDir: dirs.proxies, log, onProgress: progress(job) });
        served = made.out;
        Object.assign(update, { serve: served, status: 'ready', note: made.note, ...(made.sound_status ? { sound_status: made.sound_status } : {}), held_tag: made.held_tag ?? null });
      } else Object.assign(update, { serve: m.path, status: 'ready', held_tag: null });
    } catch (e) {
      store.postMediaUpdate(post.id, m.n, { status: 'failed', error: String(e.stderr || e.message).split('\n')[0], poster_status: 'none' });
      throw e;
    }
    if (m.type !== 'audio') {
      try {
        const p = await makePoster(item, served, { posterDir: dirs.posters });
        Object.assign(update, { poster: p.out, poster_at: p.at, poster_status: 'ready' });
      } catch (e) {
        Object.assign(update, { poster_status: 'failed', poster_error: e.message.split('\n')[0] });
      }
    } else update.poster_status = 'none';
    store.postMediaUpdate(post.id, m.n, update);
    return { note: item.proxy ? 'proxy made' : 'plays as it is' };
  }

  // When a file was last written: for a camera's own file, or a copy that kept its time, when the recording
  // ended. Of the same file in several places the earliest, as a copy may have the time it was made.
  function writtenAt(files) {
    const at = files.flatMap((f) => { try { return [fs.statSync(f).mtimeMs]; } catch { return []; } }).filter((ms) => ms > 0);
    return at.length ? new Date(Math.floor(Math.min(...at) / 1000) * 1000).toISOString() : null;
  }

  // What the file says about itself: the camera and software and when it was taken (class D), and
  // where (class N: never through the door; the owner's own views show it). A still is read with
  // ImageIO, a movie or sound file from ffprobe's format tags. One that says no time at all has only the one
  // it was written at, which is kept apart: it is no day anybody filmed on until something else says so.
  // A date put beside the file goes before its own (sidecar.mjs).
  async function meta(job) {
    const asset = store.getAsset(job.ref);
    const file = asset && localFile(job.project, asset.id);
    // A file that went, or that cut0 may not open, is a failure with its reason; an asset that never
    // had a file here has none to read.
    if (asset && !file && store.assetPaths(asset.id, job.project).some((p) => p.path.startsWith('/'))) sourceFile(job.project, asset.id);
    if (!file) return { status: 'skipped', note: 'no file on this Mac to read (an asset by reference to a board or library)' };
    if (store.holdOf(asset.id, file) === true) return HELD;
    let m;
    let env;
    let written = null;
    const beside = await sidecarTaken(file);
    if (IMAGEIO_STILLS.has(path.extname(file).toLowerCase())) {
      const s = await extractor.meta(file);
      m = { camera: { make: s.make ?? null, model: s.model ?? null, software: s.software ?? null, lens: s.lens ?? null }, taken: s.taken ?? null, place: s.place ?? null };
      const v = await extractor.info();
      env = extractorActor('meta', 'ImageIO', `${v.extract}; macOS ${v.os}`);
    } else {
      const { stdout } = await run(...nicedCmd('ffprobe', ['-v', 'error', ...inputOf(file), '-print_format', 'json', '-show_format', '-show_streams']), { timeoutMs: 30000 });
      const probed = JSON.parse(stdout);
      m = metaOfTags(probed.format?.tags ?? {}, probed.streams ?? []);
      env = extractorActor('meta', 'ffprobe format tags', `ffmpeg ${await toolVersion()}`);
      if (!beside && !m.taken && !asset.taken && !asset.created) written = writtenAt([...new Set([file, ...store.assetPaths(asset.id, job.project).map((p) => p.path).filter((p) => p.startsWith('/'))])]);
    }
    if (beside) m.taken = beside;
    const run1 = store.startRun(env, job.project, { asset: asset.id, params: { reader: META_READER } });
    const day = typeof m.taken === 'string' && /^\d{4}-\d{2}-\d{2}/.test(m.taken) ? m.taken.slice(0, 10) : null;
    store.observe(run1, [
      { name: 'meta.camera', value: m.camera },
      ...(m.taken ? [{ name: 'meta.taken', value: { time: m.taken, day, ...(beside ? { from: 'sidecar' } : {}) } }] : []),
      ...(m.place ? [{ name: 'meta.place', value: m.place, class: 'N' }] : []),
      ...(written ? [{ name: 'meta.file', value: { written } }] : []),
    ]);
    const device = [m.camera.make, m.camera.model].filter(Boolean).join(' ');
    return { note: `${device || 'no camera named'}${m.taken ? `, taken ${day ?? m.taken}` : ''}${m.place ? ', with a place' : ''}` };
  }

  return { queueAsset, scan, proxy, hash, postMedia, meta };
}
