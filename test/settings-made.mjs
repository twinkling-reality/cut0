// A made-up film for the Settings view (src/board/settings.js): 900 clips and 10 songs; 60 Final Cut
// projects found, 5 chosen, 15 parts suggested, the film read's line 74 characters long; 4 folders, all read in; ten layers
// analysed, one of them on two analyser versions with a re-run under way; a title (`title`
// gives another, LONG_TITLE is one longer than its row); 12 Claude Code folders (2 followed, 1 never read);
// 3 folders followed for version files, one of them the first Claude Code folder's own;
// 18 agents, 15 connected now, 3 of them with no title and 3 with no model said. So the view's film,
// permissions and runs hold 3, 7 and 7 settings, its footage 4 folders and 10 layers, its connections no
// chat, 2 folders followed for versions, 12 Claude Code folders and 15 agents (the chats, the folders of
// footage and those followed for versions each end in the row that adds one). The folders, switch by switch: the first Claude Code folder
// has all three on (its chats read, what is typed kept since the 17th, 3 versions found); the
// second has its chats read, what is typed not kept, and a path cut0 has (`has_path`); the others
// are off, with no path (one says it has one that the switch then does not find, and one is named
// for a folder on the made-up disk); of the two other folders followed for versions one holds 2 versions, a
// file that cannot be used and a warning, and one is gone, which the read says and which is refused
// when it is switched on again. `empty` gives a film with nothing yet: no Final Cut
// projects, nothing analysed, no folders, no agents. Every word here is made up; nothing reaches a
// model or the network. A stand-in daemon answers the view's reads from it and checks each owner
// op with the daemon's own rules (records.mjs, claude-code/settings.mjs, work-folders/settings.mjs,
// ingest/owner.mjs). How far a folder of footage is comes from the daemon's own count too
// (ingest/owner.mjs folderProgress), on a made-up scan and made-up jobs, and so do what is wrong in
// it and what trying again queues (ingest/why.mjs, ingest/again.mjs): `tools` holds the tools this
// made-up Mac lacks, each with how, and a folder's `shut` the files on the made-up disk that cannot
// be opened, each with why.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { ROOT } from './helpers.mjs';
import { validateSetting, validateSettingOp, SETTINGS } from '../src/records.mjs';
import { validateConnector } from '../src/claude-code/settings.mjs';
import { validateWorkFolder } from '../src/work-folders/settings.mjs';
import { validateOwnerIngest, folderProgress, FIX } from '../src/ingest/owner.mjs';
import { createTryAgain, failedKinds } from '../src/ingest/again.mjs';
import { NEEDS, needSaid } from '../src/needs.mjs';
import { scanSaid } from '../src/ingest/folder.mjs';
import { CLOUD_MODEL, CLOUD_MODELS, STILLS_A_CLIP, STILLS_CAP_USD, STILLS_MAX_PX, cloudCostOf } from '../src/stills-sent.mjs';
import { Refusal, singleLine } from '../src/refusal.mjs';
import { paidBy } from '../src/run-cost.mjs';
import { raisedBy } from '../src/ingest/needs.mjs';
import { checkMacLimit, limitsView } from '../src/heavy/setting.mjs';
import { limitsFor } from '../src/heavy/limits.mjs';
import { emptyRead } from './stand-in-empty.mjs';

export const COUNTS = { clips: 900, songs: 10, fcp: 60, chosen: 5, parts: 15, folders: 4, layers: 10, ccFolders: 12, followed: 2, workFolders: 3, lanes: 18, connected: 15 };
// The folders followed for version files, by their made-up real paths: `own` is the first Claude
// Code folder's (its working folder is a link to it, so only the read's `claude_code_folder` ties
// the two), `cuts` holds versions and two things wrong, `gone` is gone. On the made-up disk and
// followed by no one yet: `fresh`; `build`, the second Claude Code folder's, which cut0 knows the
// place of; `notes`, another's, which cut0 does not know the place of until a test says it has
// learnt it; and `harbour`, the working folder of a Claude Code folder named for it. `nowhere` is
// on no disk.
export const WORK = { own: '/Volumes/Made Up/Trip/ferry-film', cuts: '/Volumes/Made Up/Work/ferry-cuts', gone: '/Volumes/Made Up/Work/renders', fresh: '/Volumes/Made Up/Work/night-shore', build: '/Volumes/Made Up/Trip/sound-mix', harbour: '/Volumes/Made Up/Work/harbour-cut', notes: '/Volumes/Made Up/Trip/notes', nowhere: '/Volumes/Made Up/Work/no-such-folder' };
// The folders of footage by their made-up real paths: `day` is on the made-up disk and not in the
// film yet, `shut` is there and macOS does not let cut0 open it, `nowhere` is on no disk.
export const FOOTAGE = { day: '/Volumes/Made Up/Trip/Second day', shut: '/Volumes/Made Up/Trip/Borrowed card', nowhere: '/Volumes/Made Up/Trip/no-such-folder' };
// A folder of footage's made-up reading-in: its scan as the engine keeps a job (none of it is
// shown as it is), how many jobs on its clips there are by status, and what ingest waits on. `left`
// is what the scan left out ({ name, why, folder }), `kinds` the names of the files of a kind cut0
// does not read, `steps` the jobs that failed (stepsOf), `why` the cause of a scan that failed, and
// `shut` what stands in the way of a file now, by its name ('' for the folder itself).
export const scanned = (files, jobs = {}, { status = 'done', failed = 0, closed = 0, error = null, why = null, looked = null, wait = null, left = [], kinds = [], steps = [], shut = {}, fresh = 0, growing = 0 } = {}) => ({
  scan: {
    id: 'made-up-scan', status, error, live_progress: looked === null ? null : { done: looked, total: files },
    data: status === 'done' ? { files, failed: failed + left.filter((x) => !x.folder).length, closed: closed + left.filter((x) => x.folder).length, left, kinds: kinds.length, kind_names: kinds, ...(fresh || growing ? { here: { fresh, growing } } : {}) } : why ? { why } : null,
  },
  jobs: { ...jobs, ...(steps.length ? { failed: steps.length } : {}) }, wait, steps, shut,
});
// So many failed jobs of one cause, on so many clips.
export const stepsOf = (n, why, { clips = n, error = null, kind = 'proxy', saw = null } = {}) => Array.from({ length: n }, (_, i) => ({ id: `made-up-${kind}-${why}-${i}`, ref: `a${String(i % clips).padStart(16, '0')}`, kind, why, error, saw: saw && JSON.stringify(saw), name: `clip ${(i % clips) + 1}.mov` }));
// What the switch by a Claude Code folder's name answers (404) when cut0 has no place for it, word for word.
export const NO_PLACE = 'cut0 does not know this folder\'s place yet: turn on Read Chats for it, or give the folder\'s full path.';
// What the work folders read says is wrong, in the follower's own words (work-folders/follower.mjs
// FOLDER_PROBLEM, version-file.mjs, checks.mjs).
export const WRONG = { gone: 'the folder is gone, or is no longer a folder', file: 'it has no shots', movie: 'the movie of ferry chase v2: the sound stops 2 s before the picture ends' };
export const PROJECT = 'film';
// The made-up Mac whose limits of heavy work Settings shows: its own come to 10 jobs, 8 GB, 120 min and 6 GB.
export const MAC = { cores: 12, memory_gb: 32 };
export const TITLE = 'A made-up reel';
// 80 characters, one sentence; and one of 300.
// Longer than its row.
export const LONG_TITLE = 'Two friends drive the length of a big river in early autumn, chasing a ferry they keep missing';
const LAYER_TYPES = { vision: ['video', 'image'], faces: ['video', 'image'], motion: ['video'], loudness: ['video', 'audio'], sound: ['video', 'audio'], speech: ['video', 'audio'], music: ['audio', 'video'], meta: ['video', 'image', 'audio'], segment: ['video', 'audio'], prints: ['video', 'image'] };

export const day = (d, hh = 21, mm = 4) => `2026-12-${String(d).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00.000Z`;

// The share of the film's 900 video clips each analysis layer covers, as coverage.mjs answers
// it (made up: all clips for pictures, loudness, camera and date and frame lookup; fewer for the rest;
// none for the layers Settings does not list). Beats is not a coverage layer.
const COVERED = { meta: 900, vision: 900, faces: 850, faces_reid: 0, speech: 850, sound: 880, motion: 895, loudness: 900, prints: 900, segment: 895, vlm: 0, vlm_cloud: 0, vlm_local: 0, visual_embed: 0 };
export function madeCoverage() {
  const total = COUNTS.clips;
  const layers = Object.fromEntries(Object.entries(COVERED).map(([k, n]) => [k, { covered: n, total, missing: total - n, pct: Math.round((n / total) * 1000) / 10 }]));
  return { project: PROJECT, total_videos: total, filtered_videos: total, fully_labelled_videos: 0, layers, missing_by_layer: {}, line: 'made up' };
}

// `extra`: settings the daemon holds that the screen does not know, by name with their kind (as in
// records.mjs SETTINGS), each set in the film's settings to `extraSet`. `coverage`: the coverage
// read's answer (madeCoverage()), 'fail' for a refusal (500), or null for a daemon without the read
// (404, as an older one's); neither is kept in `refused`. `workFolders: false`: a daemon without the
// work folders read (404, not kept in `refused` either). `chats`: the chats connected to the film, as
// the chats read gives them (src/chats.mjs), each time in seconds ago (`connected_s`, `heard_s`,
// `refused: { times, last_s }`). `strangers`: how many of their faces he looked at, as the measured precision of
// face-precision.mjs ({ reviewed: 0 } for none yet); without it there are none to look at. `stills`: what the stills read says (stillsRead): what
// was sent ({ stills, clips, cost_usd, last }), of the film's clips how many no cloud model described (`open`, all of them when it is
// not given) and how many another one did (`other`), and what else its fields are; nothing was sent when it is not given.
export function madeSettings({ empty = false, settings = { 'vision.faces': true }, extra = {}, extraSet = {}, title = TITLE, coverage = null, workFolders = true, chats = [], stills = null, frames = null, told = {}, strangers = null } = {}) {
  const assets = empty ? { video: COUNTS.clips } : { video: COUNTS.clips, audio: COUNTS.songs, sequence: COUNTS.fcp };
  const apple = 'cut0-extract 6; macOS 26.1';
  const analyzers = empty ? [] : [
    { extractor: 'cut0.speech', tool: 'SpeechTranscriber', version: apple, runs: 860, assets: 850, first_time: day(12), last_time: day(14) },
    { extractor: 'cut0.sound', tool: 'SoundAnalysis', version: apple, runs: 890, assets: 880, first_time: day(12), last_time: day(14) },
    { extractor: 'cut0.vision', tool: 'Vision', version: 'cut0-extract 5; macOS 26.0', runs: 900, assets: 900, first_time: day(10), last_time: day(12) },
    { extractor: 'cut0.vision', tool: 'Vision', version: apple, runs: 800, assets: 800, first_time: day(17), last_time: day(18, 1, 10) },
    { extractor: 'cut0.faces', tool: 'Vision local unnamed faces', version: apple, runs: 850, assets: 850, first_time: day(13), last_time: day(17) },
    { extractor: 'cut0.motion', tool: 'ffmpeg signalstats YDIF', version: 'ffmpeg 7.1', runs: 895, assets: 895, first_time: day(10), last_time: day(14) },
    { extractor: 'cut0.loudness', tool: 'ffmpeg ebur128 and BS.1770 K-weighted 50 ms blocks', version: 'ffmpeg 7.1', runs: 905, assets: 905, first_time: day(10), last_time: day(14) },
    { extractor: 'cut0.music', tool: 'cut0 music (Accelerate): spectral flux, Ellis 2007 beats, Foote 2000 novelty', version: apple, runs: 10, assets: 10, first_time: day(15), last_time: day(15) },
    { extractor: 'cut0.segment', tool: 'cut0 moments', version: '0.1.0', runs: 895, assets: 895, first_time: day(12), last_time: day(16) },
    { extractor: 'cut0.meta', tool: 'ffprobe format tags', version: 'ffmpeg 7.1', runs: 910, assets: 910, first_time: day(10), last_time: day(10) },
    { extractor: 'cut0.prints', tool: 'Vision', version: apple, runs: 900, assets: 900, first_time: day(16), last_time: day(16) },
  ];
  const jobs = empty ? {} : { vision: { done: 800, running: 1, queued: 99 }, speech: { done: 850, skipped: 60 }, faces: { done: 850 } };
  const film = {
    project: PROJECT,
    projects: empty ? [] : Array.from({ length: COUNTS.fcp }, (_, i) => ({ sequence: `a${(0xfc0000000000 + i).toString(16).padStart(16, '0')}`, duration_s: 30 + i * 7, rate: '30', saved: day(10 + (i % 8)) })),
    chosen: empty ? [] : Array.from({ length: COUNTS.chosen }, (_, i) => ({ sequence: `a${(0xfc0000000000 + i).toString(16).padStart(16, '0')}` })),
    library_parts: empty ? [] : Array.from({ length: COUNTS.parts }, (_, i) => ({ name: `Part ${i + 1}` })),
    line: '',
  };
  film.line = `${film.projects.length} Final Cut projects in the newest read; the film is chosen (6 sections).`.padEnd(74, '.').slice(0, 74);
  const folders = empty ? [] : [
    { id: 'f1', path: '/Volumes/Made Up/Trip/Phone', name: 'Phone', count: 600, made: scanned(600, { done: 6000 }) },
    { id: 'f2', path: '/Volumes/Made Up/Trip/Pocket camera', name: 'Pocket camera', count: 200, made: scanned(200, { done: 2000 }) },
    { id: 'f3', path: '/Volumes/Made Up/Trip/Action camera footage from the second half of the week', name: 'Action camera footage from the second half of the week', count: 100, made: scanned(100, { done: 1000 }) },
    { id: 'f4', path: '/Volumes/Made Up/Music', name: 'Music', count: 10, made: scanned(10, { done: 50 }) },
  ];
  const ccNames = ['-Users-someone-dev-ferry-film', '-Users-someone-dev-ferry-film-sound-mix', '-Users-someone-dev-agent-runs', '-Users-someone-dev-notes', '-Users-someone-dev-site', '-Users-someone-Documents-scripts', '-Users-someone-dev-a-very-long-folder-name-for-an-old-experiment-with-subtitles', '-Volumes-Made-Up-Work-harbour-cut', '-Users-someone', '-Users-someone-dev-old-wedding-film', '-Users-someone-Desktop-edit-tests', '-Users-someone-Movies-choir-evening'];
  // As the connector's read (claude-code/connector.mjs status): heard and heard_since on every
  // folder, and `has_path` where cut0 has the folder's real path, so its version files can be
  // followed by its name. The second folder has it; so does the fifth, whose place the switch then turns out not to have.
  const cc = {
    source: 'claude-code', found: !empty,
    folders: empty ? [] : ccNames.map((name, i) => ({ name, on: i < 2, project: i < 2 ? PROJECT : null, since: i < 2 ? day(15) : null, found: true, sessions: 3 + i * 4,
      heard: i === 0, heard_since: i === 0 ? day(17) : null, ...(i === 1 || i === 4 ? { has_path: true } : {}),
      followed: i < 2 ? 5 : 0, calls: i < 2 ? 400 : 0, off_times: 0, ...(i === 2 ? { skipped: 'cut0 runs agents here itself; their own stream is the record of those runs' } : {}) })),
  };
  // As the follower's read (work-folders/follower.mjs view): each folder by its real path with the
  // versions found in it, the versions (the screen reads only how many a folder holds), and what
  // is wrong, each with its folder; a warning says so. `claude_code_folder` (the Claude Code folder
  // a folder is the working folder of, by name, or null) ties the two.
  const version = (n, folder, file, part, name) => ({ id: `wf${(0xa0c000000000 + n).toString(16)}`, project: PROJECT, folder, file, part, version: name, title: null, shots: 20 + n, first: day(16), changed: day(17, 9, n), revisions: 1, followed: true });
  const wf = {
    folders: empty ? [] : [
      { folder: WORK.own, project: PROJECT, on: true, since: day(16), maker: 'work-folder-41', versions: 3, claude_code_folder: ccNames[0] },
      { folder: WORK.cuts, project: PROJECT, on: true, since: day(16), maker: 'work-folder-44', versions: 2, claude_code_folder: null },
      { folder: WORK.gone, project: PROJECT, on: true, since: day(17), maker: 'work-folder-52', versions: 0, claude_code_folder: null },
    ],
    versions: empty ? [] : [version(1, WORK.own, 'cuts/opening-v1.json', 'opening', 'v1'), version(2, WORK.own, 'cuts/opening-v2.json', 'opening', 'v2'), version(3, WORK.own, 'cuts/market-v1.json', 'market', 'v1'),
      version(4, WORK.cuts, 'ferry-chase-v1.json', 'ferry chase', 'v1'), version(5, WORK.cuts, 'ferry-chase-v2.json', 'ferry chase', 'v2')],
    problems: empty ? [] : [
      { id: null, folder: WORK.gone, project: PROJECT, file: null, kind: 'gone', reason: WRONG.gone },
      { id: `wf${(0xa0c000000006).toString(16)}`, folder: WORK.cuts, project: PROJECT, file: 'ferry-chase-v3.json', reason: WRONG.file },
      { id: `wf${(0xa0c000000005).toString(16)}`, folder: WORK.cuts, project: PROJECT, file: 'ferry-chase-v2.json', version: `wf${(0xa0c000000005).toString(16)}`, warning: true, check: 'movie', reason: WRONG.movie },
    ],
    // The folders that are on the made-up disk, and each Claude Code folder's path where cut0 has it.
    disk: [WORK.own, WORK.cuts, WORK.fresh, WORK.build, WORK.harbour, WORK.notes],
    paths: { [ccNames[1]]: WORK.build },
  };
  const MODELS = ['claude-opus-4-5-20251101', 'claude-sonnet-4-5-20250929', 'claude-haiku-4-5', null, 'claude-opus-5-5'];
  const TITLES = ['Cut the ferry chase', 'Tighten the market scene', 'Find a better opening', 'Match the music to the drive', 'Second pass on the ending', 'Trim the long evening', 'Colour notes for the lake', 'Check the dialogue cuts', 'Rough cut of day three', 'Choose takes for the bridge', 'Shorten the walk up the ridge', 'Notes on the night shore'];
  const lanes = empty ? [] : Array.from({ length: COUNTS.lanes }, (_, i) => {
    const connected = i < COUNTS.connected;
    return {
      // How long ago its last call was, in seconds; the read says the time (see serveSettings).
      ago_s: connected ? i * 5 + 20 : (3 + i) * 86400,
      lane: i % 3 === 0 ? `claude-code:${(0xabc00000 + i).toString(16)}` : `film-v${i}`, scopes: ['read'], budget: null,
      tokens: { live: connected && i % 3 !== 0 ? 1 : 0, revoked: connected ? 0 : 1, minted: day(14) },
      model: MODELS[i % MODELS.length], client: i % 3 === 0 ? { name: 'claude-code', version: '2.1.4' } : { name: 'claude-ai', version: '1.0' },
      calls: 100 + i, refused: 0, records_created: 4, first_call: day(14 + (i % 4), 9, i), work: null,
    };
  });
  const titled = lanes.slice(0, TITLES.length).map((l, i) => ({ lane: l.lane, title: TITLES[i] }));
  return { empty, extra, strangers, settings: { ...settings, ...extraSet }, allSettings: {}, title, assets, analyzers, jobs, film, folders, tools: {}, disk: [...folders.map((f) => f.path), FOOTAGE.day, FOOTAGE.shut], cc, wf: workFolders ? wf : null, lanes, titled, coverage, chats, stills, frames, told, mac: {} };
}

// A port of its own from the Mac: a page another test left open goes on asking the port it was opened
// on, and must never ask here.
async function listen(server) {
  await new Promise((up, no) => { server.once('error', no).listen(0, '127.0.0.1', up); });
  return server.address().port;
}

// The page the tests open: the board's own sheets and modules, and Settings opened on the film.
const PAGE = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>cut0</title>
<link rel="stylesheet" href="/board.css">
<script type="module">
import { createApi } from '/api.js';
import { openSettings, settingsOpen } from '/settings-page.js';
import { setViews } from '/frame.js';
// The row of views as the app sets it (app.js), so the top line is whole; here it goes nowhere.
setViews(['Story', 'Film', 'Footage', 'Settings'].map((label) => ({ id: label.toLowerCase(), label })), () => {});
const api = createApi();
window.__closed = 0;
window.__settingsOpen = settingsOpen;
// \`window.__in\` once every read asked for as Settings opened has answered.
window.__open = async (open = null) => { window.__in = false; await openSettings({ api, project: ${JSON.stringify(PROJECT)}, title: ${JSON.stringify(TITLE)}, ...(open ? { open } : {}), onFaceCheck: () => { window.__checked = true; }, closed: () => { window.__closed++; } }); window.__in = true; };
window.__open();
</script>
<main id="board" class="canvas"></main>
</html>`;

const refusal = (e) => ({ status: e.status || 422, body: { error: 'refused', line: `Refused: ${e.problems.map((p) => p.fix).join(' ')}`, problems: e.problems } });

// What went to Claude, and how a start stands, as stills-sent.mjs and ingest/handlers/vlm.mjs cloudStarts give it with their own limits,
// models and prices. Claude Code says who pays (`payer`) from the second time it is asked on.
function stillsRead(m, who) {
  const { open = m.assets.video ?? 0, other = 0, described = other, payer = null, left_out = {}, ...said } = m.stills ?? {};
  const of = (name, usual) => m.settings[name] ?? usual;
  const on = of('vlm.cloud', false);
  const model = of('vlm.cloud_model', CLOUD_MODEL);
  const stills_max = of('vlm.stills_max', STILLS_A_CLIP);
  if (on && who && !m.asked) m.asked = 'now'; else if (m.asked) m.asked = 'before';
  const read = {
    project: PROJECT, on, stills: 0, clips: 0, cost_usd: 0, unknown_costs: 0, last: null, route: 'claude', pays: m.asked === 'now' ? { by: null, asking: true } : m.asked ? payer ?? { by: null } : { by: null }, going: null, last_start: null,
    ...said, max_px: STILLS_MAX_PX, cap_usd: of('vlm.cap_usd', STILLS_CAP_USD), stills_max, model, models: Object.entries(CLOUD_MODELS).filter(([, x]) => !x.older).map(([id, x]) => ({ id, keeps: x.keeps === true })),
  };
  const would = (clips) => ({ clips, stills: clips * stills_max, usd: clips * cloudCostOf(model, { input: 3000, output: 1200 }) });
  return { ...read, plan: read.going ? null : { only_new: would(open), all: would(open + other), described, room: read.cost_usd < read.cap_usd, left_out: { held: 0, not_here: 0, unread: 0, declined: 0, photos: 0, ...left_out } } };
}

// A stand-in daemon: the page's files from src/board, the test page at /settings-test.html, the
// made-up film's reads, and each owner op checked at begin as the daemon checks it (an op it would
// refuse is refused with its own words and status) and applied at finish. Every op sent at begin is
// kept in `acts`, every reanalyse in `reanalysed`, every folder tried again in `tried`, every answer of
// 400 or more in `refused`.
// What cut0 takes on this Mac, made up: 41 GB, 21 of them playback copies nobody played today.
export const SPACE = { bytes: { copies: 22.3e9, backups: 6.3e9, record: 1.6e9, models: 8.3e9, old_records: 0, rest: 2.1e9 }, total: 40.6e9, free: 120e9, can_free: { copies: 960, bytes: 21.4e9 },
  room: { free: 120e9, total: 1000e9, came_in: 12e9, full_in_h: null, little: false, read: true, time_machine: false, films: [{ id: 'film', title: 'A made-up film', footage: 60e9, movies: 20e9, working: 140e9, day: 12e9 }, { id: 'other', title: 'Another film', footage: 30e9, movies: 0, working: 2e8, day: 0 }] } };
// looks: with the script that keeps Light and Dark, as the board's own first page has it (appearance.js).
export async function serveSettings(m, { looks = false } = {}) {
  const acts = [];
  const reanalysed = [];
  const tried = [];
  const refused = [];
  const reads = [];
  let pending = [];
  // When what is typed was first kept, by a folder's row.
  const heardFirst = new WeakMap();
  const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
  const board = path.join(ROOT, 'src', 'board');
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
  // As the daemon's ownerBegin: the op's name taken off, the rest given to its rule.
  const check = ({ op: name, ...op }) => {
    op.op = name;
    if (op.op === 'setting') {
      const all = op.scope === 'all';
      if (!all && op.project !== PROJECT) throw new Refusal({ field: 'project', fix: `no project ${op.project}.` }, 404);
      const kind = m.extra[op.name];
      if (kind && op.inherit !== true && !(kind === 'boolean' ? typeof op.value === 'boolean' : Array.isArray(kind) && kind.includes(op.value))) throw new Refusal({ field: 'value', fix: `${op.name} is ${kind === 'boolean' ? 'true or false' : kind.join(' or ')}.` });
      const s = kind
        ? (op.inherit === true ? { name: op.name, inherit: true } : { name: op.name, value: op.value })
        : validateSettingOp(op);
      return () => {
        if (all) {
          m.allSettings ??= {};
          if (s.inherit) delete m.allSettings[s.name];
          else m.allSettings[s.name] = s.value;
        } else if (s.inherit) delete m.settings[s.name];
        else m.settings[s.name] = s.value;
      };
    }
    // As agent-loop/wakes.mjs: without a number the engine goes back to its own.
    if (op.op === 'chat_wakes') {
      if (typeof op.on !== 'boolean') throw new Refusal({ field: 'on', fix: 'on is true or false.' });
      if (op.most_a_day !== undefined && !(Number.isInteger(op.most_a_day) && op.most_a_day >= 1 && op.most_a_day <= 50)) throw new Refusal({ field: 'most_a_day', fix: 'most_a_day is a whole number from 1 to 50: how many turns a day it may start.' });
      return () => { m.told[op.lane] = { ...m.told[op.lane], wakes: op.on, most_a_day: op.most_a_day ?? 5 }; };
    }
    // As connect.mjs.
    if (op.op === 'chat_hears') {
      if (typeof op.all !== 'boolean') throw new Refusal({ field: 'all', fix: 'all is true or false.' });
      return () => { const c = m.chats.find((x) => x.lane === op.lane); c.hears = op.all ? null : [m.title]; };
    }
    if (op.op === 'disconnect') {
      const c = m.chats.find((x) => x.lane === op.lane);
      if (!c || c.live === false) throw new Refusal({ field: 'lane', fix: `made up: ${op.lane} is not connected.` }, 404);
      return () => { c.live = false; };
    }
    if (op.op === 'free_space') {
      const s = m.space ?? SPACE;
      return () => { m.space = { ...s, bytes: { ...s.bytes, copies: s.bytes.copies - s.can_free.bytes }, total: s.total - s.can_free.bytes, free: s.free + s.can_free.bytes, can_free: { copies: 0, bytes: 0 }, room: { ...s.room, free: s.free + s.can_free.bytes } }; };
    }
    if (op.op === 'this_mac') {
      const { limit, value, first_place: film } = checkMacLimit(op, MAC, [PROJECT, 'other']);
      return () => { if (film !== undefined) { m.first = film; return; } if (value === null) delete m.mac[limit]; else m.mac[limit] = value; };
    }
    if (op.op === 'project_title') {
      if (typeof op.title !== 'string' || !singleLine(op.title, 200)) throw new Refusal({ field: 'title', fix: 'title is a short single-line name for the film, up to 200 characters.' });
      const t = singleLine(op.title, 200);
      return () => { m.title = t; };
    }
    if (op.op === 'connector') {
      const { op: _, ...input } = op;
      const c = validateConnector(input);
      return () => {
        const f = m.cc.folders.find((x) => x.name === c.folder);
        if (!f) return;
        if (c.on !== undefined) Object.assign(f, { on: c.on, project: c.on ? c.project ?? null : null, since: c.on ? f.since ?? new Date().toISOString() : f.since });
        // What is typed: kept from when it was first turned on (settings.mjs readSwitches).
        if (c.heard !== undefined) { if (f.heard_since) heardFirst.set(f, f.heard_since); if (c.heard && !heardFirst.has(f)) heardFirst.set(f, new Date().toISOString()); Object.assign(f, { heard: c.heard, heard_since: c.heard ? heardFirst.get(f) : null }); }
      };
    }
    if (op.op === 'work_folder') {
      if (!m.wf) throw new Refusal({ field: 'op', fix: 'made up: this daemon follows no work folders.' });
      const { op: _, claude_code_folder: named, ...input } = op;
      // By a Claude Code folder's name in place of its path. Both given, or a name that is
      // not text, is refused (422); a folder cut0 has no place for is refused (404), in NO_PLACE's
      // words.
      if (named !== undefined) {
        if (input.folder !== undefined || typeof named !== 'string') throw new Refusal({ field: 'claude_code_folder', fix: 'made up: a work folder switch names its folder by its path or by its Claude Code folder, one of the two.' });
        if (!m.wf.paths[named]) throw new Refusal({ field: 'claude_code_folder', fix: NO_PLACE }, 404);
        input.folder = m.wf.paths[named];
      }
      // The daemon's own rule (work-folders/settings.mjs). It looks at the disk only when a folder
      // is switched on, and the disk here is made up: a folder the made-up disk holds is asked of
      // the rule as one switched off (its shape only) and then switched on; any other is asked as
      // it is, and the rule refuses it in its own words, since its made-up path is on no disk.
      const there = input.on === true && typeof input.folder === 'string' && m.wf.disk.includes(input.folder);
      const c = validateWorkFolder(there ? { ...input, on: false } : input);
      if (c.project !== PROJECT) throw new Refusal({ field: 'project', fix: `no project ${c.project}.` }, 404);
      return () => {
        let f = m.wf.folders.find((x) => x.folder === c.folder);
        if (!f) { f = { folder: c.folder, project: PROJECT, on: false, since: null, maker: `work-folder-${60 + m.wf.folders.length}`, versions: 0, claude_code_folder: named ?? null }; m.wf.folders.push(f); }
        Object.assign(f, { on: input.on, since: input.on ? new Date().toISOString() : f.since });
      };
    }
    if (op.op === 'ingest') {
      // The daemon's own rule (ingest/owner.mjs), asked of the made-up disk in place of this Mac's;
      // then, as the daemon does, a folder the film has already is refused unless its last scan
      // left something out.
      const { op: _, ...input } = op;
      const there = (d) => m.disk.some((x) => x === d || x.startsWith(`${d}/`));
      const c = validateOwnerIngest(input, {
        stat: (d) => { if (!there(d)) throw Object.assign(new Error('made up'), { code: 'ENOENT' }); return { isDirectory: () => true, dev: 1 }; },
        open: (d) => { if (d === FOOTAGE.shut) throw Object.assign(new Error('made up'), { code: 'EPERM' }); },
      });
      if (c.project !== PROJECT) throw new Refusal({ field: 'project', fix: `no project ${c.project}.` }, 404);
      const had = m.folders.find((x) => x.path === c.folder);
      if (had && !scanSaid(had.made.scan).length && !had.made.scan.data?.here?.fresh) throw new Refusal({ field: 'folder', fix: ['queued', 'running'].includes(had.made.scan.status) ? FIX.reading : FIX.added }, 409);
      return () => {
        if (had) had.made = scanned(0, {}, { status: 'queued' });
        else m.folders.push({ id: `f${m.folders.length + 1}`, path: c.folder, name: path.basename(c.folder), count: 0, made: scanned(0, {}, { status: 'queued' }) });
      };
    }
    throw new Refusal({ field: 'op', fix: `made up: ${op.op} is not an op this view sends.` });
  };
  // The folders read (owner-views.mjs): each by its path, one that was added with how far it is, as
  // the engine counts it from its scan and its jobs.
  const storeOf = ({ path: folder, made }) => ({
    needProject: () => {}, heldOf: () => null, inProject: () => true, getAsset: () => ({ type: 'video' }), folders: () => [{ path: folder }], jobFor: () => made.scan,
    assetPaths: (ref) => made.steps.filter((s) => s.ref === ref).slice(0, 1).map((s) => ({ path: path.join(folder, s.name) })),
    db: { prepare: (sql) => ({ // which clips it brought is read from the log (clip-numbers.mjs): each file here was the first of its clip
      get: () => ({ id: 1, last: 1, hash: 'made up' }),
      all: () => (/GROUP BY status/.test(sql) ? Object.entries(made.jobs).map(([status, n]) => ({ status, n }))
        : /FROM observations/.test(sql) ? [] : /= 'damaged'/.test(sql) ? made.steps.filter((x) => (x.why ?? x.data?.why) === 'damaged')
        : /FROM events/.test(sql) ? [...new Map(made.steps.map((x) => [x.ref, x])).values()].map((x, i) => ({ id: i + 1, asset: x.ref, path: path.join(folder, x.name), number: i + 1, own: null }))
          : /^SELECT asset FROM asset_paths/.test(sql) ? [...new Set(made.steps.map((x) => x.ref))].map((asset) => ({ asset })) : made.steps),
    }) },
  });
  const tools = (id) => (Object.hasOwn(NEEDS, id) ? (m.tools[id] ? { ready: false, ...needSaid(id, m.tools[id]) } : { ready: true, say: null, fix: null }) : null);
  const needs = { look: async () => {}, state: tools, mayWork: (id) => !!tools(id)?.ready, raised: raisedBy(() => limitsFor(MAC, m.mac ?? {})), doubt() {} };
  const shutIn = ({ path: folder, made }) => (file) => made.shut[path.relative(folder, file)] ?? null;
  const progressOf = (f) => folderProgress(storeOf(f), PROJECT, f.path, { wait: f.made.wait, needs, names: true, shut: shutIn(f) });
  const foldersRead = () => m.folders.map((f) => { const { made, ...rest } = f; return made ? { ...rest, ingest: progressOf(f) } : rest; });
  // What failed by the kind of job, as the engine gathers it, over every folder.
  const failedNow = () => {
    const made = m.folders.filter((f) => f.made);
    const at = (ref) => made.find((f) => f.made.steps.some((s) => s.ref === ref));
    return failedKinds({ assetPaths: (ref) => storeOf(at(ref)).assetPaths(ref), db: { prepare: () => ({ all: () => made.flatMap((f) => f.made.steps) }) } }, PROJECT, { needs, shut: (file) => made.map((f) => (file.startsWith(`${f.path}/`) ? shutIn(f)(file) : null)).find(Boolean) ?? null });
  };
  // What failed in a folder tried again, as the daemon does it: a job queued again waits, and a
  // folder looked through again is scanned anew.
  const tryAgain = ({ folder, why = null }) => {
    const f = m.folders.find((x) => x.path === folder && x.made) ?? { path: null };
    const queue = (_, { pick }) => {
      const went = f.made.steps.filter((s) => pick(s));
      f.made.steps = f.made.steps.filter((s) => !went.includes(s));
      Object.assign(f.made.jobs, { failed: f.made.steps.length, queued: (f.made.jobs.queued ?? 0) + went.length });
      return { project: PROJECT, requeued: went.length, by_kind: { proxy: went.length }, left: {}, then: 0 };
    };
    const rescan = () => { f.made.scan = { ...f.made.scan, status: 'queued', data: null }; };
    return createTryAgain({ store: storeOf(f), needs, retryFailed: queue, handledBy: () => null, rescan, shut: f.made && shutIn(f) })(PROJECT, { folder, why });
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const q = url.searchParams;
    let body = '';
    for await (const c of req) body += c;
    const json = (o, status = 200) => { if (status >= 400) refused.push(`${status} ${p}`); res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (p === '/settings-test.html') { res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }); return res.end(looks ? PAGE.replace('<link ', '<script src="/appearance.js"></script>\n<link ') : PAGE); }
    if (p.startsWith('/api/board/')) {
      reads.push(p + (url.search || ''));
      const needs = ['/api/board/state', '/api/board/film', '/api/board/folders', '/api/board/analyzers', '/api/board/stills-sent'];
      if (needs.includes(p) && q.get('project') !== PROJECT) return json({ error: 'refused', line: 'Refused: project is missing.' }, 422);
    }
    if (p === '/api/session/status') return json({ signed_in: true });
    if (p === '/api/board/state') {
      const all = { ...(m.allSettings ?? {}) };
      const own = { ...m.settings };
      const otherOwn = { 'share.speech': true };
      return json({
        all_settings: all,
        projects: [
          { id: PROJECT, title: m.title, actor: 'owner', time: day(10), last_worked: day(18), assets: m.assets, ...(m.no_file ? { no_file: m.no_file } : {}), settings: { ...all, ...own }, own_settings: own },
          { id: 'other', title: 'Another film', assets: { video: 3 }, settings: { ...all, ...otherOwn }, own_settings: otherOwn },
        ],
        queue: [], posts: [], assets: [], claims: [], exports: [], since_seen: {},
        jobs: { total: 0, finished: 0, by_status: {}, by_kind: m.jobs, running: [], idle: false, paused: null, line: 'made up' },
      });
    }
    if (p === '/api/board/film') return json(m.film);
    if (p === '/api/board/folders') return json({ project: PROJECT, folders: foldersRead(), failed: failedNow() });
    if (p === '/api/board/analyzers') return json({ project: PROJECT, analyzers: m.analyzers, range_fact_analyzers: [], multi_run_count: 0, multi_run_assets: [], line: 'made up' });
    if (p === '/api/board/coverage') {
      if (!m.coverage || m.coverage === 'fail') { res.writeHead(m.coverage ? 500 : 404, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: m.coverage ? 'made up' : 'not here' })); }
      return json(m.coverage);
    }
    if (p === '/api/board/stills-sent') return json(stillsRead(m, q.get('who') === '1'));
    // As frames.mjs: how many still pictures agents got of this film.
    if (p === '/api/board/frames-sent') return json({ project: PROJECT, on: m.settings['share.frames'] === true, a_call: m.settings['share.frames_call'] ?? 12, a_day: m.settings['share.frames_day'] ?? 120, today: 0, total: 0, sends: [], ...m.frames });
    // As runner.mjs costView: whose account a run goes on, up to how much, and what runs cost so far.
    if (p === '/api/board/run-cost') { const usd = m.settings['run.cost_max_usd'] ?? 5; return json({ project: PROJECT, limit: { setting: 'run.cost_max_usd', usd, by: 'run.cost_max_usd' in m.settings ? 'owner' : 'cut0', default_usd: 5, min_usd: 1, max_usd: 100 }, can_start: true, paid: paidBy({ program: 'claude', limit_usd: usd }), so_far: null, ...m.cost }); }
    if (p === '/api/board/claude-code') return json(m.cc);
    if (p === '/api/board/faces/precision-sample' && m.strangers) return json({ project: PROJECT, enabled: true, total_candidates: 84, samples: [], measured_precision: m.strangers.reviewed ? m.strangers : null });
    // As claude-code/every-folder.mjs: no Claude Code on this Mac, unless a test says so.
    if (p === '/api/board/claude') return json({ program: 'Claude Code', there: false, can: false, on: false, ...m.claude });
    // As heavy/setting.mjs: the limits of heavy work on this Mac, which are of no film.
    if (p === '/api/board/this-mac') return m.mac ? json({ ...limitsView(MAC, m.mac), first_place: m.first ?? null }) : json({ error: 'not here' }, 404);
    // As space.mjs: what cut0 takes on this Mac, and what of it can go now.
    if (p === '/api/board/space') return json(m.space ?? SPACE);
    // As the follower's read: what is wrong is said only of a folder that is on; its line counts.
    if (p === '/api/board/work-folders') {
      if (!m.wf) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'not here' })); }
      if (q.get('project') !== PROJECT) return json({ error: 'refused', line: 'Refused: project is missing.' }, 422);
      const on = m.wf.folders.filter((f) => f.on);
      const problems = m.wf.problems.filter((x) => on.some((f) => f.folder === x.folder));
      return json({ project: PROJECT, folders: m.wf.folders, versions: m.wf.versions, no_why: 0, problems, line: `${plural(on.length, 'folder')} ${on.length === 1 ? 'is' : 'are'} followed, ${plural(m.wf.versions.length, 'version')} found, ${plural(problems.length, 'problem')}.` });
    }
    if (p === '/api/board/chats') {
      const ago = (s) => new Date(Date.now() - s * 1000).toISOString();
      const of = (list) => list.map(({ connected_s, heard_s, refused, ...c }) => ({
        title: null, role: null, live: true, agents: 0, hears: [m.title], ...c, connected: ago(connected_s), heard: heard_s === undefined ? null : ago(heard_s), refused: refused ? { times: refused.times, first: ago(refused.last_s + 600), last: ago(refused.last_s) } : null,
      }));
      return json({ project: PROJECT, unknown_keys: { times: 0, last: null }, elsewhere: [], chats: of(m.chats.filter((c) => c.hears !== null)), everywhere: of(m.chats.filter((c) => c.hears === null)) });
    }
    // As agent-loop/loop.mjs: what each chat with a working key hears by itself (`told`, by lane).
    if (p === '/api/board/told') return json({ project: PROJECT, decisions: [], chats: m.chats.filter((c) => c.live !== false).map((c) => {
      const { hooks = false, last_told_s, wakes = false, most_a_day = 5, woken_today = 0 } = m.told[c.lane] ?? {};
      return { lane: c.lane, hooks, by_itself: hooks, last_told: last_told_s === undefined ? null : new Date(Date.now() - last_told_s * 1000).toISOString(), wakes, most_a_day, woken_today, waiting: false };
    }) });
    if (p === '/api/board/lanes') return json({ lanes: m.lanes.map(({ ago_s, ...l }) => ({ ...l, last_call: new Date(Date.now() - ago_s * 1000).toISOString() })) });
    // As roles.mjs roleRoster: one agent per role, its newest lane and title.
    if (p === '/api/board/agents') return json({ time: new Date().toISOString(), marks: [], agents: m.titled.map((t, i) => ({ role: `role-${i}`, name: `Role ${i}`, title: t.title, lane: t.lane, state: 'idle', works: 1, last_seen: day(17) })) });
    if (p === '/api/board/activity') return json({ items: [], more: false, before: null });
    if (p === '/api/owner/begin') {
      const { ops } = JSON.parse(body || '{}');
      acts.push(...ops);
      try { pending = ops.map(check); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        const r = refusal(e);
        return json(r.body, r.status);
      }
      return json({ challenge: 'made-up', events: [] });
    }
    // `unstarted`: why the next folder of footage that is taken is then not started (daemon.mjs
    // gives it in the finish reply, ingest/owner.mjs written): said once.
    if (p === '/api/owner/finish') {
      const no = m.unstarted;
      if (no) { m.unstarted = null; pending = []; return json({ ok: true, events: [], ingest: { project: PROJECT, refused: no } }); }
      for (const f of pending) f();
      pending = [];
      return json({ ok: true, events: [] });
    }
    // A cut0 that opens no window for choosing a folder, as no test's does: the path is typed.
    if (p === '/api/owner/choose-folder') return json({ none: true });
    if (p === '/api/owner/try-again') {
      const b = JSON.parse(body || '{}');
      tried.push(b);
      try {
        const { said, ...r } = await tryAgain(b);
        return json({ ...r, line: said }, 201);
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        const r = refusal(e);
        return json(r.body, r.status);
      }
    }
    if (p === '/api/owner/reanalyse') {
      const b = JSON.parse(body || '{}');
      reanalysed.push(b);
      // As daemon/owner.mjs: Claude is asked by his press alone, while his switch is on, and stopped by it.
      if (b.layer === 'vlm') {
        if (b.stop) { m.stills.going.stage = 'stopping'; return json({ project: PROJECT, layer: b.layer, stopped: 1 }, 201); }
        if (m.refuse) return json({ error: 'refused', line: `Refused: ${m.refuse}` }, 409);
        const { plan } = stillsRead(m, false);
        m.stills = { ...m.stills, going: { stage: 'queued', done: 0, of: plan[b.again ? 'all' : 'only_new'].clips, cost_usd: 0, eta_s: null } };
        return json({ project: PROJECT, layer: b.layer, queued: m.stills.going.of, skipped: 0, jobs: ['made up'] }, 201);
      }
      const types = LAYER_TYPES[b.layer];
      if (b.project !== PROJECT || !types) return json({ error: 'server error', line: `unknown analysis layer ${JSON.stringify(b.layer)}` }, 500);
      if (b.layer === 'faces' && m.settings['vision.faces'] !== true) return json({ project: PROJECT, layer: b.layer, queued: 0, skipped: 0, jobs: [], note: 'vision.faces is off for this project' }, 201);
      const n = types.reduce((s, t) => s + (m.assets[t] ?? 0), 0);
      const skipped = 3;
      m.jobs[b.layer] = { ...(m.jobs[b.layer] ?? {}), queued: (m.jobs[b.layer]?.queued ?? 0) + n - skipped };
      return json({ project: PROJECT, layer: b.layer, queued: n - skipped, skipped, jobs: [], preserves_history: true, line: 'made up' }, 201);
    }
    if (req.method === 'GET') {
      const f = path.join(board, path.normalize(p).replace(/^\/+/, ''));
      if (f.startsWith(board) && fs.existsSync(f) && fs.statSync(f).isFile()) {
        res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        return res.end(fs.readFileSync(f));
      }
    }
    const empty = emptyRead(p, ['/api/board/coverage', '/api/board/work-folders']);
    json(empty ?? { error: 'not here' }, empty ? 200 : 404);
  });
  const port = await listen(server);
  return {
    url: `http://localhost:${port}/settings-test.html`, acts, reanalysed, tried, refused, reads, SETTINGS,
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
  };
}
