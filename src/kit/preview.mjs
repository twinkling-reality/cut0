// Project-agnostic whole-film preview & < 30 MB phone builder (`cut0 kit preview` / `cut0 kit send`).
// Generalizes film.py + preview.py:
//   - Renders changed part previews from part TSVs + PIECES.tsv
//   - Concatenates whole film from FILM.tsv with exact frame/sample alignment
//   - Encodes a phone-ready MP4 guaranteed < 30 MB (adaptive bitrate + post-encode verification)
//   - Enforces declared-change contract against LAST-SENT.txt via compareSentFilms
//   - Runs cut0's rule-gated measurements (repeats + audio stats) without hardcoded fails
//   - --sent --told "..." snapshots part tables into sent/<name>/, updates LAST-SENT.txt, records in cut0
//   - --replies keeps there what the agent replies to each comment of the owner's
//   - --first-minute sends the first minute alone; a whole film whose first minute has no yes is sent with --whole (../first-minute.mjs)
//   - --set-ups keeps there what the cut sets up and where that comes back (set-ups.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg } from '../media.mjs';
import { SENT_NOTE, lastWhole, readProjectFormat, readFilmManifest, listSentFilms } from '../work-folders/project-format.mjs';
import { loadFilmTableUses, findRepeats } from '../repeat-finder.mjs';
import { beforeLaid, shotsOfCut, toldTo } from '../before-laid.mjs';
import { compareSentFilms } from '../sent-compare.mjs';
import { LONG_S, firstMinute as firstMinuteOf, rowsOfCut, smallFirst } from '../first-minute.mjs';
import { firstMinuteLists, framesOf } from './first-minute-lists.mjs';
import { parseNoteOrigin } from '../note-origin.mjs';
import { refusal, saidTooMuch } from './declared-words.mjs';
import { createGraphDoor } from '../door-graph.mjs';
import { clipOfRow, inferProjectRoot, readSentFilmTimeline } from '../sent-films.mjs';
import { keptInFilm } from '../kept-in-film.mjs';
import { momentLines, momentsIn } from '../moments-said.mjs';
import { asAgreed, unmeasured } from '../as-agreed.mjs';
import { shotEndsInFilm } from '../continuity/shot-ends.mjs';
import { askedOutInFilm } from '../asks-out.mjs';
import { keepOutLine, keptOutInFilm } from '../keep-out.mjs';
import { answered, stopAt, stretchLine, stretchesOf, withoutPrivate } from '../stretches.mjs';
import { AGENT, notYetLine, stopAtUndone, undoneIn } from '../undone.mjs';
import { listKey } from '../work-folders/version-file.mjs';
import { notesOfProject } from '../notes.mjs';
import { parseTimecode } from '../timecode.mjs';
import { singleLine } from '../refusal.mjs';
import { formatClock } from '../clock.mjs';
import { halfMade, sweepHalfMade } from './half-made.mjs';
import { frameOf, parseKitRate, partFileName, partSlug, sizeWithin } from './init.mjs';
import { joinParts, lufsIn } from './join.mjs';
import { stopAtTheirs } from './not-ours.mjs';
import { MADE_DIR, madeIn } from './made.mjs';
import { parsePiecesTsv, renderPartFromTsv } from './render-part.mjs';
import { PHONE_MAX_BYTES, computePhoneBitrate, encodePhoneMp4 } from './phone.mjs';
import { heldAgainstLast } from './as-before.mjs';
import { keepAsBefore } from '../as-before-told.mjs';
import { putAway, sameMoments, wasSent, whyNot } from './instead.mjs';
import { laughsInLists, partsHeard } from './cut-sounds.mjs';
import { cutsFrom } from './film-here.mjs';
import { happensIn } from './happens.mjs';
import { askFirst, needLine, reasonsOfCut } from './reasons.mjs';
import { pairsSaid, setUpsOfStory, toldIn } from './lay-story.mjs';
import { kitFilm, listIn, reasonIn, sameRows, withReason } from './versions.mjs';
import { noReason, unbracket } from '../says-why.mjs';
import { setUpsGiven, shotsInLists } from '../set-ups.mjs';
import { shapeSaid } from '../film-shape-read.mjs';
import { hearing, SOUND_FILE, writeSound } from '../film-sound.mjs';
import { unsaidLine, unsaidParts } from '../unsaid.mjs';

export { PHONE_MAX_BYTES, computePhoneBitrate };

// parts: the names of the film's parts, as one may have a comma or a colon in it.
export function parseDeclaredSpec(raw, parts = []) {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw;
  const out = [];
  const names = [...new Set(parts)].sort((a, b) => b.length - a.length);
  for (let rest = String(raw).trim(); rest;) {
    const at = (p) => (rest.slice(0, p.length).toLowerCase() === p.toLowerCase() ? /^\s*(?::\s*(\d+)-(\d+)\s*)?(?:,|$)/.exec(rest.slice(p.length)) : null);
    const name = names.find(at);
    if (name) {
      const [all, from, to] = at(name);
      out.push({ part: name, from_frame: Number(from ?? 0), to_frame: Number(to ?? Infinity) });
      rest = rest.slice(name.length + all.length).trim();
      continue;
    }
    const end = rest.indexOf(',');
    const tok = (end < 0 ? rest : rest.slice(0, end)).trim();
    rest = end < 0 ? '' : rest.slice(end + 1).trim();
    if (!tok) continue;
    if (/^credits[-_]?photos?$/i.test(tok)) {
      out.push({ kind: 'credits_photos' });
      continue;
    }
    const m = /^([^:]+):(\d+)-(\d+)$/.exec(tok);
    if (m) {
      out.push({ part: m[1].trim(), from_frame: Number(m[2]), to_frame: Number(m[3]) });
      continue;
    }
    const fm = /^(\d+)-(\d+)$/.exec(tok);
    if (fm) {
      out.push({ from_frame: Number(fm[1]), to_frame: Number(fm[2]) });
      continue;
    }
    out.push({ part: tok, from_frame: 0, to_frame: Infinity });
  }
  return out;
}

// along: how loud it is all along it too, for what the shape of the cut is read from (../film-sound.mjs).
export async function measureAudioStats(filePath) {
  const heard = hearing();
  let stderr = '';
  try {
    const res = await ffmpeg([
      '-nostdin', '-hide_banner', '-i', filePath, '-vn',
      '-af', `volumedetect,${heard.filter}`, '-f', 'null', '-',
    ], { onLine: heard.onLine });
    stderr = res?.stderr ?? '';
  } catch (e) {
    stderr = e?.stderr ?? '';
  }
  const meanM = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i.exec(stderr);
  const maxM = /max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i.exec(stderr);
  return {
    mean_volume_db: meanM ? Number(meanM[1]) : null,
    max_volume_db: maxM ? Number(maxM[1]) : null,
    loudness_lufs: lufsIn(stderr),
    along: heard.along(),
  };
}

export function findPartTsv(partsDir, partName) {
  const candidates = [
    path.join(partsDir, partFileName(partName)),
    path.join(partsDir, `${partName}.tsv`),
    path.join(partsDir, `${partName.toUpperCase()}.tsv`),
  ];
  for (const p of candidates) if (fs.existsSync(p)) return p;
  if (!fs.existsSync(partsDir)) return null;
  const k = listKey(partName);
  for (const fn of fs.readdirSync(partsDir)) {
    if (!/\.tsv$/i.test(fn) || /^(?:FILM|PIECES|LIKED|REJECTED|INSIDE)\.tsv$/i.test(fn)) continue;
    if (listKey(path.parse(fn).name) === k) return path.join(partsDir, fn);
  }
  return null;
}

// How loud the whole film is to be, in LUFS, as cut0.project.json in its folder says; null: as it was mixed.
export function loudnessOf(root) {
  let v = null;
  try { v = JSON.parse(fs.readFileSync(path.join(root, 'cut0.project.json'), 'utf8')).loudness ?? null; } catch { /* no such file here */ }
  if (v !== null && !(typeof v === 'number' && v >= -40 && v <= -5)) throw new Error('loudness in cut0.project.json is a number of LUFS from -40 to -5, like -14.');
  return v;
}

// What a cut has in it that nobody meant: shots that ask for more than their clip has, and files that are not there.
export function lacksOf(parts) {
  return [
    ...parts.flatMap((p) => p.short.map((x) => `${x.row ?? 'A shot'} of ${p.name} asks for ${x.seconds} s more than ${x.file} has: its last picture is held.`)),
    ...parts.flatMap((p) => p.missing.map((f) => `${f} is not there: it is ${p.black.includes(f) ? 'black' : 'silent'}.`)),
    ...parts.flatMap((p) => (p.soundless ?? []).map((x) => `${x.row ?? 'A sound'} of ${p.name} is silent: ${x.file} has no sound.`)),
  ];
}

function writeFilmManifest(manifestPath, parts) {
  const lines = ['part\tfile\tframes\tstarts'];
  let cursor = 0;
  for (const p of parts) {
    lines.push(`${p.name}\t${p.fileRel}\t${p.frames}\t${cursor}`);
    cursor += p.frames;
  }
  fs.writeFileSync(manifestPath, `${lines.join('\n')}\n`, 'utf8');
}

export function inspectFilmKit(rootDir, { prevRef = 'last', curRef = 'working', declared = null, store = null, project = null } = {}) {
  const absRoot = path.resolve(rootDir);
  const fmt = readProjectFormat(absRoot, store, project);
  const manifest = readFilmManifest(absRoot, fmt);
  const sent = listSentFilms(absRoot, fmt);
  const partsDir = path.join(absRoot, fmt.parts_dir ?? 'film/v1');
  const creditsWallDir = fmt.credits_wall_dir ? path.join(absRoot, fmt.credits_wall_dir) : null;

  const workingUses = loadFilmTableUses({ dir: partsDir, fps: manifest?.fps ?? parseKitRate(fmt.fps).fps });
  const repeats = findRepeats({ ...workingUses, store, project });

  const ends = store && project ? shotEndsInFilm(store, project, readSentFilmTimeline(store, project, { working: true, root: absRoot })) : null;

  const undone = store && project && curRef === 'working' ? undoneIn(store, project, { root: absRoot }) : null;
  let compare = null;
  if (sent.films.length) {
    const resolveDir = (ref) => {
      if (ref === 'working') return { name: 'working', dir: partsDir };
      if (ref === 'last' || ref === 'last-sent') {
        const hit = sent.films.find((f) => f.name === sent.last_sent) ?? sent.films.at(-1);
        return hit ? { name: hit.name, dir: hit.full_dir } : null;
      }
      const hit = sent.films.find((f) => f.name === ref || f.name === `film-${ref}`);
      return hit ? { name: hit.name, dir: hit.full_dir } : null;
    };
    const prev = resolveDir(prevRef);
    const cur = resolveDir(curRef);
    if (prev && cur) {
      compare = compareSentFilms({
        prevDir: prev.dir,
        curDir: cur.dir,
        prevName: prev.name,
        curName: cur.name,
        manifest,
        fps: manifest?.fps ?? parseKitRate(fmt.fps).fps,
        creditsWallDir,
        declared: parseDeclaredSpec(declared, manifest?.parts.map((p) => p.name)),
        store,
        project,
      });
    }
  }

  return {
    root: absRoot,
    format: fmt,
    manifest,
    sent_count: sent.films.length,
    last_sent: sent.last_sent ?? null,
    repeats,
    ...(ends ? { shot_ends: ends } : {}),
    ...(undone?.undone.length ? { undone: undone.undone } : {}),
    ...(undone?.not_yet.length ? { not_yet: undone.not_yet } : {}),
    compare,
    line: `Inspected ${absRoot}: ${manifest?.part_count ?? 0} parts (${manifest?.total_frames ?? 0} frames), ${sent.films.length} sent cut${sent.films.length === 1 ? '' : 's'}, ${repeats.counts?.overlaps ?? 0} measured repeat${(repeats.counts?.overlaps ?? 0) === 1 ? '' : 's'}.${ends?.line ? ` ${ends.line}` : ''}${[undone?.line, undone && notYetLine(undone)].filter(Boolean).map((x) => `\n${x}`).join('')}`,
  };
}

// The lists of a cut's parts in a folder.
const partLists = (dir) => fs.readdirSync(dir).filter((fn) => /\.tsv$/i.test(fn) && !/^(?:FILM|PIECES|LIKED|REJECTED|INSIDE)\.tsv$/i.test(fn)).sort();
const sameLists = (a, b) => {
  const [x, y] = [partLists(a), partLists(b)];
  return x.length === y.length && x.every((fn, i) => fn === y[i] && sameRows(fs.readFileSync(path.join(a, fn), 'utf8'), fs.readFileSync(path.join(b, fn), 'utf8')));
};
// The cut that was sent between two readings of what was sent, or null.
const sentSince = (was, now) => (now.last_sent !== was.last_sent ? now.last_sent : now.films.find((f) => f.note.date !== was.films.find((x) => x.name === f.name)?.note.date)?.name ?? null);
// Whether the ready-made pieces are those a sent cut has. One of an older cut0 kept none, and nothing is known of them.
const samePieces = (text, dir) => { const kept = path.join(dir, 'PIECES.tsv'); return !fs.existsSync(kept) || JSON.stringify(parsePiecesTsv(text)) === JSON.stringify(parsePiecesTsv(fs.readFileSync(kept, 'utf8'))); };
// The text of each list in a folder and of the ready-made pieces, by its file, and the first of them that has other rows than before.
const textsOf = (dir, pieces) => new Map([...partLists(dir).map((fn) => path.join(dir, fn)), ...(fs.existsSync(pieces) ? [pieces] : [])].map((f) => [f, fs.readFileSync(f, 'utf8')]));
const changedIn = (was, now) => [...new Set([...was.keys(), ...now.keys()])].find((f) => !was.has(f) || !now.has(f) || !sameRows(was.get(f), now.get(f))) ?? null;

// What the agent replies to the owner's comments: [{ note, at?, text }], as [{ note, text, at_s }]. at_s: where it is in this
// cut, null where that is not said.
export const REPLIES_ARE = 'Replies are a list like [{"note":"t397","at":"0:31","text":"The lake with the big rocks is there instead."}].';
const isComment = (p, project) => p?.project === project && ['owner', 'relayed'].includes(p.voice) && p.kind !== 'reversal';
function repliesOf(raw, { store, project }) {
  if (!Array.isArray(raw)) throw new Error(`${REPLIES_ARE} Nothing was sent.`);
  return raw.map((r) => {
    const note = singleLine(r?.note);
    if (!note) throw new Error(`Each reply names the comment it is to. ${REPLIES_ARE} Nothing was sent.`);
    if (store && !isComment(store.getPrecedent(note), project)) throw new Error(`${note} is no comment of this film. Nothing was sent.`);
    const text = singleLine(r.text);
    if (!text) throw new Error(`The reply to ${note} has no words. Nothing was sent.`);
    try { return { note, text, at_s: r.at === undefined || r.at === null ? null : parseTimecode(r.at).s }; } catch { throw new Error(`The reply to ${note} gives ${JSON.stringify(r.at)} as its time. Write it like "0:31". Nothing was sent.`); }
  });
}

export async function buildKitPreview(rootDir, given = {}) {
  // What is made beside the movie of a cut that this one takes the place of: gone at the end, whichever way it ends.
  const aside = [];
  try { return await previewIn(rootDir, given, aside); } finally { for (const dir of aside) fs.rmSync(dir, { recursive: true, force: true }); }
}

// The line of a whole film whose first minute has no yes (../first-minute.mjs), or null. With what they are told of it, the call is as it is run.
function smallLine({ store, project, root, partsDir, manifest, fps, cutName, told, sent }) {
  let at = 0; const parts = manifest.parts.map((p) => { const list = findPartTsv(partsDir, p.name); const start_s = at / fps; at += list ? framesOf(fs.readFileSync(list, 'utf8')) : 0; return { list, start_s, end_s: at / fps }; });
  const long_s = at / fps; if (long_s <= LONG_S) return null;
  const is = firstMinuteOf(store, project, { root }).of({ long_s, rows: rowsOfCut({ parts, fps, clip_of: clipOfRow(store, project, root) }), self: cutName });
  const dir = path.relative(process.cwd(), root) || '.'; const at_ = dir.startsWith('..') ? root : dir;
  return smallFirst(is, { long_s, name: cutName, call: `${sent ? 'Nothing was sent.' : ''}\nThe first minute alone: cut0 kit send ${/\s/.test(at_) ? JSON.stringify(at_) : at_} --first-minute --told ${told ? JSON.stringify(String(told).trim()) : '"<what they will see and hear in it>"'}`, again: sent ? '\nAll of it, where they asked for that or you mean it: the same again with --whole.' : null });
}

// The movie of each part: where the list of parts says, unless another part's is there.
function moviesOfParts(parts, dir) {
  const out = [];
  for (const p of parts) out.push(p.preview_rel && !p.preview_rel.includes('..') && !out.includes(p.preview_rel) ? p.preview_rel : path.posix.join(dir, `${partSlug(p.name)}-preview.mp4`));
  return out;
}

async function previewIn(rootDir, {
  name = null,
  declared = null,
  sent = false,
  told = null,
  whys = null,
  happens = null,
  replies = null,
  setUps = null,
  instead = false,
  firstMinute = false,
  whole: asWhole = false,
  force = false,
  updateManifest = true,
  clock = true,
  encoder = 'auto',
  store = null,
  project = null,
}, aside) {
  const absRoot = path.resolve(rootDir);
  told = unbracket(told);
  let fmt = readProjectFormat(absRoot, store, project);
  let manifest = readFilmManifest(absRoot, fmt);
  if (!manifest || !manifest.parts.length) {
    throw new Error(`${absRoot} has no lists of shots yet. cut0 kit lay makes them from a story in words.`);
  }
  const { rate, fps } = parseKitRate(fmt.fps ?? manifest.rate ?? '24000/1001');
  // The first minute alone is made from lists of its own, which are the film's own up to there.
  if (firstMinute && asWhole) throw new Error('--first-minute sends the first minute alone, and --whole all of it: say one of them. Nothing was made.');
  if (firstMinute && declared) throw new Error('--declared says what is another than in the last cut, and --first-minute sends only the beginning: leave --declared out. Nothing was made.');
  let minute = null;
  if (firstMinute) {
    const parts = manifest.parts.map((p) => ({ name: p.name, file: findPartTsv(path.join(absRoot, fmt.parts_dir ?? 'film/v1'), p.name) }));
    const without = parts.find((p) => !p.file); if (without) throw new Error(`No part TSV found for "${without.name}" in ${path.join(absRoot, fmt.parts_dir ?? 'film/v1')}.`);
    const made = firstMinuteLists({ parts, piecesPath: path.join(absRoot, fmt.pieces_file ?? path.join(fmt.parts_dir ?? 'film/v1', 'PIECES.tsv')), root: absRoot, fps, previews: fmt.previews_dir ?? 'renders' }); aside.push(made.dir);
    // A film that is no longer goes out as it is.
    if (made.whole_s > LONG_S) {
      minute = made; const kept = (k, name) => fmt[k] ?? path.join(fmt.parts_dir ?? 'film/v1', name);
      fmt = { ...fmt, sent_dir: kept('sent_dir', 'sent'), last_sent_file: kept('last_sent_file', 'LAST-SENT.txt'), ...made.format }; manifest = readFilmManifest(absRoot, fmt);
    }
  }
  const partsDir = path.join(absRoot, fmt.parts_dir ?? 'film/v1');
  const previewsDir = path.join(absRoot, fmt.previews_dir ?? 'renders');
  const sentDir = path.join(absRoot, fmt.sent_dir ?? path.join(fmt.parts_dir ?? 'film/v1', 'sent'));
  const lastSentFile = path.join(absRoot, fmt.last_sent_file ?? path.join(fmt.parts_dir ?? 'film/v1', 'LAST-SENT.txt'));
  const piecesPath = path.join(absRoot, fmt.pieces_file ?? path.join(fmt.parts_dir ?? 'film/v1', 'PIECES.tsv'));
  // The lists as they are now, for the movie and for what is kept with it.
  const listed = textsOf(partsDir, piecesPath);
  const pieces = parsePiecesTsv(listed.get(piecesPath));
  const sentList = listSentFilms(absRoot, fmt);

  let next = sentList.films.length + 1;
  while (sentList.films.some((f) => f.name === `film-v${next}`)) next++;
  const smallName = () => { for (let i = 1; ; i++) { const n = i === 1 ? 'first-minute' : `first-minute-${i}`; if (!sentList.films.some((f) => f.name === n)) return n; } };
  const cutName = String(name || (instead && sentList.last_sent) || (minute ? smallName() : `film-v${next}`)).trim();
  // What was said of a cut, and liked in it, is held by its name and the time: under the same name with other shots
  // it would be of the wrong ones.
  const snapDir = path.join(sentDir, cutName);
  const had = sentList.films.find((f) => f.name === cutName) ?? null;
  const order = had?.note.parts;
  const other = fs.existsSync(snapDir) && (!sameLists(partsDir, snapDir) || !samePieces(listed.get(piecesPath), snapDir) || (order && order.map((p) => p.name).join('\n') !== manifest.parts.map((p) => p.name).join('\n')));
  // Unless it went out too early, and this one takes its place (instead.mjs).
  if (instead && !sent) throw new Error('--instead goes with cut0 kit send. To look at this cut first, preview it under another name: what is made of it is taken over.');
  if (instead && !had) throw new Error(sentList.last_sent ? `--instead sends this cut under the name of the last one, in its place: --name ${sentList.last_sent}. Nothing was made.` : 'No cut was sent yet, so there is none to put this one in the place of. Leave --instead out.');
  const stay = () => { const no = whyNot(cutName, { sent: listSentFilms(absRoot, fmt), store, project }); if (!instead || no) throw new Error(wasSent(cutName, instead, no)); };
  if (other) stay();
  const declaredArr = parseDeclaredSpec(declared, [...manifest.parts, ...sentList.films.flatMap((f) => f.note.parts ?? [])].map((p) => p.name));

  // 1. Check declared-change contract against LAST-SENT BEFORE rendering/sending
  let diff = null;
  let tooMuch = null;
  if (sentList.films.length && !minute) {
    // One that takes the place of the last is held against the one before that: what they saw last.
    const lastHit = other ? sentList.films.filter((f) => f.name !== cutName && !f.note.first_minute).at(-1) : lastWhole(sentList);
    if (lastHit) {
      diff = compareSentFilms({
        prevDir: lastHit.full_dir,
        curDir: partsDir,
        prevName: lastHit.name,
        curName: cutName,
        manifest,
        fps,
        creditsWallDir: fmt.credits_wall_dir ? path.join(absRoot, fmt.credits_wall_dir) : null,
        declared: declaredArr,
        store,
        project,
      });
      const partOf = (part) => manifest.parts.find((p) => listKey(p.name) === listKey(part));
      const startOf = (part) => partOf(part)?.starts ?? 0;
      tooMuch = typeof declared === 'string' ? saidTooMuch(diff, declaredArr, { startOf, fps, lengthOf: (part) => partOf(part)?.frames ?? 0 }) : null;
      if (declaredArr && !diff.declared_ok) {
        const err = new Error(refusal(diff, declaredArr, { startOf, fps, where: `${path.relative(absRoot, lastHit.full_dir)}/` }));
        err.diff = diff;
        throw err;
      }
    }
  }
  if (sent && (!told || !String(told).trim())) {
    throw new Error('Marking a cut as --sent requires --told "..." describing what the owner was told.');
  }
  // Small first: a whole film whose first minute has no yes from them goes out once it is sent so on purpose. One that is out already is sent again as it was.
  const small = store && project && !minute && !(had && !other) ? smallLine({ store, project, root: absRoot, partsDir, manifest, fps, cutName, told, sent: sent && asWhole !== 'said' }) : null;
  if (sent && small && !asWhole) throw new Error(small);
  // Why each part is as it is in it, known before anything is made. A cut sent once more says it as it did.
  let reasons = null;
  const says = happensIn(happens, manifest.parts.map((p) => p.name));
  if (sent) {
    const film = kitFilm(absRoot, { store, project, format: fmt });
    const last = film.lastSent?.name !== cutName ? film.lastSent : film.sent.films.filter((f) => f.name !== cutName && !f.note.first_minute).at(-1) ?? null;
    const again = had ? had.note.told === String(told).trim() : false;
    const no = last && !again ? noReason(told, { names: [cutName], before: { name: last.name, reason: last.told } }) : null;
    if (no) throw new Error(`--told ${no}. Nothing was sent. Say what this cut does that ${last.name} did not: --told "<what they will see and hear that is new>"`);
    reasons = reasonsOfCut(film, { told, given: whys, happens: says, last, self: cutName });
    // Of the first minute alone nobody is asked why each part is another: it ends sooner.
    if (minute) reasons.need = [];
    if (reasons.need.length && !had && last) throw new Error(needLine(reasons, last.name));
    if (had?.note.whys) reasons.whys = { ...had.note.whys, ...reasons.whys };
  }

  // What the owner said not to touch, held against these lists before anything is made: a cut that changes it goes out only with a
  // reply to what they said, which they read under their own words (below).
  const inIt = (x) => { const on = minute && parseNoteOrigin(store.getPrecedent(x.id)?.origin); return !minute || Boolean(on && (on.until ?? on.t) <= minute.end_s); };
  const stays = store && project ? stretchesOf(store).inFilm(project, { root: absRoot }).filter(inIt) : [];
  const unread = store && project ? stretchesOf(store).unread(project, { root: absRoot }) : [];

  // A cut sent again keeps what was replied with it.
  const given = repliesOf(replies ?? [], { store, project });
  let replied = [...new Map([...(other ? [] : had?.note.replies ?? []), ...given].map((r) => [r.note, r])).values()];
  const before = other && store && project ? readSentFilmTimeline(store, project, { name: cutName, root: absRoot }) : null;
  // The cut they saw last may have changed it already in this very way, with such a reply: they are not told it twice.
  const saw = sent && stays.some((x) => x.state === 'touched') ? sentList.films.filter((f) => f.name !== cutName && f.note?.replies?.length).at(-1) : null;
  const seen = saw && saw === sentList.films.filter((f) => f.name !== cutName).at(-1) ? stretchesOf(store).inFilm(project, { root: absRoot, name: saw.name }).filter((x) => saw.note.replies.some((r) => r.note === x.id) && JSON.stringify(x.broke) === JSON.stringify(stays.find((y) => y.id === x.id)?.broke)).map((x) => x.id) : [];
  const against = sent ? answered(stays, replied, seen) : [];
  if (sent) stopAt(stays, replied, seen);

  // What they asked for and the cut before it has, held against these lists: one that takes it back says so in a reply, or is not sent.
  let undone = store && project ? undoneIn(store, project, { root: absRoot }) : null;
  if (undone && minute) { const at = (l) => l.filter((x) => x.at_s !== null && x.at_s < minute.end_s); const its = at(undone.undone); undone = { ...undone, undone: its, not_yet: at(undone.not_yet), ...(its.length ? {} : { line: null }) }; }
  if (sent && undone) stopAtUndone(undone, other ? [...(had?.note.replies ?? []), ...given] : replied);

  // What it sets up, held against its lists before anything is made; a cut sent again keeps what was given with it.
  const texts = manifest.parts.map((p) => findPartTsv(partsDir, p.name)).filter(Boolean).map((f) => fs.readFileSync(f, 'utf8'));
  let setsUp = setUps === null ? (other ? null : had?.note.set_ups ?? null) : setUpsGiven(setUps, { name: cutName, ...shotsInLists(texts.map((text) => ({ text })), fps) });
  // Laid from a story: what that sets up is what the cut does. Once, as what was given with a cut stands for those after it, also where it was put right since.
  const pairs = sent && !minute && !setsUp && setUps === null && !other ? pairsSaid(texts) : '';
  if (pairs && !sentList.films.some((f) => pairsSaid((f.note.parts ?? []).map((p) => listIn(f.full_dir, p.name)).filter(Boolean).map((x) => fs.readFileSync(x, 'utf8'))) === pairs)) setsUp = setUpsOfStory(texts, fps);

  // 2. Make what is another than before of each part, and its movie
  const wholePreviewPath = path.join(previewsDir, `${cutName}.mp4`);
  const phonePath = path.join(previewsDir, `${cutName}-phone.mp4`);
  const tables = manifest.parts.map((p) => findPartTsv(partsDir, p.name)).filter(Boolean);
  stopAtTheirs([wholePreviewPath, phonePath], { root: absRoot, tables, pieces, unsure: !!had, fix: 'Give this cut another name with --name, or move that file and name its new place in the lists.' });
  const partMovies = moviesOfParts(manifest.parts, fmt.previews_dir ?? 'renders');
  stopAtTheirs(partMovies.map((f) => path.join(absRoot, f)), { root: absRoot, tables, pieces, unsure: true, fix: 'It is where the movie of a part goes: move that file, and name its new place in the lists that play it.' });
  const keep = madeIn(path.join(previewsDir, MADE_DIR), { force });
  const size = sizeWithin(fmt, 1280, 720);
  const renderedParts = [];
  for (const [i, part] of manifest.parts.entries()) {
    const tsvPath = findPartTsv(partsDir, part.name);
    if (!tsvPath) {
      throw new Error(`No part TSV found for "${part.name}" in ${partsDir}.`);
    }
    const previewRel = partMovies[i];
    const previewAbs = path.join(absRoot, previewRel);
    const res = await renderPartFromTsv(tsvPath, previewAbs, {
      rootDir: absRoot,
      fps: rate,
      ...size,
      frame: frameOf(fmt),
      crf: 21,
      preset: 'veryfast',
      audioBitrate: '192k',
      color: 'sdr',
      encoder,
      pieces,
      keep,
      force,
    });
    renderedParts.push({ ...res, name: part.name, fileRel: previewRel, tsvPath });
  }

  // 3. Update FILM.tsv with exact rendered frame counts & start offsets
  const totalFrames = renderedParts.reduce((s, p) => s + p.frames, 0);
  const totalDurationS = Number((totalFrames / fps).toFixed(4));
  const past = replied.find((r) => r.at_s >= totalDurationS);
  if (past) throw new Error(`The reply to ${past.note} is at ${formatClock(past.at_s, { hours: true, floor: true })}, and ${cutName} ends at ${formatClock(totalDurationS, { hours: true, floor: true })}. Nothing was sent.`);
  if (updateManifest) {
    const manifestPath = path.join(absRoot, fmt.manifest?.path ?? path.join(fmt.parts_dir ?? 'film/v1', 'FILM.tsv'));
    writeFilmManifest(manifestPath, renderedParts);
  }

  if (other) {
    // They may have watched it while this one was made.
    stay();
    if (before) {
      const moved = sameMoments(before, { ...readSentFilmTimeline(store, project, { working: true, root: absRoot, format: fmt }), name: cutName }, had.note);
      replied = [...new Map([...moved.replies, ...replied].map((r) => [r.note, r])).values()];
      if (setUps === null) setsUp = moved.set_ups;
    }
  }

  // 4. Concatenate whole-film preview and encode < 30 MB phone MP4
  fs.mkdirSync(previewsDir, { recursive: true });
  // The one that takes the place of another is made beside it: until it is whole they may still begin with the first, and a
  // movie that goes with other lists would have what they say of it put on the wrong shots.
  const movies = [wholePreviewPath, phonePath];
  sweepHalfMade(previewsDir);
  const besideIt = other ? halfMade(previewsDir, 'instead') : null; if (besideIt) aside.push(besideIt);
  const [wholeAt, phoneAt] = other ? movies.map((f) => path.join(besideIt, path.basename(f))) : movies;
  const loudness = loudnessOf(absRoot);
  // The same cut once more, as where only its reasons or its replies are added: what was made of the same parts stands.
  const whole = await joinParts(renderedParts, wholeAt, { fps, loudness, again: force });
  const madePath = `${phoneAt}.kit.json`;
  const madeOf = `${whole.of} ${clock}`;
  const made = (() => { try { return JSON.parse(fs.readFileSync(madePath, 'utf8')); } catch { return null; } })();
  let phone = !force && made?.of === madeOf && made.phone.size_bytes === fs.statSync(phoneAt, { throwIfNoEntry: false })?.size ? { ...made.phone, path: phonePath } : null;
  // While the copy for a phone is made: how loud the film is, and what of it is as it was in the cut they saw last and what is not, on the two movies.
  const beside = Promise.allSettled([measureAudioStats(wholeAt), minute ? null : heldAgainstLast({ sentList: sentList.films.some((f) => !f.note.first_minute) ? { last_sent: lastWhole(sentList)?.name, films: sentList.films.filter((f) => !f.note.first_minute || f.name === cutName) } : sentList, had, other, cutName, movie: wholeAt, previewsDir, root: absRoot, fps, pieces, parts: renderedParts.map((p) => ({ name: p.name, table: p.tsvPath })), store, project })]);
  try {
    if (!phone) {
      phone = { ...await encodePhoneMp4(wholeAt, phoneAt, totalFrames, { fps, clock, encoder, keep, pictures: renderedParts.flatMap((p) => p.pictures), size }), path: phonePath };
      fs.writeFileSync(madePath, `${JSON.stringify({ of: madeOf, phone })}\n`);
    }
  } finally { await beside; }
  const [{ along, ...audioStats }, held] = (await beside).map((x) => { if (x.status === 'rejected') throw x.reason; return x.value; });
  // What only the rest of the film plays is not made anew once that is sent.
  if (!minute) keep.sweep();

  // 5. Rule-gated measurements (neutral measurements unless standing owner rule judges them)
  const uses = loadFilmTableUses({ dir: partsDir, fps });
  const repeats = findRepeats({ ...uses, store, project });
  // The shots the owner keeps, and those they liked in a version that no cut has had: said, never a reason to stop.
  const timeline = store && project ? { ...readSentFilmTimeline(store, project, { working: true, root: absRoot, lists: true, format: fmt }), name: cutName, ...(minute ? { first_minute: true } : {}) } : null;
  const kept = timeline ? keptInFilm(store, project, timeline, { agent: true, root: absRoot }) : null;
  // The single moments they said no to or are not sure about that it plays, and those they said yes to that no cut had.
  const moments = kept ? momentsIn(store, project, timeline, { kept }) : null;
  // Its song, parts and story, held against what they agreed to, and their rules that nothing here measures.
  const others = timeline ? asAgreed(store, project, timeline, { reader: AGENT, root: absRoot, files: true }) : [];
  const words = timeline ? unmeasured(store, project, AGENT) : null;
  // Pieces that run into another shot of the clip they are of: said too, with the times to use instead.
  const ends = timeline ? shotEndsInFilm(store, project, timeline) : null;
  // A clip in which somebody asks that it stays out: the person is asked, and nothing is stopped.
  const askedOut = timeline ? askedOutInFilm(store, project, timeline) : null;
  // What is never to be used in this film, or only once the person was asked (keep-out.mjs): said, and nothing is stopped.
  const out = timeline ? keptOutInFilm(store, project, timeline) : []; const outLine = keepOutLine(out, { name: (x) => { const s = timeline.shots.find((y) => x.ids.includes(y.asset)); return s?.media || s?.file ? path.basename(s.file ?? s.media) : x.clip; } });
  // A laugh or an answer that a piece cuts off: to look at before they see it.
  const lists = timeline ? readSentFilmTimeline(store, project, { working: true, root: absRoot, lists: true, format: fmt }) : null;
  const laughs = lists ? laughsInLists(store, project, await partsHeard(lists, absRoot), { fps: lists.fps, clipOf: clipOfRow(store, project, absRoot), reader: createGraphDoor({ store }).reader() }) : null;
  // Shots with no cause given or never seen in motion, and cuts they said no to: songs and moments are said above.
  const stands = timeline ? toldTo(beforeLaid(store, project, createGraphDoor({ store }).reader(), { root: absRoot })(shotsOfCut(timeline), [], { heard: timeline.voices }), { skip: ['song', 'moment'], head: 'Against it, and nothing is held up by it', how: 'Say why in the note of its row' }) : null;
  const ruleFailures = repeats.status === 'fail' ? repeats.findings : [];

  // The parts of which nobody said in a sentence what happens in them, and the names that were asked for before, which are
  // not asked for again.
  const asked = sentList.films.flatMap((f) => f.note.asked ?? []);
  const unsaid = sent && !minute && store && project ? unsaidParts(store, project, renderedParts.filter((p) => !says[p.name] && !toldIn(fs.readFileSync(p.tsvPath, 'utf8'))?.why).map((p) => p.name), asked) : [];
  const askedHere = [...new Set([...(had?.note.asked ?? []), ...unsaid])];

  // 6. Optional --sent snapshot, with what it was told as, and LAST-SENT.txt
  let sentSnapshot = null;
  let away = null;
  if (sent) {
    // An agent may have gone on with the lists while the movie was made: kept with this cut, they would say it has what it has not.
    // Another one may have been sent while it was made. What was said to have changed is held against the one before that, and this
    // one would be the last of them.
    const since = sentSince(sentList, listSentFilms(absRoot, fmt));
    if (since) throw new Error(`${since} was sent while ${cutName} was made${other ? `, so ${cutName} is not the last one any more` : ''}. Nothing was sent. Look at ${since} first, then send this one ${other || since === cutName ? 'under a name of its own' : 'again'}.`);
    const changed = changedIn(listed, textsOf(partsDir, piecesPath));
    if (changed) throw new Error(`${path.basename(changed)} was changed while ${cutName} was made, so the movie is not of these lists. Nothing was sent. Send it again: what is as it was is taken over.`);
    if (other) {
      // Nothing waits from here until the lists are in their place, so they cannot begin with it in between.
      stay();
    }
    // Its folder is written beside the others first: where that fails, what they were sent is there as it was.
    const again = !other && fs.existsSync(snapDir);
    const into = again ? snapDir : path.join(sentDir, `.new-${cutName}`);
    if (!again) fs.rmSync(into, { recursive: true, force: true });
    fs.mkdirSync(into, { recursive: true });
    if (!again) aside.push(into);
    const copiedTables = [...listed.keys()].filter((f) => f !== piecesPath).map((f) => path.basename(f));
    // Each with why it is so as its first line, where cut0 and whoever goes on from it finds it.
    for (const fn of copiedTables) {
      const part = manifest.parts.find((p) => findPartTsv(partsDir, p.name) === path.join(partsDir, fn))?.name;
      const text = listed.get(path.join(partsDir, fn));
      if (part && reasons.whys[part] && reasonIn(text) !== reasons.whys[part]) fs.writeFileSync(path.join(into, fn), withReason(text, reasons.whys[part]), 'utf8');
      else fs.writeFileSync(path.join(into, fn), text, 'utf8');
    }
    // With the ready-made pieces that stood in for shots, so that a change of one is seen in the next cut.
    if (listed.has(piecesPath)) fs.writeFileSync(path.join(into, 'PIECES.tsv'), listed.get(piecesPath), 'utf8');
    const phoneRel = path.relative(absRoot, phonePath).split(path.sep).join('/');
    fs.writeFileSync(path.join(into, SENT_NOTE), `${JSON.stringify({
      name: cutName,
      told: String(told).trim(),
      date: new Date().toISOString(),
      parent: diff?.prev && diff.prev !== cutName ? diff.prev : other ? had.note.parent ?? null : null,
      declared_changes: declaredArr ?? [],
      fps,
      total_frames: totalFrames,
      total_duration_s: totalDurationS,
      // Where each part starts in this cut, so that a time said of it later still finds its shot.
      parts: renderedParts.map((p, i) => ({ name: p.name, frames: p.frames, starts: renderedParts.slice(0, i).reduce((n, x) => n + x.frames, 0) })),
      ...(Object.keys(reasons.whys).length ? { whys: reasons.whys } : {}),
      ...(replied.length ? { replies: replied } : {}),
      ...(setsUp ? { set_ups: setsUp } : {}),
      ...(askedHere.length ? { asked: askedHere } : {}),
      ...(minute ? { first_minute: true } : {}),
    }, null, 2)}\n`, 'utf8');
    if (other) {
      away = putAway(snapDir);
      try { for (const f of movies.flatMap((x) => [x, `${x}.kit.json`])) fs.renameSync(path.join(besideIt, path.basename(f)), f); } catch (e) { fs.renameSync(away, snapDir); throw e; }
    }
    if (!again) fs.renameSync(into, snapDir);
    writeSound(path.join(snapDir, SOUND_FILE), wholePreviewPath, along);
    if (held?.new) keepAsBefore(snapDir, held, { parts: renderedParts.map((p) => p.name), clipOf: store && project ? clipOfRow(store, project, absRoot) : () => null });
    // Last: it says there is a new one.
    fs.writeFileSync(lastSentFile, `${phoneRel}\n`, 'utf8');
    sentSnapshot = {
      name: cutName,
      dir: snapDir,
      tables: copiedTables,
      last_sent_file: lastSentFile,
      told: String(told).trim(),
      // Whether cut0 looks in this folder, and so has the cut on its Film page; null where its records were not read.
      ...(store && project ? cutsFrom(store, project, absRoot) : { in_cut0: null }),
    };
    // The shape of the cut in three lines, for the agent to read before the owner sees it.
    sentSnapshot.shape = await shapeSaid({ store, project, root: absRoot, name: cutName, loud: along, given: setsUp });
    sentSnapshot.asks = unsaidLine(unsaid);
    // The comments on the cut before that nothing was replied to: said, never a reason to stop. A private one without its words.
    const saw = had ? had.parent : diff?.prev;
    if (store && project && saw) sentSnapshot.without_reply = notesOfProject(store, project, { status: 'open' }).notes.filter((n) => n.written_on?.cut === saw).map((n) => ({ note: n.id, cut: saw, at: n.written_on.at, text: n.class === 'P' ? null : n.text }));
    if (away) sentSnapshot.instead_of = path.relative(absRoot, away).split(path.sep).join('/');
  }

  const lacks = lacksOf(renderedParts);
  const open = sentSnapshot?.without_reply ?? [];
  const without = sentSnapshot ? reasons.need.filter((n) => !reasons.whys[n.part]) : [];
  return {
    root: absRoot,
    name: cutName,
    ...(sent && Object.keys(says).length ? { happens: says } : {}),
    fps,
    rate,
    total_frames: totalFrames,
    duration_s: totalDurationS,
    ...(minute ? { first_minute: { end_s: minute.end_s, whole_s: Number(minute.whole_s.toFixed(4)) } } : {}),
    parts: renderedParts.map((p) => ({ name: p.name, frames: p.frames, duration_s: p.duration_s, skipped: p.skipped, path: p.outPath })),
    preview: { path: wholePreviewPath, size_bytes: fs.statSync(wholePreviewPath).size },
    phone,
    diff,
    measurements: {
      repeats,
      audio: audioStats,
    },
    rule_failures: ruleFailures,
    ...(held ? { as_before: held } : {}),
    ...(kept ? { kept_shots: { kept: kept.kept, lost: kept.lost, not_yet: kept.not_yet } } : {}),
    ...(moments && Object.values(moments).some((x) => x.length) ? { moments } : {}),
    ...(out.length ? { keep_out: out } : {}),
    ...(askedOut?.found.length ? { asks_to_stay_out: askedOut.found } : {}),
    ...(others.length ? { not_agreed: others } : {}),
    ...(ends ? { shot_ends: ends } : {}),
    ...(laughs?.found.length ? { laughs_cut: laughs.found } : {}),
    ...(stays.length ? { not_to_touch: withoutPrivate(stays) } : {}),
    ...(undone?.undone.length ? { undone: undone.undone } : {}),
    ...(undone?.not_yet.length ? { not_yet: undone.not_yet } : {}),
    sent: sentSnapshot,
    ...(lacks.length ? { lacks } : {}),
    ...(without.length ? { without_reason: without.map((n) => n.part) } : {}),
    ...(stands ? { ...(stands.unlooked ? { unlooked: stands.unlooked } : {}), before: stands.before } : {}),
    line: [
      "Built ",
      cutName,
      " (",
      totalFrames,
      " frames, ",
      totalDurationS.toFixed(1),
      " s; phone ",
      (phone.size_bytes / (1024 * 1024)).toFixed(2),
      " MB < 30 MB)",
      sentSnapshot ? ', marked as sent' : '',
      away ? `, in the place of the ${cutName} you sent before, whose lists are in ${sentSnapshot.instead_of}` : '',
      ".",
      audioStats.loudness_lufs === null ? '' : ` It is ${audioStats.loudness_lufs} LUFS loud${loudness !== null && loudness - audioStats.loudness_lufs > 0.5 ? `, and ${loudness} was asked for: its loudest moments are held down so that they do not crackle` : ''}.`,
      minute ? ` It is the first minute alone, to the end of the shot nearest to a minute: the lists stay as they are, ${formatClock(minute.whole_s, { hours: true, floor: true })} long. ${sent ? 'They say yes or no to it under First Minute on their Film page. What they answer in the chat you pass on with relay.' : ''}`.trimEnd() : '',
      tooMuch ? ` ${tooMuch}` : '',
      held ? `\n${held.line}\n` : '',
      lacks.map((x) => ` ${x}`).join(''),
      outLine ? `\n${outLine}\n` : '',
      askedOut?.line ? ` ${askedOut.line}` : '',
      ends?.line ? ` ${ends.line}` : '',
      laughs?.line ? ` ${laughs.line}` : '',
      sentSnapshot?.in_cut0 === false ? sentSnapshot.film_folder ? ` Their Film page has not got this cut: cut0 has the cuts of this film from ${sentSnapshot.film_folder}. Put these lists there and send it from there.` : ' cut0 does not look in this folder, so its Film page has not got this cut: ask the owner to follow the folder (docs/how-to/work-folders.md).' : '',
      [...stays.map((x) => stretchLine(x)), ...unread.map((x) => x.line)].filter(Boolean).map((x) => ` ${x}`).join(''),
      against.length ? ` It goes out all the same, with ${against.length === 1 ? 'your reply' : 'your replies'} under what they said (${against.map((x) => x.id).join(', ')}): tell the person that too, theirs is the last word.` : '',
      kept?.lost.length ? ` It loses ${kept.lost.length === 1 ? 'a shot' : `${kept.lost.length} shots`} the owner keeps. ${kept.lost.map((x) => x.line).join(' ')} Put ${kept.lost.length === 1 ? 'it' : 'them'} back, or tell the owner: only they let a shot go.` : '',
      kept?.not_yet.length ? ` ${kept.not_yet.map((x) => x.line).join(' ')} They want ${kept.not_yet.length === 1 ? 'it' : 'them'} in a coming cut.` : '',
      open.length ? ` ${open.length} ${open.length === 1 ? 'comment' : 'comments'} on ${open[0].cut} ${open.length === 1 ? 'has' : 'have'} no reply: ${open.map((n) => n.note).join(', ')}. Send it again with --replies to say what became of ${open.length === 1 ? 'it' : 'them'}.` : '',
      (moments ? momentLines(moments, (clip) => `${path.basename(store.assetPaths(clip, project)[0]?.path ?? clip)} (${clip})`) : []).map((x) => `\n${x}`).join(''),
      others.map((x) => `\n${x.says}`).join(''),
      words ? `\n${words}: look at that yourself.` : '',
      without.length ? `\n${askFirst(without, cutName)}` : '',
      [!sent || undone?.back ? undone?.line : null, undone && notYetLine(undone)].filter(Boolean).map((x) => `\n${x}`).join(''),
      stands ? `\n${stands.line}` : '',
      small && (!sent || asWhole === 'said') ? `\n${small}` : '',
    ].join(''),
  };
}
