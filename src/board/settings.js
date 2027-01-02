// What he can set, in Settings (settings-page.js): the film's title, what agents may read or change, how runs go, the folders of
// footage and what of them is analysed, the folders cut0 follows for version files and the Claude Code
// folders that are no chat's of the film, what he sets once for each of its chats, and how much of this Mac
// heavy work may take. In the boxes of the
// pages (page.js):
//
//   left     a heading for each group; the open one's parts set in under it, each with the number of things
//            in it; a group of one part is its heading alone. A group and a
//            part with something wrong in it say so in a word where the number stands
//   middle   the open part and nothing else, one line each, name left and value right; a part of more
//            than eight shows seven and a line with the count of the rest, and moves along with the
//            chosen row; Left and Right move the chosen row, in order. While it is changed the field, or On
//            and Off, stands where the value stood
//   right    what the row does not say, and nothing where that is all: under its name a value its row has no
//            room for, a sentence only where a read gives one, then what the reads give about it as label and
//            value rows; while it is being changed more choices than On and Off; a Claude Code folder has
//            up to three switches, so while it is changed each stands as a label and value row
//            with its own numbered choice where the value is, and its sentence under that; the stills
//            sent to Claude, and the still pictures agents get, have two numbers of the owner's among
//            what is said of them, each with its own key while the setting is changed, which opens the
//            field where that number stands
//
// Reads, all from this daemon only: /api/board/state (the film's title and settings, its clips, its
// jobs), /api/board/film (Final Cut projects), /api/board/folders
// (the folders of footage, and how far one that is being read in is), /api/board/analyzers,
// /api/board/coverage (the share of clips each layer covers), /api/board/stills-sent (the stills of
// clips that went to Claude), /api/board/frames-sent (the still pictures agents got), /api/board/run-cost (what runs cost), /api/board/claude-code, /api/board/work-folders (the folders followed
// for version files, the versions found in each and what is wrong with one), /api/board/lanes (each
// chat's model and work), /api/board/chats (the chats connected to the film, chats.js), /api/board/told
// (what each of them hears, chats.js), and /api/board/this-mac (the
// four limits of heavy work, what cut0 works out for each on this Mac, and its range), and
// /api/board/faces/precision-sample (how many faces of strangers he looked at, face-check.js).
// Acts: setting, this_mac (a limit of heavy work), project_title, ingest (a folder of footage added to the film),
// connector (a folder's chats, and what the owner types in them) and work_folder (a folder's
// version files), chat_hears and chat_wakes (a chat, chats.js) through the owner's begin and finish
// (api.act), POST /api/owner/reanalyse for one layer, and POST /api/owner/try-again for what failed
// in a folder of footage. Nothing changes without Return and then a number key, or Return on a typed
// value, or on a folder where something failed, which tries that
// again; A does what the row that adds one to a part does, from any row of it. Only the folders are read again by themselves while one is being read in (follow), and the
// chats while Chats is open (chats.js). Connecting a chat is not here: its row opens the one panel (one-place.js).
import { h, fill, modelName as modelOf, wordsWhole } from './view.js';
import { Refused } from './api.js';
import { lastWins } from './answered.js';
import { notSaving } from './live.js';
import { forgetSince, signedSince } from './sign-in.js';
import { fadeHead } from './fade.js';
import { chatsPart, deafChat, followChats, READS as READS_CHAT, TYPED as TYPED_CHAT, VERSIONS as VERSIONS_CHAT } from './chats.js';
import { chooseFolder, nameOfFolder, lookIn, leavingWords, saidOf, IN_FILM } from './choose-folder.js';
import { calledBy, chatName } from './chat-words.js';
import { identityGroup } from './identity-settings.js';
import { ALLOW, allow, canChoose, shut } from './mac-app.js';

// The settings the daemon takes (records.mjs SETTINGS) with the value each has when never set.
export const ALLOWED = {
  'share.speech': 'boolean', 'share.private': 'boolean', 'run.provider': ['anthropic', 'any'],
  'run.versions_max': { min: 1, max: 10 }, 'run.cost_max_usd': { min: 1, max: 100 }, 'run.start_after_s': { min: 0, max: 3600 }, 'run.keep_awake': 'boolean', 'run.critic': 'boolean', 'run.model_routing': ['same', 'tiered'],
  'vision.faces': 'boolean', 'agent.film_parts': 'boolean', 'agent.moments': 'boolean', 'agent.songs': 'boolean', 'chat.yes': 'boolean', 'look.here': 'boolean', 'vlm.cloud': 'boolean', 'vlm.cap_usd': { min: 1, max: 1000 },
  'vlm.cloud_model': ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-fable-5-2', 'claude-sonnet-4-6', 'claude-haiku-4-5'],
  'vlm.stills_max': { min: 1, max: 20 }, 'vlm.start_chat': 'string', 'reasons.before_pick': 'boolean',
  'chat.pictures': 'boolean', 'share.frames': 'boolean', 'share.frames_call': { min: 1, max: 24 }, 'share.frames_day': { min: 1, max: 2000 }, 'presence.say': 'boolean',
};
const DEFAULTS = {
  'share.speech': false, 'share.private': false, 'run.provider': 'any', 'run.versions_max': 4, 'run.cost_max_usd': 5,
  'run.start_after_s': 0, 'run.keep_awake': false, 'run.critic': false, 'run.model_routing': 'same', 'vision.faces': false, 'agent.film_parts': false, 'agent.moments': false, 'agent.songs': false, 'chat.yes': false,
  'look.here': false, 'vlm.cloud': false, 'vlm.cloud_model': 'claude-sonnet-5-6', 'vlm.cap_usd': 60, 'vlm.stills_max': 6, 'vlm.start_chat': '', 'reasons.before_pick': true,
  'chat.pictures': false, 'share.frames': false, 'share.frames_call': 12, 'share.frames_day': 120, 'presence.say': true,
};
// The waits a planned run may be given here, in seconds (the daemon takes any from 0 to 3600): nine,
// one for each number key.
const WAITS = [0, 30, 60, 120, 300, 600, 900, 1800, 3600];
// The layers POST /api/owner/reanalyse takes (ingest.mjs reanalyseLayer), in plain words, with the
// kinds of clip each reads.
const LAYERS = [
  ['speech', 'Speech', ['video', 'audio']],
  ['sound', 'Sound', ['video', 'audio']],
  ['vision', 'Pictures', ['video', 'image']],
  ['faces', 'Faces', ['video', 'image']],
  ['motion', 'Motion', ['video']],
  ['loudness', 'Loudness', ['video', 'audio']],
  ['music', 'Beats', ['audio', 'video']],
  ['segment', 'Moments', ['video', 'audio']],
  ['meta', 'Camera and Date', ['video', 'image', 'audio']],
  ['prints', 'Frame Lookup', ['video', 'image']],
];
// A part of up to WHOLE rows is shown whole; a longer one shows WINDOW of them and the count of the rest.
const WHOLE = 8;
const WINDOW = 7;
// The facts a row shows at most, unless it says its own (`most`).
const FACTS = 9;
const ACTIVE_MS = 10 * 60 * 1000;
// How often the folders are read again while one is being read in, and the states it is that in
// (ingest/owner.mjs folderProgress).
const FOLLOW_MS = 2000;
// How soon it is read again who pays for the stills, while Claude Code is asked.
const ASKING_MS = 700;
const MOVING = new Set(['waiting', 'finding', 'reading']);
// The clients an agent may say it is, as their makers write them; any other as it says it.

let S = null;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const span = (t) => {
  const s = Math.max(0, Math.round(Number(t) || 0));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayOf = (t) => { const d = new Date(t); return !t || Number.isNaN(d.getTime()) ? null : `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const whenOf = (t, now = Date.now()) => {
  const ms = now - Date.parse(t);
  if (!Number.isFinite(ms)) return null;
  if (ms < 60000) return 'now';
  if (ms < 3600000) return `${Math.floor(ms / 60000)} min ago`;
  if (ms < 86400000) return `${Math.floor(ms / 3600000)} h ago`;
  return dayOf(t);
};
// A Claude Code folder's name (the working folder's path with its slashes as dashes) without the
// home folder in front: "-Users-me-dev-film" as "dev-film".
const folderName = (n) => String(n ?? '').replace(/^-Users-[^-]+-/, '').replace(/^-/, '') || String(n ?? '');
// The name Claude Code gives the folder of a working folder: each character of its path that is
// not a letter or a digit as a dash (claude-code/connector.mjs folderNameOf). A path gives its name;
// a name never gives its path back.
const dashed = (dir) => String(dir ?? '').replace(/[^a-zA-Z0-9]/g, '-');
// The last part of a folder's path, as its name.
const lastPart = (dir) => String(dir ?? '').split('/').filter(Boolean).pop() ?? String(dir ?? '');
// A setting's key in plain words: "run.max_cost" as "Run max cost".
const wordsOf = (key) => { const s = String(key ?? '').replace(/[._-]+/g, ' ').trim(); return s.charAt(0).toUpperCase() + s.slice(1); };

// ---------- what each setting is called and how its values are said ----------

const SWITCH = (v) => (v ? 'On' : 'Off');
// The chats of this film that are connected, for the one that may start Describe Clips; and one by its lane.
const NO_CHAT = 'None';
const chatsHere = () => [...(S.d.chats?.chats ?? []), ...(S.d.chats?.everywhere ?? [])].filter((c) => /^chat-\d+$/.test(c.lane));
const chatCalled = (lane) => { const c = chatsHere().find((x) => x.lane === lane); return c ? chatName(c) : calledBy(lane); };
// What a chat may because of a yes typed in it, with the day (said-yes.mjs).
const allowedFacts = (scope) => (scope === 'film' ? (S.d.chats?.allowed ?? []).slice(-4).map((x) => ['Allowed', dots(chatCalled(x.lane), SETTING[x.name]?.label ?? x.name, dayOf(x.at))]) : []);
// Over what agents get to see: said before a press, since a press alone turns it on.
const SHARED = 'Shared with Agents · Leaves This Mac';
const SPEECH_LINE = 'Agents can search what is said in your footage. The words leave this Mac.';
const SETTING = {
  'share.speech': { label: 'Spoken Words', value: SWITCH },
  'share.private': { label: 'Names and Notes', value: SWITCH },
  'agent.film_parts': { label: 'Edit Film Parts', value: SWITCH },
  'vision.faces': { label: 'Find Faces', value: SWITCH },
  // The names cut0 says in a chat itself (frames.mjs FRAMES_AT, chat-view.mjs SWITCH_AT).
  'share.frames': { label: 'Still Pictures', value: SWITCH },
  'share.frames_call': { label: 'Stills per Request', value: (v) => plural(v, 'picture') },
  'share.frames_day': { label: 'Stills per Day', value: (v) => plural(v, 'picture') },
  'chat.pictures': { label: 'Play in Chats', value: SWITCH },
  'agent.moments': { label: 'Find Moments', value: SWITCH },
  'agent.songs': { label: 'Listen to Songs', value: SWITCH },
  'chat.yes': { label: 'Allow by Chat', value: SWITCH },
  'look.here': { label: 'Describe on This Mac', value: SWITCH },
  'vlm.cloud': { label: 'Describe with Claude', value: SWITCH },
  'vlm.cloud_model': { label: 'Model', value: modelOf },
  'vlm.stills_max': { label: 'Stills per Clip', value: (v) => `${v} at Most` },
  'vlm.cap_usd': { label: 'Spending Limit', value: (v) => `$${v} per Film` },
  'vlm.start_chat': { label: 'Chat That May Start', value: (v) => (v ? chatCalled(v) : NO_CHAT) },
  'run.provider': { label: 'Allowed Providers', value: (v) => (v === 'anthropic' ? 'Anthropic Only' : 'Any Provider') },
  'run.cost_max_usd': { label: 'Cost Limit', value: (v) => `$${v}` },
  'run.versions_max': { label: 'Version Limit', value: (v) => String(v) },
  'run.start_after_s': { label: 'Run Start', value: (v) => (Number(v) > 0 ? `After ${span(v)}` : 'Manual') },
  'run.critic': { label: 'Check Versions', value: SWITCH },
  'run.keep_awake': { label: 'Keep Mac Awake', value: SWITCH },
  'run.model_routing': { label: 'Model Routing', value: (v) => (v === 'tiered' ? 'Fast Planning' : 'Same Model') },
  'reasons.before_pick': { label: 'Reasons Before Choice', value: SWITCH },
  'presence.say': { label: 'People and Places', value: SWITCH },
  // This Mac (heavy/limits.mjs): of no film, set by an op of its own.
  jobs_at_once: { label: 'Parallel Jobs', value: (v) => String(v) },
  job_memory_gb: { label: 'Memory per Job', value: (v) => `${v} GB` },
  job_minutes: { label: 'Time per Job', value: (v) => `${v} min` },
  free_memory_gb: { label: 'Free Memory', value: (v) => `${v} GB` },
};
// What is said with each limit, as facts.
const MAC_SAYS = {
  jobs_at_once: [['Covers', 'Analysis, previews, exports and cut0 run']],
  job_memory_gb: [['Over it', 'The job is stopped']],
  job_minutes: [['Over it', 'The job is stopped'], ['Counts', 'One clip at a time']],
  free_memory_gb: [['Under it', 'No new job starts']],
};
const ON_OFF = [[true, 'On'], [false, 'Off']];
// What each switch lets leave this Mac, said before it is turned on for every film at once.
const LEAVES = {
  'share.speech': 'Agents can then search what is said in the footage. The words leave this Mac.',
  'share.private': 'Agents can then read private words, names and notes. They leave this Mac.',
  'share.frames': 'Agents can then get small stills. They go to the company that runs their AI.',
  'vlm.cloud': 'Claude can then describe clips. Small stills go to Anthropic.',
};
// The three switches of a Claude Code folder, and what is said with the second and the third.
const CHATS = 'Read Chats';
const TYPED = 'Keep Typed Words';
const TYPED_LINE = 'Keeps the words you type in this folder\'s chats, as your own words. Nothing is sent anywhere.';
const VERSIONS = 'Follow Version Files';
const VERSIONS_LINE = 'Reads the version files agents save in this folder. cut0 never writes there.';
// What stands in the third's place on a folder whose path cut0 does not have, so it cannot be
// switched there: the whole of it while its chats are not read, its second half once they are.
const NO_PATH_LINE = 'Turn on Read Chats first, or add the folder in Version Folders.';
const NO_PATH_ON_LINE = 'Add the folder in Version Folders.';

// The daemon's reason for a refusal in the screen's own words: each setting by its name here, each
// value as the screen shows it, the film's id as "this film".
function plain(line, project) {
  let s = String(line ?? '').replace(/^Refused:\s*/, '').trim();
  const names = new Map(Object.entries(SETTING).map(([k, m]) => [k, m]));
  for (const k of Object.keys(projectOf()?.settings ?? {})) if (!names.has(k)) names.set(k, { label: wordsOf(k), value: (v) => String(v) });
  for (const name of [...names.keys()].sort((a, b) => b.length - a.length)) {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp(`\\b${esc}(?: "([a-z]+)")?`, 'g'), (_, v) => `"${names.get(name).label}"${v ? ` at ${names.get(name).value(v)}` : ''}`);
  }
  if (project) s = s.replace(new RegExp(`\\bfor ${project.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), 'for this film');
  s = s.replace(/"anthropic"/g, 'Anthropic');
  // A capital first, but never on cut0's own name.
  return /^cut0\b/.test(s) ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

// `open` is the group it opens at, on its first part (film, when there is no such group), or 'chat:<lane>';
// `newRule` writes a rule (techniques.js), from any row here; `onFaceCheck` opens the check of the strangers; `toFilm(id, at)` goes to another
// film's settings, false when it could not; `notSaved(line)` says what cut0 did not take once this page is closed.
export function settingsRoom(page, { api, project, title = null, open = null, connect = () => {}, onFaceCheck = () => {}, newRule = () => {}, notSaved = () => {}, toFilm = null }) {
  const me = S = {
    page, api, project, title, connect, onFaceCheck, newRule,
    d: {}, came: {}, failed: new Set(),
    open: 'film', start: open, at: {}, from: 0, scope: 'film',
    editing: null, field: null, said: new Map(), saved: new Map(), typed: new Map(),
    // The rows whose change is on its way, and what he pressed that the reads do not say yet (turn).
    going: new Set(), wins: lastWins(), pressed: new Map(), marks: new Map(), leaving: null, notSaved, toFilm,
    groups: [], part: null, rows: [], last: null, cur: null, timer: 0, moved: null, still: 0, which: 'only_new',
  };
  const rows = h('div', { class: 'st-rows pg-mid scroll-fade' });
  const detail = h('div', { class: 'st-detail pg-one' });
  // Over the rows, so that nothing under the pointer moves: a question before a switch turns, and on a phone what was saved.
  const ask = h('div', { class: 'st-ask', role: 'alertdialog', hidden: true });
  const done = h('div', { class: 'st-done', hidden: true });
  me.el = h('div', { class: 'settings' }, rows, detail, ask, done);
  me.parts = { rows, detail, ask, done };
  const drawIt = () => { if (S === me) page.draw(); };
  me.unfollow = followChats(me, { read: () => api.read(READS.chats(project)), on: () => page.front === me.room && groupOf(me.open)?.key === 'chats', load, draw: drawIt });
  // Appearance chosen in another window of cut0: this row says it too.
  me.unheard = globalThis.cut0Appearance?.heard(drawIt);
  me.room = {
    el: me.el, shows: true, sections, chosen: () => [S.open], first: firstOf,
    take(key) { openPart(key); }, load, ready, draw, commands: () => commandsOf(S.cur), command, key: onKey, back, hand: () => inHandOf(S.cur),
    // On a phone a row changed where it stands has no other place for what came of it.
    said: () => (page.small && page.phase !== 'one' && !S.editing && S.said.get(S.cur?.key)?.line) || '',
    typing: (ev) => (ev ? ev.target instanceof HTMLInputElement && ev.target.classList.contains('st-field') : !!S.editing),
    leave() { S.start = null; stopEditing(); },
    pick: () => (page.small ? filmPick() : null),
    end() { clearTimeout(me.timer); clearTimeout(me.soon); clearTimeout(me.still); me.unfollow?.(); me.unheard?.(); S = null; },
  };
  return me.room;
}

// Every read at once; each draws when it comes. A read that fails says so in its own place.
const READS = {
  state: (p) => `/api/board/state?${new URLSearchParams({ project: p, without: '.assets,.claims,.posts,.queue' })}`,
  film: (p) => `/api/board/film?${new URLSearchParams({ project: p })}`,
  folders: (p) => `/api/board/folders?${new URLSearchParams({ project: p })}`,
  analyzers: (p) => `/api/board/analyzers?${new URLSearchParams({ project: p, without: 'multi_run_assets' })}`,
  coverage: (p) => `/api/board/coverage?${new URLSearchParams({ project: p })}`,
  stills: (p) => `/api/board/stills-sent?${new URLSearchParams({ project: p, ...(atStills() ? { who: '1' } : {}) })}`,
  frames: (p) => `/api/board/frames-sent?${new URLSearchParams({ project: p })}`,
  cost: (p) => `/api/board/run-cost?${new URLSearchParams({ project: p })}`,
  cc: () => '/api/board/claude-code',
  wf: (p) => `/api/board/work-folders?${new URLSearchParams({ project: p })}`,
  lanes: () => '/api/board/lanes',
  chats: (p) => `/api/board/chats?${new URLSearchParams({ project: p })}`,
  told: (p) => `/api/board/told?${new URLSearchParams({ project: p })}`,
  mac: () => '/api/board/this-mac',
  space: () => '/api/board/space',
  strangers: (p) => `/api/board/faces/precision-sample?${new URLSearchParams({ project: p, limit: '1' })}`,
  claude: () => '/api/board/claude',
};
const IDENTITY_READS = {
  levels: (p) => `/api/board/levels?${new URLSearchParams({ project: p })}`,
  identities: () => '/api/board/identities',
  profiles: () => '/api/board/profiles',
};
async function load(only = Object.keys(READS), me = S) {
  if (S !== me) return;
  await Promise.all(only.map(async (k) => {
    const fn = READS[k] ?? IDENTITY_READS[k];
    if (!fn) return;
    try {
      const n = me.asked = (me.asked ?? 0) + 1;
      const v = await me.api.read(fn(me.project));
      // One asked for before a change, and answered after what was asked since, says what was.
      if (S !== me || n < (me.came[k] ?? 0)) return;
      me.came[k] = n;
      me.d[k] = v;
      me.failed.delete(k);
    } catch {
      if (S !== me) return;
      me.failed.add(k);
    }
    if (k === 'state' && me.d.state?.identity_ready === true && !me.d.levels && !me.failed.has('levels')) load(Object.keys(IDENTITY_READS));
    if (k === 'folders') follow();
    if (k === 'stills') followStills();
    drawSoon();
  }));
}

// While a folder is being read in, its row says how far it is: the folders are read again until
// each is in or has failed, and not while a choice or the field is open. Once a folder has moved on
// to its next state so have the clips and the layers, so those are read again too.
function follow() {
  clearTimeout(S.timer);
  const added = (S.d.folders?.folders ?? []).filter((x) => x.ingest);
  const states = added.map((x) => `${x.path} ${x.ingest.state}`).join('\n');
  if (S.moved !== null && S.moved !== states) load(['state', 'analyzers', 'coverage']);
  S.moved = states;
  // What was queued again is said until it has run; then the row says how it went.
  for (const x of added) if (!MOVING.has(x.ingest.state) && !S.said.get(folderKey(x))?.refused) S.said.delete(folderKey(x));
  if (!added.some((x) => MOVING.has(x.ingest.state))) return;
  const again = () => { if (S.editing || S.going.size) S.timer = setTimeout(again, FOLLOW_MS); else load(['folders']); };
  S.timer = setTimeout(again, FOLLOW_MS);
}

// While the row that has Claude describe clips is looked at, it is read again as long as something on it moves:
// who pays, until Claude Code has said it, and how far a start is.
const STILLS = 'vlm.cloud';
const STARTER = 'vlm.start_chat';
const atStills = () => S.cur?.key === STILLS && S.scope === 'film' && S.page.front === S.room;
function followStills() {
  clearTimeout(S.still);
  const { going, pays } = S.d.stills ?? {};
  const wait = going ? FOLLOW_MS : pays?.asking ? ASKING_MS : null;
  if (!wait) return;
  const again = () => { if (S.editing || S.going.size || !atStills()) S.still = setTimeout(again, wait); else load(['stills']); };
  S.still = setTimeout(again, wait);
}

const folderKey = (x) => `folder:${x.id ?? x.path}`;

const drawSoon = () => S?.page.drawSoon();

// ---------- the groups, their parts and their rows ----------

const projectOf = () => (S.d.state?.projects ?? []).find((p) => p.id === S.project) ?? null;
const allSettingsOf = () => S.d.state?.all_settings ?? {};
const hasOwnSetting = (name) => { const own = projectOf()?.own_settings; return !!own && Object.hasOwn(own, name); };
const allFilmsValue = (name) => { const all = allSettingsOf(); return Object.hasOwn(all, name) ? all[name] : DEFAULTS[name]; };
const settingOf = (name, scope = 'film') => {
  if (scope === 'all') return allFilmsValue(name);
  const v = projectOf()?.settings?.[name];
  if (v !== undefined) return v;
  const a = allSettingsOf()[name];
  return a !== undefined ? a : DEFAULTS[name];
};
const waiting = (k) => !S.d[k] && !S.failed.has(k);
const unread = (k) => (S.failed.has(k) ? 'Could not be read' : null);
// What a part with no rows says: nothing while its read is on its way, that it failed, or `none`.
const noneOf = (k, none) => (waiting(k) ? '' : unread(k) ?? none);
const settingOp = (name, scope = 'film') => (scope === 'all'
  ? (value) => ({ op: 'setting', scope: 'all', name, value })
  : (value) => ({ op: 'setting', project: S.project, name, value }));
function settingUndoOp(name, scope = 'film') {
  if (scope === 'all') {
    const all = allSettingsOf();
    return Object.hasOwn(all, name)
      ? { op: 'setting', scope: 'all', name, value: all[name] }
      : { op: 'setting', scope: 'all', name, inherit: true };
  }
  const own = projectOf()?.own_settings;
  return own && Object.hasOwn(own, name)
    ? { op: 'setting', project: S.project, name, value: own[name] }
    : { op: 'setting', project: S.project, name, inherit: true };
}
function filmsOpenedLine(name) {
  const list = S.d.state?.projects ?? [];
  if (!list.length) return 'Applies to every new film.';
  const closed = list.filter((p) => p.own_settings?.[name] === false).length;
  const opened = list.length - closed;
  if (closed === 0) return `Opens ${plural(opened, 'film')}.`;
  return `Opens ${opened} of ${plural(list.length, 'film')} (${closed === 1 ? '1 film keeps its own choice' : `${closed} films keep their own choice`}).`;
}

// The share of the clips a layer covers, from the coverage read: "All", "97 percent" (never 100
// short of all, never 0 above none), "None"; null when the read does not give it.
function shareOf(c) {
  const n = Number(c?.covered);
  const all = Number(c?.total);
  if (!Number.isFinite(n) || !Number.isFinite(all) || all <= 0 || n < 0) return null;
  if (n >= all) return 'All';
  if (n === 0) return 'None';
  return `${clamp(Math.floor((n / all) * 100), 1, 99)} percent`;
}

// A row: { key, name, value, absent, fault, sentence, facts, change, layer, blocked, valueGives }.
//   absent     the value is not there ("None yet"): drawn pale
//   fault      the value says what is wrong: drawn in the fault colour
//   word       the same in one word, for the part and the group it is in
//   sentence   only what a read gives as this row's own description; a list is one line for each
//   facts      [label, value, absent, apart], each only when it has a value (no read says when a setting
//              was changed or by whom; what agents may do says who they are); at most FACTS, or `most`;
//              one that is `apart` begins a part of its own under the others
//   change     { kind: 'choice', options: [[value, word]], now, op, again, numbers } for fixed choices
//              (`switches`, each { name, now, op, again, sentence }, and `numbers`, each { name, text, word,
//              op, again }, are more of the owner's among the row's facts, by the fact's label: an On and
//              Off, or the `options` a switch has in their place, and a whole number, that are switched
//              and typed where they stand; `undo` gives the op that takes a switch back, and one with
//              `pick` in place of `op` is a choice of this screen alone, which nothing is sent for),
//              { kind: 'switches', switches: [{ name, now, op, again, sentence }] } for a row with
//              more than one On and Off (one without `op` is named with its sentence and cannot be
//              switched here), or { kind: 'text' | 'number', text, hint, max, op, again } for a typed
//              value (`hint` stands in an empty field), or { kind: 'act', label } for an act with
//              nothing to choose; `op` makes the owner op (or `post` is the route that takes the act
//              and its body), `again` names the reads it changes, `took` takes what the daemon
//              answered, `refused` says a refusal in its own words
//   notes      sentences under the facts: what stands in the way, and how the last start ended
//   starts     { label, run, waits } the one act of a row that is a switch, under all else, for a press alone:
//              no key starts it. It does nothing while it `waits`
//   out        the path of a folder of footage he can take out of the film with Z, asked before it
//   layer      an analysed layer, which R queues again; `fresh` when it has no earlier results
//   valueGives a long typed value gives way to its name in the row (whole on the right); in every
//              other row a long name gives way to its value
function settingRow(name, facts = [], { scope = 'film', key = name, sentence = null } = {}) {
  const m = SETTING[name];
  const kind = ALLOWED[name];
  const v = settingOf(name, scope);
  const op = settingOp(name, scope);
  const again = ['state'];
  const undo = () => settingUndoOp(name, scope);
  const change = kind === 'boolean' ? { kind: 'choice', options: ON_OFF, now: v, op, again, undo, scope, settingName: name }
    : Array.isArray(kind) ? { kind: 'choice', options: kind.map((x) => [x, m.value(x)]), now: v, op, again, undo, scope, settingName: name }
      : name === 'run.start_after_s' ? { kind: 'choice', options: WAITS.map((x) => [x, m.value(x)]), now: v, op, again, undo, scope, settingName: name }
        // A number as it is typed; anything that is not a whole number goes as typed and the daemon says why not.
        : { kind: 'number', text: String(v), max: 6, op: (t) => op(/^\d+$/.test(t) ? Number(t) : t), again, undo, scope, settingName: name };
  const own = scope === 'film' && hasOwnSetting(name)
    ? { name, film: projectOf()?.title ?? S.title ?? 'This Film', allValue: m.value(allFilmsValue(name)) }
    : null;
  const allImpact = scope === 'all' && kind === 'boolean' && v === true ? filmsOpenedLine(name) : null;
  return {
    key, name: m.label, value: S.d.state ? m.value(v) : '',
    ...(sentence ? { sentence } : {}),
    ...(own ? { ownChoice: own } : {}), ...(allImpact ? { allImpact } : {}),
    // Until the read is in, or when it failed, what is set is not known: it stands as neither on nor off.
    ...(S.d.state ? {} : { unknown: S.failed.has('state') ? 'Could not be read' : 'Reading' }),
    facts: [...facts], change,
  };
}

// How much of this Mac heavy work may take: four whole numbers, each the one cut0 works out for this
// Mac until the owner types his own; an empty field goes back to it. The folders are read again with it:
// what was stopped at a limit can run again once it is higher.
function macRows() {
  const m = S.d.mac;
  return [...savingRow(), ...Object.keys(MAC_SAYS).map((key) => {
    const { label, value } = SETTING[key];
    const l = m?.limits?.[key];
    if (!l) return { key, name: label, value: unread('mac') ?? '' };
    const op = (t) => ({ op: 'this_mac', limit: key, value: t === '' ? null : /^\d+$/.test(t) ? Number(t) : t });
    return {
      key, name: label, value: value(l.value),
      facts: [...MAC_SAYS[key], ['Default', value(l.usual)], ['This Mac', `${plural(m.mac.cores, 'core')}, ${m.mac.memory_gb} GB`]],
      change: { kind: 'number', text: String(l.value), hint: String(l.usual), max: 6, op, again: ['mac', 'folders'], refused: (why) => `Not changed. ${why.replace(/, or null .*$/, ', or empty for the default.')}` },
    };
  }), ...firstRow(), spaceRow(), lookHereRow(), ...claudeRow(), browserRow()];
}
// The film whose work goes ahead of that of the others while they wait for one another (heavy/places.mjs).
function firstRow() {
  const m = S.d.mac;
  if (m?.first_place === undefined) return [];
  const films = S.d.state?.projects ?? [];
  const word = (id) => films.find((p) => p.id === id)?.title ?? 'None';
  return [{
    key: 'first_place', name: 'First Place', value: word(m.first_place), absent: m.first_place === null,
    sentence: 'Work on it starts before work on other films. While others wait, one job at once is kept for them.',
    change: { kind: 'choice', options: [[null, 'None'], ...films.map((p) => [p.id, p.title ?? p.id])], now: m.first_place, op: (v) => ({ op: 'this_mac', first_place: v }), again: ['mac'] },
  }];
}
// What cut0 takes on this Mac, by kind, and the playback copies he can have put away now (space.mjs).
const sizeWords = (n) => (n >= 1e10 ? `${Math.round(n / 1e9)} GB` : n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
const TAKES = [['copies', 'Playback copies'], ['backups', 'Backups'], ['models', 'Models'], ['record', 'Record of your films'], ['old_records', 'Older records'], ['rest', 'Everything else']];
// How full it is at the pace of the last day, in the words of a whole hour. Said only while it is little.
const fullIn = (h) => (h === null ? null : h < 1 ? 'Less than an hour' : h === 1 ? 'About 1 hour' : `About ${h} hours`);
function spaceRow() {
  const s = S.d.space;
  const row = { key: 'space', name: 'Storage' };
  if (!s?.bytes) return { ...row, value: unread('space') ?? '' };
  const free = s.can_free.bytes >= 1e6 ? sizeWords(s.can_free.bytes) : null;
  // The films first: what is made on the way to them takes by far the most. Then cut0 itself.
  const films = (s.room?.films ?? []).map((f) => [f, f.footage + f.movies + f.working]).filter(([, n]) => n >= 1e9).sort((a, b) => b[1] - a[1]);
  const working = films.reduce((n, [f]) => n + f.working, 0); const little = s.room?.little === true;
  return {
    ...row, value: `${sizeWords(s.room?.free ?? s.free)} Free`, fault: little,
    facts: [
      ...(little && s.room.full_in_h !== null ? [['Full at this pace', fullIn(s.room.full_in_h)]] : []),
      ...films.map(([f, n]) => [f.title ?? f.id, f.working >= 1e9 ? `${sizeWords(n)}, ${sizeWords(f.working)} of it working files` : sizeWords(n)]),
      ['cut0', sizeWords(s.total)],
      ...TAKES.filter(([k]) => s.bytes[k] >= 1e6).sort(([a], [b]) => (a === 'rest') - (b === 'rest') || s.bytes[b] - s.bytes[a]).map(([k, name]) => [name, sizeWords(s.bytes[k])]),
      ...(s.room?.time_machine === false ? [['Time Machine', 'Not set up']] : []),
    ],
    sentence: [working >= 1e9 && 'Working files are what agents made on the way to a film. cut0 never deletes them: ask the chat that leads the film which it still needs.', 'Playback copies you have not played for 30 days go by themselves. Opening a clip makes its copy again.'].filter(Boolean).join(' '),
    ...(free ? { change: { kind: 'do', label: `Free ${free}`, run: (r) => send(r, { op: 'free_space' }, ['space']) } } : {}),
  };
}
// Claude, connected with one press for every chat and every folder (claude-code/every-folder.mjs).
function claudeRow() {
  const c = S.d.claude;
  if (!c?.there || !c.can) return [];
  return [{
    key: 'claude', name: 'Claude', value: c.on ? 'Connected' : c.gone ? 'Disconnected in Claude Code' : c.folders ? `Connected in ${plural(c.folders, 'folder')}` : 'Not Connected', absent: !c.on && !c.folders, fault: !!c.gone,
    sentence: 'Every chat of Claude Code on this Mac can use cut0, in any folder. Connecting adds lines to your Claude Code settings; disconnecting removes them.',
    change: { kind: 'choice', options: ON_OFF, now: c.on, op: (on) => ({ op: 'connect_claude', on }), again: ['claude'] },
  }];
}
// Only while cut0 cannot save (live.js): why, what puts it right, and last the line for Terminal.
function savingRow() {
  const no = notSaving();
  if (!no) return [];
  return [{
    key: 'saving', name: 'Saving', value: 'cut0 cannot save', fault: true,
    sentence: no.full ? 'The disk is full. Make room on it and cut0 saves again.'
      : ['cut0\'s record of your films is damaged, so cut0 writes nothing more to it. What is in it stays as it is.', ...(no.doctor ? ['Stop cut0, then run this in Terminal. It says how to put it right.'] : [])],
    copy: no.doctor ?? null, change: no.doctor ? { kind: 'do', label: 'Copy', run: copyOf } : null,
  }];
}
async function copyOf(r) {
  const me = S;
  const line = await navigator.clipboard.writeText(r.copy).then(() => 'Copied.', () => 'Not copied. Select the line and press Command C.');
  if (S === me) { me.said.set(r.key, { line }); me.page.draw(); }
}
// This browser, which stays signed in for as long as it is used. In the Mac app the window signs itself in
// automatically, so there is no Sign out button to leave it stuck.
const browserRow = () => (canChoose()
  ? { key: 'browser', name: 'This App', value: signedSince() ? `Signed in since ${dayOf(signedSince())}` : 'Signed In', short: signedSince() && `Since ${dayOf(signedSince())}` }
  : {
    key: 'browser', name: 'This Browser', value: signedSince() ? `Signed in since ${dayOf(signedSince())}` : 'Signed In', short: signedSince() && `Since ${dayOf(signedSince())}`,
    change: { kind: 'do', label: 'Sign Out', run: async (r) => {
      const me = S;
      me.going.add(r.key);
      draw();
      try { await me.api.post('/api/session/logout'); } catch { me.going.delete(r.key); me.said.set(r.key, { line: 'cut0 could not be reached, so this browser is still signed in.', refused: true }); return me.page.draw(); }
      forgetSince();
      location.assign('/');
    } },
  });

// The most one run may cost, its plan and its change together, with whose account it is and what the runs
// that ended really cost (run-cost.mjs), so that the number is set from those. They are of every film.
function costRow() {
  const c = S.d.cost;
  const n = c?.so_far;
  const facts = [['Covers', 'One question, or one change with its plan']];
  if (c?.paid?.account) facts.push(['Paid from', `Your ${c.paid.account} account`]);
  if (n) facts.push(['Runs counted', `${n.runs}, in all your films`], ...(n.runs > 1 ? [['Half of them cost', `${dollars(n.middle_usd)} or less`]] : []), [n.runs > 1 ? 'The dearest cost' : 'It cost', dollars(n.highest_usd)]);
  else if (c) facts.push(['Runs counted', 'None yet', true]);
  if (c?.not_known) facts.push(['Cost not known', `${c.not_known} more`]);
  return settingRow('run.cost_max_usd', facts);
}

// The model on this Mac: where, when, and what comes before it.
const lookHereRow = () => settingRow('look.here', [
  ['Which', 'Those of this film nobody looked at'],
  ['Where', 'On this Mac alone, nothing leaves it'],
  ['When', 'While nothing else is to be done and the Mac has room'],
  ['What it writes', 'What happens in a clip, so that search finds it'],
  ['Comes first', 'What an agent saw, and over that your own words'],
]);
const dollars = (v) => (v > 0 && v < 0.01 ? 'Less than $0.01' : `$${Number(v).toFixed(2).replace(/\.00$/, '')}`);
const dots = (...parts) => parts.filter(Boolean).join('\u00a0· '); // where it breaks, the dot stays with what it follows
// The settings that are a number, as the numbers of the row they belong to.
const numbersOf = (names, scope = 'film', again = null) => names.map((name) => {
  const { text, max, op, again: reads, undo } = settingRow(name, [], { scope }).change;
  return { name: SETTING[name].label, word: SETTING[name].value(settingOf(name, scope)), text, max, op, again: again ?? reads, undo };
});

// Clips described by Claude, from stills: what goes to it and what never does, how long Anthropic keeps it, who may start it, who
// pays and what went (vlm.mjs and stills-sent.mjs, where each of these is held to); the model and the owner's two limits, which are
// the most there is whoever asks; then what a start would do, or how far the one that is going is (ingest/handlers/vlm.mjs). What
// is not known is said not to be: such a cost counts as the most it could have been.
const STAGES = { queued: 'Queued', describing: 'Describing', stopping: 'Stopping' };
// What the daemon says of it: nothing is made of an answer that does not say who pays, and nothing starts on one.
const stillsRead = () => (S.d.stills?.pays ? S.d.stills : null);
// Through Claude Code the terms of the person's own account hold, and it does not say which plan he has.
function keptOf({ route, pays, models }, scope) {
  if (route !== 'api' && pays?.by !== 'api') return 'Kept 30 Days · 5 Years If Training Is Allowed';
  return models.find((m) => m.id === settingOf('vlm.cloud_model', scope))?.keeps ? 'Kept at Least 30 Days' : 'Kept up to 30 Days';
}
function paidByOf({ route, pays }) {
  if (route === 'api') return dots('Anthropic API', `Key Ending ${pays.key_ends}`);
  if (pays.asking) return 'Checking';
  return dots({ plan: 'Claude Plan', api: 'Anthropic API' }[pays.by] ?? 'Your Claude Account', 'Through Claude Code', pays.by === 'plan' && 'Not Billed in Dollars');
}
function stillsFacts(scope) {
  const s = stillsRead();
  const limit = (name) => SETTING[name].value(settingOf(name, scope));
  const film = !!s && scope === 'film';
  const { going, plan } = s ?? {};
  // What Claude Code says a call cost is counted at what the API charges, on a plan too.
  const at = (words) => `${words}${s.route === 'api' || s.pays?.by === 'api' ? '' : ' at API Prices'}`;
  const facts = [
    ['Data Sent', dots(s ? `Stills up to ${s.max_px} Pixels` : 'Small Stills', 'Their Times', 'Clip Length')],
    ['Never Sent', 'Whole Clips · Sound · Speech · File Names · Anything Held Back'],
    ['Provider', dots('Anthropic', s && keptOf(s, scope))],
    ['Started By', dots('You', 'Agents That May Add Footage', scope === 'film' && settingOf(STARTER) && chatCalled(settingOf(STARTER)))],
  ];
  if (film && !s.pays.why) facts.push(['Paid By', paidByOf(s), s.pays.asking === true]);
  if (film && s.stills) facts.push(['Sent So Far', dots(plural(s.stills, 'Still'), plural(s.clips, 'Clip'), at(`${s.unknown_costs ? 'Up to ' : ''}${dollars(s.cost_usd)}`), s.unknown_costs && `${plural(s.unknown_costs, 'Cost')} Unknown`, dayOf(s.last))]);
  else if (film && settingOf(STILLS)) facts.push(['Sent So Far', 'None Yet', true]);
  facts.push(
    [SETTING['vlm.cloud_model'].label, limit('vlm.cloud_model'), false, true],
    [SETTING['vlm.stills_max'].label, limit('vlm.stills_max')],
    [SETTING['vlm.cap_usd'].label, dots(limit('vlm.cap_usd'), film && plan?.room === false && 'Reached')],
  );
  if (film && startersOf().length > 1) facts.push([SETTING[STARTER].label, limit(STARTER)]);
  if (scope === 'film' && !s) facts.push(['Estimate', unread('stills'), true]);
  if (film && going) facts.push([STAGES[going.stage], dots(going.done ? `${going.done} of ${plural(going.of, 'Clip')}` : plural(going.of, 'Clip'), going.cost_usd > 0 && at(dollars(going.cost_usd)), going.eta_s && `${span(going.eta_s)} Left`)]);
  if (film && plan) {
    const x = plan[S.which];
    const o = plan.left_out;
    const cost = !x.stills ? 'No Cost' : !Number.isFinite(x.usd) ? 'Cost Unknown' : at(x.usd < 0.01 ? 'Under $0.01' : `About ${x.usd < 10 ? dollars(x.usd) : `$${Math.round(x.usd)}`}`);
    if (plan.all.clips !== plan.only_new.clips) facts.push(['Clips', String(x.clips)]);
    facts.push(['Estimate', x.clips ? dots(plural(x.clips, 'Clip'), x.stills ? plural(x.stills, 'Still') : 'No Stills', cost) : dots(plan.described ? 'No Clips Left' : 'No Clips', plan.described && `${plan.described} Described`)]);
    facts.push(['Left Out', dots(o.held && `${o.held} Held Back`, o.asks_out && `${o.asks_out} ${o.asks_out === 1 ? 'Asks' : 'Ask'} to Stay Out`, o.never && `${o.never} Never to Be Used`, o.unheard && `${o.unheard} With Words Not Read Yet`, o.not_here && `${o.not_here} Not on This Mac`, o.unread && `${o.unread} Not Read Yet`, o.declined && `${o.declined} Declined`, o.photos && plural(o.photos, 'Photo'))]);
  }
  return facts;
}
// Who may be named as the chat that starts it: nobody, each connected chat of the film, and one that was named and is gone.
const startersOf = () => { const now = settingOf(STARTER); const of = chatsHere().filter((c) => !deafChat(c)).map((c) => c.lane); return ['', ...of, ...(now && !of.includes(now) ? [now] : [])]; };
// Why no still may go, as it holds now: it is said of the clip that would have been next.
const still = (why) => bare(why).replace(/so no still was sent$/, 'so no still goes to it');
// How the last start ended where it left clips, and what stands in the way of the next: whole sentences.
function stillsNotes(on) {
  const { route, pays, plan, last_start: last, cap_usd, cost_usd } = S.d.stills;
  if (!plan) return [];
  const { clips, usd } = plan[S.which];
  const said = [];
  if (last && clips) {
    const after = `after ${last.done} of ${plural(last.of, 'clip')}`;
    const why = last.why ? ` ${still(last.why)}.` : '';
    if (last.stopped === 'cap' && !plan.room) said.push(`The last start stopped at the spending limit, ${after}. Raise it to describe more.`);
    else if (last.stopped && last.stopped !== 'cap') said.push(`The last start stopped ${after}, on ${dayOf(last.ended)}.${why}`);
    else if (last.failed) said.push(`${last.failed} of ${plural(last.of, 'clip')} could not be described on ${dayOf(last.ended)}.${why}`);
  }
  if (on && clips && !plan.room && last?.stopped !== 'cap') said.push('The spending limit is reached. Raise it to describe more.');
  if (on && pays.why) {
    const why = still(pays.why);
    let i = said.findIndex((x) => x.includes(why));
    if (i < 0) i = said.push(`${why}.`) - 1;
    if (route === 'claude') said[i] += ' cut0 asks it again after 5 minutes.';
  }
  if (plan.room && usd > cap_usd - cost_usd) said.push('The spending limit stops this before every clip is described.');
  return said;
}
// The row: on and off; the model, the two numbers and, where another model described some, which clips; and its start and stop.
function stillsRow(scope = 'film') {
  const r = settingRow(STILLS, stillsFacts(scope), { scope });
  const again = ['state', 'stills'];
  const s = stillsRead();
  r.most = 13;
  r.change.again = again;
  r.change.numbers = numbersOf(['vlm.stills_max', 'vlm.cap_usd'], scope, again);
  if (!s) return r;
  const name = 'vlm.cloud_model';
  const model = settingOf(name, scope);
  const ids = s.models.map((m) => m.id);
  r.change.switches = [{ name: SETTING[name].label, now: model, options: (ids.includes(model) ? ids : [...ids, model]).map((id) => [id, modelOf(id)]), op: settingOp(name, scope), undo: () => settingUndoOp(name, scope), again }];
  if (scope !== 'film') return r;
  if (startersOf().length > 1) r.change.switches.push({ name: SETTING[STARTER].label, now: settingOf(STARTER), options: startersOf().map((v) => [v, SETTING[STARTER].value(v)]), op: settingOp(STARTER), undo: () => settingUndoOp(STARTER), again, sentence: 'Within your spending limit, when you tell it to.' });
  const { going, plan } = s;
  if (plan) r.change.switches.push({ name: 'Clips', now: S.which, options: [['only_new', `Only New · ${plan.only_new.clips}`], ['all', `All · ${plan.all.clips}`]], pick: (v) => { S.which = v; } });
  const on = settingOf(STILLS) === true;
  r.notes = stillsNotes(on);
  if (going) r.starts = going.stage === 'stopping' ? null : { label: 'Stop', run: () => askClaude(r, { stop: true }, 'Not stopped.') };
  else if (on && !s.pays.why && plan.room && plan[S.which].clips) r.starts = { label: 'Describe Clips', waits: s.pays.asking === true, run: () => askClaude(r, { concurrency: 4, again: S.which === 'all' }, 'Not started.') };
  return r;
}
// His own press: what the row said goes, or no more of it does.
async function askClaude(r, how, failed) {
  if (onItsWay(r)) return;
  const me = S;
  me.going.add(r.key);
  me.said.delete(r.key);
  S.page.draw();
  try { await me.api.post('/api/owner/reanalyse', { project: me.project, layer: 'vlm', backend: 'cloud', ...how }); } catch (e) {
    if (S === me) me.said.set(r.key, { line: `${failed} ${plain(e?.line ?? '', me.project)}`.trim(), refused: true });
  }
  me.going.delete(r.key);
  if (S !== me) return;
  await load(['stills']);
}
// The pictures an agent asks for to look at itself (frames.mjs): another thing than the row above, which
// has cut0 send stills to one company to be described. Its two limits are there while it is on; what went
// is said while it is on, and after that for as long as any did.
const FRAMES_LINE = 'Agents get small stills of this film, which go to the company that runs their AI.';
function framesRow(scope = 'film') {
  const on = settingOf('share.frames', scope) === true;
  const s = S.d.frames;
  const limits = on ? ['share.frames_call', 'share.frames_day'] : [];
  const facts = [['Who may ask', 'This film\'s agents alone'], ['Never sent', 'Whole clips, sound, anything you hold back'], ...limits.map((n) => [SETTING[n].label, SETTING[n].value(settingOf(n, scope))])];
  if (s?.total) facts.push(['Sent', `${plural(s.today, 'picture')} today, ${s.total} in all`]);
  else if (s && on) facts.push(['Sent', 'None yet', true]);
  const r = settingRow('share.frames', facts, { scope });
  r.sentence = FRAMES_LINE;
  r.change.numbers = numbersOf(limits, scope);
  return r;
}

// What the folders read gives about a folder of footage: while it is read in how far it is; then, for
// the first thing wrong, how many tasks or files, why (when its value does not say it) and the one
// step that fixes it, or what was put right since; the files left out, by name; anything else wrong
// in a line each, or all in one when there is much; and its path.
const LINE = 52;
function listed(names, room = LINE) {
  let n = 1;
  while (n < names.length && names.slice(0, n + 1).join(', ').length <= room) n++;
  return `${names.slice(0, n).join(', ')}${n < names.length ? ` and ${names.length - n} more` : ''}`;
}
const bare = (s) => s.replace(/\.$/, '');
function folderFacts(x, moving) {
  const { files, steps, state, problems = [] } = x.ingest ?? {};
  const facts = [];
  const { fresh, growing } = x.ingest ?? {};
  if (fresh || growing) facts.push(['New', [fresh ? plural(fresh, 'file') : null, growing ? `${growing} still copying` : null].filter(Boolean).join(' · ')]);
  if (files) facts.push(['Files', `${files.done} of ${files.total}`]);
  if (state === 'reading') facts.push(['Tasks', `${steps.finished} of ${steps.total}`]);
  // While it is read in only a step that failed is told with its fix; what was left out waits its turn.
  const p = moving ? problems.find((o) => o.steps && o.fault) : problems[0];
  const also = problems.filter((o) => o !== p);
  if (p) {
    // Tasks stopped at a limit of this Mac: one sentence says how many and why.
    const stopped = /^(job|mac)-/.test(p.why) && !p.ready;
    if (stopped) facts.push(['Reason', bare(p.line)]);
    else if (p.steps) facts.push(['Failed', moving ? plural(p.steps, 'task') : `${p.steps} of ${plural(steps.total, 'task')}`]);
    else if (p.files && !/^\d/.test(p.row)) facts.push(['Not read', plural(p.files, 'file')]);
    const why = stopped ? null : p.said ?? (!p.fault ? p.line : moving && !/ failed$/.test(p.row) ? p.say ?? p.row : null);
    if (why) facts.push(['Reason', bare(why)]);
    if (p.fix) facts.push(['Fix', bare(p.fix)]);
    else if (p.now) facts.push(['Now', p.now]);
    if (p.names?.length) facts.push([p.folders && !p.files ? 'Folders' : 'Files', listed(p.names)]);
  }
  if (also.length > 2) facts.push(['Also', listed(also.map((o) => o.row))]);
  else for (const o of also) facts.push(['Also', o.names?.length ? `${o.row}: ${listed(o.names, LINE - o.row.length)}` : o.row]);
  if (x.path) facts.push(['Path', x.path]);
  return facts;
}

// Return on a folder where something failed: what failed and can work now is queued again, and
// nothing that finished is. While what stops it is still so the daemon's reason says that, and not
// twice, since it stands right over that line already.
const tryAgain = (x) => (shut(x.ingest?.problems)
  ? { kind: 'do', label: ALLOW, run: () => allow() }
  : {
    kind: 'act', label: 'Try Again', again: ['folders'], post: ['/api/owner/try-again', { project: S.project, folder: x.path }],
    took: (a, r) => S.said.set(r.key, { line: a?.line ?? '' }),
    refused: (line, r) => (line.toLowerCase() === `not tried: ${r.value}.`.toLowerCase() ? 'Not tried.' : line),
  });

// Return on a folder that files were put into since: they are read in, and nothing is before he says so.
const readIn = (x) => ({ kind: 'do', label: 'Read In', run: (r) => send(r, { op: 'ingest', project: S.project, folder: x.path }, ['folders', 'state']) });

// The row that adds one to a part: a folder chosen in the Mac's own window (choose-folder.js; `folder` is
// what for), wherever folders are listed, its path typed where no window can open; `how` for what is
// added otherwise (chats.js).
const aFolder = (folder) => ({ kind: 'text', folder, label: 'Add', text: '', hint: 'Full path of the folder', max: 1024 });
const addRow = (key, name, op, again, how, facts = []) => ({ key, name, value: '', facts, change: { ...how, op, again } });

// What is wrong in a part stands first in it; and what is wrong with the first of them, in a word.
const wrongFirst = (rows) => [...rows.filter((r) => r.fault), ...rows.filter((r) => !r.fault)];
const wordOf = (rows) => rows.find((x) => x.word)?.word ?? null;

// The groups, each { key, title, parts }. A part is { key, name, rows, read, word, last, none }: `name`
// its words in the left list (a group's only part needs none and has the group's key), `read` the read
// its rows come from, so that they are not counted before they are in, `word` what is wrong with one of
// them, `last` the row that adds one, which is always shown however many there are, `none` said in
// place of no rows.
function groupsOf() {
  const p = projectOf();
  const st = S.d.state;
  // What the film holds by kind, each clip once, and of those only what is here as a file: what the Library
  // shows. Final Cut's entries with no file here are said apart.
  const only = p?.no_file ?? {};
  const counts = Object.fromEntries(Object.entries(p?.assets ?? {}).map(([k, n]) => [k, n - (only[k] ?? 0)]));
  const jobs = st?.jobs?.by_kind ?? {};

  // The film itself: its title, its Final Cut projects, its clips. What it is about is written on the Film page.
  const title = p?.title ?? S.title ?? '';
  const film = [{
    key: 'title', name: 'Title', value: st ? title || 'None yet' : '', absent: !title, valueGives: true,
    facts: [p?.time ? ['Created', dayOf(p.time)] : null, p?.last_worked ? ['Last worked', dayOf(p.last_worked)] : null],
    change: { kind: 'text', text: title, max: 200, op: (t) => ({ op: 'project_title', project: S.project, title: t }), again: ['state'] },
  }];
  const f = S.d.film;
  const found = f?.projects?.length ?? 0;
  const chosen = f?.chosen?.length ?? 0;
  film.push({ key: 'fcp', name: 'Final Cut projects', value: f ? (found ? `${chosen || 'None'} of ${found} in the film` : 'None found') : unread('film') ?? '', absent: !found });
  const kindsOf = (x) => [x.image ? plural(x.image, 'still') : null, x.audio ? plural(x.audio, 'sound') : null].filter(Boolean);
  const also = [...kindsOf(counts), only.video ? `${only.video} only in Final Cut` : null].filter(Boolean);
  film.push({ key: 'clips', name: 'Clips', value: st ? [String(counts.video ?? 0), ...also].join(', ') : '' });

  // How cut0 looks on this screen, for every film: kept with the page or the app (appearance.js), never sent to cut0.
  const looks = globalThis.cut0Appearance;
  if (looks) film.push({ key: 'appearance', name: 'Appearance', sentence: 'Applies to every film on this device. System follows the light or dark setting of the device.', change: { kind: 'choice', options: LOOKS, now: looks.now(), pick: (v) => looks.set(v) } });

  // Footage: the folders the clips come from, the layers analysed.
  // A folder is said by its clips. One that is not in stands first and says how far it is, or what is
  // wrong, in the read's own words; on the right the numbers behind it, why, and what fixes it
  // (folderFacts). Why nothing moves now is its sentence.
  const notIn = (x) => !!x.ingest && x.ingest.state !== 'done';
  const moving = (x) => MOVING.has(x.ingest?.state);
  const leftOut = (x) => (x.ingest?.problems ?? []).filter((p) => !p.fault).reduce((s, p) => s + (p.files ?? 0), 0);
  // A folder's clips, and beside them its stills and sounds.
  const holds = (x) => (x.kinds && kindsOf(x.kinds).length ? [x.kinds.video ? plural(x.kinds.video, 'clip') : null, ...kindsOf(x.kinds)] : [plural(x.count ?? 0, 'clip')]);
  const isIn = (x) => [...holds(x), leftOut(x) ? `${leftOut(x)} not read` : null].filter(Boolean).join(', ');
  // What is wrong in it, in a word for the left list: steps that failed, or files that were not read.
  const wrongIn = (x) => { const p = x.ingest?.problems?.[0]; return notIn(x) && !moving(x) && p?.ready !== true ? { fault: true, word: p?.steps ? 'Failed' : 'Not read' } : {}; };
  const folders = (S.d.folders?.folders ?? []).slice().sort((a, b) => Number(notIn(b)) - Number(notIn(a)) || Number(!!b.ingest?.fresh) - Number(!!a.ingest?.fresh)).map((x) => ({
    key: folderKey(x), name: x.name || x.path,
    value: [x.ingest && (notIn(x) || !x.count) ? x.ingest.line : isIn(x), x.ingest?.fresh ? `${x.ingest.fresh} New` : null].filter(Boolean).join(' · '), absent: !!x.ingest && !notIn(x) && !x.count && !x.ingest.fresh,
    ...wrongIn(x),
    sentence: x.ingest?.waiting ?? x.ingest?.brought ?? null, facts: folderFacts(x, moving(x)), change: x.ingest?.fresh && !shut(x.ingest.problems) ? readIn(x) : x.ingest?.problems?.length && !moving(x) ? tryAgain(x) : null,
    // A folder that was added can be taken out again; one its clips only sit in goes with that.
    out: x.ingest ? x.path : null,
  }));
  const addFootage = addRow('folder-add', 'Add Footage', (t) => ({ op: 'ingest', project: S.project, folder: t }), ['folders'], aFolder('footage'));
  const inv = S.d.analyzers?.analyzers ?? [];
  const layers = [];
  for (const [layer, word, types] of LAYERS) {
    const made = inv.filter((g) => g.extractor === `cut0.${layer}`).sort((a, b) => String(b.last_time ?? '').localeCompare(String(a.last_time ?? '')));
    const j = jobs[layer] ?? {};
    const going = (j.running ?? 0) + (j.queued ?? 0);
    // What failed of it (the folders read, by the kind of job). Where every clip failed the row says
    // how many, and one cause stands in the fault colour once: in its folder's row, else in the first
    // layer that failed for it.
    const broke = S.d.folders?.failed?.[layer] ?? null;
    if (!made.length && !going && !broke) continue;
    const none = !!broke && !made.length && !going;
    const total = types.reduce((s, t) => s + (counts[t] ?? 0), 0);
    // What it counts: clips, or files where stills or sounds are among them.
    const inFiles = (n) => plural(n, types.some((t) => t !== 'video' && counts[t]) ? 'file' : 'clip');
    const now = made[0];
    // What it looked at and when; never the analysing program's name or version.
    const facts = [];
    if (now) facts.push(['Last run', [dayOf(now.last_time), now.runs ? plural(now.runs, 'run') : null].filter(Boolean).join(', ')]);
    if (broke) facts.push(none ? null : ['Failed', inFiles(broke.clips)], broke.reason ? ['Reason', bare(broke.reason)] : null, broke.fix ? ['Fix', bare(broke.fix)] : broke.now ? ['Now', broke.now] : null);
    const earlier = broke ? 3 : 4;
    for (const g of made.slice(1, earlier)) facts.push(['Earlier', [inFiles(g.assets), dayOf(g.last_time)].filter(Boolean).join(', ')]);
    if (made.length > earlier) facts.push(['Earlier', `and ${made.length - earlier} more`]);
    if (going) facts.push(['Now', `Analysing ${inFiles(going)}${j.running ? `, ${j.running} at work` : ''}`]);
    const share = shareOf(S.d.coverage?.layers?.[layer]);
    const fault = none && !broke.ready && !folders.some((x) => x.fault) && !layers.some((x) => x.fault && x.why === broke.why);
    layers.push({
      key: `layer:${layer}`, layer, name: word, value: none ? `${inFiles(broke.clips)} failed` : share ?? (now ? `${now.assets} of ${inFiles(total)}` : 'Not yet'), absent: !none && (share ? share === 'None' : !now),
      fault, word: fault ? 'Failed' : null, why: broke?.why, fresh: !made.length, facts: facts.filter(Boolean),
      blocked: layer === 'faces' && settingOf('vision.faces') !== true ? 'Find Faces is off, so faces are not looked for again.' : null,
    });
  }

  // Under Faces: how right cut0 is about those it took for strangers, from the few he looked at (face-check.js).
  const seen = S.d.strangers?.enabled && (S.d.strangers.total_candidates || S.d.strangers.measured_precision) ? S.d.strangers.measured_precision ?? {} : null;
  if (seen) layers.splice(layers.findIndex((x) => x.layer === 'faces') + 1 || layers.length, 0, {
    key: 'strangers', name: 'Strangers', value: seen.reviewed ? `${Math.round((seen.precision ?? 0) * 100)} percent right of ${seen.reviewed}` : 'Not checked yet', absent: !seen.reviewed,
    sentence: 'Shows up to 20 faces cut0 took for strangers. You say which are.', change: { kind: 'do', label: 'Check', run: () => S.onFaceCheck() },
  });

  const permScope = S.scope === 'all' ? 'all' : 'film';
  const agents = [['Who', permScope === 'all' ? 'The agents of every film' : 'This film\'s agents, and those with no film']];
  const permOpts = { scope: permScope };
  // By what a permission is about: what agents get to see, what they do, and what is looked for in the footage.
  const under = (group, rows) => rows.map((r) => ({ ...r, group }));
  const permissions = [
    ...under(SHARED, [
      settingRow('share.speech', agents, { ...permOpts, sentence: SPEECH_LINE }),
      settingRow('share.private', agents, { ...permOpts, sentence: 'Agents can read private words, names and notes. They leave this Mac.' }),
      framesRow(permScope),
      settingRow('presence.say', [], { ...permOpts, sentence: 'Agents are told who and what is in a version.' }),
    ]),
    ...under('Agent Actions', [
      settingRow('agent.film_parts', agents, { ...permOpts, sentence: 'Agents can change the film\'s parts and versions.' }),
      { ...settingRow('chat.pictures', [], permOpts), sentence: 'A clip a chat shows you plays in the chat, from this Mac. Nothing goes to the AI.' },
      { ...settingRow('chat.yes', [['Covers', SETTING['agent.moments'].label], ['Never', 'What costs money, leaves this Mac or deletes'], ...allowedFacts(permScope)], permOpts), sentence: 'A yes you type in a chat counts as your approval. cut0 reads it in the chat itself.' },
    ]),
    ...under('Analysis', [
      settingRow('vision.faces', [['Where', 'On this Mac alone']], { ...permOpts, sentence: 'Finds the faces in your footage and groups those of one person.' }),
      { ...settingRow('agent.moments', [['Who', permScope === 'all' ? 'The chats connected to each film' : 'The chats connected to this film'], ['Where', 'On this Mac alone']], permOpts), sentence: 'A chat can have this Mac watch clips for the moment in which something changes.' },
      { ...settingRow('agent.songs', [['Pages', 'YouTube, Vimeo, SoundCloud, Bandcamp and five music libraries'], ['Kept', 'Numbers alone, no sound'], ['Still Asks', 'For any other page, and for your own browser']], permOpts), sentence: 'A chat can listen to a page for a song without asking you each time.' },
      stillsRow(permScope),
    ]),
  ];
  const savedProfiles = S.d.profiles?.profiles ?? [];
  const profileRow = savedProfiles.length ? (() => {
    const active = S.d.profiles?.effective ?? null;
    const pinned = S.d.profiles?.cli_profile ?? null;
    const cur = savedProfiles.find((x) => x.name === active) ?? null;
    const facts = cur ? [
      cur.claude_config_dir ? ['Config folder', cur.claude_config_dir] : null,
      cur.agent ? ['Program', cur.agent] : null,
      cur.model ? ['Model', cur.model] : null,
      cur.model_routing ? ['Routing', cur.model_routing === 'tiered' ? 'Fast Planning' : 'Same Model'] : null,
      cur.note ? ['Note', cur.note] : null,
    ].filter(Boolean) : [['Account', 'Default Claude Code sign-in']];
    return [{
      key: 'agent-profile', name: 'Account Profile', value: active ?? 'Default', absent: !active,
      sentence: pinned ? `Started with --profile ${pinned}; restart without --profile to switch here.` : 'Switches the account and model preset for runs without disconnecting chats.',
      facts,
      change: pinned ? null : {
        kind: 'choice',
        options: [[null, 'Default'], ...savedProfiles.map((x) => [x.name, x.name])],
        now: active,
        op: (v) => ({ op: 'agent_profile', name: v }),
        again: ['profiles'],
      },
    }];
  })() : [];
  const runs = [
    settingRow('run.provider'), costRow(),
    ...['run.versions_max', 'run.start_after_s', 'run.critic', 'run.keep_awake'].map((n) => settingRow(n)),
    settingRow('run.model_routing', [['Ask and plan', 'Haiku'], ['Make', 'Sonnet']]),
    ...profileRow,
    settingRow('reasons.before_pick'),
  ];

  // Connections. The Claude Code folders, those followed first.
  const cc = S.d.cc;
  const byName = (a, b) => Number(!!b.on && !b.skipped) - Number(!!a.on && !a.skipped) || Number(!!a.skipped) - Number(!!b.skipped) || String(a.name).localeCompare(String(b.name));
  const ccAll = (cc?.folders ?? []).slice().sort(byName);
  // The folders followed for version files (the work folders read gives each by its real path).
  // One is a Claude Code folder's own when the read names that folder for it, or when its path
  // gives that folder's name; the others stand in their own part.
  const wf = S.d.wf;
  const mine = new Map();
  const loose = [];
  const ccNames = new Set(ccAll.filter((x) => !x.skipped).map((x) => x.name));
  for (const f of (wf?.folders ?? []).filter((x) => typeof x?.folder === 'string' && x.folder)) {
    const name = typeof f.claude_code_folder === 'string' ? f.claude_code_folder : dashed(f.folder);
    if (ccNames.has(name) && !mine.has(name)) mine.set(name, f); else loose.push(f);
  }
  // What the read says is wrong in a folder, in its own words: the first as the row's sentence (a
  // file's with the file's name before it, as the read gives both), and the others among the facts.
  const problemsOf = (f) => (wf?.problems ?? []).filter((x) => x?.folder === f.folder && typeof x.reason === 'string' && x.reason.trim());
  const problemLine = (x) => (!x ? null : !x.warning && typeof x.file === 'string' && x.file ? `${x.file}: ${x.reason.trim()}` : x.reason.trim().charAt(0).toUpperCase() + x.reason.trim().slice(1));
  // A folder that is followed and is itself what is wrong says so in its row's value, and in a word in
  // the left list.
  const FOLDER_WRONG = { gone: ['Gone', 'Gone'], truncated: ['Partly read', 'Partly'] };
  const wrongOf = (f) => (f?.on ? problemsOf(f).map((x) => (x.file == null ? FOLDER_WRONG[x.kind] : null)).find(Boolean) ?? null : null);
  const versionFacts = (f) => {
    const n = Number(f.versions) || 0;
    const also = problemsOf(f).slice(1);
    const told = also.slice(0, also.length > 2 ? 1 : 2);
    return [f.on || n ? ['Versions', n ? String(n) : 'None yet', !n] : null, ...told.map((x) => ['Also', problemLine(x)]), also.length > told.length ? ['Also', `${also.length - told.length} more`] : null];
  };
  const folderOp = (folder) => (v) => ({ op: 'work_folder', project: S.project, ...folder, on: v });
  const switchesOf = (x, f) => {
    // Its switches: its chats; what is typed in them, only while they are read; its version files,
    // by its path where the work folders read gives one, by its name where the Claude Code read
    // says cut0 has its path, and not at all where neither does.
    const switches = [{ name: CHATS, now: !!x.on, op: (v) => (v ? { op: 'connector', folder: x.name, on: true, project: S.project } : { op: 'connector', folder: x.name, on: false }), again: ['cc'] }];
    if (x.on) switches.push({ name: TYPED, now: !!x.heard, sentence: TYPED_LINE, op: (v) => ({ op: 'connector', source: 'claude-code', folder: x.name, heard: v }), again: ['cc'] });
    if (f) switches.push({ name: VERSIONS, now: !!f.on, sentence: VERSIONS_LINE, op: folderOp({ folder: f.folder }), again: ['wf'] });
    else if (wf && x.has_path === true) switches.push({ name: VERSIONS, now: false, sentence: VERSIONS_LINE, op: folderOp({ claude_code_folder: x.name }), again: ['wf'] });
    else if (wf) switches.push({ name: VERSIONS, sentence: x.on ? NO_PATH_ON_LINE : NO_PATH_LINE });
    return switches;
  };
  const ccRow = (x) => {
    const f = mine.get(x.name) ?? null;
    const switches = switchesOf(x, f);
    return {
      key: `cc:${x.name}`, name: folderName(x.name), value: wrongOf(f)?.[0] ?? (x.skipped ? 'Never Read' : x.on ? 'Followed' : f?.on ? 'Versions Only' : 'Not Followed'), fault: !!wrongOf(f), word: wrongOf(f)?.[1], absent: !!x.skipped && !wrongOf(f),
      // Why a folder is never read: the read's own sentence. Else what is wrong in it for its version files.
      sentence: typeof x.skipped === 'string' && x.skipped.trim() ? x.skipped.trim() : f ? problemLine(problemsOf(f)[0]) : null,
      facts: [x.sessions != null ? ['Sessions', String(x.sessions)] : null, x.on && x.since ? ['Since', dayOf(x.since)] : null, x.on && x.project && x.project !== S.project ? ['Film', 'Followed for another film'] : null,
        x.on && x.heard && dayOf(x.heard_since) ? ['Typed words', `Kept since ${dayOf(x.heard_since)}`] : null, ...(f ? versionFacts(f) : [])],
      change: x.skipped ? null : { kind: 'switches', switches },
    };
  };
  // The folders followed for version files that are no Claude Code folder's own, those on first;
  // then the row that adds one by its path, typed.
  const wfRow = (f) => ({
    key: `wf:${f.folder}`, name: lastPart(f.folder), value: wrongOf(f)?.[0] ?? (f.on ? 'On' : 'Off'), fault: !!wrongOf(f), word: wrongOf(f)?.[1], sentence: problemLine(problemsOf(f)[0]),
    facts: [['Path', f.folder], f.on && f.since ? ['Since', dayOf(f.since)] : null, ...versionFacts(f)],
    change: { kind: 'choice', options: ON_OFF, now: !!f.on, op: folderOp({ folder: f.folder }), again: ['wf'] },
  });
  const addFolder = addRow('wf-add', 'Add Folder', (t) => folderOp({ folder: t })(true), ['wf'], aFolder('versions'));
  const byPath = (a, b) => Number(!a.on) - Number(!b.on) || String(a.folder).localeCompare(String(b.folder));
  // What he sets for a chat is said of the chat: its folder's switches stand in its row, in the words for one.
  const lanes = S.d.lanes?.lanes;
  const now = Date.now();
  const folderAt = (c) => (deafChat(c) ? null : (c.folders ?? []).map((folder) => {
    const f = (wf?.folders ?? []).find((y) => y.folder === folder) ?? null;
    return { f, x: ccAll.find((y) => y.name === (f?.claude_code_folder ?? dashed(folder)) && !y.skipped) ?? null };
  }).find((y) => y.x || y.f) ?? null);
  const OF_A_CHAT = { [CHATS]: READS_CHAT, [TYPED]: TYPED_CHAT, [VERSIONS]: VERSIONS_CHAT };
  const folderOf = (c) => {
    const at = folderAt(c);
    if (!at) return [];
    const list = at.x ? switchesOf(at.x, at.f) : [{ name: VERSIONS, now: !!at.f.on, sentence: VERSIONS_LINE, op: folderOp({ folder: at.f.folder }), again: ['wf'] }];
    return list.filter((sw) => sw.op).map((sw) => ({ ...sw, name: OF_A_CHAT[sw.name], word: SWITCH(sw.now) })).sort((a, b) => (b.name === VERSIONS_CHAT) - (a.name === VERSIONS_CHAT));
  };
  const chats = chatsPart(S, { when: (t) => whenOf(t, now), none: noneOf('chats', ''), connect: () => S.connect(), folderOf, of: (lane) => { const l = (lanes ?? []).find((x) => x.lane === lane); return l ? { model: modelOf(l.model), work: l.work?.scene_name } : {}; } });
  const chatSpeech = S.d.state
    ? settingRow('share.speech', [['Film', projectOf()?.title ?? S.title ?? 'This Film']], { scope: 'film', key: 'chats:share.speech', sentence: SPEECH_LINE })
    : null;
  if (chatSpeech) chats.rows = [{ ...chatSpeech, group: SHARED }, ...chats.rows.map((r) => ({ ...r, group: 'Connected Chats' }))];
  // The folders of no chat of the film stand with the footage.
  const taken = [...(S.d.chats?.chats ?? []), ...(S.d.chats?.everywhere ?? [])].map(folderAt).filter(Boolean);
  const ccRows = wrongFirst(ccAll.filter((x) => !taken.some((t) => t.x === x)).map(ccRow));
  const wfRows = wrongFirst(loose.filter((f) => !taken.some((t) => t.f === f)).sort(byPath).map(wfRow));
  // Any setting the daemon holds that this screen does not name: its key in plain words and its
  // value, so nothing it can switch is hidden. A true or false is changed here; any other value is
  // shown only, since no read gives its choices.
  const others = Object.keys(p?.settings ?? {}).filter((n) => !SETTING[n]).sort().map((n) => {
    const v = p.settings[n];
    return {
      key: `other:${n}`, name: wordsOf(n),
      value: typeof v === 'boolean' ? SWITCH(v) : typeof v === 'string' || typeof v === 'number' ? String(v) : JSON.stringify(v),
      change: typeof v === 'boolean' ? { kind: 'choice', options: ON_OFF, now: v, op: settingOp(n), again: ['state'] } : null,
    };
  });
  const alone = (key, title, rows) => ({ key, title, parts: [{ key, rows }] });
  return [
    alone('film', 'General', film),
    alone('permissions', 'Permissions', permissions),
    alone('runs', 'Runs', runs),
    { key: 'footage', title: 'Folders', parts: [
      { key: 'folders', name: 'Footage Folders', read: 'folders', rows: folders, word: wordOf(folders), last: S.d.folders ? addFootage : null, none: noneOf('folders', '') },
      { key: 'versions', name: 'Version Folders', read: 'wf', rows: wfRows, word: wordOf(wfRows), last: wf ? addFolder : null, none: noneOf('wf', '') },
      { key: 'claude-code', name: 'Claude Code Folders', read: 'cc', rows: ccRows, word: wordOf(ccRows), none: noneOf('cc', cc?.found === false ? 'No Claude Code folders on this Mac' : 'No Claude Code folders yet') },
    ] },
    { key: 'analysed', title: 'Analysed', parts: [{ key: 'analysed', read: 'analyzers', rows: layers, word: wordOf(layers), none: noneOf('analyzers', 'Nothing analysed yet') }] },
    { key: 'chats', title: 'Chats', parts: [{ key: 'chats', read: 'chats', ...chats }] },
    { key: 'this-mac', title: 'This Mac', parts: [{ key: 'this-mac', read: 'mac', rows: macRows() }] },
    ...(S.d.state?.identity_ready === true && (
      S.start === 'identity'
      || (S.d.identities?.identities?.length ?? 0) > 0
      || !!S.d.levels?.identity
      || (S.d.levels?.open_setups?.length ?? 0) > 0
      || (S.d.levels?.references?.work?.length ?? 0) > 0
    ) ? [identityGroup(S, { plural })] : []),
    ...(others.length ? [alone('other', 'Other', others)] : []),
  ];
}
// The group a part is in, by the part's key.
const groupOf = (key) => S.groups.find((g) => g.parts.some((x) => x.key === key)) ?? null;

// Where Settings was asked to open (`start`): at that group once it is drawn and, when there is nothing
// in it yet to add to, on its row that adds one, by the reads that say so. Until they are in Return does
// nothing, so that the first one does what the chosen row says; it is dropped once the owner moves.
const STARTS = {
  footage: { reads: ['state', 'folders'], row: () => (S.d.folders?.folders?.length === 0 && !Object.values(projectOf()?.assets ?? {}).some(Boolean) ? 'folder-add' : null) },
  // Back from the check of the strangers, on its row.
  analysed: { reads: ['analyzers', 'strangers'], row: () => 'strangers' },
  // On his newest chat, once they are in; with none yet, on Connect Chat.
  chats: { reads: ['state', 'chats'], row: (groups) => { const rows = groups.find((g) => g.key === 'chats')?.parts[0].rows ?? []; return rows.find((r) => r.key.startsWith('chat:'))?.key ?? 'chat-add'; } },
  // From the top line, when this Mac is almost full.
  storage: { group: 'this-mac', reads: ['mac', 'space'], row: () => 'space' },
};
function startAt(groups) {
  if (S.start === null) return;
  const one = String(S.start).startsWith('chat:') ? S.start : null;
  const at = one ? { reads: ['chats'], row: () => one } : Object.hasOwn(STARTS, S.start) ? STARTS[S.start] : { reads: ['state'], row: () => null };
  S.open = groups.find((g) => g.key === (one ? 'chats' : at.group ?? S.start))?.parts[0].key ?? S.open;
  if (at.reads.some(waiting)) return;
  const key = at.row(groups);
  if (key) S.at[S.open] = { key, i: 0 };
  S.start = null;
}

// ---------- the page ----------

// What is chosen, before the page is drawn: the open part and, in it, the row in hand.
function ready() {
  S.page.title = projectOf()?.title ?? S.title;
  S.groups = asPressed(groupsOf());
  if (S.start !== null) { startAt(S.groups); S.page.open = groupOf(S.open)?.key ?? S.page.open; }
  const parts = S.groups.flatMap((g) => g.parts);
  const part = parts.find((x) => x.key === S.open) ?? parts[0];
  if (part.key !== S.open) S.page.open = groupOf(part.key).key;
  S.open = part.key;
  if (part.key !== S.part) S.from = 0;
  S.part = part.key;
  const rows = part.last ? [...part.rows, part.last] : part.rows;
  S.rows = rows;
  S.last = part.last ?? null;
  // The chosen row is kept by its key, so it stays chosen when a change moves it.
  const kept = S.at[part.key];
  const i = rows.findIndex((r) => r.key === kept?.key);
  const cur = rows[i >= 0 ? i : clamp(kept?.i ?? 0, 0, rows.length - 1)] ?? null;
  S.at[part.key] = cur ? { key: cur.key, i: rows.indexOf(cur) } : null;
  S.cur = cur;
  if (S.editing && S.editing.key !== cur?.key) stopEditing();
}
function draw(lay) {
  S.lay = lay;
  if (S.leaving) {
    fill(S.parts.rows, [h('p', { class: 'st-none', role: 'status', text: `Opening ${S.leaving}` })], 'leaving');
    for (const k of ['ask', 'done']) S.parts[k].hidden = true;
    return drawDetail(lay, null);
  }
  drawRows(lay, S.groups.flatMap((g) => g.parts).find((x) => x.key === S.open), S.cur);
  drawDetail(lay, S.cur);
}

// The groups as the left list takes them (groups.js): each a heading, its parts set in under it, each with
// the number of things it names, counted once its read is in. A heading has no number: what is under it
// is of several kinds, and how many settings there are tells nobody anything. A group of one part is its
// heading alone.
// What is wrong is said by the part, in its own word; its heading says only that there is a fault.
// A part with no rows and nothing to add is pale, and the keys pass over it.
const countOf = (x) => (x.read && !S.d[x.read] ? null : x.rows.length);
function sections() {
  // In front they are as this drawing took them (ready), so that the row in hand is one of theirs.
  if (S.page.front !== S.room || !S.groups.length) S.groups = asPressed(groupsOf());
  return S.groups.map((g) => {
    const counts = g.parts.map(countOf);
    const strip = { key: g.key, heading: g.title, fault: g.parts.some((x) => x.word) ? 'Fault' : null };
    const nothing = g.parts.map((x, i) => counts[i] === 0 && !x.last);
    if (g.parts.length === 1) return { ...strip, alone: true, skip: nothing[0] };
    return { ...strip, rows: g.parts.map((x, i) => ({ key: x.key, text: x.name, count: counts[i], fault: x.word, pale: nothing[i], skip: nothing[i] })) };
  });
}

// Narrower than this "This browser" and the whole of its value have no room side by side (219 and the 8 between).
const SHORT_PX = 240;
// Whether a change stands in the row itself, where its value stood: what is typed.
const brief = (c) => ['text', 'number'].includes(c?.kind);
// A choice of this screen alone, all of it in the row: pressed there, and in force at once.
const LOOKS = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];
const onSpot = (r) => !!r.change?.pick && r.change.kind === 'choice';
const turns = (r) => r.change?.options === ON_OFF && typeof r.change.now === 'boolean';
const inRow = (r) => !!r && S.editing?.key === r.key && ['text', 'number'].includes(S.editing.kind) && !S.editing.number && brief(r.change) && !(S.page.small && S.page.phase === 'one');
const factsOf = (r) => (r.facts ?? []).filter((x) => x && x[0] && x[1]).slice(0, r.most ?? FACTS);
// What there is to say of a row beside its value.
const saysMore = (r) => factsOf(r).length > 0 || !![r.sentence ?? []].flat().length || !!r.copy || !!r.ownChoice || !!r.allImpact || (r.change?.switches?.length ?? 0) > 0;

// Keep keyboard focus on the exact switch or scope button across redraws.
function keepFocus(box, run) {
  const act = document.activeElement;
  const sel = act && box.contains(act)
    ? ['data-turn', 'data-sub-turn', 'data-scope', 'data-inherit', 'data-undo', 'data-edit-num', 'data-sub-opt', 'data-start']
      .map((a) => (act.hasAttribute(a) ? `[${a}=${JSON.stringify(act.getAttribute(a))}]` : null))
      .find(Boolean)
    : null;
  run();
  if (sel) box.querySelector(sel)?.focus({ preventScroll: true });
}

function editBarEl() {
  return h('div', { class: 'st-edit-bar' },
    S.field,
    h('button', { type: 'button', class: 'st-save', 'data-save': 'true', text: 'Save', onmousedown: (ev) => ev.preventDefault(), onclick: () => save() }));
}

function savedBarEl(r, compact = false) {
  const saved = r && S.saved.get(r.key);
  if (!saved) return null;
  return h('div', { class: `st-saved${compact ? ' compact' : ''}`, 'data-saved': r.key, role: 'status', 'aria-live': 'polite' },
    h('span', { class: 'st-saved-text', text: saved.line }),
    saved.undo ? h('button', { type: 'button', class: 'st-inline-btn', 'data-undo': r.key, text: 'Undo', onclick: () => undoSaved(r) }) : null);
}

function setScope(next) {
  if (S.scope === next) return;
  S.scope = next;
  stopEditing();
  S.page.draw();
}

// The open part's rows. One of more than WHOLE shows WINDOW of them, the ones round the chosen row,
// with the count of those before and after as pale lines; the row that adds one stands after them, and
// choosing it moves nothing.
function drawRows(lay, part, cur) {
  const box = S.parts.rows;
  const changing = (r) => h('div', { class: `st-row chosen chosen-band${r === part.last ? ' adds' : ''}`, 'data-row': r.key },
    h('span', { class: 'st-name', text: r.name }),
    S.editing.kind === 'choice' ? choicesEl(r) : editBarEl());
  // What stands before a switch: how far the last press of it is, else, where it is of one film or of all, which.
  const besideEl = (r) => { const [text, state] = stateOf(r); return text ? h('span', { class: `st-own${state ? ` ${state}` : ''}`, 'data-state': r.key, role: state ? 'status' : null, text }) : null; };
  const switchRowEl = (r) => h('div', {
    class: `st-row hover-band${r === cur ? ' chosen chosen-band' : ''}${onItsWay(r) ? ' busy' : ''}`,
    'data-row': r.key,
    onclick: () => press(r),
  },
  h('button', { type: 'button', class: 'st-row-hit', onclick: (ev) => { ev.stopPropagation(); press(r); } }, h('span', { class: 'st-name', text: r.name })),
  besideEl(r),
  h('span', { class: `st-value${r.absent ? ' absent' : ''}${r.fault ? ' fault' : ''}${['On', 'Off'].includes(r.value) ? ' told' : ''}`, text: lay.grid.w < SHORT_PX ? r.short || r.value : r.value }),
  h('button', {
    type: 'button', class: 'st-switch', role: 'switch',
    'aria-checked': String(!r.unknown && r.change.now), 'aria-label': r.change.settingName ? `${r.name}, ${whereOf(r.change.scope)}` : r.name,
    'data-turn': r.key, 'aria-busy': onItsWay(r) ? 'true' : null, disabled: !!r.unknown,
    onclick: (ev) => { ev.stopPropagation(); flip(r); },
  }, h('span', { class: `switch-sign${r.unknown ? ' unread' : r.change.now ? ' on' : ''}` })));
  const plainRowEl = (r) => h('button', {
    class: `st-row hover-band${r === cur ? ' chosen chosen-band' : ''}${onItsWay(r) ? ' busy' : ''}${r.valueGives ? ' value-gives' : ''}${r === part.last ? ' adds' : ''}`,
    type: 'button', 'data-row': r.key, onclick: () => press(r),
  },
  h('span', { class: 'st-name', text: r.name }),
  h('span', { class: `st-value${r.absent ? ' absent' : ''}${r.fault ? ' fault' : ''}`, text: lay.grid.w < SHORT_PX ? r.short || r.value : r.value }));
  const spotRowEl = (r) => h('div', { class: `st-row hover-band${r === cur ? ' chosen chosen-band' : ''}`, 'data-row': r.key, onclick: () => choose(r.key) },
    h('button', { type: 'button', class: 'st-row-hit', onclick: (ev) => { ev.stopPropagation(); choose(r.key); } }, h('span', { class: 'st-name', text: r.name })),
    h('div', { class: 'st-seg', role: 'group', 'aria-label': r.name }, ...r.change.options.map(([v, word]) => h('button', {
      type: 'button', class: `st-seg-btn${v === r.change.now ? ' on' : ''}`, 'data-sub-opt': `${r.key}:${v}`, 'aria-pressed': String(v === r.change.now), text: word,
      onclick: (ev) => { ev.stopPropagation(); r.change.pick(v); choose(r.key); S.page.draw(); },
    }))));
  const rowEl = (r) => (onSpot(r) ? spotRowEl(r) : inRow(r) ? changing(r) : turns(r) ? switchRowEl(r) : plainRowEl(r));
  const rest = (n, word, to) => h('button', { class: 'st-rest', type: 'button', 'data-rest': word, text: `${n} ${word}`, onclick: () => choose(to.key) });
  const filmLabel = projectOf()?.title ?? S.title ?? 'This Film';
  // As long for the one as for the other, so that no row moves from one to the other.
  const scopeNote = S.scope === 'all' ? 'Applies to every film without its own choice.' : 'A choice made here replaces All Films for this film.';
  const scopeBar = part.key === 'permissions'
    ? h('div', { class: 'st-scope-wrap' },
      h('div', { class: 'st-scope', role: 'group', 'aria-label': 'Permissions scope' },
        h('button', { type: 'button', class: `st-scope-btn${S.scope === 'film' ? ' on' : ''}`, 'data-scope': 'film', 'aria-pressed': String(S.scope === 'film'), onclick: () => setScope('film') }, filmLabel),
        h('button', { type: 'button', class: `st-scope-btn${S.scope === 'all' ? ' on' : ''}`, 'data-scope': 'all', 'aria-pressed': String(S.scope === 'all'), onclick: () => setScope('all') }, 'All Films')),
      h('p', { class: 'st-scope-note', 'data-scope-note': S.scope, text: scopeNote }))
    : null;
  const n = part.rows.length;
  const c = part.rows.indexOf(cur);
  // What agents may do stands there whole: no permission is behind a "more".
  const whole = part.key === 'permissions' ? n : WHOLE;
  if (n <= whole) S.from = 0;
  else if (c >= 0) S.from = clamp(S.from, c - WINDOW + 1, c);
  const from = n <= whole ? 0 : clamp(S.from, 0, Math.max(0, n - WINDOW));
  const to = n > whole ? from + WINDOW : n;
  keepFocus(box, () => {
    fill(box, [
      scopeBar,
      from > 0 ? rest(from, 'before', part.rows[from - 1]) : null,
      ...part.rows.slice(from, to).flatMap((r, i, all) => [r.group && r.group !== all[i - 1]?.group ? h('p', { class: 'st-group', text: r.group }) : null, rowEl(r)]),
      to < n ? rest(n - to, 'more', part.rows[to]) : null,
      !n && part.none ? h('p', { class: 'st-none', text: part.none }) : null,
      part.last ? rowEl(part.last) : null,
    ], `${part.key}:${S.scope}`);
  });
  // A row reaches 8 past its words on each side for its band; the words keep their place.
  box.style.setProperty('--w', `${lay.grid.w + 16}px`);
  Object.assign(box.style, { left: `${lay.grid.x - 8}px`, top: `${lay.grid.y}px`, width: `${lay.wide}px`, maxHeight: `${lay.grid.h}px` });
  fadeHead(box);
  drawOver(lay, cur);
}
// The question before a switch turns, right under its row or, with no room there, over it; and on a phone what was saved,
// at the foot.
function drawOver(lay, cur) {
  const { rows, ask, done } = S.parts;
  const row = S.editing?.kind === 'all' ? rows.querySelector('.st-row.chosen') : null;
  ask.hidden = !row;
  if (row) {
    const was = ask.dataset.of;
    ask.dataset.of = cur.key;
    fill(ask, [
      h('p', { class: 'st-ask-title', id: 'st-ask-title', text: `Turn on "${cur.name}" for All Films?` }),
      h('p', { class: 'st-ask-line', text: `${LEAVES[cur.change.settingName]} ${filmsOpenedLine(cur.change.settingName)}` }),
      h('div', { class: 'st-ask-acts' },
        h('button', { type: 'button', class: 'st-inline-btn', 'data-ask': 'no', text: 'Cancel', onclick: () => { stopEditing(); S.page.draw(); } }),
        h('button', { type: 'button', class: 'st-save', 'data-ask': 'yes', text: 'Turn On', onclick: () => { stopEditing(); turn(cur, cur.change, true); } })),
    ], cur.key);
    ask.setAttribute('aria-labelledby', 'st-ask-title');
    const at = row.getBoundingClientRect();
    const h0 = ask.offsetHeight;
    Object.assign(ask.style, { left: `${at.left}px`, width: `${at.width}px`, top: `${at.bottom + 4 + h0 > innerHeight - (lay.small ? 56 : 8) ? Math.max(8, at.top - 4 - h0) : at.bottom + 4}px` });
    if (was !== cur.key) ask.querySelector('[data-ask=no]').focus({ preventScroll: true });
  } else { delete ask.dataset.of; ask.replaceChildren(); }
  const saved = S.page.small && S.page.phase === 'middle' ? savedBarEl(cur, true) : null;
  done.hidden = !saved;
  if (saved) fill(done, [saved], cur.key); else done.replaceChildren();
}

// What the number keys pick on a row being changed, in order: each choice of its one setting, where it
// has one, then On and Off of each of its switches that can be switched here, then each of its numbers.
const picksOf = (c) => [
  ...(c.kind === 'switches' ? [] : c.options).map(([v, word]) => ({ v, word, now: c.now, from: c })),
  ...(c.switches ?? []).filter((sw) => sw.op).flatMap((sw) => (sw.options ?? ON_OFF).map(([v, word]) => ({ v, word, now: sw.now, from: sw, of: sw.name }))),
  ...(c.numbers ?? []).map((number) => ({ number, word: number.word })),
];
// A choice as it is drawn: its number on a key cap and its word, the one it is on in ink.
const choiceEl = (n, word, on) => h('button', { class: `st-choice${on ? ' on' : ''}`, type: 'button', 'data-pick': String(n), onclick: () => pick(n) },
  h('span', { class: 'frame-key', text: String(n) }), h('span', { class: 'frame-label', text: word }));
const choicesEl = (r) => h('div', { class: 'st-choices' }, ...r.change.options.map(([v, word], i) => choiceEl(i + 1, word, v === r.change.now)));

function openNumberEditor(r, num) {
  if (onItsWay(r)) return;
  choose(r.key);
  S.said.delete(r.key);
  S.editing = { key: r.key, kind: 'number', number: num.name };
  openField(S.typed.get(`${r.key} ${num.name}`) ?? num.text, { number: true, max: num.max, label: num.name });
}

function flipSub(r, sw, nextVal = !sw.now) {
  if (!sw.op && !sw.pick) return;
  choose(r.key);
  stopEditing();
  if (sw.pick) { sw.pick(nextVal); S.page.draw(); return; }
  turn(r, sw, nextVal);
}

// Inline controls inside the detail <dl>: boolean switches are always live real <button role="switch">,
// multi-option switches are visible pill toggles, and numeric limits have an inline Change button + Save bar.
function subControlEl(r, sw) {
  if (!sw.op && !sw.pick) return null;
  const opts = sw.options ?? ON_OFF;
  if (opts === ON_OFF && typeof sw.now === 'boolean') {
    return h('button', {
      type: 'button', class: 'st-switch', role: 'switch',
      'aria-checked': String(sw.now), 'aria-label': sw.name,
      'data-sub-turn': sw.name, 'aria-busy': S.going.has(idOf(r, sw)) ? 'true' : null,
      onclick: () => flipSub(r, sw, !sw.now),
    }, h('span', { class: `switch-sign${sw.now ? ' on' : ''}` }));
  }
  if (opts.length === 1) {
    const [val, word] = opts[0];
    return h('button', {
      type: 'button', class: 'st-inline-btn',
      'data-sub-opt': `${sw.name}:${word}`, 'aria-busy': S.going.has(idOf(r, sw)) ? 'true' : null,
      text: word, onclick: () => flipSub(r, sw, val),
    });
  }
  return h('div', { class: 'st-seg', role: 'group', 'aria-label': sw.name },
    ...opts.map(([val, word]) => h('button', {
      type: 'button', class: `st-seg-btn${val === sw.now ? ' on' : ''}`,
      'aria-pressed': String(val === sw.now),
      'data-sub-opt': `${sw.name}:${word}`, 'aria-busy': S.going.has(idOf(r, sw)) ? 'true' : null,
      text: word, onclick: () => { if (val !== sw.now) flipSub(r, sw, val); },
    })));
}

function ownAt(r, e, label, displayValue) {
  if (e?.number) return e.number === label ? h('dd', {}, editBarEl()) : null;
  const sw = (r.change?.switches ?? []).find((s) => s.name === label);
  if (sw) {
    return h('dd', {},
      subControlEl(r, sw),
      sw.sentence ? h('p', { class: 'st-d-sentence', text: sw.sentence }) : null);
  }
  const num = (r.change?.numbers ?? []).find((x) => x.name === label);
  if (num) {
    return h('dd', {},
      h('span', { class: 'st-num-row' },
        h('span', { text: displayValue }),
        h('button', { type: 'button', class: 'st-inline-btn', 'data-edit-num': num.name, text: 'Change', onclick: () => openNumberEditor(r, num) })));
  }
  return null;
}

// What removes a folder says from what, so that nobody takes it for the files.
const TAKE_OUT = 'Take Out of Film';
const doButton = (text, run, more = {}) => h('button', { type: 'button', class: 'only-action st-do', text, onclick: run, ...more });
// What the chosen row and its commands are about: the row, and what of it he is changing.
const inHandOf = (r) => `${r?.key} ${S.scope} ${S.editing?.kind} ${S.editing?.number}`;
// What the chosen row does not say itself, under its name: a value cut there, or alone on a phone; its choices
// while it is changed; what was said about the last change; a sentence only when a read gives one; its facts.
function drawDetail(lay, r) {
  const box = S.parts.detail;
  const kids = [];
  const e = r && S.editing?.key === r.key ? S.editing : null;
  if (r) {
    const alone = S.page.small && S.page.phase === 'one';
    const cut = (what) => { const x = S.parts.rows.querySelector(`.st-row.chosen .st-${what}`); return alone || (!!x && (x.scrollWidth > x.clientWidth + 1 || x.textContent !== r[what])); };
    if (e?.kind === 'choice' && !inRow(r)) kids.push(choicesEl(r));
    else if (e?.kind === 'folder') {
      kids.push(h('p', { class: 'st-d-value', text: e.name }));
      if (e.line) kids.push(h('p', { class: `st-d-said${e.fault ? ' refused' : ''}`, text: e.line }));
    } else if (e?.kind === 'out') {
      kids.push(h('p', { class: 'st-d-sentence', 'data-ask': 'out', text: e.question }),
        h('div', { class: 'st-acts' }, doButton(TAKE_OUT, save, { 'data-out': 'yes' }), doButton('Back', () => S.page.back(), { 'data-out': 'no' })));
    } else if (S.field && !e?.number && !inRow(r)) kids.push(editBarEl());
    else if ((!e || e.number) && r.value && cut('value')) kids.push(h('p', { class: `st-d-value${r.absent ? ' absent' : ''}${r.fault ? ' fault' : ''}${onItsWay(r) ? ' busy' : ''}`, text: r.value }));
    const saved = !e ? S.saved.get(r.key) : null;
    // Under switches that are pressed here, not over them.
    const under = (r.change?.switches?.length ?? 0) > 0;
    if (saved && !under) kids.push(savedBarEl(r));
    if (r.ownChoice && !e) {
      kids.push(h('div', { class: 'st-own-bar', 'data-own': r.ownChoice.name },
        h('span', { class: 'st-own-text', text: `Set for ${r.ownChoice.film}.` }),
        h('button', { type: 'button', class: 'st-inline-btn', 'data-inherit': r.ownChoice.name, text: 'Use All Films', onclick: () => inheritSetting(r) })));
    }
    const impact = saved?.note ?? r.allImpact ?? null;
    if (impact && !e) kids.push(h('p', { class: 'st-d-sentence', 'data-opens-count': r.key, text: impact }));
    const said = S.said.get(r.key);
    const saidEl = said && !e ? h('p', { class: `st-d-said${said.refused ? ' refused' : ''}`, 'data-said': r.key, text: said.line }) : null;
    if (saidEl && !under) kids.push(saidEl);
    for (const text of [r.sentence ?? []].flat()) kids.push(h('p', { class: 'st-d-sentence', text }));
    if (r.copy) kids.push(h('p', { class: 'st-d-sentence st-copy' }, ...wordsWhole(r.copy)));
    // A row with multiple switches (Claude Code folders): every on/off switch stands live on its own row.
    const switches = r.change?.kind !== 'switches' ? [] : r.change.switches.flatMap((sw) => [
      h('dt', { text: sw.name }),
      h('dd', {},
        subControlEl(r, sw),
        sw.sentence ? h('p', { class: 'st-d-sentence', text: sw.sentence }) : null),
    ]);
    const facts = factsOf(r);
    const hasLiveSwitches = switches.length > 0 || (!turns(r) && (r.change?.switches?.length ?? 0) > 0);
    if (switches.length || facts.length) {
      kids.push(h('dl', { class: `st-facts${hasLiveSwitches ? ' st-switches' : ''}` },
        ...switches,
        ...facts.flatMap(([k, v, absent, apart]) => {
          const pair = [h('dt', { text: k }), ownAt(r, e, k, v) ?? h('dd', { class: absent ? 'absent' : null, text: v })];
          if (apart) for (const el of pair) el.classList.add('apart');
          return pair;
        })));
    }
    if (under) kids.push(saved && savedBarEl(r), saidEl);
    // Visible action button for acts, value editors, and multi-option choices (never hidden behind Enter).
    const showAction = !e && r.change && (
      ['do', 'act'].includes(r.change.kind)
      || ['text', 'number'].includes(r.change.kind)
      || (r.change.kind === 'choice' && !turns(r) && !onSpot(r) && (r.change.options?.length ?? 0) > 0)
    );
    // A folder of footage has its way out of the film beside it.
    const does = [showAction ? doButton(r.change.label ?? 'Change', () => change()) : null, !e && r.out ? doButton(TAKE_OUT, askOut, { 'data-out': 'ask' }) : null].filter(Boolean);
    if (does.length) kids.push(does.length > 1 ? h('div', { class: 'st-acts' }, ...does) : does[0]);
    for (const text of r.notes ?? []) kids.push(h('p', { class: 'st-d-sentence', 'data-note': r.key, text }));
    // It keeps the keyboard while it waits, so it is not `disabled`.
    const waits = !!r.starts?.waits || onItsWay(r);
    if (r.starts && !e) kids.push(h('button', { type: 'button', class: 'only-action st-do', 'data-start': r.key, 'aria-disabled': waits ? 'true' : null, text: r.starts.label, onclick: () => { if (!waits) r.starts.run(); } }));
    if (kids.some(Boolean) || cut('name')) kids.unshift(h('p', { class: 'st-d-name', text: r.name }));
  }
  keepFocus(box, () => fill(box, kids, inHandOf(r)));
  box.dataset.row = r?.key ?? '';
  Object.assign(box.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${lay.right.r - lay.right.x}px`, maxHeight: `${lay.bottom - lay.top}px` });
  if (e && S.field && document.activeElement !== S.field) S.field.focus();
}

// ---------- commands and keys ----------

function commandsOf(r) {
  const e = S.editing;
  if (e?.kind === 'choice' || e?.kind === 'switches') {
    // On a phone the choices are pressed themselves, and the arrow at the head goes back.
    if (S.page.small && e.kind === 'choice') return [];
    const n = picksOf(r.change).length;
    return [{ id: 'pick', keys: n <= 4 ? Array.from({ length: n }, (_, i) => String(i + 1)) : [`1 to ${n}`], label: 'Pick' }, { id: 'cancel', keys: ['Esc'], label: 'Back' }];
  }
  if (e?.kind === 'folder') return e.busy ? [] : [{ id: 'save', keys: ['Return'], label: 'Choose Another' }, { id: 'cancel', keys: ['Esc'], label: 'Back' }];
  if (e?.kind === 'all') return [{ id: 'cancel', keys: ['Esc'], label: 'Back' }];
  // On a phone the buttons beside its facts are the ones.
  if (e?.kind === 'out') return S.page.small ? [] : [{ id: 'save', keys: ['Return'], label: 'Take Out' }, { id: 'cancel', keys: ['Esc'], label: 'Back' }];
  if (e) return [{ id: 'save', keys: ['Return'], label: e.label ?? 'Save' }, { id: 'cancel', keys: ['Esc'], label: 'Back' }];
  const cmds = [{ id: 'groups', keys: ['↑', '↓'], label: 'Groups' }];
  if (S.rows.length) cmds.push({ id: 'rows', keys: ['←', '→'], label: 'Settings' });
  if (r && !r.unknown && (turns(r) || !onItsWay(r))) {
    if (r.layer) cmds.push({ id: 'analyse', keys: ['R'], label: 'Analyse Again' });
    else if (turns(r)) cmds.push({ id: 'switch', keys: ['Space'], label: 'Switch' });
    else if (r.change && r.change.kind !== 'switches' && !(r.change.kind === 'choice' && !r.change.options?.length)) cmds.push({ id: 'change', keys: ['Return'], label: r.change.label ?? 'Change' });
    if (r.out && !S.page.small) cmds.push({ id: 'out', keys: ['Z'], label: 'Take Out' });
    // Four at most: the row that adds one is in sight, and A still goes to it.
    if (S.last && r !== S.last && cmds.length < 4) cmds.push({ id: 'add', keys: ['A'], label: S.last.name });
  }
  return cmds;
}
function command(id) {
  if (id === 'cancel') return S.page.back();
  if (id === 'save') return save();
  if (id === 'switch') return S.cur && turns(S.cur) && flip(S.cur);
  if (id === 'change') return change();
  if (id === 'add') return add();
  if (id === 'out') return askOut();
  if (id === 'analyse') return analyse();
  if (id === 'rows') return stepRow(1);
}

// Out of what he is changing, unless it is on its way.
function back() {
  if (!S.editing) return false;
  if (!S.editing.busy) {
    // On a phone the choices were there from the first press on their row: back is back to the rows.
    if (S.page.small && S.editing.kind === 'choice' && !S.editing.number) S.page.phase = 'middle';
    stopEditing();
    leaveAlone();
  }
  return true;
}
function onKey(ev) {
  const k = ev.key;
  // A Return held down does nothing more, so one held from what opened Settings starts nothing here.
  if (k === 'Enter' && ev.repeat) return true;
  if (ev.target instanceof HTMLInputElement && ev.target.classList.contains('st-field')) {
    if (k === 'Enter') { ev.preventDefault(); save(); } else if (k === 'Escape') { ev.preventDefault(); S.page.back(); }
    return true;
  }
  // Let real switches and buttons handle Space and Enter natively when focused via Tab.
  if ((k === ' ' || k === 'Enter') && ev.target instanceof HTMLButtonElement
    && ev.target.matches('.st-switch, .st-scope-btn, .st-save, .st-inline-btn, .st-seg-btn, .st-do, .st-film-pick')) {
    return false;
  }
  // While a choice is open only its numbers and Esc do anything; while a line is, Return copies it.
  if (S.editing) {
    if (/^[1-9]$/.test(k)) pick(Number(k)); else if (k === 'Enter') save(); else return k !== 'Escape';
    return true;
  }
  if (k === ' ' && S.cur && turns(S.cur)) { ev.preventDefault(); flip(S.cur); return true; }
  if (k === 'ArrowLeft' || k === 'ArrowRight') { stepRow(k === 'ArrowLeft' ? -1 : 1); return true; }
  const does = { r: analyse, a: add, z: askOut, n: S.newRule, Enter: () => change() }[k.length === 1 ? k.toLowerCase() : k];
  if (!does) return false;
  if (!ev.repeat || does === analyse) does();
  return true;
}

// ---------- choosing ----------

function openPart(key) {
  if (key === S.open || !groupOf(key)) return;
  S.open = key;
  S.start = null;
  stopEditing();
}
// Where a group pressed by its heading opens: at its part with something wrong in it, else its first.
const firstOf = (key) => { const { parts } = S.groups.find((g) => g.key === key); return (parts.find((x) => x.word) ?? parts[0]).key; };
// A press on a row chooses it. One that only opens a field has nothing to show before that, so it
// opens at once; nothing is sent until Save/Return.
function press(r) {
  const here = S.page.small && !saysMore(r) && (!r.change || brief(r.change));
  if (here) S.page.keys = 'middle'; else S.page.chose();
  choose(r.key);
  S.page.draw();
  // Refresh Claude Code folder paths in the background when selecting one.
  if (r.change?.kind === 'switches') load(['cc']);
  // One that only opens another place (`opens`) does so by the same press.
  if ((r.change?.hint || r.change?.opens || (S.page.small && !turns(r) && (!saysMore(r) || r.change?.kind === 'choice') && !['act', 'do'].includes(r.change?.kind))) && S.cur?.key === r.key) change();
}
function flip(r) {
  if (r.unknown) return;
  choose(r.key);
  stopEditing();
  const next = !r.change.now;
  // For every film at once, what lets words, names or pictures leave the Mac asks first.
  if (next && r.change.scope === 'all' && LEAVES[r.change.settingName]) { S.editing = { key: r.key, kind: 'all' }; return S.page.draw(); }
  turn(r, r.change, next);
}
function inheritSetting(r) {
  if (!r?.ownChoice) return;
  const { name } = r.ownChoice;
  turn(r, r.change, allFilmsValue(name), { op: { op: 'setting', project: S.project, name, inherit: true } });
}
function undoSaved(r) {
  const saved = r && S.saved.get(r.key);
  if (!saved?.undo) return;
  if (saved.undo.of) return turn(r, saved.undo.of, saved.undo.value, { op: saved.undo.op, undone: true });
  if (!onItsWay(r)) send(r, saved.undo.op, saved.undo.again, null, { isUndo: true });
}
// On a phone a row with no more to say than its choices stood alone for them only.
function leaveAlone() {
  if (S.page.small && S.cur && !saysMore(S.cur) && S.cur.value) S.page.phase = 'middle';
}
// A, from any row of a part that can be added to: its row that adds one, chosen and started.
function add() {
  if (!S.last) return;
  choose(S.last.key);
  change();
}
function choose(key) {
  const i = S.rows.findIndex((r) => r.key === key);
  if (i < 0 || S.rows[i] === S.cur) return;
  S.at[S.open] = { key, i };
  S.start = null;
  stopEditing();
  S.page.draw();
  if (S.rows[i]?.key?.startsWith('cc:') && S.rows[i]?.change?.kind === 'switches') load(['cc']);
  if (key === STILLS) load(['stills']);
}
function stepRow(d) {
  const to = S.rows[S.rows.indexOf(S.cur) + d];
  if (to) choose(to.key);
}

// ---------- changes ----------

function stopEditing() {
  S.editing = null;
  S.field = null;
}

// Return on the chosen setting: flips a boolean switch directly, opens a value editor with Save, or opens choices.
function change(typed = false) {
  const r = S.cur;
  if (!r?.change || r.unknown || S.editing || S.start !== null) return;
  if (!turns(r) && onItsWay(r)) return;
  S.said.delete(r.key);
  const c = r.change;
  if (turns(r)) return flip(r);
  if (c.kind === 'switches') return;
  if (c.kind === 'choice' && !c.options?.length) return;
  if (c.kind === 'act') return send(r, c.op?.(), c.again);
  if (c.kind === 'do') return c.run(r);
  if (c.folder && !typed) return chooseOne(r, c);
  S.editing = { key: r.key, kind: c.kind };
  if (c.kind !== 'choice') {
    // What was typed and refused stands in the field again, so a long path is not typed twice.
    return openField(S.typed.get(r.key) ?? c.text ?? '', { number: c.kind === 'number', hint: c.hint, max: c.max, label: r.name });
  }
  S.page.draw();
}

// A folder to add: chosen in the Mac's own window, which is the yes, so it is sent at once, its name on the
// right meanwhile (and how many clips are in it, when it is footage). One cut0 cannot take stands there with
// why. Cancelled, nothing is changed and nothing is said.
async function chooseOne(r, c) {
  const me = S;
  const here = () => S === me && S.cur?.key === r.key;
  let e = null;
  // Gone to another row meanwhile, the words wait at this one.
  const not = (line) => {
    if (S !== me) return;
    if (here()) me.editing = { ...e, line, fault: true, busy: false };
    else me.said.set(r.key, { line: `${e.name}: ${line}`, refused: true });
    S.page.draw();
  };
  try {
    const a = await chooseFolder(me.api, c.folder);
    if (!a || !here() || S.editing) return;
    if (a.none) return change(true);
    e = S.editing = { key: r.key, kind: 'folder', folder: a.folder, name: nameOfFolder(a.folder), busy: true };
    S.said.delete(r.key);
    S.page.draw();
    if (c.folder === 'versions' && me.d.wf?.folders?.some((f) => f.on && f.folder === a.folder)) return not(IN_FILM);
    if (c.folder === 'footage') {
      const look = await lookIn(me.api, a.folder, me.project);
      if (S !== me) return;
      Object.assign(e, look, { busy: look.ready });
      S.page.draw();
      if (!look.ready) return;
    }
    const done = await me.api.act([c.op(a.folder)]);
    if (done?.ingest?.refused) return not(saidOf(done.ingest.refused));
    if (S !== me) return;
    if (S.editing === e) stopEditing();
    S.page.draw();
    await load(c.again);
  } catch (x) {
    if (S !== me) return;
    const why = x instanceof Refused ? saidOf(plain(x.line, me.project)) : 'cut0 could not be reached. Nothing was added.';
    if (e) return not(why);
    me.said.set(r.key, { line: why, refused: true });
    S.page.draw();
  }
}

// Z or Take Out of Film on a folder of footage: what would leave the film with it, said as the question; Return takes it out.
async function askOut() {
  const r = S.cur;
  if (!r?.out || onItsWay(r) || S.editing) return;
  const me = S;
  S.said.delete(r.key);
  try {
    const a = await me.api.post('/api/owner/leaving', { project: me.project, folder: r.out });
    if (S !== me || S.cur?.key !== r.key || onItsWay(r) || S.editing) return;
    S.editing = { key: r.key, kind: 'out', question: leavingWords(a) };
  } catch (x) {
    if (S !== me) return;
    S.said.set(r.key, { line: x instanceof Refused ? saidOf(plain(x.line, me.project)) : 'cut0 could not be reached. Nothing was changed.', refused: true });
  }
  S.page.draw();
}

function openField(text, { number, hint = null, max = 200, label }) {
  S.field = h('input', { class: `st-field${number ? ' number' : ''}`, type: 'text', value: text, placeholder: hint, maxlength: String(max), spellcheck: 'false', autocomplete: 'off', 'aria-label': label, inputmode: number ? 'numeric' : null });
  S.page.draw();
  S.field.setSelectionRange(S.field.value.length, S.field.value.length);
}

// A number key on an open choice: the one it is on already goes back with nothing sent; another is
// sent, once.
function pick(n) {
  const r = S.cur;
  if ((S.editing?.kind !== 'choice' && S.editing?.kind !== 'switches') || !r?.change) return;
  const o = picksOf(r.change)[n - 1];
  if (!o) return;
  if (o.number) {
    S.editing = { key: r.key, kind: 'number', number: o.number.name };
    return openField(S.typed.get(`${r.key} ${o.number.name}`) ?? o.number.text, { number: true, max: o.number.max, label: o.number.name });
  }
  stopEditing();
  leaveAlone();
  if (o.from.pick) o.from.pick(o.v);
  if (o.from.pick || o.v === o.now) { S.page.draw(); return; }
  return turn(r, o.from, o.v);
}

// Save button or Return in the field: what was typed is sent, once, unless it is what was there.
function save() {
  const r = S.cur;
  const e = S.editing;
  if (e?.kind === 'out') { stopEditing(); return send(r, { op: 'take_out', project: S.project, folder: r.out }, ['folders', 'state', 'analyzers', 'coverage']); }
  if (!e || e.kind === 'choice' || e.kind === 'switches' || !r?.change) return;
  if (e.kind === 'folder') {
    if (e.busy) return;
    stopEditing();
    return chooseOne(r, r.change);
  }
  const text = String(S.field?.value ?? '').trim();
  const c = e.number ? r.change.numbers.find((x) => x.name === e.number) : r.change;
  stopEditing();
  const key = e.number ? `${r.key} ${e.number}` : r.key;
  S.typed.delete(key);
  if (text === String(c.text ?? '').trim()) { S.page.draw(); return; }
  const undo = c.undo ? { op: c.undo(), again: c.again } : (!c.hint && c.text !== undefined && !c.run ? { op: c.op(c.text), again: c.again } : null);
  return send(r, c.run ? null : c.op(text), c.again, { key, text, hint: !!c.hint, run: c.run }, { undo });
}

// What a press asks for stands at once, marked as on its way, and goes back with the reason when cut0 does not take
// it. Each switch sends its own changes, one after another: a press on another row waits for none, and a second one
// on the same switch is about what stands there now, and goes once the first is in. `c` the setting or switch
// ({ now, op, again, undo }); `op` another way to the same value.
const SLOW_MS = 500;
const SAVED_MS = 4000;
const onItsWay = (r) => S.going.has(r.key) || (!!r.change && S.going.has(idOf(r, r.change)));
const idOf = (r, c) => `${r.key}${c === r.change || !c.name ? '' : ` ${c.name}`} ${c.scope ?? ''}`.trim();
function turn(r, c, value, { op = c.op(value), undone = false } = {}) {
  const me = S;
  const id = idOf(r, c);
  let w = me.pressed.get(id);
  if (!w || w.saved) {
    // Before the reads are back, what stood here is what was saved last.
    w = { base: c.now, undo: w || !c.undo ? c.op(c.now) : c.undo() };
    me.pressed.set(id, w);
  }
  Object.assign(w, { value, op, undone });
  me.said.delete(r.key);
  me.saved.delete(r.key);
  me.marks.delete(id);
  const first = !me.going.has(id);
  me.going.add(id);
  const sent = me.wins.set(id, value, () => me.api.act([op], { shown: true }));
  if (S === me) me.page.draw();
  if (first) sendPressed(me, r, c, id, w, sent);
}
async function sendPressed(me, r, c, id, w, sent) {
  const show = () => { if (S === me) me.page.draw(); };
  const slow = setTimeout(() => { me.marks.set(id, 'Saving'); show(); }, SLOW_MS);
  const out = await sent;
  const why = out.ok ? null : plain(out.error?.line ?? '', me.project) || 'cut0 did not answer, so what it has is read again.';
  clearTimeout(slow);
  me.going.delete(id);
  me.marks.delete(id);
  if (why !== null) {
    me.pressed.delete(id);
    const line = r.change?.refused?.(why, r) ?? `Not changed. ${why}`;
    if (S !== me) return me.notSaved(`${c.name ?? r.name}${c.settingName ? `, ${whereOf(c.scope, me)}` : ''}: ${line}`);
    me.said.set(r.key, { line, refused: true });
    me.marks.set(id, 'Not Saved');
  } else {
    w.saved = true;
    if (S !== me) return;
    me.saved.set(r.key, { line: `${w.undone ? 'Undone. ' : ''}${savedLine(w.op, w.value)}`, note: noteOf(w.op), undo: w.undone || w.value === w.base ? null : { of: c, op: w.undo, value: w.base } });
    me.marks.set(id, 'Saved');
    setTimeout(() => { if (me.marks.get(id) === 'Saved') { me.marks.delete(id); show(); } }, SAVED_MS);
  }
  show();
  await load(c.again, me);
  // What the reads say from here on is what cut0 has. One that failed says nothing, and the press stands.
  if (w.saved && me.pressed.get(id) === w && !c.again.some((k) => me.failed.has(k))) { me.pressed.delete(id); show(); }
}
// The groups as the reads give them, with what was pressed since in its place.
function asPressed(groups) {
  if (!S.pressed.size) return groups;
  for (const r of groups.flatMap((g) => g.parts).flatMap((x) => [...x.rows, x.last]).filter((x) => x?.change)) {
    const c = r.change;
    const w = c.kind === 'choice' ? S.pressed.get(idOf(r, c)) : null;
    if (w) { c.now = w.value; r.value = c.options.find(([v]) => v === w.value)?.[1] ?? r.value; }
    for (const sw of c.switches ?? []) { const x = S.pressed.get(idOf(r, sw)); if (x) sw.now = x.value; }
  }
  return groups;
}
// The words before a switch, and their class.
function stateOf(r) {
  const mark = S.marks.get(idOf(r, r.change));
  if (mark) return [mark, mark === 'Not Saved' ? 'mark refused' : 'mark'];
  if (r.unknown) return [r.unknown, 'mark'];
  // The scope over the rows says which film they are of: a row says only where this film differs from All Films.
  return [r.ownChoice ? 'This Film' : null, null];
}
const whereOf = (scope, me = S) => (scope === 'all' ? 'All Films' : (me.d.state?.projects ?? []).find((p) => p.id === me.project)?.title ?? me.title ?? 'This Film');
// What was saved and for which film: "On for Island Trip".
function savedLine(op, value) {
  if (op?.op !== 'setting') return 'Saved';
  const m = SETTING[op.name];
  const words = typeof value === 'boolean' ? SWITCH(value) : typeof value === 'number' && m ? m.value(value) : 'Saved';
  return `${words} for ${whereOf(op.scope)}${op.inherit && op.scope !== 'all' ? ', as for All Films' : ''}`;
}
const noteOf = (op) => (op?.op === 'setting' && op.scope === 'all' && op.value === true ? filmsOpenedLine(op.name) : null);

// Another film's settings, from the name at the top (page.js), on a phone: anywhere else the tabs are the way to another film (tabs.js).
// Nothing of this one can be pressed meanwhile.
function filmPick() {
  const all = (S?.d.state?.projects ?? []).filter((p) => p.id !== S.project);
  if (!S?.toFilm || !all.length) return null;
  const me = S;
  return h('select', { class: 'st-film-pick', 'aria-label': 'Change Film', disabled: !!me.leaving, onchange: async (ev) => {
    const to = all.find((p) => p.id === ev.target.value);
    ev.target.value = '';
    if (!to || me.leaving) return;
    me.leaving = String(to.title ?? '').trim() || to.id;
    stopEditing();
    me.page.draw();
    if (await me.toFilm(to.id, groupOf(me.open)?.key ?? null) || S !== me) return;
    me.leaving = null;
    if (me.cur) me.said.set(me.cur.key, { line: `${String(to.title ?? '').trim() || to.id} could not be opened.`, refused: true });
    me.page.draw();
  } },
  h('option', { value: '', text: 'Change Film' }), ...all.map((p) => h('option', { value: p.id, text: String(p.title ?? '').trim() || p.id })));
}

// One owner op through begin and finish, as the Library sends asset_label, or an act with a route of
// its own (`post`); then the reads it changed read again. A refusal shows the daemon's reason where
// the value stands and nothing changes; `typed` is what was typed, kept for the next try in a field
// that holds nothing of its own, and in any field when it was not his words that were refused.
async function send(r, op, again, typed = null, { undo = null, isUndo = false } = {}) {
  const me = S;
  me.going.add(r.key);
  me.said.delete(r.key);
  me.saved.delete(r.key);
  S.page.draw();
  try {
    const a = await (typed?.run ? typed.run(typed.text, me.api) : op ? me.api.act([op]) : me.api.post(...r.change.post));
    // A folder of footage that was taken and then could not be started: the daemon says why here.
    if (a?.ingest?.refused) throw Object.assign(new Error(), { line: a.ingest.refused });
    if (S === me && op?.op !== 'take_out') r.change?.took?.(a, r);
  } catch (e) {
    me.going.delete(r.key);
    const why = plain(e?.line ?? e?.message ?? '', me.project);
    const line = r.change?.refused?.(why, r) ?? `Not changed. ${why}`.trim();
    if (S !== me) return me.notSaved(`${r.name}: ${line}`);
    me.said.set(r.key, { line, refused: true });
    if (typed?.text && (typed.hint || e?.gone || !(e?.status < 500))) me.typed.set(typed.key, typed.text);
    S.page.draw();
    return;
  }
  me.going.delete(r.key);
  if (S !== me) return;
  if (undo || isUndo) me.saved.set(r.key, { line: `${isUndo ? 'Undone. ' : ''}${savedLine(op, op?.value)}`, note: noteOf(op), undo: isUndo ? null : undo });
  if (me.editing) S.page.draw();
  await load(again);
}

// R on an analysed layer: that layer queued again for every clip, the earlier results kept.
async function analyse() {
  const r = S.cur;
  if (!r?.layer || onItsWay(r)) return;
  const me = S;
  if (r.blocked) { me.said.set(r.key, { line: r.blocked, refused: true }); S.page.draw(); return; }
  me.going.add(r.key);
  me.said.delete(r.key);
  S.page.draw();
  try {
    const a = await me.api.post('/api/owner/reanalyse', { project: me.project, layer: r.layer });
    if (S !== me) return;
    const n = Number(a?.queued) || 0;
    const skipped = Number(a?.skipped) || 0;
    me.said.set(r.key, { line: n ? `${plural(n, 'clip')} queued again${skipped ? `, ${skipped} left out (held back or not on this Mac)` : ''}${r.fresh ? '.' : '; the earlier results are kept.'}` : a?.note ? plain(a.note, me.project) : 'Nothing to analyse again.' });
  } catch (e) {
    if (S !== me) return;
    me.said.set(r.key, { line: `Not queued. ${plain(e?.line ?? '', me.project)}`.trim(), refused: true });
  }
  me.going.delete(r.key);
  await load(['state', 'folders', 'analyzers', 'coverage']);
}
