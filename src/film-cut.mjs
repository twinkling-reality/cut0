// A film as the owner watches it (src/board/cut.js): the cut that plays with its parts and its shots, what was
// said of it and where, with what was said of another cut and replied to with this one, the shots they keep that it
// still plays and those it lost, and the other cuts they were sent, the newest first.
//
//   GET /api/board/film-cut?project=<id>[&name=<cut>]
//   GET /api/board/film-cut/shot?project=<id>&name=<cut>&shot=<n>    why it is there
//   GET /api/board/film-cut/versions?project=<id>[&name=<cut>][&plays=<version>]    each part's other versions
//   GET /api/board/film-cut/story?project=<id>[&name=<cut>]       what it tells and how (film-story.mjs)
//
// A part's versions are what it was in the other cuts, and what agents made of it that no cut has. Two are the
// same one when they play the same ranges of the same clips and sound alike, whatever each is called and wherever it
// lies; where no list says how one sounds, its shots alone decide. Each says why it is there in its maker's words, which
// one it came from and what differs from that one, measured from the two lists.
//
// Every picture is a frame of the cut itself, taken in the middle of a shot, so that it looks as the film does
// there; it is asked for as any still is (previews.mjs, { movie: id }).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { checkProjectId, Refusal } from './refusal.mjs';
import { copyIndexOf } from './copies.mjs';
import { round6 } from './records.mjs';
import { HIDDEN, shownIn } from './reasons.mjs';
import { shotsOfVersion } from './shots.mjs';
import { matchShots, changesOf, removedOf } from './work-folders/changes.mjs';
import { listKey } from './work-folders/version-file.mjs';
import { timeOfReply } from './film-notes.mjs';
import { ofCut, parseNoteOrigin } from './note-origin.mjs';
import { partChosen } from './choices.mjs';
import { parseEditTableTsv } from './edit-table-parse.mjs';
import { mixAgainst, mixOf, sameMix } from './list-differs.mjs';
import { noReason, reasonOf } from './says-why.mjs';
import { listIn, reasonIn, sameRows } from './kit/versions.mjs';
import { keptAmong, keptInFilm } from './kept-in-film.mjs';
import { OWNER_READER } from './footage/common.mjs';
import { beforeLaid, heardInVersion, seenBy, shotsOfCut } from './before-laid.mjs';
import { LONG_S, firstMinute, firstMinuteOrigin, rowsOfCut } from './first-minute.mjs';
import { songsInCut } from './as-agreed.mjs';
import { forAll } from './loved.mjs';
import { songNames } from './story-plan.mjs';
import { clipOfRow, inferProjectRoot, partsKept, readSentFilmTimeline, readSentLedger, resolveSentFilmMediaInRoot } from './sent-films.mjs';
import { undoneIn } from './undone.mjs';
import { begunIn } from './work-folders/begun.mjs';
import { readProjectFormat } from './work-folders/project-format.mjs';
import { wording } from './whose-words.mjs';

const PICTURES_KEPT = 20000;

// Two lists name the same range when its ends are this near: one is in frames, the other in seconds.
const SAME_S = 0.06;
const near = (a, b) => Math.abs(a - b) < SAME_S;
const alike = (a, b) => a.length === b.length && a.every((s, i) => s.asset === b[i].asset && near(s.in, b[i].in) && near(s.out, b[i].out));
// `followed`: the versions found in work folders (work-folders/follower.mjs), each with its shots.
export function createFilmCut({ store, followed = null }) {
  // A picture by its id: the file it is of and where in it.
  const pictures = new Map();
  function picture(file, t) {
    const at = Math.round(t * 1000) / 1000;
    const id = `v${crypto.createHash('sha256').update(`cut\u0000${file}\u0000${at}`).digest('hex').slice(0, 16)}`;
    if (pictures.size > PICTURES_KEPT) pictures.clear();
    pictures.set(id, { file, at, roots: [path.dirname(file)] });
    return id;
  }

  const sameShot = (a, b) => a.media === b.media && a.src_in_s === b.src_in_s && a.src_out_s === b.src_out_s;
  const middle = (s) => (s.film_in_s + s.film_out_s) / 2;

  // What is kept of a cut names its parts as whoever asked for it may read them (sent-films.mjs partsTold).
  const readAs = (project) => { const names = partsKept(store, project); return names && `\u0000${names}`; };

  // What is kept of a film's lists: its cuts as laid out in parts, and the shots of what agents made. Both name a clip by
  // its best copy, so all of it is read again once another is known for one.
  const kept = new Map();
  function keptOf(project) {
    const { canonicalOf } = copyIndexOf(store, project);
    const was = kept.get(project);
    if (was?.canonicalOf === canonicalOf) return was;
    const copies = [...canonicalOf].filter(([id, best]) => id !== best).join(' ');
    if (was?.copies === copies) return Object.assign(was, { canonicalOf });
    const now = { canonicalOf, copies, laid: new Map(), made: new Map() };
    kept.set(project, now);
    return now;
  }

  // Read once for a request: a cut's list is wanted for its own page, for the cut after it and for a lost shot.
  function reader(project) {
    const root = inferProjectRoot(store, project);
    const { films, current } = readSentLedger(store, project, { root, reader: { owner: true } });
    const format = root ? readProjectFormat(root, store, project) : null;
    const read = new Map();
    const files = new Map();
    const mediaOf = (name, clean) => { const f = films.find((x) => x.name === name); return f && root ? resolveSentFilmMediaInRoot(root, f, format, { clean }) : null; };
    return {
      root, films, current, kept: keptOf(project), clipOf: clipOfRow(store, project, root),
      cut(name) { if (!read.has(name)) read.set(name, readSentFilmTimeline(store, project, { name, root, lists: true })); return read.get(name); },
      file(name) { if (!files.has(name)) files.set(name, mediaOf(name, true)?.path ?? null); return files.get(name); },
      // Where its film is played from (`base`): without a clock in it, and for a phone the lighter copy. Its time is in it, since
      // a browser keeps on playing what it has of an address, and a cut sent too early gives its name to another.
      url(base, name, small) {
        if (!base || !this.file(name)) return null;
        const { date } = films.find((x) => x.name === name);
        return `${base}${date ? `&of=${encodeURIComponent(date)}` : ''}${small && this.light(name) ? '' : '&clean=1'}`;
      },
      phone(name) { return mediaOf(name, false)?.path ?? null; },
      // Whether the phone copy, in which a clock runs, is the lighter one.
      light(name) { return mediaOf(name, false)?.size_bytes < mediaOf(name, true)?.size_bytes; },
    };
  }

  // What a cut brought: the shots it has that the one before it had not, in which parts, and where the first of
  // them is, for its picture (`next`: the cut after it). A cut that was sent stays as it is, so this is read once.
  const brought = new Map();
  function broughtBy(from, project, film, next) {
    const key = [project, film.name, film.parent, film.date, next?.name, readAs(project)].join('\u0000');
    if (!brought.has(key)) {
      const pics = from.cut(film.name).shots.filter((s) => s.kind === 'pic');
      const before = film.parent && film.parent !== film.name ? from.cut(film.parent).shots : null;
      const fresh = before?.length ? pics.filter((s) => !before.some((b) => sameShot(s, b))) : null;
      // For its picture, where nothing is new in it: a shot it had that the one after it dropped, else its middle.
      const after = next ? from.cut(next.name).shots : null;
      const shot = fresh?.[0] ?? (after?.length ? pics.find((s) => !after.some((b) => sameShot(s, b))) : null) ?? pics[Math.floor(pics.length / 2)];
      brought.set(key, { at: shot ? middle(shot) : 0, first: !before?.length, shots: fresh?.length ?? 0, parts: [...new Set((fresh ?? []).map((s) => s.part))] });
    }
    return brought.get(key);
  }

  // What the owner said, on the page or passed on from the chat, that still stands.
  const standing = (project) => store.listPrecedents({ project, status: 'standing' }).filter((p) => ['owner', 'relayed'].includes(p.voice) && !p.superseded_by && p.kind !== 'reversal');
  // Of a cut (`tl`), and where in it; and what its agent replied to, with the reply, whichever cut it was said of.
  function saidOf(project, tl, replies, read) {
    const replied = new Map(replies.map((r) => [r.note, r]));
    return standing(project)
      .filter((p) => !partChosen(p, tl.parts.map((x) => x.name)))
      .flatMap((p) => {
        const on = parseNoteOrigin(p.origin) ?? (typeof p.sequence === 'string' && Number.isFinite(p.t) ? { film: p.sequence.replace(/^sent:/, ''), t: p.t } : p.origin === ofCut(tl.name) && p.kind !== 'rule' ? { film: tl.name, t: null } : null);
        const reply = replied.get(p.id);
        if (!reply && on?.film !== tl.name) return [];
        return [{ id: p.id, t: on?.film === tl.name ? on.t : timeOfReply(tl, reply, on, read), kind: p.kind, text: p.words?.text ?? p.text ?? '', ...wording(p), ...(reply ? { reply: reply.text } : {}) }];
      })
      .sort((a, b) => (a.t ?? -1) - (b.t ?? -1));
  }

  // What stands against a cut or a version (before-laid.mjs), as the page has it. most: how many places of each kind go along.
  const toldOfIt = (out, most) => { const seen = seenBy(out, { most }); return seen ? { ...(out.unlooked ? { unlooked: { shots: out.unlooked.shots, of: out.unlooked.of } } : {}), ...(seen.lines.length ? { before: seen } : {}) } : {}; };
  // The shots of a cut with why each is there: its own list says it, else the version of the same shots.
  function withWhys(from, project, film, shots) {
    if (shots.every((s) => s.why)) return shots;
    const whys = new Map(); const { playing } = madeIn(project);
    for (const p of partsOf(from, project, film)) { const list = playing(p); p.shots.forEach((s, k) => whys.set(s.index, s.note ?? whyAt(project, list, k))); }
    return shots.map((s) => ({ ...s, why: s.why ?? whys.get(s.n) ?? null }));
  }

  // Whether they have said yes to the first minute of the newest cut (first-minute.mjs): of one that is long, or that is its first minute alone. After
  // a yes to that minute as another cut had it nothing is asked; a no to it there is shown with the cut it was said of.
  function minuteOf(from, project, tl) {
    if (!(tl.duration_s > LONG_S) && !tl.first_minute) return {};
    const is = firstMinute(store, project, { root: from.root, cutOf: from.cut, reader: OWNER_READER }).of({ long_s: tl.duration_s, rows: rowsOfCut(tl), self: tl.name });
    if (is.says === 'yes' && is.cut !== tl.name) return {};
    return { first_minute: { says: is.says, end_s: is.end_s, origin: firstMinuteOrigin(tl.name, is.end_s), ...(is.id && is.cut === tl.name ? { id: is.id } : {}), ...(is.says && is.cut !== tl.name ? { said_of: is.cut } : {}) } };
  }

  const told = (project) => !!store.db.prepare("SELECT 1 FROM happening_acts WHERE project = ?1 AND act = 'look' UNION ALL SELECT 1 FROM story_ways WHERE project = ?1 AND status = 'standing' LIMIT 1").get(project);
  function read(project, name) {
    checkProjectId(project, 'project');
    store.needProject(project);
    const from = reader(project);
    const { films, current } = from;
    // With no cut the page opens on what there is to tell, once somebody wrote down what happens or offered a story.
    if (!films.length) return { project, cuts: [], cut: null, ...(told(project) ? { story: true } : {}) };
    const film = films.find((f) => f.name === (name || current));
    if (!film) throw new Refusal({ field: 'name', fix: 'name is a cut this film was sent as.' }, 404);
    const tl = from.cut(film.name);
    const file = from.file(film.name);
    const keeps = keptInFilm(store, project, tl, { root: from.root });
    const lost = film.name === current ? keeps.lost : [];
    const said = saidOf(project, tl, film.replies ?? [], (n) => from.cut(n));
    // The words about a shot it lost stand with that shot, and so does the reply to them.
    const repliedIn = (x) => said.find((n) => n.reply && (n.id === x.id || x.said?.includes(n.id)));
    // What they had taken out before and is back, in the cut that goes on, unless they were told why under their own words.
    const back = film.name === current ? undoneIn(store, project, { root: from.root, name: film.name, reader: OWNER_READER }).undone.filter((x) => x.axis === 'in' && x.clip && !(film.replies ?? []).some((r) => r.note === x.id)) : [];
    const before = beforeLaid(store, project, OWNER_READER, { root: from.root, cutOf: from.cut })(withWhys(from, project, film, shotsOfCut(tl)), songsInCut(store, project, tl), { self: [film.name], heard: tl.voices, back });
    return {
      project,
      newest: current,
      cut: {
        name: film.name, told: film.told ?? null, date: film.date ?? null, duration_s: tl.duration_s, video_url: from.url(tl.video_url, film.name, false), small_url: from.url(tl.video_url, film.name, true),
        ...toldOfIt(before), ...(film.name === current ? minuteOf(from, project, tl) : {}),
        parts: tl.parts.map(({ name: n, start_s, end_s }) => ({ name: n, start_s, end_s })),
        shots: tl.shots.map((s) => ({
          index: s.index, part: s.part, kind: s.kind, media: s.media, asset: s.asset, in_s: s.film_in_s, out_s: s.film_out_s,
          src_in_s: s.src_in_s, src_out_s: s.src_out_s, picture: file ? picture(file, middle(s)) : null,
        })),
        said: said.filter((n) => !lost.some((x) => repliedIn(x) === n)),
        kept: forAll(store, project, keeps.kept, { read: ({ name: n = null } = {}) => from.cut(n ?? current) }),
        // A shot they keep that the newest cut has not: its picture is from the last cut that had it.
        lost: lost.map((x) => {
          const was = x.was && from.file(x.was.film) ? from.cut(x.was.film).shots.find((s) => s.index === x.was.shot) : null;
          return { id: x.id, state: x.state, lost_s: x.lost_s ?? null, text: x.text ?? null, ...(x.by ? { by: x.by } : {}), ...(x.said ? { said: x.said } : {}), ...(x.shot ? { shot: x.shot } : {}), ...(repliedIn(x) ? { reply: repliedIn(x).reply } : {}), was: was ? { cut: x.was.film, part: was.part, t: was.film_in_s, picture: picture(from.file(x.was.film), middle(was)) } : null };
        }),
      },
      cuts: [...films].reverse().map((f, i, all) => {
        const { at, ...changed } = broughtBy(from, project, f, all[i - 1]);
        return { name: f.name, told: f.told ?? null, date: f.date ?? null, newest: f.name === current, changed, picture: from.file(f.name) ? picture(from.file(f.name), at) : null };
      }),
    };
  }

  // What a part's list says beyond its shots: how it sounds and is seen, and the reason over its first row. Kept while the
  // file stays as it is; null where there is none.
  const lists = new Map();
  function listFacts(file, fps) {
    let st = null;
    try { st = file ? fs.statSync(file) : null; } catch { /* gone */ }
    if (!st) return null;
    const was = lists.get(file);
    if (was?.size === st.size && was.mtime === st.mtimeMs) return was;
    let now = { mix: null, why: null };
    try { const text = fs.readFileSync(file, 'utf8'); now = { mix: mixOf(parseEditTableTsv(text).rows, fps), why: reasonIn(text) }; } catch { /* no list that is read */ }
    if (lists.size > PICTURES_KEPT) lists.clear();
    lists.set(file, Object.assign(now, { size: st.size, mtime: st.mtimeMs }));
    return now;
  }

  // Each part of a cut as it plays there: where, and its shots, those of a clip cut0 has. A cut that was sent stays as
  // it is; a clip taken in since can still make a shot known, and a newer cut say where its parts start (sent-films.mjs).
  function partsOf(from, project, film) {
    const clips = store.db.prepare('SELECT COUNT(*) AS n FROM asset_paths WHERE project = ?').get(project).n;
    const key = [film.date, clips, from.current, from.films.length].join('\u0000');
    const { canonicalOf, laid } = from.kept;
    const at = `${film.name}${readAs(project)}`;
    if (laid.get(at)?.key !== key) {
      const tl = from.cut(film.name);
      laid.set(at, { key, parts: tl.parts.filter((p) => p.end_s > p.start_s).map((p) => ({
        key: listKey(p.name), name: p.name, from_s: p.start_s, to_s: p.end_s, url: tl.video_url, list: p.list, fps: tl.fps,
        shots: tl.shots.filter((s) => s.part === p.name && near(s.film_in_s - s.rec_in / tl.fps, p.start_s) && s.asset && s.src_in_s !== null && s.src_out_s > s.src_in_s)
          .map((s) => ({ asset: canonicalOf.get(s.asset) ?? s.asset, in: s.src_in_s, out: s.src_out_s, index: s.index, note: s.note || null, at_s: middle(s), in_s: s.film_in_s, out_s: s.film_out_s, rec_in: s.rec_in })),
      })) });
    }
    return laid.get(at).parts;
  }
  // The shots of a version an agent made, of clips cut0 has, each with its number and its place in it (`in_s`, `out_s`)
  // and, of one followed from a file, as the file gives it (`file`); and how long it is.
  function madeOf(project, b, { canonicalOf, made }, file = followed?.versionOf(project, b.id) ?? null) {
    if (file && made.get(b.id)?.read === file.read) return made.get(b.id);
    let shots = [];
    let long = null;
    if (file) {
      const placed = file.frame > 0 && file.shots.length && file.shots.every((s) => Array.isArray(s.rec));
      const first = placed ? Math.min(...file.shots.map((s) => s.rec[0])) : 0;
      let at = 0;
      shots = file.shots.map((s, i) => {
        const in_s = placed ? (s.rec[0] - first) * file.frame : at;
        at = placed ? (s.rec[1] - first) * file.frame : at + (s.out - s.in || 0);
        return { asset: s.asset, in: s.in, out: s.out, n: i + 1, in_s, out_s: at, file: s };
      });
      long = placed ? Math.max(...shots.map((s) => s.out_s)) : null;
    } else {
      try { shots = shotsOfVersion(store, project, b.id).shots.map((s, i) => ({ asset: typeof s.clip === 'string' ? s.clip : s.clip?.asset ?? null, in: s.source_in_s, out: s.source_out_s, n: i + 1, in_s: s.film_in_s, out_s: s.film_out_s, note: b.ranges?.[(s.index ?? i + 1) - 1]?.note ?? null })); }
      catch (e) { if (!(e instanceof Refusal)) throw e; }
    }
    shots = shots.filter((s) => s.asset && Number.isFinite(s.in) && s.out > s.in).map((s) => ({ ...s, clip: s.asset, asset: canonicalOf.get(s.asset) ?? s.asset }));
    const out = { shots, long_s: long ?? shots.reduce((n, s) => n + s.out - s.in, 0) };
    if (file) made.set(b.id, { ...out, read: file.read });
    return out;
  }
  // The versions of a part agents made: those kept under the part of that name, else, where the two are named
  // differently, those of the one part a version of which some cut plays there shot for shot.
  function madeFor(project, part, seen, byScene, named) {
    let id = null;
    try { id = store.sceneFor(project, part.name, 'part')?.id ?? null; } catch (e) { if (!(e instanceof Refusal)) throw e; }
    if (id && byScene.has(id)) return byScene.get(id);
    const hit = [...byScene].filter(([scene, list]) => !named.has(scene) && list.some((v) => v.shots.length && seen.some((c) => alike(c.shots, v.shots))));
    return hit.length === 1 ? hit[0][1] : [];
  }

  // The versions of each part of a cut, laid beside one another: { name, from, parts: [{ now, own, all }] }, own being the one
  // that cut has and one of all. only: the part to lay out, where one is wanted.
  function laid(project, name, only = null) {
    checkProjectId(project, 'project');
    store.needProject(project);
    const from = reader(project);
    const film = from.films.find((f) => f.name === (name || from.current));
    if (!film) { if (!from.films.length && !name) return { name: null, from, parts: [] }; throw new Refusal({ field: 'name', fix: 'name is a cut this film was sent as.' }, 404); }
    const newest = [...from.films].reverse();
    const byScene = new Map();
    for (const b of store.listBranches({ project })) {
      const file = followed?.versionOf(project, b.id) ?? null;
      const v = { id: b.id, time: b.date ?? b.time ?? null, branch: b, file, ...madeOf(project, b, from.kept, file) };
      if (v.shots.length) byScene.set(b.scene, [v, ...(byScene.get(b.scene) ?? [])]);
    }
    const parts = partsOf(from, project, film);
    const named = new Set(parts.flatMap((p) => { try { return store.sceneFor(project, p.name, 'part')?.id ?? []; } catch (e) { if (e instanceof Refusal) return []; throw e; } }));
    const may = shownIn(store, project); // what makers said, where it waits for his pick
    return {
      name: film.name, from,
      parts: parts.filter((p) => only === null || p.name === only).map((now) => {
        const seen = newest.flatMap((f) => partsOf(from, project, f).filter((p) => p.key === now.key).map((p) => ({ ...p, cut: f.name, date: f.date ?? null })));
        const all = [];
        const factsOf = (c) => listFacts(c.list, c.fps);
        const put = (x) => {
          const had = all.find((y) => alike(y.shots, x.shots) && !(x.tried && y.tried) && (!x.mix || !y.mix || sameMix(x.mix, y.mix)));
          if (had) { had.mix ??= x.mix; had.tried ||= x.tried; return had; }
          const v = { cuts: [], made: [], at: [], times: [], date: null, play: null, whys: [], asked: null, name: null, ...x };
          all.push(v);
          return v;
        };
        const own = put({ shots: now.shots, long_s: now.to_s - now.from_s, mix: factsOf(now)?.mix ?? null, list: now.list, fps: now.fps });
        for (const c of seen) {
          if (!c.shots.length) continue;
          const facts = factsOf(c);
          const v = put({ shots: c.shots, long_s: c.to_s - c.from_s, mix: facts?.mix ?? null, date: c.date, list: c.list, fps: c.fps });
          v.cuts.push(c.cut);
          v.at.push({ cut: c.cut, from_s: c.from_s, to_s: c.to_s, base: c.url, shots: c.shots, date: c.date });
          v.whys.push({ text: facts?.why ?? from.films.find((f) => f.name === c.cut)?.whys?.[c.name] ?? null });
        }
        for (const m of madeFor(project, now, seen, byScene, named)) {
          const v = put({ shots: m.shots, long_s: m.long_s, mix: listFacts(m.file?.list, m.file?.frame > 0 ? 1 / m.file.frame : now.fps)?.mix ?? null, date: m.time, tried: !!m.file?.tried, song: m.branch.song?.asset ?? null, list: m.file?.list ?? null, fps: m.file?.frame > 0 ? 1 / m.file.frame : now.fps });
          v.made.push(m.id);
          v.times.push(m.time);
          if (v.made.length === 1 && m.time) v.date = m.time;
          v.name = m.file?.tried ? m.file.name : v.name ?? m.file?.name ?? m.branch.label ?? null;
          v.asked ??= m.file?.asked ?? null;
          v.whys.push({ text: !may.branch(m.id) ? null : m.file ? m.file.line : reasonOf(m.branch) });
          v.from ??= m.file?.from ?? m.branch.parent ?? null;
        }
        // Why it is there, in its maker's words: the first that says something. Where none does, what was said of the cut
        // that brought it, if this part is all that cut changed.
        const names = [now.name];
        const brings = (cut) => { const i = newest.findIndex((f) => f.name === cut); const b = i < 0 ? null : broughtBy(from, project, newest[i], newest[i - 1]); return b && !b.first && b.parts.length === 1 && listKey(b.parts[0]) === now.key ? newest[i].told : null; };
        for (const v of all) {
          // When it was first there: a cut that takes it later does not make it newer.
          v.first = [...v.at.map((x) => x.date), ...v.times].filter(Boolean).sort()[0] ?? null;
          const says = (t) => t && !noReason(t, { names });
          v.why = v.whys.map((w) => w.text).filter(says).at(-1) ?? null;
          if (!v.why && v.cuts.length) { const told = brings(v.cuts.at(-1)); if (says(told)) v.why = told; }
        }
        // Which one it came from: the one its maker says; else, of one a cut brought, what that part was in the cut before.
        const beforeCut = (cut) => { const f = newest.find((x) => x.name === cut); const i = newest.indexOf(f); return (f?.parent && f.parent !== cut ? f.parent : newest[i + 1]?.name) ?? null; };
        for (const v of all) {
          const cut = v.cuts.length ? beforeCut(v.cuts.at(-1)) : null;
          const p = (v.from && all.find((x) => x !== v && x.made.includes(v.from))) || (cut && all.find((x) => x !== v && x.cuts.includes(cut))) || null;
          let up = p;
          for (const met = new Set(); up && up !== v && !met.has(up); up = up.parent) met.add(up);
          v.parent = up === v ? null : p;
        }
        // It plays from the newest cut that has it and its movie, its shots at their places there.
        for (const v of all) { const c = v.at.find((x) => from.url(x.base, x.cut, false)) ?? v.at[0]; if (c && v !== own) { Object.assign(v, { play: { cut: c.cut, from_s: c.from_s, to_s: c.to_s }, base: c.base, shots: c.shots }); } }
        return { now, own, all };
      }),
    };
  }
  // plays: the version that plays on the page, by its id: it is given with its shots, and so is the one it came from.
  function versions(project, name, plays) {
    const { name: of, from, parts } = laid(project, name);
    const said = standing(project);
    const names = parts.map((p) => p.now.name);
    const lists = from.root ? path.join(from.root, readProjectFormat(from.root, store, project)?.parts_dir ?? 'film/v1') : null;
    const making = lists ? begunIn(lists) : [];
    // The lists the next cut is made of have it already: its agent is at work on that cut.
    const read = (file) => { try { return file ? fs.readFileSync(file, 'utf8') : null; } catch { return null; } };
    const working = (part, v) => { const [now, its] = [read(lists && listIn(lists, part)), read(v.list)]; return now !== null && its !== null && sameRows(now, its); };
    const wanted = (part, v, id) => (id ? { wanted: id, ...(working(part, v) ? { working: true } : {}) } : { wanted: null });
    const before = beforeLaid(store, project, OWNER_READER, { root: from.root, cutOf: from.cut }); const labels = songNames(store, project);
    // What stands against a version, in lines; of the one that plays also where.
    const standsOn = (v, full = false) => {
      const start = v.play?.from_s ?? 0; const shots = v.shots.map((s, i) => ({ asset: s.asset, in_s: s.in, out_s: s.out, at_s: round6((s.in_s ?? 0) - start), why: s.note ?? s.file?.why ?? null, n: s.index ?? s.n ?? i + 1 }));
      const songs = v.list ? songsInCut(store, project, { parts: [{ list: v.list, start_s: 0 }], fps: v.fps, clip_of: from.clipOf }, labels) : v.song ? [{ asset: v.song, name: null, at_s: null }] : [];
      const heard = v.play ? from.cut(v.play.cut).voices.map((x) => ({ ...x, at_s: x.at_s - start, end_s: x.end_s - start })) : v.made[0] ? heardInVersion(store, store.getBranch(v.made[0])) : [];
      return toldOfIt(before(shots, songs, { self: [...v.cuts, ...v.made], heard }), full ? undefined : 0);
    };
    return {
      project,
      name: of,
      parts: parts.map(({ now, own, all }) => {
        const pictures = picturesOf(from, of, all, own);
        const playing = plays === 'film' ? own : all.find((v) => v !== own && isIt(v, plays));
        return {
          name: now.name, made: own.made, cuts: own.cuts,
          // The film's own: why it is so, and what it came from.
          own: { duration_s: round6(own.long_s), shots: own.shots.length, date: own.date, first: own.first, picture: pictures.get(own), ...standsOn(own), ...wordsOf(own, own, labels), ...wanted(now.name, own, saidTo(own, now, said, names).find((n) => n.wants && !n.done)?.id) },
          others: all.filter((v) => v !== own).sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? ''))).map((v) => ({ ...against(from, now, v, said, names), picture: pictures.get(v), first: v.first, ...standsOn(v, v === playing), ...wordsOf(v, own, labels), ...wanted(now.name, v, saidTo(v, now, said, names).find((n) => n.wants && !n.done)?.id), ...(v === playing || (playing && v === playing.parent) ? shotsIn(project, v, own) : {}) })),
          // What an agent has begun to make of it, and is not there yet.
          making: making.filter((x) => listKey(x.part) === now.key).map(({ part, from: f, ...x }) => { const v = f && all.find((y) => (f.branch && y.made.includes(f.branch)) || (f.kind === 'cut' && y.cuts.includes(f.name))); return { ...x, from: !v ? null : v === own ? 'film' : idOf(v) }; }),
        };
      }),
    };
  }
  // One version for the movie of it (version-movie.mjs), with where its files lie.
  function versionAt(project, { name = null, part, version }) {
    const { from, parts } = laid(project, name, part);
    const v = parts.flatMap((p) => p.all.filter((x) => x !== p.own)).find((x) => isIt(x, version));
    if (!v) throw new Refusal({ field: 'version', fix: 'version is one of the other versions of that part, by its id.' }, 404);
    const urls = v.play ? { url: from.url(v.base, v.play.cut, false), small_url: from.url(v.base, v.play.cut, true) } : null;
    const format = from.root ? readProjectFormat(from.root, store, project) : null;
    return { ...v, play: urls?.url ? { ...v.play, ...urls } : null, root: from.root, partsDir: from.root && format?.parts_dir ? path.join(from.root, format.parts_dir) : null };
  }
  // The shots of a version, each at its place in it, those the film's own does not have, and those of them they like.
  function shotsIn(project, v, own) {
    const start = v.play?.from_s ?? 0;
    const to = matchShots(v.shots, own.shots);
    const list = v.shots.map((s, i) => ({ ...(to[i] === null ? { other: true } : {}), index: s.index ?? s.n, asset: s.asset, src_in_s: s.in, src_out_s: s.out, in_s: round6(s.in_s - start), out_s: round6(s.out_s - start) }));
    return { list, kept: forAll(store, project, keptAmong(store, project, list.map((s) => ({ index: s.index, asset: s.asset, in: s.src_in_s, out: s.src_out_s })))) };
  }
  // One that a cut has taken since it was read is still found by the version it was.
  const isIt = (v, id) => idOf(v) === id || (/^made:/.test(id ?? '') ? v.made.includes(id.slice(5)) : /^cut:/.test(id ?? '') && v.cuts.includes(id.slice(4)));
  const idOf = (v) => (v.play ? `cut:${v.play.cut}` : v.made.length ? `made:${v.made[0]}` : `cut:${v.cuts[0]}`);
  // What differs between two versions, as numbers: shots, length, and what their lists say of the sound and the look.
  function beside(v, was) {
    const to = matchShots(v.shots, was.shots);
    const changes = changesOf(v.shots, was.shots, to, SAME_S);
    const of = (...kinds) => changes.filter((c) => kinds.includes(c.change)).length;
    const gone = removedOf(was.shots, to).length;
    return { to, changes, against: {
      shots: v.shots.length - was.shots.length, duration_s: round6(v.long_s - was.long_s), new: of('new'), gone, moved: of('moved'),
      trimmed: changes.filter((c) => ['trimmed', 'adjusted'].includes(c.change) || c.trimmed).length, same_pictures: !gone && changes.every((c) => c.change === 'same'), sound: null, ...mixAgainst(v.mix, was.mix),
    } };
  }
  const cameFrom = (v) => { v.came ??= beside(v, v.parent); return v.came; };
  // Its maker's words, what was asked for, and the version it came from, by its id on the page, with what differs from it.
  // A song that its maker calls by its id (kit/audition.mjs) has its name for the owner.
  const wordsOf = (v, own, labels) => ({
    called: v.name, why: v.why?.replace(/\bSong (a[0-9a-f]{16})\b/g, (is, id) => labels(id) ?? is) ?? v.why, asked: v.asked, tried: !!v.tried,
    from: v.parent ? { id: v.parent === own ? 'film' : idOf(v.parent), against: cameFrom(v).against } : null,
  });
  // Said of a version: at a time of any cut that has it, or of what an agent made by its id. wants: they chose it for the
  // next cut; done: a cut has it since.
  function saidTo(v, now, said, names) {
    const words = (p) => p.words?.text ?? p.text ?? '';
    return said.flatMap((p) => {
      const cut = parseNoteOrigin(p.origin);
      const made = cut ? null : /^made:([^:]+)(?::(\d+(?:\.\d+)?))?$/.exec(p.origin ?? '');
      const there = cut && v.at.find((x) => cut.film === x.cut && cut.t >= x.from_s - 1e-3 && cut.t < x.to_s);
      if (cut ? !there : !v.made.includes(made?.[1])) return [];
      return [{ id: p.id, t: cut ? round6(cut.t - there.from_s) : made[2] === undefined ? null : Number(made[2]), text: words(p), ...wording(p), wants: partChosen(p, names) === now.name, done: v.at.some((x) => x.date && p.time && x.date > p.time) }];
    });
  }
  // The picture of each version of a part, `cut` being the one that has `own`: the first shot that the one it came from does
  // not have, or, where nobody says which that was, the first of them all. With no shot of its own it is its first one. So a
  // version keeps its picture whatever the film has next. No two of them show the same clip while they differ in another.
  function picturesOf(from, cut, all, own) {
    const shown = new Set();
    const byAge = [...all].sort((a, b) => String(a.first ?? '').localeCompare(String(b.first ?? '')));
    return new Map(byAge.map((v) => {
      const { to, changes } = v.parent ? cameFrom(v) : v === byAge[0] ? { to: v.shots.map((_, i) => i), changes: [] } : beside(v, byAge[0]);
      const differ = [...v.shots.filter((_, i) => to[i] === null), ...v.shots.filter((_, i) => to[i] !== null && changes[i] && changes[i].change !== 'same')];
      const at = differ.find((s) => !shown.has(s.asset)) ?? differ[0] ?? v.shots[0];
      if (!at) return [v, null];
      shown.add(at.asset);
      const plays = v === own ? cut : v.play?.cut;
      const file = plays && at.at_s !== undefined ? from.file(plays) : null;
      return [v, file ? { movie: picture(file, at.at_s), asset: at.asset } : at.clip ? { clip: at.clip, at_s: at.in, out_s: at.out } : null];
    }));
  }
  // A version beside the one that plays: what differs, what was said of it, and whether they chose it.
  function against(from, now, v, said, names) {
    const { against: differs } = beside(v, { shots: now.shots, long_s: now.to_s - now.from_s, mix: listFacts(now.list, now.fps)?.mix ?? null });
    const here = saidTo(v, now, said, names);
    const urls = v.play ? { url: from.url(v.base, v.play.cut, false), small_url: from.url(v.base, v.play.cut, true) } : null;
    return {
      id: idOf(v), cuts: v.cuts, made: v.made, at: v.play ?? null, date: v.date, duration_s: round6(v.long_s), play: urls?.url ? { ...v.play, ...urls } : null,
      shots: v.shots.length,
      against: differs,
      said: here.filter((n) => n.text && !n.wants).map(({ id, t, text, by }) => ({ id, t, text, ...(by ? { by } : {}) })).sort((a, b) => (a.t ?? -1) - (b.t ?? -1)),
    };
  }
  // The versions agents made of a film, the newest first, each read when it is first asked for: `playing` gives those
  // that play a part shot for shot, those followed from a file before the others, as only they say why a shot is there.
  function madeIn(project) {
    const of = keptOf(project);
    const all = store.listBranches({ project }).reverse().map((b) => {
      const file = followed?.versionOf(project, b.id) ?? null;
      let is = null;
      return { id: b.id, followed: !!file, get shots() { is ??= madeOf(project, b, of, file).shots; return is; } };
    });
    const among = (part, list) => list.filter((v) => v.shots.length && alike(v.shots, part.shots));
    const [files, others] = [all.filter((v) => v.followed), all.filter((v) => !v.followed)];
    return { playing(part) { const hit = among(part, files); return hit.length ? hit : among(part, others); } };
  }
  // Why the shot at place k of a part is there, in the words of the agent that made the part so (`list`, from playing);
  // null where none are, and where cut0 holds them back until the owner picks.
  function whyAt(project, list, k) {
    for (const v of list) {
      const text = followed?.whyOf(project, v.id, v.shots[k].n)?.text;
      if (text && text !== HIDDEN) return text;
    }
    return null;
  }
  function whyOf(project, name, index) {
    const from = reader(project);
    const film = from.films.find((f) => f.name === name);
    const part = film && partsOf(from, project, film).find((p) => p.shots.some((s) => s.index === index));
    return part ? whyAt(project, madeIn(project).playing(part), part.shots.findIndex((s) => s.index === index)) : null;
  }

  // A cut by its name, or the newest, with the versions that play what each of its parts plays and when the cut before it was sent, for what is wrong with it
  // (problems-cut.mjs) and for who is given it to watch (agent-loop/hand-over.mjs); null where the film was not sent as that.
  function playing(project, named = null) {
    const { films, current } = reader(project);
    const film = films.find((f) => f.name === (named ?? current));
    if (!film) return null;
    const { name } = film;
    const { from, parts } = laid(project, name); const parent = film.parent && film.parent !== name ? film.parent : null;
    const before = films.find((f) => f.name === parent) ?? films.filter((f) => f.date && f.date < film.date).sort((a, b) => b.date.localeCompare(a.date))[0];
    return { name, parent, before_at: before?.date ?? null, root: from.root, parts: parts.map(({ now, own }) => ({ name: now.name, from_s: now.from_s, to_s: now.to_s, made: own.made })) };
  }

  // The cuts that play each of these versions as one of their parts: Map(id -> [{ cut, sure }]). sure: they sound alike too, by both lists.
  function cutsWith(project, ids) {
    const from = reader(project);
    const parts = from.films.flatMap((f) => partsOf(from, project, f).map((p) => ({ ...p, cut: f.name })));
    return new Map(ids.map((id) => {
      const file = followed?.versionOf(project, id) ?? null;
      const { shots } = madeOf(project, { id }, from.kept, file);
      const same = shots.length ? parts.filter((p) => alike(p.shots, shots)) : [];
      const mix = same.length ? listFacts(file?.list, file?.frame > 0 ? 1 / file.frame : same[0].fps)?.mix ?? null : null;
      return [id, same.flatMap((p) => { const its = mix && listFacts(p.list, p.fps)?.mix; return its && !sameMix(mix, its) ? [] : [{ cut: p.cut, sure: !!its }]; })];
    }));
  }

  return {
    pictureOf: (id) => pictures.get(id) ?? null,
    versionAt, playing, cutsWith,
    // The list a version was made from: { list, frame }, null where cut0 has none.
    listOf: (project, id) => followed?.versionOf(project, id) ?? null,
    // For the story of a cut (film-story.mjs).
    reader, partsOf, madeIn, whyAt,
    route(p, q) {
      if (p === '/api/board/film-cut') return read(q.get('project'), q.get('name') || null);
      if (p === '/api/board/film-cut/shot') { const project = q.get('project'); checkProjectId(project, 'project'); store.needProject(project); return { why: whyOf(project, q.get('name'), Number(q.get('shot'))) }; }
      if (p === '/api/board/film-cut/versions') return versions(q.get('project'), q.get('name') || null, q.get('plays'));
      return null;
    },
  };
}
