// Startup backfills, failed-job retries, and non-destructive layer re-analysis queuing.
import { DAMAGE } from '../damaged.mjs';
import { NO_DECODER_RE } from '../media.mjs';
import { heardHeld } from '../holds.mjs';
import { LATER_TIER } from '../store-schema.mjs';
import { stillsLimits } from '../stills-sent.mjs';
import { addressHere } from '../this-mac.mjs';
import { Refusal } from '../refusal.mjs';
import { defaultSiglipModelsDir, siglipLooks } from '../visual-search.mjs';
import { META_READER, META_TYPES, NO_LOOK_MODEL, NO_PICTURE_MODEL, NO_SPEECH_MODEL } from './common.mjs';
import { SHOTS } from '../clip-cuts.mjs';
import { MARKS } from '../clip-marks-told.mjs';
import { NO_FINER_FACES, finerFacesHere } from './handlers/faces.mjs';
import { LOOKS, stoppedByMac } from './second-look.mjs';
import { neverOf } from '../keep-out.mjs';
import { leftAside } from '../moments-read.mjs';

// Failures whose cause cut0 now handles: retryFailed queues these again unless asked for all. alone: cut0 tries these again
// by itself, once for each id.
export const HANDLED = [
  { id: 'stills', alone: true, re: /cannot identify image file|cannot read image/, kinds: ['visual-embed', 'faces-reid'], why: 'every still is given as a picture its reader opens' },
  { id: 'second look', alone: true, re: /not a movie this Mac can read/, kinds: LOOKS, why: 'whether the file or this Mac was at fault is looked at now' },
  { re: NO_DECODER_RE, why: 'a sound stream ffmpeg cannot decode is no longer mapped' },
  { re: /meta reads stills/, kinds: ['meta'], why: 'file details choose the reader by the file type' },
  { re: /not on whitelist/, kinds: ['meta'], why: 'file details skip assets with no file on this Mac' },
];

export const handledBy = (j) => HANDLED.find((h) => (!h.kinds || h.kinds.includes(j.kind)) && h.re.test(j.error ?? ''));

export const betterFor = (r) => HANDLED.find((h) => h.alone && h.id !== r.better && h.kinds.includes(r.kind) && h.re.test(r.error ?? '')) ?? null;

// Steps the Mac could not do just then: after how long they are tried again, four times as long each time, how often at
// most, and how many of a kind are queued at once.
const AGAIN_MS = 10 * 60 * 1000;
const AGAIN_MOST = 4;
const AT_ONCE = 40;

// What each kind's result feeds. After a retry these run again when they did not finish well;
// segment always runs again, as its inputs changed.
export const DOWNSTREAM = {
  proxy: ['vision', 'faces', 'prints', 'follow', 'segment'],
  loudness: ['segment'],
  sound: ['speech', 'segment'],
  speech: ['segment'],
  motion: ['segment'],
  vision: ['segment', 'visual-embed'],
};

export const LAYER_TYPES = {
  vision: ['video', 'image'],
  faces: ['video', 'image'],
  'faces-reid': ['video', 'image'],
  vlm: ['video'],
  'visual-embed': ['video', 'image'],
  motion: ['video'],
  loudness: ['video', 'audio'],
  sound: ['video', 'audio'],
  speech: ['video', 'audio'],
  music: ['audio', 'video'],
  meta: ['video', 'image', 'audio'],
  segment: ['video', 'audio'],
  prints: ['video', 'image'],
  shots: ['video'],
  marks: ['video'],
  follow: ['video'],
  moments: ['video'],
};

export function createBackfills(ctx, { wakeAll, trackLayerRun }) {
  const { store, extractor, dataDir, ownFile, localFile, canMeta, queueSpeechWithSegment } = ctx;

  function localByAsset() {
    const byAsset = new Map();
    for (const ap of store.db.prepare("SELECT asset, project, path FROM asset_paths WHERE path LIKE '/%' ORDER BY event").all()) {
      let arr = byAsset.get(ap.asset);
      if (!arr) { arr = []; byAsset.set(ap.asset, arr); }
      arr.push(ap);
    }
    return byAsset;
  }
  function findLocal(byAsset, project, asset, seen) {
    const paths = byAsset.get(asset) ?? [];
    for (const ap of paths) if (ap.project === project && ownFile(ap.path, seen)) return ap.path;
    for (const ap of paths) if (ap.project !== project && ownFile(ap.path, seen)) return ap.path;
    return null;
  }

  // Files ingested before the meta job existed, or read by an older reader that named no camera:
  // read what they say about themselves (again), behind all other work. Only local, unheld media files are queued, and none
  // whose reading failed for a reason cut0 kept: the owner tries those again, cut0 does not alone.
  function backfillMeta() {
    const rows = store.db.prepare(`SELECT DISTINCT p.project, p.asset, a.type FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type IN ('video', 'image', 'audio')
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'meta' AND j.ref = p.asset AND j.project = p.project AND (j.status IN ('queued', 'running')
        OR (j.status = 'failed' AND json_extract(j.data, '$.why') IS NOT NULL)))
      AND NOT EXISTS (SELECT 1 FROM observations o JOIN runs r ON r.id = o.run WHERE o.project = p.project AND o.asset = p.asset AND o.name = 'meta.camera'
        AND (json_extract(o.value, '$.make') IS NOT NULL OR json_extract(o.value, '$.model') IS NOT NULL OR coalesce(json_extract(r.params, '$.reader'), 1) >= ?))`).all(META_READER);
    if (!rows.length) return 0;
    const byAsset = localByAsset();
    const seen = new Map();
    const toQueue = [];
    for (const r of rows) {
      if (!META_TYPES.has(r.type)) continue;
      const file = findLocal(byAsset, r.project, r.asset, seen);
      if (!file || store.holdOf(r.asset, file) === true) continue;
      toQueue.push(r);
    }
    if (!toQueue.length) return 0;
    store.atomic(() => {
      for (const r of toQueue) store.enqueueJob({ project: r.project, ref: r.asset, kind: 'meta', later: true });
    });
    return toQueue.length;
  }

  // Videos and stills ingested before frame prints existed: print them too, once.
  function backfillPrints() {
    const rows = store.db.prepare(`SELECT DISTINCT p.project, p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type IN ('video', 'image')
      AND NOT EXISTS (SELECT 1 FROM observations o WHERE o.project = p.project AND o.asset = p.asset AND o.name = 'frame.prints')
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'prints' AND j.ref = p.asset AND j.project = p.project)`).all();
    for (const r of rows) {
      const proxy = store.jobFor('proxy', r.asset, r.project);
      store.enqueueJob({ project: r.project, ref: r.asset, kind: 'prints', after: proxy ? [proxy.id] : [] });
    }
    return rows.length;
  }

  // Videos and stills nobody made searchable by what is in the picture, when the model for it is here: the newest
  // first, behind all other work (LATER_TIER), once. One that was asked for before the model was here counts as
  // not asked for; one that is held, or whose file is not here, waits for a later start.
  function backfillPictures() {
    if (!siglipLooks(defaultSiglipModelsDir(dataDir))) return 0;
    const rows = store.db.prepare(`SELECT p.project, p.asset, max(p.event) AS came FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type IN ('video', 'image')
      AND NOT EXISTS (SELECT 1 FROM visual_embeddings v WHERE v.project = p.project AND v.asset = p.asset)
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'visual-embed' AND j.ref = p.asset AND j.project = p.project
        AND NOT (j.status = 'skipped' AND coalesce(j.note, '') LIKE ?))
      GROUP BY p.project, p.asset ORDER BY came DESC`).all(`${NO_PICTURE_MODEL}%`);
    if (!rows.length) return 0;
    const byAsset = localByAsset();
    const seen = new Map();
    const here = rows.filter((r) => {
      const file = findLocal(byAsset, r.project, r.asset, seen);
      return file && store.heldOf(r.asset) !== true && store.holdOf(r.asset, file) !== true;
    });
    if (!here.length) return 0;
    store.atomic(() => {
      for (const r of here) {
        const before = ['proxy', 'vision'].map((kind) => store.jobFor(kind, r.asset, r.project)?.id);
        store.enqueueJob({ project: r.project, ref: r.asset, kind: 'visual-embed', after: before, later: true });
      }
    });
    return here.length;
  }

  // Videos that name a camera and were searched for cuts before cut0 could tell that the camera itself wrote the file, where one was
  // found: that alone is asked now, once, behind all other work (handlers/shots.mjs). Where it did, the clip is one shot. What was
  // read on them stays as it is: words in the scene, as on a sign, stand nowhere else.
  function backfillWhose() {
    const rows = openOnes(store.db.prepare(`SELECT DISTINCT o.project, o.asset FROM projects p CROSS JOIN observations o ON o.project = p.id AND o.name = $name
      WHERE o.extractor <> 'cut0.probe' AND (json_array_length(o.value, '$.changes') > 0 OR json_array_length(o.value, '$.flashes') > 0)
      AND NOT EXISTS (SELECT 1 FROM observations n WHERE n.project = o.project AND n.asset = o.asset AND n.name = $name AND n.event > o.event)
      AND EXISTS (SELECT 1 FROM observations c WHERE c.project = o.project AND c.asset = o.asset AND c.name = 'meta.camera'
        AND (json_extract(c.value, '$.make') IS NOT NULL OR json_extract(c.value, '$.model') IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'shots' AND j.ref = o.asset AND j.project = o.project
        AND (j.status IN ('queued', 'running') OR json_extract(j.data, '$.whose')))`).all({ name: SHOTS }));
    if (rows.length) store.atomic(() => { for (const r of rows) store.enqueueJob({ project: r.project, ref: r.asset, kind: 'shots', data: { force: true, whose: true }, later: true }); });
    return rows.length;
  }

  // Videos ingested before cut0 looked for the shots inside them, and for what was put on them: once, behind all other
  // work (LATER_TIER), those that play in a cut before the rest.
  const backfillShots = () => laterLook('shots', SHOTS);
  const backfillMarks = () => laterLook('marks', MARKS);
  // Those of them whose file is on this Mac and that are not held.
  function openOnes(rows) {
    if (!rows.length) return rows;
    const byAsset = localByAsset(); const seen = new Map();
    return rows.filter((r) => { const file = findLocal(byAsset, r.project, r.asset, seen); return file && store.heldOf(r.asset) !== true && store.holdOf(r.asset, file) !== true; });
  }
  function laterLook(kind, name) {
    const rows = store.db.prepare(`SELECT p.project, p.asset, max(p.event) AS came FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type = 'video'
      AND NOT EXISTS (SELECT 1 FROM observations o WHERE o.project = p.project AND o.asset = p.asset AND o.name = ?)
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = ? AND j.ref = p.asset AND j.project = p.project)
      GROUP BY p.project, p.asset ORDER BY came DESC`).all(name, kind);
    if (!rows.length) return 0;
    const here = openOnes(rows);
    if (!here.length) return 0;
    const used = new Map([...new Set(here.map((r) => r.project))].map((project) => [project, playing(project)]));
    store.atomic(() => { for (const r of here) store.enqueueJob({ project: r.project, ref: r.asset, kind, data: used.get(r.project).has(r.asset) ? { used: true } : {}, later: true }); });
    return here.length;
  }
  // The clips that play in some cut of a film, by what its timelines place.
  function playing(project) {
    const out = new Set();
    for (const { value } of store.db.prepare("SELECT value FROM observations WHERE project = ? AND name = 'fcp.placement' ORDER BY event DESC LIMIT 60000").iterate(project)) for (const [id] of value.matchAll(/\ba[0-9a-f]{16}\b/g)) out.add(id);
    return out;
  }

  // Songs ingested before music analysis existed: measure them too, once.
  function backfillMusic() {
    const rows = store.db.prepare(`SELECT DISTINCT p.project, p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type = 'audio'
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'music' AND j.ref = p.asset AND j.project = p.project)`).all();
    for (const r of rows) {
      const sound = store.jobFor('sound', r.asset, r.project);
      store.enqueueJob({ project: r.project, ref: r.asset, kind: 'music', after: sound ? [sound.id] : [] });
    }
    return rows.length;
  }

  // Videos ingested before a new clip was looked at beside the ones of its length: look at those that have
  // one, once, behind all other work (LATER_TIER). Their analysis is there, so nothing is carried over: what is
  // won is that both count as one.
  function backfillCopies() {
    const rows = store.db.prepare(`SELECT DISTINCT p.project, p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type = 'video'
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'twin' AND j.ref = p.asset AND j.project = p.project)`).all();
    const toQueue = [];
    for (const project of new Set(rows.map((r) => r.project))) {
      const clips = store.listAssets(project, { type: 'video' }).map((a) => ({ id: a.id, duration: Number(a.duration) || 0 })).sort((x, y) => x.duration - y.duration);
      const near = new Set(clips.filter((c, i) => [clips[i - 1], clips[i + 1]].some((x) => x && Math.abs(x.duration - c.duration) <= 0.25)).map((c) => c.id));
      for (const r of rows) if (r.project === project && near.has(r.asset)) toQueue.push(r);
    }
    if (!toQueue.length) return 0;
    store.atomic(() => {
      for (const r of toQueue) store.enqueueJob({ project: r.project, ref: r.asset, kind: 'twin', later: true });
    });
    return toQueue.length;
  }

  // Clips that a cloud model described for another film before cut0 wrote that down for each film a file is in (copy.mjs
  // saidBefore): written for all of them now, clip by clip, so that nothing else waits for it. How many got something.
  async function backfillSaid({ stop = () => false } = {}) {
    const films = new Map(); // clip -> the films it was described for
    for (const r of store.db.prepare("SELECT DISTINCT project, asset FROM main.runs WHERE project IN (SELECT id FROM projects) AND extractor = 'cut0.vlm' AND asset IS NOT NULL AND json_extract(params, '$.backend') = 'cloud'").all()) films.set(r.asset, (films.get(r.asset) ?? new Set()).add(r.project));
    let n = 0;
    for (const { project, asset } of store.db.prepare('SELECT DISTINCT project, asset FROM asset_paths').all()) {
      const by = films.get(asset);
      if (!by || (by.size === 1 && by.has(project))) continue;
      await new Promise(setImmediate);
      if (stop()) return n;
      if (ctx.saidBefore(project, asset)) n++;
    }
    return n;
  }

  // A look at the pictures that an older cut0 left as failed because a busy Mac took longer than it waited
  // (the program was closed on it): taken up again, once, in the place it had.
  function takeUpLate() {
    const rows = store.db.prepare("SELECT id, project, ref, kind, tier FROM jobs WHERE kind = 'visual-embed' AND status = 'failed' AND error = 'siglip2 worker closed' ORDER BY id").all();
    let n = 0;
    store.atomic(() => {
      for (const r of rows) if (store.jobFor(r.kind, r.ref, r.project)?.id === r.id && store.retryJob(r.id, 'queued again: the Mac was too busy for it', { later: r.tier >= LATER_TIER })) n++;
    });
    return n;
  }
  // Steps that failed only because an older cut0 ran on this data for a while and has no such step: taken up
  // again by the cut0 that has it, behind all other work (LATER_TIER).
  function takeUpUnknown(has) {
    const rows = store.db.prepare("SELECT id, project, ref, kind FROM jobs WHERE status = 'failed' AND error = 'unknown job kind ' || kind ORDER BY id").all();
    let n = 0;
    store.atomic(() => {
      for (const r of rows) if (has(r.kind) && store.jobFor(r.kind, r.ref, r.project)?.id === r.id && store.retryJob(r.id, 'queued again: an older cut0 did not know this step', { later: true })) n++;
    });
    return n;
  }

  // Steps that failed for the state this Mac was in, which says nothing of the clip, and those a reader of this cut0 can do that
  // failed in an older one (HANDLED, alone): taken up again behind all other work. One of each kind goes first, the one
  // tried least, and once one of that kind went well since, the others follow, AT_ONCE at a time. Those of a clip whose small copy failed
  // so too wait for that. A start does not wait for the time of a try, and one before its time is not counted: cut0 may be started often.
  function takeUpStopped({ start = false, now = Date.now() } = {}) {
    const rows = store.db.prepare(`SELECT id, project, ref, kind, error, ended, json_extract(data, '$.why') AS why, coalesce(json_extract(data, '$.again'), 0) AS again, json_extract(data, '$.better') AS better FROM jobs j
      WHERE status = 'failed' AND kind IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM jobs x WHERE x.kind = j.kind AND x.ref IS j.ref AND x.project IS j.project AND x.id > j.id) ORDER BY id`).all(JSON.stringify(LOOKS))
      .map((r) => ({ ...r, by: betterFor(r), over: Date.parse(r.ended) + AGAIN_MS * 4 ** Math.min(r.again, AGAIN_MOST) <= now }))
      .filter((r) => r.by || stoppedByMac(r));
    const small = new Set(rows.filter((r) => r.kind === 'proxy' && r.again < AGAIN_MOST).map((r) => `${r.project} ${r.ref}`));
    // One that had all its tries has one more at a start, once the longest wait is over: the Mac, or cut0, may be another by then.
    const due = rows.filter((r) => (r.by || (r.again < AGAIN_MOST ? start || r.over : start && r.over)) && (r.kind === 'proxy' || !small.has(`${r.project} ${r.ref}`))).sort((a, b) => a.again - b.again || a.id - b.id);
    const going = store.db.prepare("SELECT 1 FROM jobs WHERE kind = ? AND status IN ('queued', 'running') AND json_extract(data, '$.again') IS NOT NULL LIMIT 1");
    const well = store.db.prepare("SELECT 1 FROM jobs WHERE kind = ? AND status = 'done' AND ended > ? LIMIT 1");
    const chosen = new Map();
    for (const kind of new Set(due.map((r) => r.kind))) {
      if (going.get(kind)) continue;
      const last = rows.filter((r) => r.kind === kind).map((r) => r.ended).sort().at(-1);
      for (const r of due.filter((x) => x.kind === kind).slice(0, well.get(kind, last) ? AT_ONCE : 1)) chosen.set(r.id, r);
    }
    if (!chosen.size) return 0;
    // What waited for the small copy goes with it, by retryFailed.
    const count = store.db.prepare("UPDATE main.jobs SET data = json_set(data, '$.again', ?, '$.better', ?) WHERE id = ?");
    store.atomic(() => { for (const r of chosen.values()) count.run(Math.min(AGAIN_MOST, r.again + (r.over && !r.by ? 1 : 0)), r.by?.id ?? r.better, r.id); });
    for (const project of new Set([...chosen.values()].map((r) => r.project))) retryFailed(project, { later: true, pick: (j) => (chosen.has(j.id) ? chosen.get(j.id).by?.why ?? 'this Mac could not do it then' : null) });
    return chosen.size;
  }
  // Videos an older cut0 kept as looked at though none of their pictures could be decoded: looked at again, once, behind all
  // other work. Of one that is held in part it may be right.
  function backfillUndecoded() {
    const rows = store.db.prepare(`SELECT j.project, j.ref FROM jobs j JOIN assets a ON a.id = j.ref
      WHERE j.kind = 'vision' AND j.status = 'done' AND j.note LIKE '0 frames,%' AND a.type = 'video'
      AND NOT EXISTS (SELECT 1 FROM jobs x WHERE x.kind = 'vision' AND x.ref = j.ref AND x.project = j.project AND x.id > j.id) ORDER BY j.id DESC`).all().filter((r) => !store.heldOf(r.ref) && store.getAsset(r.ref)?.duration > 1);
    store.atomic(() => {
      for (const { project, ref } of rows) {
        const looks = [store.enqueueJob({ project, ref, kind: 'vision', later: true })];
        const faces = store.jobFor('faces', ref, project);
        if (faces?.status === 'done' && /^0 unnamed/.test(faces.note ?? '')) looks.push(store.enqueueJob({ project, ref, kind: 'faces', later: true }));
        if (store.jobFor('visual-embed', ref, project)) store.enqueueJob({ project, ref, kind: 'visual-embed', after: [looks[0].id], later: true });
        store.enqueueJob({ project, ref, kind: 'segment', after: looks.map((j) => j.id), later: true });
      }
    });
    return rows.length;
  }

  // Videos with far fewer pictures decoded than are in the file, measured before cut0 looked where they are missing (damaged.mjs):
  // measured once more, behind all other work. One whose pictures are all to be had is only what its camera or an edit made of it.
  function backfillDamage() {
    const rows = store.db.prepare(`SELECT o.project, o.asset, json_extract(o.value, '$.frames') AS got, json_extract(a.data, '$.frames') AS has FROM observations o JOIN assets a ON a.id = o.asset
      WHERE o.name = 'motion.summary' AND a.type = 'video' AND json_extract(o.value, '$.frames') < 0.9 * json_extract(a.data, '$.frames')
      AND EXISTS (SELECT 1 FROM asset_paths p WHERE p.project = o.project AND p.asset = o.asset AND p.path LIKE '/%')
      AND NOT EXISTS (SELECT 1 FROM observations d WHERE d.project = o.project AND d.asset = o.asset AND d.name = ?)
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'motion' AND j.ref = o.asset AND j.project = o.project AND (j.status IN ('queued', 'running') OR json_extract(j.data, '$.gaps') = 1))
      GROUP BY o.project, o.asset`).all(DAMAGE).filter((r) => store.heldOf(r.asset) !== true && localFile(r.project, r.asset));
    store.atomic(() => { for (const { project, asset } of rows) store.enqueueJob({ project, ref: asset, kind: 'motion', data: { gaps: true }, later: true }); });
    return rows.length;
  }

  // Stills in tiles (HEIC, AVIF, DNG) taken in before cut0 asked macOS how large the whole is: one tile, or the small picture beside
  // them, was taken for it. Their size is read and their pictures are made again, once, behind all other work, and of the looks at
  // them only those that failed, as some readers opened no such file. What was looked at was read by macOS, so it was whole.
  function backfillTiles() {
    const rows = store.db.prepare(`SELECT DISTINCT p.project, a.id AS asset FROM assets a JOIN asset_paths p ON p.asset = a.id
      WHERE a.type = 'image' AND json_extract(a.data, '$.whole') IS NULL
      AND (json_extract(a.data, '$.codec') IN ('hevc', 'av1') OR lower(p.path) LIKE '%.heic' OR lower(p.path) LIKE '%.heif' OR lower(p.path) LIKE '%.avif' OR lower(p.path) LIKE '%.dng')
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'proxy' AND j.ref = a.id AND j.project = p.project AND (j.status IN ('queued', 'running') OR json_extract(j.data, '$.whole') = 1))`).all()
      .filter((r) => store.heldOf(r.asset) !== true && localFile(r.project, r.asset));
    store.atomic(() => {
      for (const { project, asset } of rows) {
        const after = [store.enqueueJob({ project, ref: asset, kind: 'proxy', data: { whole: true }, later: true }).id];
        for (const kind of ['vision', 'faces', 'faces-reid', 'visual-embed', 'prints']) if (store.jobFor(kind, asset, project)?.status === 'failed') store.enqueueJob({ project, ref: asset, kind, after, later: true });
      }
    });
    return rows.length;
  }

  // Prints an older cut0 kept as done though the neural engine had refused most pictures ("0 prints of 9 frames"): made again, once,
  // behind all other work. Now such a step fails and is tried again.
  function backfillRefusedPrints() {
    const rows = store.db.prepare(`SELECT j.project, j.ref, j.note FROM jobs j WHERE j.kind = 'prints' AND j.status = 'done' AND j.note LIKE '%could not be made'
      AND NOT EXISTS (SELECT 1 FROM jobs x WHERE x.kind = 'prints' AND x.ref = j.ref AND x.project = j.project AND x.id > j.id) ORDER BY j.id DESC`).all()
      .filter((r) => { const [, made, of] = /^(\d+) prints of (\d+) frames/.exec(r.note) ?? []; return made * 10 < of * 9 && store.heldOf(r.ref) !== true; });
    store.atomic(() => { for (const { project, ref } of rows) store.enqueueJob({ project, ref, kind: 'prints', data: { force: true }, later: true }); });
    return rows.length;
  }

  // Clips in which somebody talks and no word was heard, because this Mac named no model of speech just then: none was there yet, or
  // nobody was logged in. Where it names one now they are heard, the newest first. Who asks in them to stay out of the video is
  // found only so. The Mac is asked once, and only where such a clip is there.
  async function backfillWords() {
    const rows = store.db.prepare(`SELECT j.project, j.ref FROM jobs j WHERE j.kind = 'speech' AND j.status = 'skipped' AND j.note LIKE ?
      AND NOT EXISTS (SELECT 1 FROM jobs k WHERE k.kind = 'speech' AND k.ref = j.ref AND k.project = j.project AND k.id > j.id) ORDER BY j.id DESC`).all(`${NO_SPEECH_MODEL}%`);
    const seen = new Map(); const here = rows.filter((r) => { const file = localFile(r.project, r.ref, seen); return file && store.heldOf(r.ref) !== true && store.holdOf(r.ref, file) !== true; });
    if (!here.length) return 0;
    try { await extractor.speech([]); } catch (e) { if (e.code === 3) return 0; throw e; }
    store.atomic(() => { for (const r of here) queueSpeechWithSegment(r.project, r.ref); });
    wakeAll(); return here.length;
  }

  // Songs and transcripts whose newest run had other ranges silent than are held now: measure again.
  function remeasureHeard() {
    let n = 0;
    for (const r of store.db.prepare("SELECT DISTINCT project, ref FROM jobs WHERE kind = 'music'").all()) {
      const hold = store.heldOf(r.ref);
      const [beats] = store.listObservations({ project: r.project, asset: r.ref, name: 'music.beats' });
      if (hold === true || !beats) continue;
      const { muted = [], held = muted } = store.getRun(beats.run)?.params ?? {};
      if (!heardHeld(hold, muted) && !heardHeld(hold, held) && !heardHeld(held, hold)) continue;
      store.enqueueJob({ project: r.project, ref: r.ref, kind: 'music' });
      n++;
    }
    const seenSpeech = new Set();
    for (const r of store.db.prepare("SELECT project, asset, params FROM runs WHERE extractor = 'cut0.speech' AND asset IS NOT NULL ORDER BY event DESC").all()) {
      const key = `${r.project}\u0000${r.asset}`;
      if (seenSpeech.has(key)) continue;
      seenSpeech.add(key);
      const hold = store.heldOf(r.asset);
      if (hold === true) continue;
      const { muted = [], held = muted } = JSON.parse(r.params || '{}');
      if (!heardHeld(hold, muted) && !heardHeld(hold, held) && !heardHeld(held, hold)) continue;
      queueSpeechWithSegment(r.project, r.asset);
      n++;
    }
    return n;
  }

  // Who is who is told by the finer face reader, and clips it has not read show nobody: those that came in
  // before cut0 asked for it by itself, or before its model was here, or that were looked at while it was not, the
  // newest first, once. project: one, or all where faces are looked for.
  function backfillFinerFaces(only = null) {
    if (!finerFacesHere(dataDir)) return 0;
    const rows = store.db.prepare(`SELECT p.project, p.asset, max(p.event) AS came FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.path LIKE '/%' AND a.type IN ('video', 'image') AND (?1 IS NULL OR p.project = ?1)
      AND NOT EXISTS (SELECT 1 FROM observations o WHERE o.project = p.project AND o.asset = p.asset AND o.name = 'vision.faces_reid')
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'faces-reid' AND j.ref = p.asset AND j.project = p.project
        AND NOT (j.status = 'skipped' AND coalesce(j.note, '') LIKE ?2))
      GROUP BY p.project, p.asset ORDER BY came DESC`).all(only, `${NO_FINER_FACES}%`);
    if (!rows.length) return 0;
    const byAsset = localByAsset();
    const seen = new Map();
    const here = rows.filter((r) => {
      if (store.settingOf(r.project, 'vision.faces') !== true) return false;
      const file = findLocal(byAsset, r.project, r.asset, seen);
      return file && store.heldOf(r.asset) !== true && store.holdOf(r.asset, file) !== true;
    });
    store.atomic(() => {
      for (const r of here) {
        const before = ['proxy', 'vision', 'faces'].map((kind) => store.jobFor(kind, r.asset, r.project)?.id);
        store.enqueueJob({ project: r.project, ref: r.asset, kind: 'faces-reid', after: before, later: true });
        ctx.waitForSource?.(r.project, r.asset, 'faces-reid');
      }
    });
    return here.length;
  }

  function backfillFaces(project) {
    if (store.settingOf(project, 'vision.faces') !== true) return 0;
    const rows = store.db.prepare(`SELECT DISTINCT p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset
      WHERE p.project = ? AND p.path LIKE '/%' AND a.type IN ('video', 'image')
      AND NOT EXISTS (SELECT 1 FROM observations o WHERE o.project = p.project AND o.asset = p.asset AND o.name = 'vision.faces')
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'faces' AND j.ref = p.asset AND j.project = p.project AND j.status IN ('queued', 'running'))`).all(project);
    let n = 0;
    for (const r of rows) {
      if (store.heldOf(r.asset) === true) continue;
      const proxy = store.jobFor('proxy', r.asset, project);
      store.enqueueJob({ project, ref: r.asset, kind: 'faces', after: proxy ? [proxy.id] : [] });
      n++;
    }
    for (const r of rows) ctx.waitForSource?.(project, r.asset, 'faces');
    if (backfillFinerFaces(project) || n) wakeAll();
    return n;
  }

  // Queue a project's failed jobs again: those whose cause is now handled, all of them, or those
  // `pick` gives a reason for (again.mjs: what was put right since). Only the newest run of a step is
  // queued: one that has finished since is never run again. later: behind all other work.
  function retryFailed(project, { all = false, pick = null, later = false } = {}) {
    const failed = store.listJobs({ project, status: 'failed', limit: 1e6 });
    const out = { project, all, requeued: 0, by_kind: {}, then: 0, left: {}, causes: {} };
    const picked = [];
    const metaSeen = new Map();
    for (const j of failed) {
      const why = all ? 'retried with every failed job' : pick ? pick(j) : handledBy(j)?.why;
      if (!why || store.jobFor(j.kind, j.ref, j.project)?.id !== j.id) { out.left[j.kind] = (out.left[j.kind] ?? 0) + 1; continue; }
      if (j.kind === 'meta' && !canMeta(j.project, store.getAsset(j.ref), metaSeen)) { out.left[j.kind] = (out.left[j.kind] ?? 0) + 1; continue; }
      picked.push({ job: j, why });
    }
    store.atomic(() => {
      const queued = new Set();
      for (const { job, why } of picked) {
        if (!store.retryJob(job.id, `queued again: ${why}`, { later })) continue;
        queued.add(job.id);
        out.requeued++;
        out.by_kind[job.kind] = (out.by_kind[job.kind] ?? 0) + 1;
        out.causes[why] = (out.causes[why] ?? 0) + 1;
      }
      const todo = picked.filter((p) => queued.has(p.job.id)).map((p) => p.job);
      const seen = new Set(todo.map((j) => j.id));
      while (todo.length) {
        const j = todo.shift();
        for (const kind of DOWNSTREAM[j.kind] ?? []) {
          const last = store.jobFor(kind, j.ref, j.project);
          if (!last || last.status === 'running') continue;
          let next = last;
          if (last.status !== 'queued') {
            if (kind !== 'segment' && last.status === 'done') continue;
            next = store.enqueueJob({ project: j.project, ref: j.ref, kind, data: last.data, later });
            if (next.id !== last.id) out.then++;
          }
          store.waitOn(next.id, j.id);
          if (!seen.has(next.id)) { seen.add(next.id); todo.push(next); }
        }
      }
    });
    wakeAll();
    return out;
  }

  // Measure one specific analysis layer again across a project or chosen assets.
  // Nothing is thrown away: each run appends a new run record and observations to the event log.
  function reanalyseLayer(project, layer, {
    assets = null, downstream = false, backend = 'local', pass = 'clip',
    cap_usd = null, local_server_url = null, max_frames = null,
    force = false, again = false, concurrency = 1, items = null, auto_server = undefined, but = null, in_order = false,
  } = {}) {
    const allowedTypes = LAYER_TYPES[layer];
    if (!allowedTypes) {
      throw new Refusal({ field: 'layer', fix: `unknown analysis layer ${JSON.stringify(layer)}; use one of ${Object.keys(LAYER_TYPES).join(', ')}` });
    }
    store.needProject(project);
    if ((layer === 'faces' || layer === 'faces-reid') && store.settingOf(project, 'vision.faces') !== true) {
      return { project, layer, queued: 0, skipped: 0, jobs: [], note: 'vision.faces is off for this project' };
    }
    if (layer === 'vlm') {
      if (backend !== 'local' && backend !== 'cloud') {
        throw new Refusal({ field: 'backend', fix: 'backend is "local" or "cloud".' }, 422);
      }
      if (backend === 'cloud' && store.settingOf(project, 'vlm.cloud') !== true) {
        throw new Refusal({ field: 'vlm.cloud', fix: `cloud VLM is off for project ${project}. Enable owner setting vlm.cloud to allow downscaled unheld keyframes.` }, 403);
      }
      if (backend === 'cloud') {
        // The owner's two numbers are the most there is: less may be asked for, never more.
        const mine = stillsLimits(store, project);
        const bad = [];
        if (cap_usd !== null && !(typeof cap_usd === 'number' && cap_usd >= 0 && cap_usd <= mine.cap_usd)) bad.push({ field: 'cap_usd', fix: `cap_usd is a number of dollars up to ${mine.cap_usd}, where the owner set this film's stop: ask for less, or leave it out.` });
        if (max_frames !== null && !(Number.isInteger(max_frames) && max_frames >= 1 && max_frames <= mine.stills_max)) bad.push({ field: 'max_frames', fix: `max_frames is a whole number from 1 to ${mine.stills_max}, the most stills of a clip the owner lets go: ask for fewer, or leave it out.` });
        if (bad.length) throw new Refusal(bad, 422);
      }
      if (local_server_url && !addressHere(local_server_url)) {
        throw new Refusal({ field: 'local_server_url', fix: 'local_server_url is the address of a program on this Mac: http://127.0.0.1:<port>.' }, 422);
      }
    }
    const filterSet = Array.isArray(assets) && assets.length ? new Set(assets) : null;
    const seen = new Map();
    const all = store.listAssets(project).filter((a) => allowedTypes.includes(a.type) && (!filterSet || filterSet.has(a.id)));

    // The whole film described by Claude, as the owner starts it: once at a time, so that no clip is paid for twice,
    // and those his Settings said (handlers/vlm.mjs), so that the number he saw is the number that goes: only the clips
    // that no cloud model has described, or with `again` also those that another one did.
    let only_new = false;
    if (layer === 'vlm' && backend === 'cloud' && pass === 'clip' && !filterSet && !(Array.isArray(items) && items.length) && Number(concurrency) > 1) {
      if (ctx.cloudGoing(project).length) throw new Refusal({ field: 'layer', fix: 'Claude is describing clips of this film already. Stop it first, or wait until it is done.' }, 409);
      if (force !== true) { only_new = again !== true; items = ctx.cloudPlan(project).items[only_new ? 'only_new' : 'all']; }
      if (items && !items.length) return { project, layer, backend, pass, queued: 0, skipped: 0, jobs: [], note: 'No clip of this film is left for this model to describe.' };
    }

    // Moments with no range named are several questions a clip (vlm.mjs): one program answers them all, so the model is loaded once.
    if (layer === 'vlm' && ((Number(concurrency) || 1) > 1 || (Array.isArray(items) && items.length) || (backend === 'local' && pass === 'moment'))) {
      const assetMap = new Map(all.map((a) => [a.id, a]));
      const rawTargets = Array.isArray(items) && items.length
        ? items
        : all.map((a) => ({ asset: a.id }));
      const validItems = [];
      let skipped = 0;
      for (const it of rawTargets) {
        const aid = typeof it === 'string' ? it : it?.asset;
        const a = assetMap.get(aid) ?? store.getAsset(aid);
        if (!a || a.type !== 'video' || !store.inProject(project, a.id)) { skipped++; continue; }
        const file = localFile(project, a.id, seen);
        if (!file || store.holdOf(a.id, file) === true || store.heldOf(a.id) === true) { skipped++; continue; }
        validItems.push(Array.isArray(it?.moment_range) ? { asset: a.id, moment_range: it.moment_range } : { asset: a.id });
      }
      const job = validItems.length
        ? store.enqueueJob({
          project,
          ref: `vlm-${backend}-${pass}-${Date.now()}`,
          kind: 'vlm-batch',
          data: {
            backend,
            pass,
            ...(cap_usd != null ? { cap_usd } : {}),
            local_server_url,
            ...(auto_server !== undefined ? { auto_server: auto_server !== false } : {}),
            ...(max_frames != null ? { max_frames } : {}),
            force: force === true,
            ...(only_new ? { only_new } : {}),
            concurrency: Number(concurrency) || 1,
            items: validItems,
          },
        })
        : null;
      if (job) wakeAll();
      return {
        project,
        layer: 'vlm',
        backend,
        pass,
        queued: validItems.length,
        skipped,
        jobs: job ? [job.id] : [],
        preserves_history: true,
        line: `Queued ${backend} ${pass} VLM batch for ${validItems.length} target${validItems.length === 1 ? '' : 's'} in ${project} (${skipped} skipped; previous runs kept).`,
      };
    }

    // One step for all of them, which goes on where it was (handlers/moments.mjs).
    if (layer === 'moments') {
      if (!ctx.lookMoving.here()) throw new Refusal({ field: 'layer', fix: `${NO_LOOK_MODEL}.` }, 409);
      // In the order they were named, those that are here.
      const here = new Map(all.map((a) => [a.id, a])); const mine = filterSet ? [...filterSet].map((id) => here.get(id)).filter(Boolean) : all; const aside = leftAside(store, project, but); const never = filterSet ? new Map() : neverOf(store, project);
      const may = mine.filter((a) => store.heldOf(a.id) !== true && never.get(a.id) !== true); const open = may.filter((a) => !aside.has(a.id));
      const job = open.length ? ctx.lookMoving.queue(project, filterSet ? open.map((a) => a.id) : null, { but, inOrder: in_order === true }) : null; if (job) wakeAll();
      return { project, layer, queued: open.length, skipped: mine.length - open.length, ...(but ? { left_out: may.length - open.length } : {}), jobs: job ? [job.id] : [], ...(job?.data?.few ? { few: true } : {}), ...(job?.data?.in_order ? { in_order: true } : {}), preserves_history: true };
    }

    const jobs = [];
    let skipped = 0;
    store.atomic(() => {
      for (const a of all) {
        const file = localFile(project, a.id, seen);
        if (!file || store.holdOf(a.id, file) === true) { skipped++; continue; }
        if (layer === 'music' && a.type === 'video' && !store.assetPaths(a.id, project).some((p) => p.reference)) { skipped++; continue; }
        const proxy = store.jobFor('proxy', a.id, project);
        const after = ['vision', 'faces', 'faces-reid', 'visual-embed', 'prints', 'follow'].includes(layer) && proxy && ['queued', 'running'].includes(proxy.status) ? [proxy.id] : [];
        const data = layer === 'vlm'
          ? { backend, pass, ...(cap_usd != null ? { cap_usd } : {}), local_server_url, ...(max_frames != null ? { max_frames } : {}), force: force === true }
          : layer === 'visual-embed'
            ? { force: force === true }
            : undefined;
        const job = store.enqueueJob({ project, ref: a.id, kind: layer, after, ...(data ? { data } : {}) });
        jobs.push(job.id);
        if (downstream && DOWNSTREAM[layer]?.includes('segment') && a.type !== 'image') {
          store.enqueueJob({ project, ref: a.id, kind: 'segment', after: [job.id] });
        }
      }
      // A copy waits for the clip it is a copy of, and takes over what is found there.
      for (const a of all) ctx.waitForSource?.(project, a.id, layer);
    });
    const progressKey = jobs.length >= 2 && trackLayerRun ? trackLayerRun({ project, layer, jobIds: jobs, skipped }) : null;
    if (jobs.length) wakeAll();
    return {
      project,
      layer,
      ...(layer === 'vlm' ? { backend, pass } : {}),
      queued: jobs.length,
      skipped,
      jobs,
      ...(progressKey ? { progress_key: progressKey } : {}),
      preserves_history: true,
      line: `Queued ${jobs.length} ${layer} re-analysis job${jobs.length === 1 ? '' : 's'} in ${project} (${skipped} skipped; previous runs kept).`,
    };
  }

  return {
    backfillMeta,
    backfillPrints,
    backfillPictures,
    backfillShots,
    backfillMarks,
    backfillWhose,
    backfillMusic,
    backfillWords,
    backfillSaid,
    remeasureHeard,
    backfillCopies,
    takeUpUnknown,
    takeUpLate,
    takeUpStopped,
    backfillUndecoded,
    backfillRefusedPrints,
    backfillDamage,
    backfillTiles,
    backfillFaces,
    backfillFinerFaces,
    retryFailed,
    reanalyseLayer,
  };
}
