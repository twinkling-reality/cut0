// A made-up film as long as a whole one, for what its reads cost: 1,000 clips measured in full, 6 parts, 60
// versions of about 39 shots each, and the 42 cuts it was sent as, in a followed folder as an agent leaves them
// (work-folders/edit-lists.mjs): a folder for each cut with one edit list to a part. Most parts stand unchanged in
// several cuts and are one version there. Nothing in it is anyone's.
import { ownerPost } from './helpers.mjs';
import { makeRealSize, SIZE } from './real-size-made.mjs';
import { saver, wide } from './edit-lists-made.mjs';

const CUTS = 42;
const METHODS = ['match cut on the hands', 'jump cut', 'j-cut into the street', 'a slow push in', 'cut on the beat', 'cutaway to the boat'];

// d: a daemon that follows no folder yet (startTestDaemon, workFolders: false); work: an empty folder.
// Gives { project, clips, song, scenes, versions }.
export async function makeLargeFilm(d, work, { size = {}, cuts = CUTS } = {}) {
  const film = makeRealSize(d.store, { size: { ...SIZE, clips: 1000, versions: 1, shots: 39, reads: 6, whole: true, ...size } });
  const { project, clips } = film;
  const shots = size.shots ?? 39;
  const fileOf = (c) => `clip_${clips.indexOf(c)}.mov`;
  // A part as it was first cut, and as it is after `more` changes to it: each takes another clip for some shots and
  // another moment for others.
  const cutOf = (p, more) => Array.from({ length: shots }, (_, k) => {
    const turn = Math.floor((more + k) / 5);
    const c = clips[(p * 150 + k * 3 + (k % 5 === more % 5 ? turn : 0)) % clips.length];
    const from = (k * 3 + turn) % 4;
    return [fileOf(c), from, from + 2 + ((k * 7) % 5) / 2, `made up: it holds the ${['hands', 'boat', 'road', 'light'][k % 4]} a little longer`, k % 6 === 0 ? { trans_out: 'dissolve' } : k % 7 === 0 ? { speed: 50, src_out: (from + 1 + ((k * 7) % 5) / 4).toFixed(3) } : {}];
  });
  const save = saver(work);
  const at = Array(size.parts ?? SIZE.parts).fill(0);
  for (let n = 1; n <= cuts; n++) {
    if (n > 1) at[(n * 5) % at.length]++;
    for (const [p, more] of at.entries()) save(`cuts/sent/cut-v${n}/Part ${p + 1}.tsv`, wide(cutOf(p, more), { title: p ? null : 'A made-up film', song: 'song.wav' }), (cuts - n + 1) * 60);
  }
  // Some were written as a version file first, with what each shot is and how it is cut.
  for (let p = 0; p < at.length; p++) {
    save(`versions/part-${p + 1}-try.json`, JSON.stringify({ part: `Part ${p + 1}`, version: 'try', fps: 24, shots: cutOf(p, 99).map(([media, a, b, why], k) => ({ num: String(k + 1), media, in: a, out: b, what: 'a made-up shot', why, ...(k % 4 ? {} : { method: METHODS[(k / 4) % METHODS.length] }) })) }), 30);
  }
  // There is no file behind any clip: whatever a start would still measure of one is marked as done.
  const done = d.store.db.prepare("INSERT INTO jobs (project, ref, kind, status, after, progress, attempts, data, created, ended, resource, tier, waiting) VALUES (?, ?, ?, 'done', '[]', 1, 1, '{}', ?, ?, 'cpu', 2, 0)");
  const now = new Date().toISOString();
  d.store.atomic(() => {
    for (const c of clips) for (const kind of ['prints', 'twin']) done.run(project, c.id, kind, now, now);
    done.run(project, film.song, 'music', now, now);
  });
  await ownerPost(d, 'work_folder', { project, folder: work, on: true });
  d.workFolders.tick(true); await d.workFolders.idle(); d.workFolders.tick(true);
  const versions = d.store.listBranches({ project });
  // What is named for some of them beside their shots.
  for (const [i, b] of versions.entries()) if (i % 6 === 0) await ownerPost(d, 'link', { project, from: `cut0://branch/${b.id}`, to: ['montage', 'match-cut', 'hold'][(i / 6) % 3], relation: 'uses' });
  return { ...film, versions: versions.map((b) => b.id) };
}
