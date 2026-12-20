// The versions of one part against what the film has there: for each version the shot its
// picture is of, how many shots and seconds it has more or fewer, and where its music comes in. The
// Film screen says these under a version whose maker left no words of its own, and shows that shot.
//
//   GET /api/board/shots/against?project=<id>&part=<part>   owner board read
//
// The picture is the first shot that stands where the film plays another one, then the first whose range
// or look differs, else the version's first shot; one another version of the part already shows gives
// way to the next that differs, so two versions do not share a picture while they differ.
// Only what cut0 holds is said: a version whose music cut0 does not know has `music` null.
import { Refusal, checkProjectId } from './refusal.mjs';
import { round6 } from './records.mjs';
import { seconds } from './time.mjs';
import { createProjectContext, filmForReader, resolveRef } from './compare.mjs';
import { copyIndexOf } from './copies.mjs';
import { matchShots, changesOf, removedOf } from './work-folders/changes.mjs';
import { loadShotSignals, computeActionFrame } from './shots.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
// A song that comes in within this of the same moment comes in where it did.
const SAME_MOMENT_S = 0.25;
const num = (q) => (q === null || q === undefined ? null : round6(q.toNumber()));
const timed = (s) => typeof s.in === 'number' && typeof s.out === 'number' && s.out > s.in;

// Whether an asset is music: cut0 measured a song in it.
function songsOf(store, project) {
  const q = store.db.prepare("SELECT 1 FROM observations WHERE project = ? AND asset = ? AND name LIKE 'music.%' LIMIT 1");
  const known = new Map();
  return (asset) => { if (!known.has(asset)) known.set(asset, !!q.get(project, asset)); return known.get(asset); };
}

// Where the music of a laid out version starts: { asset, at_s }, { none: true } when it is cut in Final Cut
// without any, null when cut0 does not know (ranges alone name no song; sound it has not heard may be one).
function musicOf(ctx, isSong, read, whole) {
  const sounds = read.audioTracks.filter((t) => ctx.assetOf(t.asset ?? t.libAsset)?.type === 'audio' || t.role === 'music');
  const named = (t) => t.role === 'music' || (t.roles ?? []).some((r) => /^music\b/i.test(String(r))) || isSong(t.asset) || (t.libAsset && isSong(t.libAsset));
  const first = [...read.songs.map((s) => ({ asset: s.asset, at_s: num(s.filmIn) })), ...sounds.filter(named).map((t) => ({ asset: t.asset ?? t.libAsset, at_s: num(t.at) }))]
    .sort((a, b) => a.at_s - b.at_s)[0];
  return first ?? (whole && !sounds.length ? { none: true } : null);
}

export function versionsAgainst(store, project, part, { followed = null } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const at = store.sceneFor(project, part, 'part');
  const ctx = createProjectContext(store, project, OWNER_READER);
  const film = filmForReader(ctx);
  const node = film.nodes.get(at?.id);
  if (!node) throw new Refusal({ field: 'part', fix: `no part ${JSON.stringify(part)} in the film of project ${project}.` }, 404);
  const { canonicalOf } = copyIndexOf(store, project);
  const same = (id) => (id ? canonicalOf.get(id) ?? id : id);
  const isSong = songsOf(store, project);

  // A version as a list of shots, in seconds of their clips, with its length, its music and its sound.
  const ofFile = (f) => {
    const placed = f.frame > 0 && f.shots.length && f.shots.every((s) => Array.isArray(s.rec));
    const length = placed ? (Math.max(...f.shots.map((s) => s.rec[1])) - Math.min(...f.shots.map((s) => s.rec[0]))) * f.frame
      : f.shots.length && f.shots.every(timed) ? f.shots.reduce((n, s) => n + s.out - s.in, 0) : null;
    return { shots: f.shots.map((s) => ({ ...s, clip: s.asset ?? null, asset: same(s.asset) })), duration_s: length === null ? null : round6(length), frame: f.frame };
  };
  const ofRead = (read, whole) => ({
    shots: read.items.filter((x) => x.enabled !== false && x.kind !== 'transition' && x.kind !== 'gap').sort((a, b) => a.at.cmp(b.at) || a.end.cmp(b.end)).map((x) => {
      const clip = x.asset ?? x.libAsset ?? null;
      return { clip, asset: same(clip), ...(clip ? {} : { media: x.kind }), ...(x.sourceIn !== null && x.sourceOut !== null ? { in: num(x.sourceIn), out: num(x.sourceOut) } : {}) };
    }),
    duration_s: num(read.duration), frame: read.rate ? 1 / read.rate.toNumber() : 0,
    music: musicOf(ctx, isSong, read, whole),
    sound: JSON.stringify(read.audioTracks.map((t) => [same(t.asset ?? t.libAsset), num(t.at), num(t.end), num(t.sourceIn), t.volume_db ?? null])),
  });
  const ofBranch = (b) => {
    const file = followed?.versionOf(project, b.id) ?? null;
    if (file?.shots.length) return { ...ofFile(file), music: b.song ? { asset: b.song.asset, at_s: num(seconds(b.song.film_in ?? 0)) } : null, sound: null };
    return ofRead(resolveRef(ctx, film, b.id, 'part'), !!b.sequence);
  };

  // What the film has there: the version the owner picked, as it is now; the version made after the cut the film
  // itself plays (scene-tree.mjs filmOf: made); else the film itself.
  const branches = [...film.branchesById.values()].filter((b) => b.scene === node.id);
  const picked = node.pick?.version?.branch ? film.branchesById.get(node.pick.version.branch) ?? null : null;
  const made = !picked && node.made && node.plays !== 'nothing' ? film.branchesById.get(node.made.branch) ?? null : null;
  const inFilm = (picked ?? made)?.id ?? null;
  const plays = node.plays === 'nothing' ? null : made ? ofBranch(made) : picked && !node.pick.changed_since ? ofBranch(picked) : ofRead(resolveRef(ctx, film, node.id, 'part'), true);
  const base = plays?.shots.length ? plays : null;

  const rows = branches.map((b) => {
    const now = ofBranch(b);
    if (!base) return { b, now, order: now.shots.map((_, i) => i), against: null };
    const frame = Math.max(now.frame || 0, base.frame || 0);
    const to = matchShots(now.shots, base.shots);
    const changes = changesOf(now.shots, base.shots, to, frame);
    const other = to.flatMap((j, i) => (j === i ? [] : [i]));
    const cut = changes.flatMap((c, i) => (to[i] === i && c.change !== 'same' ? [i] : []));
    const gone = removedOf(base.shots, to).length;
    const of = (...kinds) => changes.filter((c) => kinds.includes(c.change)).length;
    const music = !now.music || !base.music ? null : now.music.none ? (base.music.none ? null : { none: true })
      : base.music.none || now.music.asset !== base.music.asset || Math.abs(now.music.at_s - base.music.at_s) > SAME_MOMENT_S
        ? { at_s: now.music.at_s, ...(!base.music.none && now.music.asset !== base.music.asset ? { other: true } : {}) } : null;
    return {
      b, now, order: [...other, ...cut],
      against: {
        shots: now.shots.length - base.shots.length, duration_s: now.duration_s === null || base.duration_s === null ? null : round6(now.duration_s - base.duration_s),
        new: of('new'), gone, moved: of('moved'), trimmed: changes.filter((c) => c.change === 'trimmed' || c.change === 'adjusted' || c.trimmed).length,
        // Whether nothing that can be seen differs, and whether the sound under it does (null: not known).
        same_pictures: !gone && changes.every((c) => c.change === 'same'), sound: now.sound === null || base.sound === null ? null : now.sound !== base.sound,
        music,
      },
    };
  });

  // Each version's picture: a moment of one clip cut0 holds. The film's own first shot is taken first.
  const shown = new Set();
  const lookOf = (s) => `${s.asset}@${Math.round(timed(s) ? s.in : 0)}`;
  const holds = (s) => !!s?.clip && !s.unusable && !!store.getAsset(s.clip);
  if (base) { const first = base.shots.find(holds); if (first) shown.add(lookOf(first)); }
  const pictures = rows.map(({ b, now, order }) => {
    const mine = base && b.id === inFilm ? [] : order.filter((i) => holds(now.shots[i]));
    const i = mine.find((x) => !shown.has(lookOf(now.shots[x]))) ?? mine[0] ?? now.shots.findIndex(holds);
    if (i < 0) return null;
    shown.add(lookOf(now.shots[i]));
    return { i, s: now.shots[i] };
  });
  const signals = loadShotSignals(store.db, project, new Set(pictures.filter(Boolean).map((p) => p.s.clip)));
  const pictureOf = (p) => {
    if (!p) return null;
    const { clip, in: a, out: b, peak } = p.s;
    if (!timed(p.s)) return { shot: p.i + 1, clip, at_s: null, out_s: null };
    return { shot: p.i + 1, clip, at_s: typeof peak === 'number' ? round6(peak) : computeActionFrame(a, b, signals.get(clip) ?? null, ctx.mergedHoldOf(clip)), out_s: round6(b) };
  };
  return {
    project, part: node.id, in_film: inFilm,
    film: base ? { shots: base.shots.length, duration_s: base.duration_s } : null,
    versions: rows.map((r, k) => ({
      version: r.b.id, label: r.b.label, shots: r.now.shots.length, duration_s: r.now.duration_s, picture: pictureOf(pictures[k]),
      against: r.b.id === inFilm ? null : r.against,
    })),
  };
}
