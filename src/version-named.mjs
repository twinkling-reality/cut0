// A version by the name it goes by. The person, the letter that came with it, its file and an agent's own list all say "cut-3"; cut0's own names for
// versions are ids (b12, x3). Wherever a version is asked for (timeline-expand.mjs resolveRef) such a name is read here, and here alone: a whole
// cut by the name it was sent under, else an export by its name, else a version of a part by its label. One that is of nothing, or of two,
// is answered with those there are, by name and id.
import fs from 'node:fs';
import { parseEditTableTsv } from './edit-table-parse.mjs';
import { asTyped } from './own-film.mjs';
import { Refusal } from './refusal.mjs';
import { readSentFilmTimeline, readSentLedger } from './sent-films.mjs';
import { ZERO } from './scene-tree.mjs';
import { seconds } from './time.mjs';

const MOST = 6;
const HOW = 'A version is a cut by the name it was sent under, or b<n> of a part, x<n> of an export, sc<n>, "film", or the asset id of a Final Cut sequence.';
// "renders/cut-3-phone.mp4" is cut-3: a name may be given as the file it lies in. An address of cut0's is no file, and its last piece names another thing.
const plain = (s) => { const t = String(s).trim(); return (/^cut0:/i.test(t) ? t : t.split(/[\\/]/).at(-1).replace(/\.(?:mp4|mov|m4v|fcpxml|tsv)$/i, '')).toLowerCase(); };
const listed = (xs) => `${xs.slice(-MOST).join(', ')}${xs.length > MOST ? ` and ${xs.length - MOST} before` : ''}`;

// { cut: its name } or { ref: an id } of what is called so, as far as this reader is told of it. What it needs of timeline-expand.mjs is handed to it.
export function versionNamed(ctx, given, field, scope, { exportScopeAtWrite }) {
  // A name that reads like the id of something in another film is a name here still (own-film.mjs).
  const said = asTyped(given);
  const { store, project, reader } = ctx; const want = plain(said); const inScope = (x) => { if (!scope) return true; const own = exportScopeAtWrite(store, x.id, x.author); return !!own && own.project === project && own.scenes.size > 0 && [...own.scenes].every((s) => scope.scenes.has(s)); };
  const cuts = readSentLedger(store, project, { words: false }).films.map((f) => f.name); const of = (names) => names.filter((n) => plain(n) === want); const cut = cuts.includes(said) ? [said] : of(cuts).length ? of(cuts) : want.endsWith('-phone') ? cuts.filter((n) => `${plain(n)}-phone` === want) : [];
  if (cut.length === 1) { if (scope) throw new Refusal({ field, fix: `${cut[0]} is a whole cut, and outside your scene scope.` }, 403); return { cut: cut[0] }; }
  const exports = store.listExports(project).filter(inScope).map((x) => ({ id: x.id, name: x.name })); const branches = store.listBranches({ project }).filter((b) => b.label && (reader.owner || reader.seen(project, b.class)) && (!scope || scope.scenes.has(b.scene))).map((b) => ({ id: b.id, name: b.label, scene: b.scene }));
  for (const some of [exports, branches]) {
    const hit = some.filter((x) => x.name && plain(x.name) === want); if (hit.length === 1) return { ref: hit[0].id };
    if (hit.length > 1) throw new Refusal({ field, fix: `${hit.length} versions are called ${JSON.stringify(said)}: ${listed(hit.map((x) => `${x.id}${x.scene ? ` in ${x.scene}` : ''}`))}. Give the id of the one you mean.` }, 409);
  }
  const there = [scope || !cuts.length ? null : `cuts that were sent: ${listed(cuts)}`, exports.length ? `exports: ${listed(exports.map((x) => `${x.id} ${JSON.stringify(x.name)}`))}` : null, branches.length ? `versions of parts: ${listed(branches.map((x) => `${x.id} ${JSON.stringify(x.name)}`))}` : null].filter(Boolean);
  throw new Refusal({ field, fix: `${JSON.stringify(said)} is no version in ${project}. ${there.length ? `There are ${there.join('; ')}.` : 'There is none yet.'} ${HOW}` });
}

// A cut that was sent, as resolveRef gives any version: its shots in their order and what is heard, from the lists that were kept of it.
export function timelineOfCut(ctx, name, field, { itemOfShot }) {
  const { store, project } = ctx; const tl = readSentFilmTimeline(store, project, { name, lists: true }); const rate = seconds(tl.fps);
  if (!tl.shots.length) throw new Refusal({ field, fix: `cut0 knows that ${name} was sent, and does not find its lists any more: ask for the versions of its parts, from cut0://story/${project}.` }, 409);
  const hole = (from, to, unread) => ({ item: null, kind: unread ? 'clip' : 'gap', at: seconds(from), end: seconds(to), duration: seconds(to).sub(seconds(from)), asset: null, libAsset: null, sourceIn: null, sourceOut: null, audioAsset: null, audioLibAsset: null, audioIn: null, audioOut: null, held: false, retimed: false, enabled: true, rate, scene: null });
  const play = (s) => (s.asset && s.src_in_s !== null && s.src_out_s > s.src_in_s ? itemOfShot(ctx, { asset: s.asset, at: s.film_in_s, end: s.film_out_s, in: s.src_in_s, out: s.src_out_s, shot: s.index }, ZERO, null) : null);
  const items = []; let at = 0; const to = (t) => { if (t > at + 1e-3) items.push(hole(at, t, true)); };
  for (const s of tl.shots) { to(s.film_in_s); items.push(s.kind === 'pic' ? { ...play(s) ?? hole(s.film_in_s, s.film_out_s, true), rate } : hole(s.film_in_s, s.film_out_s, false)); at = Math.max(at, s.film_out_s); } to(tl.duration_s);
  // What is heard: the sound of a shot that has not been muted, and every row of sound.
  const audioTracks = []; const songs = []; const byRow = new Map(tl.shots.map((s) => [`${s.part}\n${s.rec_in}`, s])); const sound = (it, r) => audioTracks.push({ at: it.at, end: it.end, asset: it.asset, libAsset: it.libAsset, sourceIn: it.sourceIn, sourceOut: it.sourceOut, held: it.held, retimed: false, ...(r.role ? { role: r.role } : {}), ...(typeof r.level_db === 'number' ? { volume_db: r.level_db } : {}) });
  const assetOf = tl.clip_of; for (const p of tl.parts) {
    if (!p.list || !fs.existsSync(p.list)) continue;
    for (const r of parseEditTableTsv(fs.readFileSync(p.list, 'utf8')).rows) {
      if (r.kind === 'pic' && !r.lane) { const s = byRow.get(`${p.name}\n${r.rec_in}`); const it = s && r.level_db !== 'mute' ? play(s) : null; if (it && it.sourceIn) sound(it, r); continue; }
      if (r.kind !== 'snd' || r.level_db === 'mute' || !(r.rec_out > r.rec_in)) continue; const it = play({ asset: assetOf(r.file || '', r.media || ''), film_in_s: p.start_s + r.rec_in / tl.fps, film_out_s: p.start_s + r.rec_out / tl.fps, src_in_s: Number.isFinite(r.src_in) ? r.src_in : null, src_out_s: r.src_out }); if (!it) continue;
      sound(it, r); if (r.role === 'music' && !it.held) songs.push({ asset: it.asset, songIn: it.sourceIn, filmIn: it.at, filmOut: it.end });
    }
  }
  return { ref: name, kind: 'cut', label: name, direction: null, why: null, scene: null, rate, duration: seconds(tl.duration_s), items, audioTracks, overlays: [], transitions: [], songs };
}
