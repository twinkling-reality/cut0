// The film as one file: its parts joined in order, the sound brought to one loudness, every join
// looked at, and a small copy for a phone. cut0 makes it from the movies exported of the parts; it
// trims nothing and changes no picture. A part nobody exported it can make from its clips, with cuts and
// their own sound alone (deliver/own.mjs).
//
//   POST /api/owner/deliver/look   { project }            what a film file would be made of, and what stands in the way
//   POST /api/owner/deliver/make   { project, ... }       makes it, when nothing stands in the way
//   POST /api/owner/deliver/stop   { project }            stops the one being made
//   GET  /api/board/deliver?project=<id>                  how the film file stands, and the settings
//   GET  /api/board/deliver/file?project=<id>             the film file itself (phone=1: the phone copy)
//   owner action deliver (settings.mjs)                   the folder, the loudness, the limit, the phone copy
//
// An agent with the export scope may ask for a film file and ask how it stands (request). It settles
// nothing: a part that is missing, held or out of date waits for the person.
//
// The work is a job like any other: behind the apps in front, kept over a restart, waiting while the disk is full.
// cut0 keeps what it would otherwise make twice in <data>/deliver/<project>: the parts it had to encode
// again, what it measured of each part, and the small parts of the phone copy. When a part changes,
// only that part's are made again; the film itself is put together again, which is a copy.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Refusal, checkProjectId, unknownFields } from './refusal.mjs';
import { extractorActor } from './store.mjs';
import { toolVersion, jobSignalNow, withJobSignal } from './media.mjs';
import { partDone, plainly, stoppedAt } from './heavy/job.mjs';
import { measureExportFile, formatClock } from './export-checks.mjs';
import { diskFull } from './sqlite-safe.mjs';
import { round6, readTime } from './records.mjs';
import { scrub } from './ingest/why.mjs';
import { projectSongMaps } from './song-maps.mjs';
import { lookAt, markOf, sameMark, sizeSaid, rateSaid } from './deliver/look.mjs';
import { planFilm, partsOf, heldShown, howJoined, formatOf, codecSaid, realOf } from './deliver/plan.mjs';
import { makePiece, checkPieces, joinFilm, joinPhone, makeSmall, made, phonePlan, lasts } from './deliver/join.mjs';
import { RATE, sampleOf, measurePart, measureFile, levelFor, makeSound, loudnessOf, peakOf } from './deliver/sound.mjs';
import { checkFilm } from './deliver/check.mjs';
import { makeOwn } from './deliver/own.mjs';
import { SOURCE, checkSettings, checkFolder, readSettings, phoneSize } from './deliver/settings.mjs';
import { readStoredProjectFormat } from './work-folders/project-format.mjs';

export const KIND = 'deliver';
// Raised when a piece or a measure would come out otherwise than before, so that old ones are not used.
const MAKER = 1;
// What stays free on a disk cut0 writes a film to.
const SPARE = 1e9;
const WAIT_MS = 5000;
const SCENE = /^sc\d+$|^[A-Za-z0-9_-]{1,64}$/;

const sha = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 24);
const gb = (b) => (b >= 1e9 ? `${Math.round(b / 1e8) / 10} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
const few = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const aborted = () => Object.assign(new Error('stopped'), { name: 'AbortError' });
const noRoom = (e) => diskFull(e) || /No space left on device/i.test(`${e?.stderr ?? ''}${e?.message ?? ''}`);
const nap = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(aborted()); return; }
  const stop = () => { clearTimeout(t); reject(aborted()); };
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});

// The tool of an agent: what it may ask is no more than this.
export const DELIVER_TOOL = {
  name: 'deliver', title: 'Make the film file',
  description: 'For watching: ask for the film as one movie file, its parts joined in order at one loudness, looked at again at every join. For a file to edit, use export_fcpxml. '
    + 'action "make" asks for it: cut0 makes one at a time for each film, and the same one while nothing changed. action "status" says how it stands: where every part starts, and what was found in it, with times. '
    + 'status "waits" means a part is missing, out of date or held: problems says which and why. Export such a part again and ask once more; whatever else is in the way, and the loudness and where the file goes, the person settles.',
  inputSchema: {
    type: 'object',
    properties: { project: { type: 'string' }, action: { type: 'string', enum: ['make', 'status'], description: '"make" to ask for the film file, "status" for how it stands' } },
    required: ['project', 'action'], additionalProperties: false,
  },
};

export function createDeliver({
  store, dataDir, keyDir = null, movieFor = () => null, playFile = () => null, footage = () => [], ingest = null, log = () => {}, changed = () => {},
  free = (dir) => { const s = fs.statfsSync(dir); return s.bavail * s.bsize; }, waitMs = WAIT_MS, movies,
}) {
  const settingsSeen = { byProject: new Map(), last: 0 };
  const settingsOf = (project) => readSettings(store.db, project, settingsSeen);
  const where = () => ({ keep: [dataDir, keyDir], footage: [...store.allFolders(), ...footage()], ...(movies ? { movies } : {}) });
  store.ownerOp?.('deliver', (input, request) => {
    const c = checkSettings(input, where());
    store.needProject(c.project);
    return { kind: 'connector', project: c.project, ref: null, about: null, class: c.folder ? 'N' : 'D', payload: { ...c, request: { sec_fetch_site: request?.sec_fetch_site ?? null, sec_fetch_mode: request?.sec_fetch_mode ?? null, user_agent: request?.user_agent ?? null } } };
  });

  // ---------- what is kept between films ----------

  const home = (project) => path.join(dataDir, 'deliver', project);
  const stateFile = (project) => path.join(home(project), 'state.json');
  function read(project) {
    try { return JSON.parse(fs.readFileSync(stateFile(project), 'utf8')); } catch { return { n: 0, files: {}, settled: {}, ask: null, film: null, phone: null, made: [], tmp: [] }; }
  }
  function keep(project, change) {
    const now = { ...read(project), ...change };
    fs.mkdirSync(home(project), { recursive: true, mode: 0o700 });
    const tmp = `${stateFile(project)}.part-${crypto.randomBytes(4).toString('hex')}`;
    try { fs.writeFileSync(tmp, JSON.stringify(now), { mode: 0o600 }); fs.renameSync(tmp, stateFile(project)); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    return now;
  }
  const piecesDir = (project) => path.join(home(project), 'pieces');

  // The same file is looked at once.
  const looks = new Map();
  async function look(file) {
    const hit = looks.get(file);
    if (hit && sameMark(hit.mark, markOf(file))) return hit;
    const is = await lookAt(file);
    if (looks.size > 500) looks.clear();
    looks.set(file, is);
    return is;
  }

  // ---------- asking ----------

  const liveJob = (project) => ['running', 'queued'].flatMap((status) => store.listJobs({ project, ref: 'film', status })).find((j) => j.kind === KIND) ?? null;
  // What a film file is made of, in one mark: the same mark, the same file.
  const recipeOf = (plan, s) => sha([MAKER, plan.used.map((p) => (p.own ? [p.scene, p.version, p.cut, p.own.clips, p.own.want] : [p.scene, p.version, p.cut, p.file, p.look.mark])), plan.left.map((p) => p.scene), s.folder, s.level, s.loudness, s.peak, s.most]);

  async function plan(project, { files = {}, without = [], anyway = [], own = [], back = [] } = {}) {
    const st = read(project);
    return planFilm({ store, project, movieFor, playFile, given: files, without, anyway, own, back, kept: st, look });
  }
  // What a film would be made of, as it is said: every part with where it starts.
  function parts(p) {
    const ref = p.ref;
    const how = p.used.length && p.used.every((x) => x.look) && ref && !p.problems.length ? howJoined(p.used, ref) : null;
    let first = 0;
    const out = p.used.map((x, i) => {
      const frames = !x.look ? null : x.look.rate === ref?.rate && x.look.steady ? x.look.frames : ref ? Math.round(x.look.seconds * ref.fps) : null;
      const row = {
        scene: x.scene, n: x.n, name: x.name, name_class: x.name_class, version: x.version, label: x.label, file: x.file ?? null, made_at: x.look?.mark ? new Date(x.look.mark.mtime).toISOString() : null,
        starts_s: first === null || !ref ? null : round6(lasts(first, ref.rate).toNumber()), length_s: frames === null ? null : round6(lasts(frames, ref.rate).toNumber()),
        ...(x.own ? { from_clips: true, picture: 'made from its clips', ...(x.own.left.length ? { not_in_it: x.own.left } : {}) } : how ? { picture: how.how[i].how === 'made' ? 'encoded again' : 'copied as it is', ...(how.how[i].why ? { why: how.how[i].why } : {}) } : {}),
        ...(x.look && !x.look.sound ? { sound: 'its file has no sound: the film is silent there' } : x.look?.sound?.channels > 2 ? { sound: `its ${x.look.sound.channels} channels are brought to two` } : {}),
        ...(x.how === 'anyway' ? { anyway: x.problems.map((y) => y.kind) } : {}),
      };
      if (row.starts_s !== null) row.starts_at = formatClock(row.starts_s);
      first = first === null || frames === null ? null : first + frames;
      return row;
    });
    return { rows: out, how, frames: first, left: p.left.map((x) => ({ scene: x.scene, n: x.n, name: x.name, name_class: x.name_class, why: x.problems.map((y) => y.kind) })) };
  }
  function answerTo(project, p, more = {}, by = 'owner') {
    const { rows, how, left } = parts(p);
    return {
      project, ready: !p.problems.length && p.used.length > 0, parts: rows, left_out: left,
      problems: p.problems.map(({ said, ...x }) => (by === 'owner' ? x : { said, ...x })), ...(p.ref ? { format: `${sizeSaid(p.ref)}, ${rateSaid(p.ref)}` } : {}),
      ...(how && p.used.every((x) => !x.own) ? { joined: how.how.every((x) => x.how !== 'made') ? 'The pictures are copied as they are, not encoded again.' : `${few(how.how.filter((x) => x.how === 'made').length, 'part')} of ${how.how.length} ${how.how.filter((x) => x.how === 'made').length === 1 ? 'is' : 'are'} encoded again.` } : {}),
      ...more,
    };
  }

  // by: 'owner', or the lane that asks. Only the person names files and settles what stands in the way.
  async function ask(project, { files = {}, without = [], anyway = [], own = [], back = [], phone_mb, by = 'owner' } = {}) {
    store.needProject(project);
    const live = liveJob(project);
    if (live) return { status: 200, body: { ...view(project), line: 'A film file is being made already.' } };
    const s = settingsOf(project);
    const phone = phone_mb === undefined ? s.phone_mb : phone_mb;
    const p = await plan(project, { files, without, anyway, own, back });
    if (by === 'owner') keep(project, { files: p.files, settled: p.settled });
    if (!p.used.length) return { status: 409, body: answerTo(project, p, { status: 'waits', line: p.parts.length ? 'Every part is left out, so there is no film to make.' : 'This film has no parts yet, so there is no film to make.' }, by) };
    if (p.problems.length) {
      const n = new Set(p.problems.map((x) => x.scene)).size;
      return { status: 409, body: answerTo(project, p, { status: 'waits', line: `Nothing was made: ${few(n, 'part')} ${n === 1 ? 'is' : 'are'} not ready. ${by === 'owner' ? 'Export them again, or say to go on.' : 'What is not exported again, the person settles.'}` }, by) };
    }
    const recipe = recipeOf(p, s);
    const st = read(project);
    if (st.film?.recipe === recipe && sameMark(st.film.mark, markOf(st.film.file)) && (!phone || st.phone?.recipe === recipe && st.phone.limit_mb === phone && sameMark(st.phone.mark, markOf(st.phone.file)))) {
      return { status: 200, body: { ...view(project), line: 'Nothing changed since the film file was made: it is the film as it stands.' } };
    }
    const least = phone ? phoneFor(p, howJoined(p.used, p.ref).target, phone)?.least : null;
    if (least) throw new Refusal({ field: 'phone_mb', fix: `a film this long does not fit in ${phone} MB and stay watchable: give at least ${least} MB.` });
    const dir = s.folder ?? path.join(dataDir, 'films', project);
    if (s.folder) checkFolder(s.folder, where());
    const id = `film-${st.n + 1}`;
    keep(project, {
      n: st.n + 1,
      ask: {
        id, recipe, by, time: new Date().toISOString(), dir, own: !s.folder, settings: s, phone_mb: phone,
        parts: p.used.map((x) => ({ scene: x.scene, n: x.n, name: x.name, name_class: x.name_class, version: x.version, label: x.label, cut: x.cut, shows: x.shows, ...(x.own ? { own: x.own } : { file: x.file, mark: x.look.mark }), ...(x.how === 'anyway' ? { anyway: x.problems.map((y) => y.kind) } : {}) })),
        left: p.left.map((x) => ({ scene: x.scene, n: x.n, name: x.name, name_class: x.name_class, why: x.problems.map((y) => y.kind) })),
      },
    });
    store.enqueueJob({ project, ref: 'film', kind: KIND, data: { film: id } });
    ingest?.wake();
    changed();
    return { status: 202, body: answerTo(project, p, { status: 'queued', film: id, line: `The film file is being made of ${few(p.used.length, 'part')}${p.left.length ? `, without ${p.left.map((x) => x.name).join(', ')}` : ''}.${ownSaid(p.used)}` }, by) };
  }
  // What is said of the parts cut0 makes itself, or nothing.
  const ownSaid = (used) => { const n = used.filter((x) => x.own || x.from_clips).length; return n ? ` cut0 makes ${n === used.length ? 'it' : few(n, 'part')} from the clips: cuts and their own sound, without titles, effects or a mix.${used.filter((x) => x.own?.left.length).map((x) => ` Left out of ${x.name}: ${x.own.left.join(', and ')}.`).join('')}` : ''; };
  const phoneFor = (p, target, mb, more) => phonePlan(mb * 1e6, p.used.reduce((t, x) => t + x.look.seconds, 0), target, more);

  // ---------- making ----------

  const stops = new Map();
  let turn = Promise.resolve();

  // The job: one film at a time on this Mac.
  async function handler(job) {
    const own = new AbortController();
    const daemon = jobSignalNow();
    const signal = daemon ? AbortSignal.any([daemon, own.signal]) : own.signal;
    stops.set(job.project, own);
    const before = turn;
    let done;
    turn = new Promise((r) => { done = r; });
    try {
      await Promise.race([before, new Promise((_, no) => { if (signal.aborted) no(aborted()); else signal.addEventListener('abort', () => no(aborted()), { once: true }); })]);
      return await withJobSignal(signal, () => make(job, signal));
    } catch (e) {
      sweep(job.project);
      // It took more of this Mac than a job may: said here, with the step that lets it take more.
      const over = stoppedAt();
      if (over && !own.signal.aborted) {
        const line = `The film file was not finished. ${plainly(over)} Then ask again: the parts that are made are kept.`;
        return { status: 'skipped', note: line, data: { failed: line, said: true } };
      }
      // cut0 itself stops: the job is queued again, and goes on from what is kept.
      if (daemon?.aborted) throw e;
      if (own.signal.aborted) return { status: 'skipped', note: 'stopped: nothing was changed' };
      // Why there is no film file is said where the person asks for one, not among what went wrong with footage.
      if (!e.said) log(`deliver: ${job.project}: ${scrub(e.stderr || e.message)}${e.cause ? ` (${scrub(e.cause.stderr || e.cause.message)})` : ''}`);
      // A file that went away on the way is told by its part's name, not in the words of the tool that missed it.
      const gone = e.said ? null : read(job.project).ask?.parts?.find((p) => (p.own ? p.own.clips.some((c) => !markOf(c.file)) : !markOf(p.file)));
      const line = e.said ?? (gone ? `${gone.own ? 'The file of a shot' : 'The file'} of ${gone.name} went away while the film file was being made: ask for it again.` : e.missing ? `${e.missing} is not on this Mac, and cut0 needs it to make a film file: run cut0 doctor.` : `The film file could not be made: ${scrub(String(e.stderr || e.message).split('\n').filter(Boolean).at(-1) ?? 'no reason given')}`);
      return { status: 'skipped', note: line, data: { failed: line, ...(e.said ? { said: true } : {}) } };
    } finally {
      stops.delete(job.project);
      before.then(done);
      changed();
    }
  }

  // Files begun and not finished, of a make that was cut short.
  function sweep(project, but = new Set()) {
    const go = (read(project).tmp ?? []).filter((f) => !but.has(f));
    for (const f of go) if (/^\.cut0-[0-9a-f]{12}\.(mp4|mov|m4a)$/.test(path.basename(f))) fs.rmSync(f, { force: true });
    // With no room even for this, the list is looked at again at the next start.
    if (go.length) try { keep(project, { tmp: [...but] }); } catch (e) { if (!noRoom(e)) throw e; }
  }
  function tmpIn(project, dir, ext) {
    const f = path.join(dir, `.cut0-${crypto.randomBytes(6).toString('hex')}.${ext}`);
    keep(project, { tmp: [...(read(project).tmp ?? []), f] });
    return f;
  }

  // Something in the way that the person has to see, said as the job's end.
  const fail = (line) => Object.assign(new Error(line), { said: line });

  async function make(job, signal) {
    const { project } = job;
    const st = read(project);
    const a = st.ask;
    if (!a || a.id !== job.data?.film) return { status: 'skipped', note: 'another film file was asked for since' };
    sweep(project);
    const note = (text, progress) => {
      const line = text;
      if (note.last === line && Math.abs((note.at ?? 0) - progress) < 0.01) return;
      [note.last, note.at] = [line, progress];
      try { store.setJobProgress(job.id, { progress, note: line }); } catch (e) { if (!diskFull(e)) throw e; }
    };
    // A step that writes: it waits while its disk has no room, says so, and is done again from its start.
    const room = async (dir, bytes, what, go) => {
      let said = false;
      const had = new Set(read(project).tmp ?? []);
      for (;;) {
        if (signal.aborted) throw aborted();
        const left = free(dir);
        if (left >= bytes + SPARE) {
          try { return await go(); } catch (e) { if (!noRoom(e)) throw e; sweep(project, had); }
        }
        if (!said) log(`deliver: ${project}: the disk is full: ${what} waits until there is room on it`);
        said = true;
        note(`waits for room on the disk: ${what} needs ${gb(Math.max(1e6, bytes + SPARE - free(dir)))} more than is free`, note.at ?? 0);
        await nap(waitMs, signal);
      }
    };

    fs.mkdirSync(piecesDir(project), { recursive: true, mode: 0o700 });
    if (a.own) fs.mkdirSync(a.dir, { recursive: true, mode: 0o700 });
    else checkFolder(a.dir, where());
    heldNow(project, a);
    const using = [];
    const used = new Set();
    // 0. the movie of each part nobody exported, made once from its clips
    const shots = a.parts.reduce((n, p) => n + (p.own?.clips.length ?? 0), 0);
    const first0 = shots ? 0.3 : 0;
    let shot = 0;
    for (const p of a.parts) {
      if (!p.own) continue;
      p.file = path.join(piecesDir(project), `own-${sha([MAKER, p.own.clips, p.own.want])}.mov`);
      used.add(path.basename(p.file));
      if (!fs.existsSync(p.file)) {
        if (p.own.clips.some((c) => !sameMark(c.mark, markOf(c.file)))) throw fail(`The file of a shot of ${p.name} changed or went away since the film file was asked for: ask for it again.`);
        const long = p.own.clips.reduce((t, c) => t + readTime(c.out).sub(readTime(c.in)).toNumber(), 0);
        await room(piecesDir(project), long * 8e6, p.name, async () => {
          const tmp = tmpIn(project, piecesDir(project), 'mov');
          await makeOwn(p.own.clips, p.own.want, piecesDir(project), tmp, { onShot: (i) => { partDone(); note(`making ${p.name} from its clips (shot ${i + 1} of ${p.own.clips.length})`, first0 * ((shot + i) / shots)); } });
          fs.renameSync(tmp, p.file);
        });
      }
      shot += p.own.clips.length;
      p.mark = markOf(p.file);
    }
    for (const p of a.parts) {
      if (!sameMark(p.mark, markOf(p.file))) throw fail(`The file of ${p.name} changed since the film file was asked for: ask for it again.`);
      using.push({ ...p, look: await look(p.file) });
    }
    const ref = formatOf(using.map((p) => p.look));
    const { target, how } = howJoined(using, ref);
    const total0 = using.reduce((t, p) => t + p.look.seconds, 0);
    const again = { pictures: [], phone: [], measured: [] };
    const piece = (p, kind, rest) => path.join(piecesDir(project), `${kind}-${sha([MAKER, p.file, p.mark, rest])}`);

    let film = st.film?.recipe === a.recipe && sameMark(st.film.mark, markOf(st.film.file)) ? st.film : null;

    // 1. the picture of each part: its own file, or a piece made of it once
    let at = 0;
    for (const [i, p] of using.entries()) {
      p.how = how[i].how;
      p.why = how[i].why;
      if (p.how === 'as it is') { p.piece = p.look; at += p.look.seconds; continue; }
      const file = `${piece(p, 'part', [target, p.how])}.${target.ext}`;
      used.add(path.basename(file));
      if (!fs.existsSync(file)) {
        again.pictures.push(p.name);
        const share = (f) => note(`making ${p.name} fit the film (${i + 1} of ${using.length})`, first0 + (0.4 - first0) * ((at + f * p.look.seconds) / total0));
        share(0);
        await room(piecesDir(project), p.look.mark.size * (p.how === 'made' ? 2 : 1), p.name, async () => {
          const tmp = tmpIn(project, piecesDir(project), target.ext);
          await makePiece(p.look, target, p.how, tmp, { onProgress: share });
          fs.renameSync(tmp, file);
        });
      }
      p.piece = await look(file);
      at += p.look.seconds;
      partDone();
    }
    await checkPieces(using.map((p) => p.piece));
    let first = 0;
    for (const p of using) {
      p.first = first;
      p.frames = p.piece.frames;
      first += p.frames;
      p.from = sampleOf(p.first, target.rate);
      p.samples = sampleOf(first, target.rate) - p.from;
    }
    const total = first;
    const samples = sampleOf(total, target.rate);
    const long = lasts(total, target.rate).toNumber();

    // 2. the sound of each part, measured once
    for (const [i, p] of using.entries()) {
      const file = `${piece(p, 'sound', [p.samples])}.json`;
      used.add(path.basename(file));
      let m = null;
      try { m = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* measured now */ }
      if (!m) {
        note(`measuring the sound of ${p.name}`, 0.4 + 0.1 * (i / using.length));
        again.measured.push(p.name);
        m = await measurePart(p.look, p.samples);
        partDone();
        await room(piecesDir(project), 1e6, 'what was measured', async () => fs.writeFileSync(file, JSON.stringify(m), { mode: 0o600 }));
      }
      p.measure = m;
    }

    const blackOf = (p) => `${piece(p, 'black', [p.how === 'made' ? target : null])}.json`;
    for (const p of using) used.add(path.basename(blackOf(p)));

    if (!film) {
      // 3. one gain for the film, the limiter for its peaks; the sound that was made is measured again
      const want = a.settings.level === false ? null : { loudness: a.settings.loudness, peak: a.settings.peak, most: a.settings.most };
      const coded = target.ext === 'mp4';
      let level;
      let measured;
      const sound = await room(a.dir, samples * (coded ? 1 : 6), 'the sound', async () => {
        let lower = 0;
        let more = 0;
        for (let round = 0; ; round++) {
          const tmp = tmpIn(project, a.dir, coded ? 'm4a' : 'mov');
          level = levelFor(using.map((p) => p.measure), want, { coded, lower, more });
          await makeSound(using, level, tmp, { codec: coded ? 'aac' : 'pcm', total: samples, onProgress: (f) => note('bringing the sound to one loudness', 0.5 + 0.06 * f) });
          measured = await measureFile(tmp);
          // An encoder can push a peak past the limit again, and a limiter that works much takes loudness
          // too: then the sound is made once more with what is missing made up for.
          const over = want && level.takes > 0 ? peakOf([measured]).db - want.peak : 0;
          const less = want && level.takes > 0 && !level.short ? want.loudness - loudnessOf([measured]) : 0;
          if (over <= 0.05 && less <= 0.3 || round === 3) return tmp;
          if (over > 0.05) lower += over + 0.1;
          if (less > 0.3) more += less;
          fs.rmSync(tmp, { force: true });
        }
      });

      // 4. the film: the pictures copied, the sound beside them
      const bytes = using.reduce((t, p) => t + p.piece.mark.size, 0);
      const whole = await room(a.dir, bytes, 'the film file', async () => {
        const tmp = tmpIn(project, a.dir, target.ext);
        await joinFilm(using.map((p) => ({ look: p.piece, frames: p.frames })), sound, tmp, { target, seconds: long, onProgress: (f) => note('putting the parts together', 0.56 + 0.09 * f) });
        return tmp;
      });
      fs.rmSync(sound, { force: true });
      // A part exported again meanwhile would stand there with its new pictures and its old sound.
      const other = using.find((p) => !sameMark(p.mark, markOf(p.file)));
      if (other) {
        fs.rmSync(whole, { force: true });
        throw fail(markOf(other.file) ? `${other.name} was exported again while the film file was being made, so it was not kept: ask for it again.` : `The file of ${other.name} went away while the film file was being made: ask for it again.`);
      }

      // 5. the film looked at again
      for (const [i, p] of using.entries()) {
        const file = blackOf(p);
        try { p.black = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
          note(`looking at the pictures of ${p.name}`, 0.65 + 0.1 * (i / using.length));
          const got = await measureExportFile(p.piece.file, { sound: false, low: true });
          p.black = got?.looked.picture ? got.black_frames : null;
          if (p.black) await room(piecesDir(project), 1e6, 'what was measured', async () => fs.writeFileSync(file, JSON.stringify(p.black), { mode: 0o600 }));
        }
      }
      note('looking at the joins', 0.76);
      const is = await look(whole);
      let songs = [];
      try { songs = projectSongMaps(store, project).joins ?? []; } catch { /* a film without song maps */ }
      const check = await checkFilm({ film: whole, look: is, measured: await measureFile(whole), parts: using, level, want, songs, total, rate: target.rate });
      const broken = check.found.find((x) => x.kind === 'frames');
      if (broken) { sweep(project); throw fail(`The film file cut0 made is not whole, so it was not kept: ${broken.line}`); }
      heldNow(project, a);
      const file = await place(project, whole, a.dir, target.ext, '');
      film = {
        id: a.id, recipe: a.recipe, by: a.by, time: new Date().toISOString(), file, mark: markOf(file), bytes: markOf(file).size,
        seconds: round6(long), frames: total, rate: target.rate, format: `${sizeSaid(ref)}, ${rateSaid(ref)}, ${codecSaid(target.codec)}`,
        parts: using.map((p) => ({
          scene: p.scene, n: p.n, name: p.name, name_class: p.name_class, version: p.version, label: p.label, cut: p.cut, shows: p.shows, ...(p.own ? { from_clips: true, ...(p.own.left.length ? { not_in_it: p.own.left } : {}) } : { file: p.file, mark: p.mark }), ...(p.anyway ? { anyway: p.anyway } : {}),
          starts_s: round6(lasts(p.first, target.rate).toNumber()), starts_at: formatClock(lasts(p.first, target.rate).toNumber()), length_s: round6(lasts(p.frames, target.rate).toNumber()),
          picture: p.own ? 'made from its clips' : p.how === 'made' ? 'encoded again' : 'copied as it is', ...(p.why ? { why: p.why } : {}), ...(p.look.sound ? {} : { sound: 'its file has no sound: the film is silent there' }),
        })),
        left_out: a.left,
        sound: {
          asked: want, loudness: check.loudness, peak: check.peak, was: level.loudness === null ? null : Math.round(level.loudness * 10) / 10, gain: Math.round(level.gain * 10) / 10, limiter: Math.round(level.takes * 10) / 10,
          ...(level.why ? { left: level.why === 'silent' ? 'the film has no sound to level' : 'the film is almost silent, and raising it would raise its noise: its sound is as the parts have it' } : {}),
        },
        check: { found: check.found, looked: check.looked, not_looked: check.not_looked, line: check.found.length ? few(check.found.length, 'thing') + ' found, the worst first.' : 'Nothing found.' },
        again,
      };
      await room(home(project), 1e6, 'the record of the film', async () => keep(project, { film, made: [...(read(project).made ?? []).filter((x) => x.file !== file), { file, mark: film.mark }].slice(-200), tmp: [] }));
      await wrote(project, film);
    }

    // 6. the copy for a phone
    let phone = null;
    if (a.phone_mb) {
      phone = await makePhone(project, a, film, using, target, { room, note, piece, used, again, long });
      await room(home(project), 1e6, 'the record of the film', async () => keep(project, { phone, film: { ...film, again }, made: [...(read(project).made ?? []).filter((x) => x.file !== phone.file), { file: phone.file, mark: phone.mark }].slice(-200), tmp: [] }));
    }
    // The small parts of the phone copy made before are kept for the next one, while their part is the same.
    else for (const x of st.phone?.pieces ?? []) if (using.some((p) => p.file === x.file && sameMark(p.mark, x.mark))) used.add(x.name);
    // What no part of this film uses is not kept.
    for (const f of fs.readdirSync(piecesDir(project))) if (!used.has(f)) fs.rmSync(path.join(piecesDir(project), f), { recursive: true, force: true });
    return { status: 'done', note: lineOf(film, phone), data: { seconds: film.seconds, parts: film.parts.length, found: film.check.found.length } };
  }

  async function makePhone(project, a, film, using, target, { room, note, piece, used, again, long }) {
    const limit = a.phone_mb * 1e6;
    let factor = 1;
    const before = read(project).phone?.video ?? null;
    for (let round = 0; ; round++) {
      const plan1 = phonePlan(limit, long, target, { before: round ? null : before, factor });
      if (plan1.least) throw fail(`The phone copy does not fit in ${a.phone_mb} MB and stay watchable: give at least ${plan1.least} MB. The film file itself is made.`);
      const small = [];
      const names = [];
      for (const [i, p] of using.entries()) {
        const file = `${piece(p, 'small', [target.rate, target.color, p.how === 'made' ? target : null, plan1.video, plan1.width, plan1.height])}.mp4`;
        names.push(path.basename(file));
        if (!fs.existsSync(file)) {
          if (!again.phone.includes(p.name)) again.phone.push(p.name);
          const share = (f) => note(`the phone copy: ${p.name} (${i + 1} of ${using.length})`, 0.78 + 0.2 * ((i + f) / using.length));
          share(0);
          await room(piecesDir(project), (plan1.video * p.look.seconds) / 8 * 1.5, 'the phone copy', async () => {
            const tmp = tmpIn(project, piecesDir(project), 'mp4');
            await makeSmall(p.piece, target, plan1, tmp, { onProgress: share });
            fs.renameSync(tmp, file);
          });
        }
        small.push({ look: await look(file), frames: p.frames });
        partDone();
      }
      await checkPieces(small.map((x) => x.look));
      note('putting the phone copy together', 0.98);
      const peak = a.settings.level === false ? null : a.settings.peak;
      let lower = 0;
      let tmp;
      let measured;
      for (let k = 0; k < 4; k++) {
        tmp = await room(a.dir, limit, 'the phone copy', async () => {
          const t = tmpIn(project, a.dir, 'mp4');
          await joinPhone(small, film.file, t, { target, plan: plan1, lower, seconds: long });
          return t;
        });
        measured = await measureFile(tmp);
        const over = peak === null ? 0 : peakOf([measured]).db - peak;
        if (over <= 0.05) break;
        lower += over + 0.1;
      }
      const { bytes, frames, look: is } = await made(tmp);
      if (bytes > limit) {
        if (round === 3) throw fail(`The phone copy came out at ${gb(bytes)}, over ${a.phone_mb} MB: give a little more. The film file itself is made.`);
        factor *= (limit / bytes) * 0.985;
        fs.rmSync(tmp, { force: true });
        continue;
      }
      if (frames !== film.frames) throw fail(`The phone copy has ${frames} frames and the film ${film.frames}, so it was not kept. The film file itself is made.`);
      // Its pictures are read from a part's own file where that goes in as it is, its sound from the film: one
      // exported again meanwhile would be new to see and old to hear.
      const other = using.findIndex((p) => p.how === 'as it is' && !sameMark(p.mark, markOf(p.file)));
      if (other >= 0) {
        for (const f of [tmp, path.join(piecesDir(project), names[other])]) fs.rmSync(f, { force: true });
        const { name, file: own } = using[other];
        throw fail(`${markOf(own) ? `${name} was exported again` : `The file of ${name} went away`} while the phone copy was being made, so that copy was not kept: ask for it again. The film file itself is made.`);
      }
      heldNow(project, a);
      for (const x of names) used.add(x);
      const file = await place(project, tmp, a.dir, 'mp4', ' phone');
      return { recipe: a.recipe, file, mark: markOf(file), bytes, video: plan1.video, pieces: using.map((p, i) => ({ file: p.file, mark: p.mark, name: names[i] })), size: sizeSaid(is), limit_mb: a.phone_mb, loudness: loudnessOf([measured]) === null ? null : Math.round(loudnessOf([measured]) * 10) / 10 };
    }
  }

  // Held footage never ends up in a file: looked at when a film is begun and once more before it is put in its place.
  function heldNow(project, a) {
    const now = new Map(partsOf(store, project).map((p) => [p.scene, p]));
    for (const p of a.parts) {
      const is = now.get(p.scene);
      const h = (is && is.version === p.version && is.held[0]) || heldShown(store, project, p.shows)[0];
      const file = store.hasHolds?.() && (p.own ? p.own.clips.some((c) => store.holdOf(null, c.file) === true || store.holdOf(c.asset, c.file) === true) : store.holdOf(null, p.file) || store.db.prepare('SELECT DISTINCT asset FROM main.asset_paths WHERE path = ?').all(p.file).some((r) => store.heldOf(r.asset)));
      if (h || file) throw fail(h ? `${p.name} plays footage the owner holds back, from ${formatClock(h.from_s)} to ${formatClock(h.to_s)} of the part: no film file was made.` : `The owner holds back the file of ${p.name}: no film file was made.`);
    }
  }

  // A finished file takes its name: a free one, or one of a file cut0 made and nobody changed since.
  async function place(project, tmp, dir, ext, what) {
    const title = String(store.getProject(project)?.title || project).replace(/[/:\\\p{Cc}]/gu, ' ').replace(/^[.\s]+|\s+$/g, '').slice(0, 80) || project;
    for (let k = 1; ; k++) {
      const to = path.join(dir, `${title}${what}${k === 1 ? '' : ` ${k}`}.${ext}`);
      // A free name is taken first, with an empty file that is cut0's: one that appeared there
      // meanwhile is somebody else's, and is not written over.
      try { await (await fsp.open(to, 'wx', 0o644)).close(); keep(project, { made: [...(read(project).made ?? []).filter((x) => x.file !== to), { file: to, mark: markOf(to) }] }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
      const mark = (read(project).made ?? []).find((x) => x.file === to)?.mark;
      if (!mark || !fs.lstatSync(to, { throwIfNoEntry: false })?.isFile() || !sameMark(mark, markOf(to))) continue;
      await fsp.rename(tmp, to);
      return to;
    }
  }

  // The log keeps which versions went into a film file, and what was found in it: never where it is.
  async function wrote(project, film) {
    try {
      const run = store.startRun(extractorActor(KIND, 'ffmpeg', await toolVersion()), project, { params: { film: film.id } });
      store.observe(run, [{ name: 'deliver.film', value: { film: film.id, by: film.by === 'owner' ? 'owner' : 'agent', seconds: film.seconds, parts: film.parts.map((p) => ({ scene: p.scene, version: p.version, starts_s: p.starts_s, length_s: p.length_s })), left_out: film.left_out.map((p) => p.scene), loudness: film.sound.loudness, peak: film.sound.peak, found: film.check.found.length } }]);
    } catch (e) { log(`deliver: ${project}: the film file is made, and the log could not keep that: ${e.message}`); }
  }

  // ---------- how it stands ----------

  const lineOf = (film, phone) => `The film file is ready: ${few(film.parts.length, 'part')}, ${formatClock(film.seconds)} long${film.left_out.length ? `, without ${film.left_out.map((x) => x.name).join(', ')}` : ''}${film.sound.loudness === null ? '' : `, ${film.sound.loudness} LUFS`}${phone ? `, with a phone copy of ${gb(phone.bytes)}` : ''}. ${film.check.found.length ? `${few(film.check.found.length, 'thing')} found when it was checked.` : 'Nothing was found when it was checked.'}`;

  // What is not any more as it was when the film file was made.
  function since(project, film) {
    const now = partsOf(store, project);
    const by = new Map(now.map((p) => [p.scene, p]));
    const out = [];
    for (const p of film.parts) {
      const is = by.get(p.scene);
      if (heldShown(store, project, p.shows).length || is?.version === p.version && is.held.length || p.file && store.hasHolds?.() && store.holdOf(null, p.file)) out.push(`${p.name} plays footage that is held back now: the film file still shows it. Delete that file, or make the film again.`);
      else if (!is) out.push(`${p.name} is not in the film any more.`);
      else if (is.version !== p.version || is.cut !== p.cut || p.from_clips && JSON.stringify(is.shows) !== JSON.stringify(p.shows)) out.push(`${p.name} has another cut in the film now.`);
      else if (p.file && !sameMark(p.mark, markOf(p.file))) out.push(`${p.name} was exported again.`);
    }
    for (const p of now) if (!film.parts.some((x) => x.scene === p.scene) && !film.left_out.some((x) => x.scene === p.scene)) out.push(`${p.name} is new in the film.`);
    const order = now.filter((p) => film.parts.some((x) => x.scene === p.scene)).map((p) => p.scene).join();
    if (!out.length && order !== film.parts.map((p) => p.scene).join()) out.push('The parts are in another order now.');
    return out;
  }

  function view(project) {
    store.needProject(project);
    const st = read(project);
    const live = liveJob(project);
    const last = live ? null : store.jobFor(KIND, 'film', project);
    const there = st.film && sameMark(st.film.mark, markOf(st.film.file));
    const film = st.film ? (({ recipe, mark, ...x }) => ({ ...x, parts: x.parts.map(({ mark: _, shows: __, ...p }) => p), there, since: since(project, st.film) }))(st.film) : null;
    const phone = st.phone ? (({ recipe, mark, video, pieces, ...x }) => ({ ...x, there: sameMark(st.phone.mark, markOf(st.phone.file)), of: recipe === st.film?.recipe ? st.film.id : null }))(st.phone) : null;
    const failed = last?.data?.film === st.ask?.id ? last?.data?.failed ?? null : null;
    const fmt = readStoredProjectFormat(store, project);
    const delivery = fmt?.delivery ?? null;
    return {
      project, status: live ? (live.status === 'running' ? 'being made' : 'queued') : failed ? 'failed' : film ? 'made' : delivery?.mode === 'external' ? 'external' : 'none',
      ...(delivery ? { delivery } : {}),
      ...(live ? { progress: Math.round((live.progress ?? 0) * 100) / 100, doing: live.note ?? null } : {}),
      ...(failed ? { failed, ...(last.data.said ? {} : { unsaid: true }) } : {}), film, phone, settings: settingsOf(project),
      line: live ? `The film file is being made${live.note ? `: ${live.note}` : ''}.` : failed ? failed : !film
        ? (delivery?.mode === 'external' ? `This project delivers without Final Cut (${delivery.tool ?? 'external builder'}).` : 'No film file was made yet.')
        : !there ? 'The film file that was made is not where it was, or was changed: make it again for a new one.' : `${lineOf(st.film, phone?.of ? phone : null)}${film.since.length ? ` ${film.since.join(' ')}` : ''}`,
    };
  }

  async function stop(project) {
    store.needProject(project);
    const live = liveJob(project);
    if (!live) throw new Refusal({ field: 'project', fix: 'no film file is being made for this project.' }, 409);
    const own = stops.get(project);
    if (own) own.abort();
    else if (live.status === 'queued') store.finishJob(live.id, 'skipped', { note: 'stopped: nothing was changed' });
    for (let i = 0; i < 200 && liveJob(project)?.id === live.id; i++) await nap(25);
    changed();
    return { ...view(project), line: 'Stopped. What was made before is as it was.' };
  }

  // ---------- who may ask ----------

  const listOf = (x, field) => {
    if (x === undefined) return [];
    if (!Array.isArray(x) || x.length > 500 || !x.every((y) => typeof y === 'string' && SCENE.test(y))) throw new Refusal({ field, fix: `${field} is a list of parts by their scene id, e.g. ["sc3"].` });
    return x;
  };
  function known(project, scenes, field) {
    const are = new Set(partsOf(store, project).map((p) => p.scene));
    const odd = scenes.find((x) => !are.has(x));
    if (odd) throw new Refusal({ field, fix: `${odd} is no part of this film: the parts are ${[...are].join(', ') || 'none yet'}.` }, 404);
  }

  ingest?.handle(KIND, handler);
  // The same answer for an agent: no path and no file name, and a part whose name agents may not read
  // by its number. seen(class): what this agent may read.
  function forAgent(project, body, seen) {
    const st = read(project);
    const hidden = [...partsOf(store, project), ...[st.ask, st.film].flatMap((x) => [...(x?.parts ?? []), ...(x?.left ?? x?.left_out ?? [])])]
      .filter((x) => x.name_class && !seen(x.name_class)).map((x) => [x.name, `Part ${x.n}`]);
    const clean = (x) => {
      if (Array.isArray(x)) return x.map(clean);
      if (!x || typeof x !== 'object') return x;
      const out = {};
      for (const [k, v] of Object.entries(x)) if (!['file', 'folder', 'label', 'name_class', 'can', 'cut', 'unsaid'].includes(k)) out[k] = clean(v);
      if (x.can && x.said) { out.line = x.said; delete out.said; }
      return out;
    };
    // Why a tool failed may name a file: the person reads that.
    const plain = body.unsaid ? 'The film file could not be made, for a reason the person can read on the board.' : null;
    const out = clean(plain ? { ...body, failed: plain, line: plain } : body);
    hidden.sort((a, b) => b[0].length - a[0].length);
    const words = (x) => (typeof x === 'string' ? hidden.reduce((t, [a, b]) => t.split(a).join(b), x) : Array.isArray(x) ? x.map(words) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, words(v)])) : x);
    return hidden.length ? words(out) : out;
  }
  // What an agent may ask: a film file (action "make"), and how it stands ("status"). It settles nothing.
  async function request(ctx, args, { seen = () => true } = {}) {
    if (!ctx?.scopes?.includes('export')) throw new Refusal({ field: 'scope', fix: 'a film file takes the export scope: ask the lead for it.' }, 403);
    const own = ['without', 'anyway', 'own', 'back', 'files', 'phone_mb', 'folder', 'loudness', 'peak', 'most', 'level'].find((k) => args?.[k] !== undefined);
    if (own) throw new Refusal({ field: own, fix: `${own} is the person's to say: ask them. This tool takes project and action.` }, 403);
    const bad = unknownFields(args ?? {}, ['project', 'action'], { what: 'deliver' });
    if (bad.length) throw new Refusal(bad);
    checkProjectId(args?.project, 'project');
    if (!['make', 'status'].includes(args.action)) throw new Refusal({ field: 'action', fix: 'action is "make" (ask for the film file) or "status" (how it stands).' });
    const body = args.action === 'status' ? view(args.project) : (await ask(args.project, { by: ctx.lane })).body;
    const said = forAgent(args.project, body, seen);
    return said.status === 'made' || said.status === 'queued' || said.status === 'being made' ? { ...said, person: 'The person finds it on the board, with the film, under "Movie": there it is downloaded.' } : said;
  }

  return {
    handler, plan, ask, view, stop, request,
    // The owner's routes under /api/owner/: undefined for any other.
    async owner(what, body) {
      if (!what.startsWith('deliver/')) return undefined;
      const act = what.slice('deliver/'.length);
      if (!['look', 'make', 'stop'].includes(act)) return undefined;
      const bad = unknownFields(body ?? {}, act === 'stop' ? ['project'] : ['project', 'without', 'anyway', 'own', 'back', 'files', ...(act === 'make' ? ['phone_mb'] : [])], { what: 'a film file' });
      if (bad.length) throw new Refusal(bad);
      checkProjectId(body?.project, 'project');
      store.needProject(body.project);
      if (act === 'stop') return { status: 200, body: await stop(body.project) };
      const without = listOf(body.without, 'without');
      const anyway = listOf(body.anyway, 'anyway');
      const own = listOf(body.own, 'own');
      const back = listOf(body.back, 'back');
      const named = body.files ?? {};
      if (typeof named !== 'object' || named === null || Array.isArray(named) || !Object.values(named).every((f) => typeof f === 'string' && path.isAbsolute(f) && f.length <= 1024 && !f.includes('\0'))) throw new Refusal({ field: 'files', fix: 'files names the movie of a part by its scene id, with the absolute path of the file: {"sc3": "/Volumes/Work/exports/part 3.mov"}.' });
      known(body.project, [...without, ...anyway, ...own, ...back], 'without');
      known(body.project, Object.keys(named), 'files');
      const files = Object.fromEntries(Object.entries(named).map(([k, f]) => [k, realOf(f) ?? f]));
      if (act === 'look') { const p = await plan(body.project, { files, without, anyway, own, back }); return { status: 200, body: answerTo(body.project, p, { line: p.problems.length ? `${few(p.problems.length, 'thing')} in the way.` : 'Nothing stands in the way.' }) }; }
      return ask(body.project, { files, without, anyway, own, back, ...(body.phone_mb !== undefined ? { phone_mb: phoneSize(body.phone_mb) } : {}) });
    },
    // The film file as it was made, or its phone copy: where it is, while nobody moved or changed it.
    fileOf(project, { phone = false } = {}) {
      store.needProject(project);
      const it = read(project)[phone ? 'phone' : 'film'];
      return it && sameMark(it.mark, markOf(it.file)) ? it.file : null;
    },
    route(p, q) {
      if (p !== '/api/board/deliver') return undefined;
      for (const k of q.keys()) if (k !== 'project') throw new Refusal({ field: k, fix: 'the film file read takes project only.' });
      const project = q.get('project');
      checkProjectId(project, 'project');
      return view(project);
    },
    settingsOf,
  };
}
export { SOURCE, RATE };
