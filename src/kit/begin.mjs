// `cut0 kit begin <dir>`: the one command between "use cut0" and a first cut. It waits a little for the person's yes and for
// the folder to be gone through, keeps what they asked for in their own words, makes picture pages of all the footage and
// answers with one page (begin-page.mjs): what to ask them, what they asked for, each clip on a line, the songs, what is still
// being read and whether to wait for it, and the exact command that comes next.
//
// What the film is about, its parts and its song are theirs to say. What they agreed to is in that command; what nobody has said yet is
// asked for in one line, and is not made up: a song that nobody named is in no command.
//
// It allows nothing and asks nobody: what an agent may read is what it may read anywhere else. Where the words are not shared,
// it says so at once, who can turn them on and where, and how to go on without them.
import { waitsTold } from '../clip-questions/told.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { plain, quoted } from '../agent-loop/words.mjs';
import { callLine, CUT0_LINE } from '../agent-loop/lines.mjs';
import { theirSong } from '../as-agreed.mjs';
import { candidates, readClip } from '../clip-seconds.mjs';
import { happens } from '../clip-seconds-told.mjs';
import { resolveFilmPremise } from '../explain.mjs';
import { FRAMES } from '../frames.mjs';
import { CLONE } from '../key-folder.mjs';
import { permissionsAt } from '../links.mjs';
import { realFolder } from '../ingest/place.mjs';
import { readSentLedger } from '../sent-films.mjs';
import { chatOf } from '../setup/call.mjs';
import { leftOff } from '../setup/offers-kept.mjs';
import { leftOffLine } from '../setup/use.mjs';
import { SPEECH_SWITCH } from '../speech-switch.mjs';
import { chosenOf } from '../stories.mjs';
import { plannedStory, storyPlanBriefLine } from '../story-plan.mjs';
import { asChat } from './as-chat.mjs';
import { wishesIn } from './asked.mjs';
import { typedHere } from '../claude-code/this-chat.mjs';
import { MOST, nameOf, pageOf } from './begin-page.mjs';
import { openLine, playedIn } from '../moments.mjs';
import { word } from './command-words.mjs';
import { daysSaid, gather, knownIn, plural, s1, sheetFolder, told, wordsHere } from './footage.mjs';
import { happeningLines, happeningsHere, toLook } from './happenings-page.mjs';
import { waysLine } from '../stories-next.mjs';
import { SHORT, inWords, paceOf } from './pace.mjs';
import { damagedIn, damagedLine } from '../damaged.mjs';
import { ASK, NEVER } from '../keep-out.mjs';
import { SEEN, notLooked, notLookedLine } from '../not-looked.mjs';
import { footageHere } from '../footage-here.mjs';
import { dropHeld, pagesOf } from './pages.mjs';
import { smallCopyOf } from '../small-copies.mjs';
import { displaySizeOf } from '../preview-plan.mjs';

// A shell of an agent stops what takes longer than two minutes, so all of it ends before: how long the yes and the folder
// are waited for, and by when the last page of pictures is begun.
const WAIT_MS = 55000; const SCAN_MS = 40000; const PAGES_MS = 40000; const EVERY_MS = 1000;
export const MOST_WAIT_MS = 12 * 3600000; // with --wait, as cut0 use --wait does
const BREATH_S = 2; // a pause in somebody's talking that is no end of it
const LONG = 3; // seconds: how long a piece is that the best seconds are given for
const TELLS = /^(?:something moves|somebody (?:begins to speak|is seen|is not seen|looks at the camera)|nobody speaks|the camera|\S+(?: \S+)? is heard|music)/; // what the pictures or the rest of the line say already

const nap = (ms) => new Promise((r) => { setTimeout(r, ms); });
// What `cut0` stands for on the page, with the key folder in it where cut0 would not find that by itself; and a command said with it.
export const own = (keyDir) => { const [, keys] = / (--keys .*)$/.exec(callLine(keyDir)) ?? []; return `${CUT0_LINE()}${keys ? ` ${keys}` : ''}`; };

// The name of the next cut: cut-1, or the number after the highest there is.
const nameFor = (films) => `cut-${Math.max(0, ...films.map((f) => Number(/^cut-(\d+)$/.exec(f.name)?.[1] ?? 0))) + 1}`;

// ---------- the yes, and the folder ----------

// The question that was put to the person for this folder, or one above it: { state: 'waiting' | 'yes' | 'no', folder } or null.
function questionOf(store, dir) {
  if (!store.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'setup_offers'").get()) return null;
  for (let at = realFolder(dir); ; at = path.dirname(at)) { const row = store.db.prepare('SELECT state, folder FROM setup_offers WHERE folder = ? ORDER BY n DESC LIMIT 1').get(at); if (row) return row; if (at === path.dirname(at)) return null; }
}
// Whether the page is told now: the folder is gone through, or it has clips and was waited for long enough, or there is no time left. A
// page with no clip on it helps nobody, so for the first one it waits as long as it may.
export const enough = ({ now, until, since, reading, clips }) => !reading || now >= (clips ? Math.min(until, since + SCAN_MS) : until);
const scanning = (store, project) => !!store.db.prepare("SELECT 1 FROM main.jobs WHERE project = ? AND kind = 'scan' AND status IN ('queued', 'running') LIMIT 1").get(project);

// Opens the film of the folder, and waits for it where the person was asked and has not answered. records(): the store of
// cut0 or null; film(store): what the folder is of. Gives { store, project } or { say }.
async function opened({ open, dir, until, keyDir, recounts = null }) {
  let since = null; let recount = null; // since: when there first was a film
  for (;;) {
    const at = open(); if (at.store) since ??= Date.now();
    if (at.store && enough({ now: Date.now(), until, since, reading: scanning(at.store, at.project), clips: at.store.listAssets(at.project).length })) return at;
    const asked = at.store || !at.records ? null : questionOf(at.records, dir); at.close();
    if (!at.store && at.films?.length > 1) return { which: at.films };
    if (!at.store && asked?.state === 'no') return { say: 'The person said no to cut0 in this folder. Go on without it, and do not ask again by yourself.' };
    if (!at.store && asked?.state !== 'waiting') return { say: `cut0 is not on in this folder yet. Run this here, and hand the person the line it prints: ${own(keyDir)} use` };
    if (!at.store && Date.now() >= until) return { waits: true, say: `The person has not said yes yet: the page that cut0 use named waits for them. Say its address to them if you have not, then run this beside your work, which goes on when they have: ${own(keyDir)} kit begin . --wait` };
    if (!at.store && recounts) { recount ??= await recounts(asked.folder); await recount(); }
    await nap(EVERY_MS);
  }
}

// ---------- what they asked for ----------

// Nothing of what they keep to themselves: an agent would hear from "kept before" that it is there.
const saidAlready = (store, project) => new Set(store.db.prepare("SELECT json_extract(data, '$.text') AS text FROM precedents WHERE project = ? AND author IN ('relayed', 'owner') AND class <> 'P' AND superseded_by IS NULL").all(project).map((r) => r.text));

// What is not in what they typed in this chat, is told as the agent put it, and holds no more than that. A wish of a list is the line over
// the list and its own, which stand apart in the message.
const whose = (wishes, here) => { const seen = here?.(wishes.map((w) => w.text.replace(/:\s+/g, ': ... '))); return wishes.map((w, i) => (!seen || seen[i].theirs ? { ...w, words_kind: 'verbatim' } : { ...w, verdict: 'note', words_kind: 'paraphrase' })); };
async function keepWishes(store, project, message, at) {
  const had = saidAlready(store, project); const all = wishesIn(message); const verdicts = whose(all.filter((w) => !had.has(w.text)), typedHere()); const again = all.length - verdicts.length; const put = verdicts.filter((w) => w.words_kind === 'paraphrase').length;
  if (!all.length) return ['Nothing was in what you gave with --asked, so nothing was kept.'];
  if (!verdicts.length) return [`All of it was kept before, ${plural(all.length, 'wish', 'wishes')}.`];
  // Right after their yes the chat may not have its key yet, or cut0 is on its way up.
  let r = null; for (let i = 0; i < 6 && !r; i++) { if (i) await nap(EVERY_MS); r = await asChat(at, 'relay', { project, verdicts }); }
  if (!r) return ['NOT kept: cut0 did not answer for the chat of this folder. Run cut0 use here, then this again.'];
  if (r.status > 299) return [`NOT kept: ${String(r.out?.line ?? 'cut0 did not take it.').replace(/^Refused[.:] /, '')}`];
  const own = verdicts.length - put; const kept = [own && `in their own words, ${plural(own, 'wish', 'wishes')}`, put && `as you put it, ${plural(put, 'wish', 'wishes')}`].filter(Boolean).join(', and ');
  return [`Kept ${kept}${again ? `, and ${again} were kept before` : ''}: every chat after you reads them too.${put ? ' What is kept as you put it is not in what they typed in this chat: give their message as they wrote it.' : ''} What they say later goes in the same way, or with relay.`];
}
// What was kept so far, as cut0 tells it to the chat (agent-loop/brief.mjs): of its page, the rules and the wishes.
const KEPT = /^(?:What they asked for|The owner's standing rulings)/;
// Its short answer has room for a few of them, and says how many more there are: those are taken from the list that has them all, as far
// as WISHES_MOST letters go, and what is over is counted here too.
const WISHES_MOST = 2500; const REST = /^(\d+) more: (cut0:\/\/so-far\/\S+\/decided)$/; const WISH = /^- (\w+): asked for of the film as a whole, ("[^"]*")(.*?) \([^()]*\)$/;
async function restOf([, many, uri], at, said) {
  const r = await asChat(at, 'read', { uri }); if (r?.status !== 200 || typeof r.out?.text !== 'string') return null;
  const here = new Set(said.join('\n').match(/\bt\d+\b/g)); const rest = r.out.text.split('\n').map((l) => WISH.exec(l)).filter((m) => m && !here.has(m[1])).map(([, id, words, then]) => `- ${id}: ${words}${then}`);
  let room = WISHES_MOST - said.join('\n').length; const fits = []; for (const l of rest) { room -= l.length + 1; if (room < 0) break; fits.push(l); }
  const left = Math.max(rest.length, Number(many)) - fits.length; return [...fits, ...(left ? [`${left} more: ${uri}`] : [])];
}
async function wishesKept(project, at, how) {
  const r = await asChat(at, 'read', { uri: `cut0://so-far/${encodeURIComponent(project)}` }); const text = r?.status === 200 ? r.out?.text : null;
  if (typeof text !== 'string') return ['What was kept is not here: cut0 did not answer for the chat of this folder.'];
  const lines = []; let on = false; for (const l of text.split('\n')) { if (/^(?:- |\d+ more\b)/.test(l)) { if (on) lines.push(...(REST.test(l) ? await restOf(REST.exec(l), at, lines) : null) ?? [l.replace(/ Nobody answered it\.$/, '')]); } else on = KEPT.test(l); }
  return lines.length ? lines : [`Nothing is kept yet. Give cut0 their message as they wrote it, once, and it keeps each wish: ${how}`];
}

// ---------- what is still being read ----------

// How many files of the film's folders cut0 could not read when it last went through each: they are in no list of clips, so whoever
// cuts from the lists would not know of them. Only how many: which ones is told to the person.
const couldNotRead = (store, project) => store.db.prepare("SELECT COALESCE(SUM(json_extract(data, '$.failed')), 0) AS n FROM main.jobs WHERE id IN (SELECT MAX(id) FROM main.jobs WHERE project = ? AND kind = 'scan' AND status = 'done' GROUP BY ref)").get(project).n;

const NEEDED = { meta: 'when they were filmed', vision: 'what is seen in them', loudness: 'how loud they are', sound: 'what is heard in them', speech: 'when somebody talks' };
// lines, and settled: whether all is known that a first cut is made from.
function readingOf(store, project, { reading, songs, short = false }) {
  const { left, by, state, minutes } = paceOf(store, project, [...Object.keys(NEEDED), 'music']); const lines = reading ? ['cut0 still goes through the folder, so more clips may come. Run this again in a minute.'] : [];
  const lost = couldNotRead(store, project); if (lost) lines.push(`${plural(lost, 'file')} in the folder could not be read and ${lost === 1 ? 'is' : 'are'} in none of these lists: see which of the folder's files is not here, and tell the person.`);
  const unseen = notLookedLine(notLooked(store, project, SEEN)); if (unseen) lines.push(unseen);
  const here = footageHere(store, project)?.line; if (here) lines.push(here);
  if (!left) return { lines, settled: !reading };
  const what = Object.entries(NEEDED).filter(([k]) => by.has(k)).map(([k, t]) => `${t} (${by.get(k)})`); const beats = by.has('music') ? songs.filter((s) => !s.bpm && !s.no_beat).map((s) => s.name) : [];
  lines.push(`Not known yet of the clips: ${what.length ? what.join(', ') : 'nothing that a first cut needs'}.${beats.length ? ` Of the songs, their beats: ${beats.slice(0, 4).join(', ')}. The command that lays the cuts waits for them by itself.` : by.has('music') ? ' A song is listened to for its beats.' : ''}`);
  if (!what.length && beats.length) return { lines, settled: false };
  const again = 'run this again before you lay the story: what is missing is on it then';
  lines.push(short ? `Now ${SHORT}. Do not wait for it: go on with the pictures and what is here.` : state === 'still' ? 'Nothing of it was finished in the last minutes: this Mac is busy with other things. Do not wait: go on with the pictures and what is here.'
    : state === 'begun' ? `It began just now. Look at the pictures first, then ${again}.`
      : minutes <= 4 ? `About ${inWords(minutes)} to go. Look at the pictures, then ${again}.`
        : `About ${inWords(minutes)} to go, as this Mac has much to do. Do not wait: the pictures and what is here are enough for a first cut.`);
  return { lines, settled: false };
}

// ---------- the clips ----------

// Things that happen in a clip that its line does not say otherwise, the surest first, then by their second.
function eventsOf(clip) {
  const all = happens(clip).filter((e) => e.sure >= 0.5 && !TELLS.test(e.what)).map((e) => ({ ...e, what: e.what.replace(/^somebody /, '').replace(/, perhaps since before$/, '') })).sort((a, b) => b.sure - a.sure);
  return all.filter((e, i) => !all.slice(0, i).some((x) => x.what === e.what && Math.abs(x.at_s - e.at_s) < 1.5)).slice(0, 3).map(({ at_s, what }) => ({ at_s, what })).sort((a, b) => a.at_s - b.at_s);
}
function clipsOf(g, { of, names }) {
  const asks = new Map(g.asks.found.map((x) => [x.clip, x]));
  return of.map((x) => {
    const c = told(x, g.k); const m = c.type === 'video' && !c.same_footage_as ? readClip(g.k.store, g.k.project, x.asset.id, { reader: g.reader }) : null; const out = asks.get(c.media);
    const stays = g.k.keptOut(x.asset.id)?.limits ?? []; const never = stays.filter((l) => l.limit === NEVER).map((l) => [l.in_s, l.out_s]); const first = stays.find((l) => l.limit === ASK);
    const best = m ? candidates(m, Math.min(LONG, (c.seconds ?? 0) * 0.8), { most: 2 }).filter((b) => b.for !== 'none' && !never.some(([p, q]) => b.from_s < q && b.to_s > p)) : [];
    return { ...c, name: names.get(c.media), at_ms: x.filmed.at_ms, place: g.k.profiles.clips.get(x.asset.id)?.place_name ?? null, ...(c.same_footage_as ? { same_footage_as: nameOf(c.same_footage_as) } : {}), ...(c.same_moment ? { same_moment: c.same_moment.map((s) => ({ ...s, name: names.get(s.media) })) } : {}),
      ...(m ? { happens: eventsOf(m) } : {}), ...(best.length ? { best: best.map((b) => ({ from_s: b.from_s, to_s: b.to_s, why: b.why })) } : {}), ...(out ? { asks_out: true } : {}), ...(never.length ? { never } : {}), ...(first ? { ask_first: first.why ?? true } : {}) };
  });
}
// What a clip is called on the page and in a story: its name without the ending, or with it where two have the same.
function namesOf(files) {
  const by = new Map(); for (const x of files) { const n = nameOf(x.clip.file).toLowerCase(); by.set(n, (by.get(n) ?? 0) + 1); }
  const full = new Map(); for (const x of files) { const n = path.basename(x.clip.file).toLowerCase(); full.set(n, (full.get(n) ?? 0) + 1); }
  return new Map(files.map((x) => [x.asset.id, by.get(nameOf(x.clip.file).toLowerCase()) === 1 ? nameOf(x.clip.file) : full.get(path.basename(x.clip.file).toLowerCase()) === 1 ? path.basename(x.clip.file) : x.clip.file]));
}

// What of the words was not got though it was listened for. How many clips talk, and how many wait for it, stands in the line of how well
// the clips are known.
const heardLeft = ({ line }) => (/ could not be read: [^.]*\.| Of [\d,]+ clips? with words probably .*$/.test(line) ? [line.replace(/^What is said was read in [^.]*\.\s*/, '').replace(/^[\d,]+ (?:is|are) not read yet, [^.]*\.\s*/, '')] : []);

// How a stretch in which somebody talks is said on its line, with the longest of these clips: a pause for breath is within it.
function heardLine(clips) {
  let best = null;
  for (const c of clips) {
    if (c.type !== 'video' || c.asks_out || c.ask_first || c.never || c.held_back || c.same_footage_as) continue; let run = null;
    for (const [a, b] of c.talk ?? c.says?.map((l) => [l.in_s, l.out_s]) ?? []) { if (run && a - run[1] < BREATH_S) run[1] = Math.max(run[1], b); else run = [a, b]; if (!best || run[1] - run[0] > best.to - best.from) best = { name: c.name, from: run[0], to: run[1] }; }
  }
  return best ? `"${best.name}, ${s1(best.from)}-${s1(best.to)}, hear"` : '"<clip>, 12-20, hear"';
}

// ---------- what the film is ----------

// What it is about, its parts and its song, as far as they said so. asks: what they are asked, in lines; said: what stands, in lines;
// parts: those they agreed to, in order; song: theirs, one of these songs, or null; missing: how they call one that is not here.
// made: whether there is a cut already, as the page on which they agree to a story with one press is the one before the first.
function filmIs(store, project, { reader, songs, root, message, made }) {
  const plan = plannedStory(store, project, { reader }); const waits = plan && !plan.agreed; const { song, missing } = theirSong(store, project, songs, { reader, root, message });
  const about = resolveFilmPremise(store, project, { reader, sentence: (text, by, time, { actorType }) => ({ text, theirs: actorType === 'owner' }) });
  const open = [plan?.premise || about ? null : 'What is the film about, in a sentence?', plan?.parts.length || chosenOf(store, project, reader) ? null : 'Which parts, in which order?', song || missing || (waits && plan.songs.length) ? null : 'Which song?'].filter(Boolean);
  const write = `cut0 call propose '${JSON.stringify({ project, story_plan: { premise: '...', parts: [{ name: '...' }], songs: [{ title: '...' }] } })}'`;
  return {
    parts: plan?.agreed ? plan.parts.map((p) => plain(p.name)) : [], song, missing,
    said: [plan ? storyPlanBriefLine(store, project, { reader, plain, quoted }) : null, about && about.text !== plan?.premise ? `What it is about${about.theirs ? '' : ' (proposed, not yet confirmed)'}: ${quoted(about.text, 240)}` : null].filter(Boolean),
    asks: [
      ...(waits && !made ? ['- "A story is proposed on your Film page. Is it yours?" They agree to it there, with Use This Story.'] : []),
      ...(open.length ? [`- "${open.join(' ')}", unless they said it.${plan?.agreed ? '' : ` For their yes on the Film page: ${write}`}`] : []),
      ...(missing ? [`- "Where is the song ${plain(missing)}?" They agreed to it, and it is not in this folder.`] : []),
    ],
  };
}

// ---------- the pictures ----------

async function pictures(g, clips, { folder, name, until, short }) {
  const files = new Map(g.files.map((x) => [x.asset.id, x]));
  const of = clips.filter((c) => c.type !== 'audio' && !c.same_footage_as).map((c) => {
    const { asset } = files.get(c.media); const small = c.held_back ? null : smallCopyOf(g.k.store, c.media) ?? (asset.media?.proxy && typeof asset.media.serve === 'string' && fs.existsSync(asset.media.serve) ? asset.media.serve : null); const [width, height] = displaySizeOf(asset) ?? [16, 9];
    return { label: c.name, media: c.media, input: small ?? path.join(g.root, c.file), seconds: c.type === 'image' ? 0.1 : c.seconds ?? 0.1, hold: c.held_back ?? null, width, height };
  });
  dropHeld(folder, (media) => g.k.store.heldOf(media)); return of.length ? pagesOf(of, folder, { name, until, ...(short ? { atOnce: 1 } : {}) }) : null;
}
function picturesSaid(p, { ask, again }) {
  if (!p) return [];
  const files = p.pages.map((x) => x.file); if (!files.length) return [`No page of pictures is made yet, as this Mac is busy: ${again} makes them.`];
  const is = files.length === 1 ? files[0] : `${files[0]} to ${path.basename(files.at(-1))}`;
  return [`${is}: ${files.length === 1 ? 'one page' : `${files.length} pages`} with ${p.one_in > 1 ? `a still of every ${p.one_in === 2 ? 'second' : `${p.one_in}th`} clip` : p.every_s ? 'every clip in a few stills' : 'one still of every clip'}, as filmed. A still's number is its second. Look at ${files.length === 1 ? 'it' : 'all of them in one go'} before you choose: below is measured, and what things are is guessed.${p.left ? ` ${plural(p.left, 'more page')} to be made: ${again} goes on.` : ''}${ask ? ` ${ask}` : ''}`];
}

// ---------- all of it ----------

// open(): cut0's records and the film of the folder; message: what they wrote, or null; waitMs: how long their yes and the folder are
// waited for.
// short(): whether this Mac is so short of memory that cut0 starts nothing (heavy/gate.mjs): no pace of before says how long that lasts.
export async function beginIn(dir, { open, keyDir = null, port = null, origin = port ? `http://localhost:${port}` : null, message = null, day = null, waitMs = WAIT_MS, short = async () => false, recounts = null }) {
  const at = await opened({ open, dir, until: Date.now() + waitMs, keyDir, recounts }); const how = "cut0 kit begin . --asked - <<'THEIRS'";
  if (at.which) return at;
  if (at.say) {
    let more = ''; if (at.waits && message) { const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-asked-')), 'asked.txt'); fs.writeFileSync(file, message, { mode: 0o600 }); more = ` Their words are kept once the yes is there. Until then they lie in a file, so do not write them again: --asked ${file}`; }
    return { state: at.waits ? 'waiting' : 'off', line: `${at.say}${more}` };
  }
  const { store, project } = at;
  try {
    const wishes = message === null ? null : await keepWishes(store, project, message, { keyDir, dir });
    const g = gather(store, project, dir); const [date, clock] = (day ?? '').split(/[ T]/); const names = namesOf(g.files);
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Said('--day is one day, like 2026-07-04, or one from a time on, like "2026-07-04 14:30".');
    if (day && !g.days.has(date)) throw new Said(`Nothing here was filmed on ${date}. ${daysSaid(g.days) || 'No clip here says when it was filmed.'}`);
    const off = !g.files.length && !g.songs.length && !g.reading ? leftOff(store, realFolder(dir)) : null;
    if (!g.files.length && !g.songs.length) return { state: 'empty', project, line: g.reading ? `cut0 goes through the folder now, and has none of its clips yet: ${await short() ? `${SHORT}.` : 'on a Mac that is new to it, or full, that takes some minutes.'}${wishes ? ' Their message is kept, so leave it out now.' : ''} Run this beside your work, and it ends with the page once the clips are there: ${own(keyDir)} kit begin . --wait` : off ? leftOffLine(off, `${own(keyDir)} use --again`) : `None of the clips of ${project} lies in ${g.root}. If they are in another folder: ${own(keyDir)} use --footage <that folder>` };
    const of = g.files.filter((x) => !day || (x.filmed.day === date && (!clock || (x.filmed.clock ?? '') >= clock))); const clips = clipsOf(g, { of, names }); const songs = g.songs.map((s) => ({ ...s, name: nameOf(s.file) }));
    const begin = 'cut0 kit begin .';
    const { films } = readSentLedger(store, project); const newest = films.find((f) => f.current)?.name ?? films[0]?.name ?? null;
    const stills = store.settingOf(project, FRAMES) === true; const talks = clips.some((c) => c.talk || c.type !== 'image' && !c.sound?.none);
    const film = filmIs(store, project, { reader: g.reader, songs, root: path.resolve(dir), message, made: films.length > 0 }); const { song } = film;
    const asks = [
      ...film.asks,
      ...(!g.shared && talks ? [`- "May I read what people say in your footage? The words leave this Mac." It is off, also where they wrote that you may: only they can turn it on, ${origin ? `here: ${permissionsAt(origin, project)}` : `in cut0: ${SPEECH_SWITCH}`}`] : []),
      ...(stills ? [] : ['- "May I look at still pictures of your footage?", unless they wrote that you may.']),
      ...[damagedLine(damagedIn(store, project), { ids: new Set(names.keys()), name: (id) => names.get(id), short: true })].filter(Boolean).map((l) => `- ${l}`),
      ...(g.asks.line ? [`- ${g.asks.line.replaceAll('\n', ' ')}`] : []),
    ];
    if (asks.length) asks.push(`Ask in your next message, all at once, and go on: nothing below waits for it. ${!g.shared && talks ? `You have the seconds people talk in: such a stretch is heard whole in the film with ${heardLine(clips)} as its line. When they turn it on, run this again.` : ''} If that ends your turn, ask beside the first cut.`.replace(/ {2,}/g, ' '));
    const now = await short(); const { lines: reading, settled } = readingOf(store, project, { reading: g.reading, songs, short: now });
    const made = await pictures(g, clips, { folder: sheetFolder(store, path.join(dir, 'frames')), name: day ? day.replace(/[ :]/g, '-') : 'all', until: Date.now() + PAGES_MS, short: now });
    const some = clips.filter((c) => c.type === 'video' && !c.same_footage_as && !c.asks_out && !c.ask_first && !c.held_back); const eg = (c, i) => { const b = c?.best?.[0]; return c ? `${c.name}, ${b ? `${s1(b.from_s)}-${s1(b.to_s)}` : `0-${Math.min(4, Math.floor(c.seconds ?? 4))}`}${i ? `, ${song ? '2 bars' : '2 s'}` : ''} | <why it is here>` : '<clip>, 3-9 | <why it is here>'; };
    // The parts as they agreed to them, a shot for each; else one part, with a line of each kind in it.
    const egs = [eg(some[0], 0), eg(some[Math.floor(some.length / 2)], 1)]; const parts = film.parts.length > 1 ? film.parts.flatMap((p, i) => [`# ${p}`, egs[i] ?? eg(null)]) : [`# ${film.parts[0] ?? '<the name of the first part>'}`, ...egs];
    const next = [
      ...(newest ? [`${newest} is the newest of ${plural(films.length, 'cut')}. What they said of it and what is still to do: cut0 call read '{"uri":"cut0://so-far/${project}"}'`] : []),
      `${newest ? 'A new' : 'The first'} cut is one command. One line a shot: clip, seconds, how | why. cut0 ${song ? 'sets every cut on a beat and ' : ''}keeps sentences whole.`,
      `${own(keyDir)} run cut0 kit lay . - --make --name ${nameFor(films)} <<'STORY'`,
      song ? `song ${song.name}, <how long the film is> s${song.biggest ? ', big at <when in the film> s' : ''}` : 'film <how long it is> s', ...parts, 'STORY',
      ...(song ? [] : [`${film.missing ? 'Their song is not here yet' : 'cut0 knows of no song they want'}, so none is in it. With ${film.missing ? 'it' : 'one'}, begin: song <its name>, <length> s, big at <when> s`]),
      `After the clip, with commas: 3-9 (good seconds), "first words" ... "last words" or 12-20, hear (its own sound); ${song ? '2 bars, 3 s, long, short; 5 on big, starts on stop' : '3 s, long, short'}; fade 2 s, dissolve, speed 50, closer 120. "? <what is missing>, 3 s" holds a place open.${song ? ' On the song\'s line: how long the film is, "big at 52 s", and "ends with the song", which joins it so that it is over on its own last chord.' : ''}`,
      `It names what is missing and a page of its stills: look, then change a line: cut0 run cut0 kit lay . --say "V5: 4-7" --make --name ${nameFor(films)}. More: cut0 kit lay --help`,
    ];
    const lane = keyDir ? chatOf(keyDir, path.resolve(dir)) : null;
    const waits = waitsTold(store, project, g.reader).waits_for_person?.open ?? 0;
    const working = [
      ...(lane ? [`You are ${lane} there. As a turn begins, what they said or chose: cut0 inbox. As it ends, the line that opens the cut for them: cut0 check --at end`] : []),
      `To show them a cut: cut0 kit send . --name ${nameFor(films)} --told "<one sentence>" --happens "<part>=<what happens>", for each part. Comments to finished file: ${path.join(CLONE, 'docs', 'how-to', 'make-a-film.md')}. Find a shot: cut0 call read '{"uri":"cut0://footage/${project}?q=<what is seen>"}'. A whole clip: cut0 kit footage . --day <day>. Stills: cut0 kit look . --clip <name>`,
      `What could come next, and why: cut0://links/${project}?asset=#<number>&t=<second>. Each is a lead: look at both ends.`,
      ...(waits ? [`${waits === 1 ? '1 question waits' : `${waits} questions wait`} for the person, in cut0://turns/${project} (waits_for_person): do not guess at ${waits === 1 ? 'it' : 'them'}.`] : []),
      'Put cut0 run before ffmpeg and other heavy commands: the chats here take turns.',
    ];
    const o = {
      title: store.getProject(project)?.title ?? project, project, cut0: own(keyDir), count: g.files.length, days: [...g.days], day: date || null, clips, songs, words: heardLeft(wordsHere(store, project, g.files)), asks, wishes: [...film.said, ...(wishes ?? await wishesKept(project, { keyDir, dir }, how))], reading, next, working, film: [g.out.line, openLine(playedIn(store, project, null, g.reader).open, { names: true })].filter(Boolean),
      pictures: picturesSaid(made, { ask: stills ? null : 'Look only when they allow it.', again: begin }), more: (d) => `${begin} --day "${d}"`,
    };
    // What was filmed in one go, and what of it nobody looked at yet: of a day that is asked for, only that.
    const here = happeningsHere(store, project, g.reader, names); const mine = new Set(clips.map((c) => c.media)); const theirs = day ? here.happenings.filter((h) => h.clips.some((c) => mine.has(c.asset))) : here.happenings; const seen = new Map(clips.map((c) => [c.media, c.seen ?? []]));
    o.happens = day ? null : (most) => happeningLines(theirs, { name: here.name, person: here.person, seen: (id) => seen.get(id) ?? [], most }); o.look = [knownIn(store, project, g.reader, of).line, toLook(theirs, dir), waysLine(store, project, g.reader, here.happenings, dir, true)].filter(Boolean); o.whole = `cut0 kit footage ${word(dir)} --happening ${theirs[0]?.id}`;
    const { text, by, shown } = pageOf(o);
    return { state: 'on', project, title: o.title, words_shared: g.shared, stills_shared: stills, by, shown, settled, clips, songs, pages: made?.pages ?? [], ...(made?.left ? { pages_left: made.left } : {}), ...(g.out.line ? { keep_out: g.out } : {}), ...(g.asks.found.length ? { asks_to_stay_out: g.asks.found } : {}), line: text, over: text.length > MOST };
  } finally { at.close(); }
}
