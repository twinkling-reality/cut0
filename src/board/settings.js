//
//   right    the chosen setting: its name, its value, a sentence only where a read gives one, then
//            what the reads give about it as label and value rows; while it is being changed its
//            numbered choices, or the field, stand where the value stood; a Claude Code folder has
//            up to three switches, so while it is changed each stands as a label and value row
//
// Reads, all from this daemon only: /api/board/state (the film's title and settings, its clips, its
// jobs), /api/board/explain (the premise), /api/board/film (Final Cut projects), /api/board/folders
// (the folders of footage, and how far one that is being read in is), /api/board/analyzers,
// connector (a folder's chats, and what the owner types in them) and work_folder (a folder's
// (api.act), POST /api/owner/reanalyse for one layer, and POST /api/owner/try-again for what failed
// in a folder of footage. Nothing changes without Return and then a number key, or Return on a typed
import { h, modelName as modelOf } from './view.js';
import { frameOf, frameBar, frameLine, viewsRow } from './frame.js';
import { groupsList, groupsReveal, groupsStep } from './groups.js';
import { fadeHead } from './fade.js';
import { chatsPart, chatsElsewhere, copyLine, followChats } from './chats.js';

// The settings the daemon takes (records.mjs SETTINGS) with the value each has when never set.
export const ALLOWED = {
  'share.speech': 'boolean', 'share.private': 'boolean', 'run.provider': ['anthropic', 'any'], 'run.route': ['anthropic', 'fireworks'],
  'run.versions_max': { min: 1, max: 10 }, 'run.start_after_s': { min: 0, max: 3600 }, 'run.keep_awake': 'boolean', 'run.critic': 'boolean',
  'vision.faces': 'boolean', 'agent.film_parts': 'boolean',
};
const DEFAULTS = {
  'share.speech': false, 'share.private': false, 'run.provider': 'any', 'run.route': 'anthropic', 'run.versions_max': 4,
  'run.start_after_s': 0, 'run.keep_awake': false, 'run.critic': false, 'vision.faces': false, 'agent.film_parts': false,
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
  ['meta', 'Camera and date', ['video', 'image', 'audio']],
  ['prints', 'Frame lookup', ['video', 'image']],
];
const STRETCH = 8;
const WINDOW = 7;
const FADE = 32;
const FACTS = 8;
const ACTIVE_MS = 10 * 60 * 1000;
// How often the folders are read again while one is being read in, and the states it is that in
// (ingest/owner.mjs folderProgress).
const FOLLOW_MS = 2000;
const MOVING = new Set(['waiting', 'finding', 'reading']);
// The clients an agent may say it is, as their makers write them; any other as it says it.
const CLIENTS = { 'claude-code': 'Claude Code', 'claude-ai': 'Claude' };

let S = null;
export const settingsOpen = () => !!S;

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
const wordsOf = (key) => { const s = String(key ?? '').replace(/[._-]+/g, ' ').trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
const firstWord = (key) => { const i = String(key ?? '').indexOf('.'); return i > 0 ? key.slice(0, i) : null; };
// Who wrote something, from a read's `by`: the owner as You, an agent by its name, never its lane.
const byOf = (b) => (!b ? null : b.kind === 'owner' || b.type === 'owner' ? 'You' : typeof b.name === 'string' && b.name.trim() ? b.name.trim() : 'An agent');

// ---------- what each setting is called and how its values are said ----------

const SWITCH = (v) => (v ? 'On' : 'Off');
const SETTING = {
  'share.speech': { label: 'Read what is said in the footage', value: SWITCH },
  'share.private': { label: 'Read private names and notes', value: SWITCH },
  'agent.film_parts': { label: 'Change the film\'s parts and versions', value: SWITCH },
  'vision.faces': { label: 'Find faces', value: SWITCH },
  'run.route': { label: 'Own agent\'s provider', value: (v) => (v === 'fireworks' ? 'Fireworks, Nexus Auto' : 'Anthropic') },
  'run.provider': { label: 'Providers a run may use', value: (v) => (v === 'anthropic' ? 'Anthropic only' : 'Any provider') },
  'run.versions_max': { label: 'Most versions a run makes', value: (v) => String(v) },
  'run.start_after_s': { label: 'A planned run starts', value: (v) => (Number(v) > 0 ? `After ${span(v)}` : 'When you say go') },
  'run.critic': { label: 'Check versions before showing them', value: SWITCH },
  'run.keep_awake': { label: 'Keep the Mac awake during runs', value: SWITCH },
};
const ON_OFF = [[true, 'On'], [false, 'Off']];
// The three switches of a Claude Code folder, and what is said with the second and the third.
const CHATS = 'Read its chats';
const TYPED = 'Keep what I type';
const TYPED_LINE = 'Keeps the words you type in this folder\'s chats, as your own words. Nothing is sent anywhere.';
const VERSIONS = 'Follow its version files';
const VERSIONS_LINE = 'Reads the version files agents save in this folder. cut0 never writes there.';
// What stands in the third's place on a folder whose path cut0 does not have, so it cannot be
// switched there: the whole of it while its chats are not read, its second half once they are.
const NO_PATH_LINE = 'Turn on Read its chats first, or add the folder by its full path below.';
const NO_PATH_ON_LINE = 'Add the folder by its full path below.';
const ONLY_READ = 'cut0 only reads this chat, so there is nothing to disconnect.';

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
  s = s.replace(/"(anthropic|fireworks)"/g, (_, v) => (v === 'fireworks' ? 'Fireworks' : 'Anthropic'));
  // A capital first, but never on cut0's own name.
  return /^cut0\b/.test(s) ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------- open and close ----------

// Opens Settings over the board: `api` the board's daemon calls, `project` the film, `title` its
export async function openSettings(hostOrDeps, maybeDeps) {
  const host = hostOrDeps instanceof Element ? hostOrDeps : document.body;
  const { api, project, title = null, closed = () => {}, open = null } = (hostOrDeps instanceof Element ? maybeDeps : hostOrDeps) ?? {};
  if (S || !project || !api) return;
  S = {
    api, project, title, closed, host,
    d: {}, failed: new Set(),
    open: 'film', start: open, at: {}, win: new Map(),
    editing: null, field: null, said: new Map(), typed: new Map(), busy: null,
    groups: [], rows: [], cur: null, timer: 0, moved: null,
  };
  const me = S;
  await styled();
  if (S !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  S.unfollow = followChats(S, { read: () => me.api.read(READS.chats(me.project)), load, close: stopEditing, draw });
  await load();
}

export function closeSettings() {
  if (!S) return;
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  clearTimeout(S.timer);
  S.unfollow?.();
  stopEditing();
  S.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  const was = S;
  S = null;
  was.closed();
}

function styled() {
  if (document.querySelector('link[data-settings]')) return Promise.resolve();
  const link = h('link', { rel: 'stylesheet', href: '/settings.css', 'data-settings': '' });
  const done = new Promise((r) => { link.onload = r; link.onerror = r; });
  document.head.append(link);
  return done;
}

// Every read at once; each draws when it comes. A read that fails says so in its own place.
const READS = {
  state: (p) => `/api/board/state?${new URLSearchParams({ project: p })}`,
  explain: (p) => `/api/board/explain?${new URLSearchParams({ project: p })}`,
  film: (p) => `/api/board/film?${new URLSearchParams({ project: p })}`,
  folders: (p) => `/api/board/folders?${new URLSearchParams({ project: p })}`,
  analyzers: (p) => `/api/board/analyzers?${new URLSearchParams({ project: p })}`,
  coverage: (p) => `/api/board/coverage?${new URLSearchParams({ project: p })}`,
  cc: () => '/api/board/claude-code',
  wf: (p) => `/api/board/work-folders?${new URLSearchParams({ project: p })}`,
  lanes: () => '/api/board/lanes',
  agents: () => '/api/board/agents',
  chats: (p) => `/api/board/chats?${new URLSearchParams({ project: p })}`,
};
async function load(only = Object.keys(READS)) {
  const me = S;
  await Promise.all(only.map(async (k) => {
    try {
      const v = await me.api.read(READS[k](me.project));
      if (S !== me) return;
      me.d[k] = v;
      me.failed.delete(k);
    } catch {
      if (S !== me) return;
      me.failed.add(k);
    }
    if (k === 'folders') follow();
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
  const again = () => { if (S.editing || S.busy) S.timer = setTimeout(again, FOLLOW_MS); else load(['folders']); };
  S.timer = setTimeout(again, FOLLOW_MS);
}

const folderKey = (x) => `folder:${x.id ?? x.path}`;

let soon = 0;
function drawSoon() { if (!soon) soon = requestAnimationFrame(() => { soon = 0; draw(); }); }


const projectOf = () => (S.d.state?.projects ?? []).find((p) => p.id === S.project) ?? null;
const settingOf = (name) => { const v = projectOf()?.settings?.[name]; return v === undefined ? DEFAULTS[name] : v; };
const waiting = (k) => !S.d[k] && !S.failed.has(k);
const unread = (k) => (S.failed.has(k) ? 'Could not be read' : null);
const noneOf = (k, none) => (waiting(k) ? '' : unread(k) ?? none);
const settingOp = (name) => (value) => ({ op: 'setting', project: S.project, name, value });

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
//              { kind: 'switches', switches: [{ name, now, op, again, sentence }] } for a row with
//              more than one On and Off (one without `op` is named with its sentence and cannot be
//              switched here), or { kind: 'text' | 'number', text, hint, max, op, again } for a typed
//              value (`hint` stands in an empty field), or { kind: 'act', label } for an act with
//              nothing to choose; `op` makes the owner op (or `post` is the route that takes the act
//              and its body), `again` names the reads it changes, `took` takes what the daemon
//              answered, `refused` says a refusal in its own words
//   valueGives a long typed value gives way to its name in the row (whole on the right); in every
//              other row a long name gives way to its value
function settingRow(name) {
  const m = SETTING[name];
  const kind = ALLOWED[name];
  const v = settingOf(name);
  const op = settingOp(name);
  const again = ['state'];
  const change = kind === 'boolean' ? { kind: 'choice', options: ON_OFF, now: v, op, again }
    : Array.isArray(kind) ? { kind: 'choice', options: kind.map((x) => [x, m.value(x)]), now: v, op, again }
      : name === 'run.start_after_s' ? { kind: 'choice', options: WAITS.map((x) => [x, m.value(x)]), now: v, op, again }
        // A number as it is typed; anything that is not a whole number goes as typed and the daemon says why not.
        : { kind: 'number', text: String(v), max: 6, op: (t) => op(/^\d+$/.test(t) ? Number(t) : t), again };
  return { key: name, name: m.label, value: S.d.state ? m.value(v) : '', facts: [], change };
}

// What the folders read gives about a folder of footage: while it is read in how far it is; then, for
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
  if (files) facts.push(['Files', `${files.done} of ${files.total}`]);
  if (state === 'reading') facts.push(['Steps', `${steps.finished} of ${steps.total}`]);
  // While it is read in only a step that failed is told with its fix; what was left out waits its turn.
  const p = moving ? problems.find((o) => o.steps && o.fault) : problems[0];
  const also = problems.filter((o) => o !== p);
  if (p) {
    if (p.steps) facts.push(['Failed', moving ? plural(p.steps, 'step') : `${p.steps} of ${plural(steps.total, 'step')}`]);
    else if (p.files && !/^\d/.test(p.row)) facts.push(['Not read', plural(p.files, 'file')]);
    const why = p.said ?? (!p.fault ? p.line : moving && !/ failed$/.test(p.row) ? p.say ?? p.row : null);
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
const tryAgain = (x) => ({
  kind: 'act', label: 'Try again', again: ['folders'], post: ['/api/owner/try-again', { project: S.project, folder: x.path }],
  took: (a, r) => S.said.set(r.key, { line: a?.line ?? '' }),
  refused: (line, r) => (line.toLowerCase() === `not tried: ${r.value}.`.toLowerCase() ? 'Not tried.' : line),
});

const addRow = (key, name, op, again, how = { kind: 'text', text: '', hint: 'Full path of the folder', max: 1024 }) => ({ key, name, value: '', facts: [], change: { ...how, op, again } });

function groupsOf() {
  const p = projectOf();
  const st = S.d.state;
  const counts = p?.assets ?? {};
  const jobs = st?.jobs?.by_kind ?? {};

  const title = p?.title ?? S.title ?? '';
  const film = [{
    key: 'title', name: 'Title', value: st ? title || 'None yet' : '', absent: !title, valueGives: true,
    facts: [p?.time ? ['Created', dayOf(p.time)] : null, p?.last_worked ? ['Last worked', dayOf(p.last_worked)] : null],
    change: { kind: 'text', text: title, max: 200, op: (t) => ({ op: 'project_title', project: S.project, title: t }), again: ['state'] },
  }];
  const prem = S.d.explain?.film?.premise ?? null;
  const premise = typeof prem?.text === 'string' && prem.text.trim() ? prem.text.trim() : null;
  film.push({
    key: 'premise', name: 'Premise', value: premise ?? (S.d.explain ? 'None yet' : unread('explain') ?? ''), absent: !premise, valueGives: true,
    facts: premise ? [['By', byOf(prem.by)], ['Changed', dayOf(prem.at)]] : [],
    change: { kind: 'text', text: premise ?? '', max: 400, op: (t) => ({ op: 'project_premise', project: S.project, premise: t || null }), again: ['explain'] },
  });
  const f = S.d.film;
  const found = f?.projects?.length ?? 0;
  const chosen = f?.chosen?.length ?? 0;
  film.push({ key: 'fcp', name: 'Final Cut projects', value: f ? (found ? `${chosen || 'None'} of ${found} in the film` : 'None found') : unread('film') ?? '', absent: !found });

  const clips = counts.video ?? 0;
  const also = [counts.image ? plural(counts.image, 'still') : null, counts.audio ? plural(counts.audio, 'sound') : null].filter(Boolean);
  const footage = [{ key: 'clips', name: 'Clips', value: st ? [String(clips), ...also].join(', ') : '' }, settingRow('vision.faces')];
  // A folder is said by its clips. One that is not in stands first and says how far it is, or what is
  // wrong, in the read's own words; on the right the numbers behind it, why, and what fixes it
  // (folderFacts). Why nothing moves now is its sentence.
  const notIn = (x) => !!x.ingest && x.ingest.state !== 'done';
  const moving = (x) => MOVING.has(x.ingest?.state);
  const leftOut = (x) => (x.ingest?.problems ?? []).filter((p) => !p.fault).reduce((s, p) => s + (p.files ?? 0), 0);
  const isIn = (x) => [plural(x.count ?? 0, 'clip'), leftOut(x) ? `${leftOut(x)} not read` : null].filter(Boolean).join(', ');
  const folders = (S.d.folders?.folders ?? []).slice().sort((a, b) => Number(notIn(b)) - Number(notIn(a))).map((x) => ({
    key: folderKey(x), name: x.name || x.path,
    value: x.ingest && (notIn(x) || !x.count) ? x.ingest.line : isIn(x), absent: !!x.ingest && !notIn(x) && !x.count,
    fault: notIn(x) && !moving(x) && x.ingest.problems?.[0]?.ready !== true,
    sentence: x.ingest?.waiting ?? null, facts: folderFacts(x, moving(x)), change: x.ingest?.problems?.length && !moving(x) ? tryAgain(x) : null,
  }));
  const addFootage = addRow('folder-add', 'Add footage', (t) => ({ op: 'ingest', project: S.project, folder: t }), ['folders']);
  const inv = S.d.analyzers?.analyzers ?? [];
  const layers = [];
  for (const [layer, word, types] of LAYERS) {
    const made = inv.filter((g) => g.extractor === `cut0.${layer}`).sort((a, b) => String(b.last_time ?? '').localeCompare(String(a.last_time ?? '')));
    const j = jobs[layer] ?? {};
    const going = (j.running ?? 0) + (j.queued ?? 0);
    if (!made.length && !going) continue;
    const total = types.reduce((s, t) => s + (counts[t] ?? 0), 0);
    const now = made[0];
    // What it looked at and when; never the analysing program's name or version.
    const facts = [];
    if (now) facts.push(['Last run', [dayOf(now.last_time), now.runs ? plural(now.runs, 'run') : null].filter(Boolean).join(', ')]);
    for (const g of made.slice(1, 4)) facts.push(['Earlier', [plural(g.assets, 'clip'), dayOf(g.last_time)].filter(Boolean).join(', ')]);
    if (made.length > 4) facts.push(['Earlier', `and ${made.length - 4} more`]);
    if (going) facts.push(['Now', `Analysing ${plural(going, 'clip')}${j.running ? `, ${j.running} at work` : ''}`]);
    const share = shareOf(S.d.coverage?.layers?.[layer]);
    layers.push({
      key: `layer:${layer}`, layer, name: word, value: share ?? (now ? `${now.assets} of ${plural(total, 'clip')}` : 'Not yet'), absent: share ? share === 'None' : !now, facts,
      blocked: layer === 'faces' && settingOf('vision.faces') !== true ? 'Find faces is off, so faces are not looked for again.' : null,
    });
  }

  const permissions = ['share.speech', 'share.private', 'agent.film_parts'].map(settingRow);
  const runs = ['run.route', 'run.provider', 'run.versions_max', 'run.start_after_s', 'run.critic', 'run.keep_awake'].map(settingRow);

  const connections = [];
  const cc = S.d.cc;
  const byName = (a, b) => Number(!!a.skipped) - Number(!!b.skipped) || String(a.name).localeCompare(String(b.name));
  const ccAll = (cc?.folders ?? []).slice().sort(byName);
  // The folders followed for version files (the work folders read gives each by its real path).
  // One is a Claude Code folder's own when the read names that folder for it, or when its path
  const wf = S.d.wf;
  const mine = new Map();
  const loose = [];
  const ccNames = new Set(ccAll.filter((x) => !x.skipped).map((x) => x.name));
  for (const f of (wf?.folders ?? []).filter((x) => typeof x?.folder === 'string' && x.folder)) {
    const name = typeof f.claude_code_folder === 'string' ? f.claude_code_folder : dashed(f.folder);
    if (ccNames.has(name) && !mine.has(name)) mine.set(name, f); else loose.push(f);
  }
  // What the read says is wrong in a folder, in its own words: the first as the row's sentence (a
  const problemsOf = (f) => (wf?.problems ?? []).filter((x) => x?.folder === f.folder && typeof x.reason === 'string' && x.reason.trim());
  const problemLine = (x) => (!x ? null : !x.warning && typeof x.file === 'string' && x.file ? `${x.file}: ${x.reason.trim()}` : x.reason.trim().charAt(0).toUpperCase() + x.reason.trim().slice(1));
  const versionFacts = (f) => {
    const n = Number(f.versions) || 0;
    const wrong = problemsOf(f).length;
    return [f.on || n ? ['Versions', n ? String(n) : 'None yet', !n] : null, wrong > 1 ? ['Problems', String(wrong)] : null];
  };
  const folderOp = (folder) => (v) => ({ op: 'work_folder', project: S.project, ...folder, on: v });
  const ccRow = (x) => {
    const f = mine.get(x.name) ?? null;
    // Its switches: its chats; what is typed in them, only while they are read; its version files,
    // by its path where the work folders read gives one, by its name where the Claude Code read
    // says cut0 has its path, and not at all where neither does.
    const switches = [{ name: CHATS, now: !!x.on, op: (v) => (v ? { op: 'connector', folder: x.name, on: true, project: S.project } : { op: 'connector', folder: x.name, on: false }), again: ['cc'] }];
    if (x.on) switches.push({ name: TYPED, now: !!x.heard, sentence: TYPED_LINE, op: (v) => ({ op: 'connector', source: 'claude-code', folder: x.name, heard: v }), again: ['cc'] });
    if (f) switches.push({ name: VERSIONS, now: !!f.on, sentence: VERSIONS_LINE, op: folderOp({ folder: f.folder }), again: ['wf'] });
    else if (wf && x.has_path === true) switches.push({ name: VERSIONS, now: false, sentence: VERSIONS_LINE, op: folderOp({ claude_code_folder: x.name }), again: ['wf'] });
    else if (wf) switches.push({ name: VERSIONS, sentence: x.on ? NO_PATH_ON_LINE : NO_PATH_LINE });
    return {
      key: `cc:${x.name}`, name: folderName(x.name), value: x.skipped ? 'Never read' : x.on ? 'On' : 'Off', absent: !!x.skipped,
      // Why a folder is never read: the read's own sentence. Else what is wrong in it for its version files.
      sentence: typeof x.skipped === 'string' && x.skipped.trim() ? x.skipped.trim() : f ? problemLine(problemsOf(f)[0]) : null,
      facts: [x.sessions != null ? ['Sessions', String(x.sessions)] : null, x.on && x.since ? ['Since', dayOf(x.since)] : null, x.on && x.project && x.project !== S.project ? ['Film', 'Followed for another film'] : null,
        x.on && x.heard && dayOf(x.heard_since) ? ['Typed words', `Kept since ${dayOf(x.heard_since)}`] : null, ...(f ? versionFacts(f) : [])],
      change: x.skipped ? null : { kind: 'switches', switches },
    };
  };
  if (!ccAll.length) connections.push({ head: 'Claude Code folders', rows: [], none: noneOf('cc', cc?.found === false ? 'No Claude Code folders on this Mac' : 'No Claude Code folders yet') });
  else {
    const on = ccAll.filter((x) => x.on && !x.skipped);
    const off = ccAll.filter((x) => !x.on || x.skipped);
    connections.push({ head: 'Claude Code folders followed', rows: on.map(ccRow), none: 'None yet' });
    if (off.length) connections.push({ head: 'Claude Code folders not followed', rows: off.map(ccRow) });
  }
  // The folders followed for version files that are no Claude Code folder's own, those on first;
  // then the row that adds one by its path, typed.
  const wfRow = (f) => ({
    key: `wf:${f.folder}`, name: lastPart(f.folder), value: f.on ? 'On' : 'Off', sentence: problemLine(problemsOf(f)[0]),
    facts: [['Path', f.folder], f.on && f.since ? ['Since', dayOf(f.since)] : null, ...versionFacts(f)],
    change: { kind: 'choice', options: ON_OFF, now: !!f.on, op: folderOp({ folder: f.folder }), again: ['wf'] },
  });
  const addFolder = addRow('wf-add', 'Add a folder', (t) => folderOp({ folder: t })(true), ['wf']);
  const byPath = (a, b) => Number(!a.on) - Number(!b.on) || String(a.folder).localeCompare(String(b.folder));
  connections.push({ head: 'Folders followed for versions', rows: loose.slice().sort(byPath).map(wfRow), last: wf ? addFolder : null, none: noneOf('wf', '') });
  const lanes = S.d.lanes?.lanes;
  const now = Date.now();
  const asChat = new Set((S.d.chats?.chats ?? []).map((c) => c.lane));
  const elsewhere = chatsElsewhere(S);
  const titles = new Map((S.d.agents?.agents ?? []).filter((a) => a?.lane && typeof a.title === 'string' && a.title.trim()).map((a) => [a.lane, a.title.trim()]));
  const live = (lanes ?? []).filter((l) => !asChat.has(l.lane)).filter((l) => (l.tokens?.live ?? 0) > 0 || (l.last_call && now - Date.parse(l.last_call) < ACTIVE_MS))
    .sort((a, b) => String(b.last_call ?? '').localeCompare(String(a.last_call ?? '')));
  const clientOf = (l) => (l.client && typeof l.client === 'object' && typeof l.client.name === 'string' && l.client.name.trim() ? CLIENTS[l.client.name.trim()] ?? l.client.name.trim() : null);
  connections.push(chatsPart(S, { row: addRow, when: whenOf, none: noneOf('chats', ''), of: (lane) => { const l = (lanes ?? []).find((x) => x.lane === lane); return l ? { model: modelOf(l.model), client: clientOf(l), work: l.work?.scene_name } : {}; } }));
  const agentRow = (l) => {
    const name = titles.get(l.lane) ?? (typeof l.work?.scene_name === 'string' && l.work.scene_name.trim() ? l.work.scene_name.trim() : null);
    const model = modelOf(l.model);
    const client = clientOf(l);
    return {
      key: `lane:${l.lane}`, name: name ?? elsewhere.get(l.lane)?.name ?? 'Untitled agent', value: model ?? 'Model not said', absent: !model,
      sentence: l.tokens && !l.tokens.minted ? ONLY_READ : elsewhere.get(l.lane)?.sentence ?? null,
      facts: [client ? ['Client', [client, l.client.version].filter(Boolean).join(' ')] : null, l.first_call ? ['First call', dayOf(l.first_call)] : null, l.last_call ? ['Last call', whenOf(l.last_call, now)] : null],
    };
  };
  if (!live.length) { if (!asChat.size) connections.push({ head: 'Agents connected now', rows: [], none: noneOf('lanes', 'No agent is connected now') }); }
  else {
    const by = new Map();
    for (const l of live) { const c = clientOf(l); if (!by.has(c)) by.set(c, []); by.get(c).push(l); }
    for (const [c, list] of [...by].sort((a, b) => Number(a[0] != null) - Number(b[0] != null))) connections.push({ head: c ? `${c} agents connected now` : 'Agents connected now', rows: list.map(agentRow) });
  }

  // Any setting the daemon holds that this screen does not name: its key in plain words and its
  // value, so nothing it can switch is hidden. A true or false is changed here; any other value is
  const others = Object.keys(p?.settings ?? {}).filter((n) => !SETTING[n]).sort().map((n) => {
    const v = p.settings[n];
    return {
      key: `other:${n}`, word: firstWord(n), name: wordsOf(n),
      value: typeof v === 'boolean' ? SWITCH(v) : typeof v === 'string' || typeof v === 'number' ? String(v) : JSON.stringify(v),
      change: typeof v === 'boolean' ? { kind: 'choice', options: ON_OFF, now: v, op: settingOp(n), again: ['state'] } : null,
    };
  });
  let other = [{ rows: others }];
  if (others.length > STRETCH) {
    const words = [...new Set(others.map((r) => r.word).filter(Boolean))];
    other = [{ rows: others.filter((r) => !r.word) }, ...words.map((w) => ({ head: wordsOf(w), rows: others.filter((r) => r.word === w) }))].filter((x) => x.rows.length);
  }

  return [
    { key: 'film', title: 'Film', parts: [{ rows: film }] },
    { key: 'footage', title: 'Footage', parts: [{ rows: footage }, { head: 'Folders', rows: folders, last: S.d.folders ? addFootage : null, none: noneOf('folders', 'None yet') }, { head: 'Analysed', rows: layers, none: noneOf('analyzers', 'Nothing analysed yet') }] },
    { key: 'agents', title: 'Permissions', parts: [{ rows: permissions }] },
    { key: 'runs', title: 'Runs', parts: [{ rows: runs }] },
    { key: 'connected', title: 'Connections', parts: connections },
    ...(others.length ? [{ key: 'other', title: 'Other', parts: other }] : []),
  ];
}
const rowsOf = (g) => g.parts.flatMap((x) => (x.last ? [...x.rows, x.last] : x.rows));

// Where Settings was asked to open (`start`): at that group once it is drawn and, when there is nothing
// in it yet to add to, on its row that adds one, by the reads that say so. Until they are in Return does
// nothing, so that the first one does what the chosen row says; it is dropped once the owner moves.
const STARTS = {
  connected: { reads: ['chats'], row: () => (S.d.chats?.chats.some((c) => c.live) === false ? 'chat-add' : null) },
  footage: { reads: ['state', 'folders'], row: () => (S.d.folders?.folders?.length === 0 && !Object.values(projectOf()?.assets ?? {}).some(Boolean) ? 'folder-add' : null) },
};
function startAt(groups) {
  if (S.start === null) return;
  const at = Object.hasOwn(STARTS, S.start) ? STARTS[S.start] : { reads: ['state'], row: () => null };
  if (groups.some((g) => g.key === S.start)) S.open = S.start;
  if (at.reads.some(waiting)) return;
  const key = at.row();
  if (key) S.at[S.open] = { key, i: 0 };
  S.start = null;
}

// ---------- the page ----------

function build() {
  const el = h('section', { class: 'settings', 'aria-label': 'Settings' },
    h('header', { class: 'st-top' }), h('div', { class: 'st-groups scroll-fade' }), h('div', { class: 'st-rows scroll-fade' }), h('div', { class: 'st-detail' }), h('div', { class: 'st-commands' }));
  S.host.append(el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  S.el = el;
  S.parts = { top: el.querySelector('.st-top'), groups: el.querySelector('.st-groups'), rows: el.querySelector('.st-rows'), detail: el.querySelector('.st-detail'), commands: el.querySelector('.st-commands') };
}

// Where everything sits at a window W by H: the frame's margins, top line and command row, and the
// three boxes as the Breakdown has them (breakdown.js layoutOf): the groups as wide as the Library's,
// the rows up to 20 short of the middle with 14 kept clear for the position bar, the chosen one
// from 20 past the middle to the right margin.
function layoutOf(W, H) {
  const fr = frameOf(W, H);
  const mid = Math.round(W / 2);
  const groupsW = Math.round(clamp(0.12 * W, 176, 200));
  const rx = fr.left + groupsW + 28;
  const dx = mid + 20;
  return { fr, top: fr.top, end: fr.barTop - 24, groups: { x: fr.left, w: groupsW }, rows: { x: rx, w: mid - 20 - rx - 14 }, detail: { x: dx, w: fr.right - dx } };
}

function draw() {
  if (!S?.el) return;
  const lay = layoutOf(innerWidth, innerHeight);
  S.lay = lay;
  const P = S.parts;
  // The film's name as on the film; SETTINGS is said once, in the row of views.
  frameLine(P.top, lay.fr, [h('span', { class: 'frame-title', text: projectOf()?.title ?? S.title ?? '' })], viewsRow('settings'));
  const groups = groupsOf();
  S.groups = groups;
  startAt(groups);
  const g = groups.find((x) => x.key === S.open) ?? groups[0];
  S.open = g.key;
  const rows = rowsOf(g);
  S.rows = rows;
  const kept = S.at[g.key];
  const i = rows.findIndex((r) => r.key === kept?.key);
  const cur = rows[i >= 0 ? i : clamp(kept?.i ?? 0, 0, rows.length - 1)] ?? null;
  S.at[g.key] = cur ? { key: cur.key, i: rows.indexOf(cur) } : null;
  S.cur = cur;
  if (S.editing && S.editing.key !== cur?.key) stopEditing();
  drawGroups(lay, groups, g);
  drawRows(lay, g, cur);
  drawDetail(lay, cur);
  frameBar(P.commands, lay.fr, commandsOf(cur), command);
}

const groupsData = (groups, open) => ({ loose: groups.map((g) => ({ key: g.key, text: g.title, count: rowsOf(g).length })), chosen: open?.key ?? null });
function drawGroups(lay, groups, open) {
  const box = S.parts.groups;
  box.replaceChildren(groupsList(groupsData(groups, open), (next) => { if (next.row) openGroup(next.row); }, { label: 'Groups' }));
  Object.assign(box.style, { left: `${lay.groups.x}px`, top: `${lay.top}px`, width: `${lay.groups.w}px`, maxHeight: `${lay.end - lay.top}px` });
  groupsReveal(box);
  fadeHead(box);
}

function drawRows(lay, g, cur) {
  const box = S.parts.rows;
  const kids = [];
  const rowEl = (r) => h('button', { class: `st-row hover-band${r === cur ? ' chosen chosen-band' : ''}${S.busy === r.key ? ' busy' : ''}${r.valueGives ? ' value-gives' : ''}`, type: 'button', 'data-row': r.key, onclick: () => choose(r.key) },
    h('span', { class: 'st-name', text: r.name }), h('span', { class: `st-value${r.absent ? ' absent' : ''}${r.fault ? ' fault' : ''}`, text: r.value }));
  const rest = (n, word, to) => h('button', { class: 'st-rest', type: 'button', 'data-rest': word, text: `${n} ${word}`, onclick: () => choose(to.key) });
  g.parts.forEach((part, k) => {
    const id = `${g.key}/${k}`;
    const n = part.rows.length;
    const c = part.rows.indexOf(cur);
    const within = c >= 0 || (!!part.last && part.last === cur);
    if (part.head) kids.push(h('p', { class: `st-head${within ? ' on' : ''}`, text: part.head }));
    let from = 0;
    let to = n;
    if (n > STRETCH) {
      const was = within ? S.win.get(id) ?? 0 : 0;
      from = clamp(c < 0 ? was : clamp(was, c - WINDOW + 1, c), 0, n - WINDOW);
      to = from + WINDOW;
      if (within) S.win.set(id, from); else S.win.delete(id);
    }
    if (from > 0) kids.push(rest(from, 'before', part.rows[from - 1]));
    for (const r of part.rows.slice(from, to)) kids.push(rowEl(r));
    if (to < n) kids.push(rest(n - to, 'more', part.rows[to]));
    if (!n && part.none) kids.push(h('p', { class: 'st-none', text: part.none }));
    if (part.last) kids.push(rowEl(part.last));
  });
  const top = box.scrollTop;
  box.replaceChildren(...kids);
  // A row reaches 8 past its words on each side for its band; the words keep their place.
  box.style.setProperty('--w', `${lay.rows.w + 16}px`);
  Object.assign(box.style, { left: `${lay.rows.x - 8}px`, top: `${lay.top}px`, width: `${lay.rows.w + 30}px`, height: `${lay.end - lay.top}px` });
  box.scrollTop = top;
  const el = cur && box.querySelector(`[data-row="${CSS.escape(cur.key)}"]`);
  let a = 0;
  if (el) {
    let first = el;
    while (first.previousElementSibling && !first.previousElementSibling.matches('.st-row')) first = first.previousElementSibling;
    const last = el.nextElementSibling?.matches('.st-rest') ? el.nextElementSibling : el;
    a = first.previousElementSibling ? first.offsetTop : 0;
    const b = last.offsetTop + last.offsetHeight;
    if (a < box.scrollTop + FADE) box.scrollTop = Math.max(0, a - FADE);
    else if (b > box.scrollTop + box.clientHeight - FADE) box.scrollTop = b - box.clientHeight + FADE;
  }
  box.style.paddingBottom = '';
  const y = box.scrollTop;
  const tops = [...box.children].map((x) => x.offsetTop);
  const on = tops.find((t) => t >= y - 0.5);
  const back = tops.filter((t) => t <= y + 0.5).at(-1);
  const to = on != null && (a === 0 || a - on >= FADE) ? on : back;
  if (y > 0 && to != null && Math.abs(to - y) >= 0.5) {
    const max = box.scrollHeight - box.clientHeight;
    if (to > max) box.style.paddingBottom = `${FADE + to - max}px`;
    box.scrollTop = to;
  }
  fadeHead(box);
}

const picksOf = (c) => (c.kind === 'switches' ? c.switches.filter((sw) => sw.op).flatMap((sw) => ON_OFF.map(([v, word]) => ({ v, word, now: sw.now, op: sw.op, again: sw.again })))
  : c.options.map(([v, word]) => ({ v, word, now: c.now, op: c.op, again: c.again })));
// A choice as it is drawn: its number on a key cap and its word, the one it is on in ink.
const choiceEl = (n, word, on) => h('button', { class: `st-choice${on ? ' on' : ''}`, type: 'button', 'data-pick': String(n), onclick: () => pick(n) },
  h('span', { class: 'frame-key', text: String(n) }), h('span', { class: 'frame-label', text: word }));

// The chosen setting: its name, its value (or, while it is changed, its choices or the field), what
// was said about the last change, a sentence only when a read gives one, then its facts.
function drawDetail(lay, r) {
  const box = S.parts.detail;
  const kids = [];
  const e = r && S.editing?.key === r.key ? S.editing : null;
  if (r) {
    kids.push(h('p', { class: 'st-d-name', text: r.name }));
    if (e?.kind === 'choice') {
      kids.push(h('div', { class: 'st-choices' }, ...picksOf(r.change).map((o, i) => choiceEl(i + 1, o.word, o.v === o.now))));
    } else if (e && e.kind !== 'switches') kids.push(S.field);
    else if (!e && r.value) kids.push(h('p', { class: `st-d-value${r.absent ? ' absent' : ''}${r.fault ? ' fault' : ''}${S.busy === r.key ? ' busy' : ''}`, text: r.value }));
    const said = S.said.get(r.key);
    if (said && !e) kids.push(h('p', { class: `st-d-said${said.refused ? ' refused' : ''}`, 'data-said': r.key, text: said.line }));
    if (r.sentence) kids.push(h('p', { class: 'st-d-sentence', text: r.sentence }));
    // A row with switches, while it is changed: each switch as a label and value row at the head
    // of its facts, its choice where a value stands and its sentence under that; the numbers run
    // on from one switch to the next.
    let n = 0;
    const switches = e?.kind !== 'switches' ? [] : r.change.switches.flatMap((sw) => [
      h('dt', { text: sw.name }),
      h('dd', {},
        sw.op ? h('div', { class: 'st-choices' }, ...ON_OFF.map(([v, word]) => choiceEl(++n, word, v === sw.now))) : null,
        sw.sentence ? h('p', { class: 'st-d-sentence', text: sw.sentence }) : null),
    ]);
    const facts = (r.facts ?? []).filter((x) => x && x[0] && x[1]).slice(0, FACTS);
    if (switches.length || facts.length) kids.push(h('dl', { class: `st-facts${switches.length ? ' st-switches' : ''}` }, ...switches, ...facts.flatMap(([k, v, absent]) => [h('dt', { text: k }), h('dd', { class: absent ? 'absent' : null, text: v })])));
  }
  box.replaceChildren(...kids);
  box.dataset.row = r?.key ?? '';
  Object.assign(box.style, { left: `${lay.detail.x}px`, top: `${lay.top}px`, width: `${lay.detail.w}px`, maxHeight: `${lay.end - lay.top}px` });
  if (e && S.field && document.activeElement !== S.field) S.field.focus();
}

// ---------- commands and keys ----------

function commandsOf(r) {
  const e = S.editing;
  if (e?.kind === 'choice' || e?.kind === 'switches') {
    const n = picksOf(r.change).length;
    return [{ id: 'pick', keys: n <= 4 ? Array.from({ length: n }, (_, i) => String(i + 1)) : [`1 to ${n}`], label: 'Pick' }, { id: 'cancel', keys: ['Esc'], label: 'Back' }];
  }
  if (e) return [{ id: 'save', keys: ['Return'], label: e.label ?? 'Save' }, { id: 'cancel', keys: ['Esc'], label: 'Back' }];
  const cmds = [];
  if (S.groups.length > 1) cmds.push({ id: 'groups', keys: ['↑', '↓'], label: 'Groups' });
  if (S.rows.length) cmds.push({ id: 'rows', keys: ['←', '→'], label: 'Settings' });
  if (r && !S.busy) {
    if (r.layer) cmds.push({ id: 'analyse', keys: ['R'], label: 'Analyse again' });
    else if (r.change) cmds.push({ id: 'change', keys: ['Return'], label: r.change.label ?? 'Change' });
  }
  return cmds;
}
function command(id) {
  if (id === 'cancel') { stopEditing(); draw(); return; }
  if (id === 'save') return save();
  if (id === 'change') return change();
  if (id === 'analyse') return analyse();
  if (id === 'groups') return stepGroup(1);
  if (id === 'rows') return stepRow(1);
}

function onKey(ev) {
  if (!S) return;
  // While Settings is open every key is its own; nothing reaches the main screen.
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const k = ev.key;
  // A Return held down does nothing more, so one held from what opened Settings starts nothing here.
  if (k === 'Enter' && ev.repeat) { ev.preventDefault(); return; }
  if (ev.target instanceof HTMLInputElement && ev.target.classList.contains('st-field')) {
    if (k === 'Enter') { ev.preventDefault(); save(); } else if (k === 'Escape') { ev.preventDefault(); stopEditing(); draw(); }
    return;
  }
  const done = () => ev.preventDefault();
  // While a choice is open only its numbers and Esc do anything; while a line is, Return copies it.
  if (S.editing) {
    if (/^[1-9]$/.test(k)) { done(); pick(Number(k)); } else if (k === 'Escape') { done(); stopEditing(); draw(); } else if (k === 'Enter') { done(); save(); }
    return;
  }
  if (k === 'Escape') { done(); return closeSettings(); }
  if (k === 'r' || k === 'R') { done(); return analyse(); }
  if (k === 'ArrowUp') { done(); return stepGroup(-1); }
  if (k === 'ArrowDown') { done(); return stepGroup(1); }
  if (k === 'ArrowLeft') { done(); return stepRow(-1); }
  if (k === 'ArrowRight') { done(); return stepRow(1); }
  if (k === 'Enter') { done(); return change(); }
}

// ---------- choosing ----------

function openGroup(key) {
  if (key === S.open || !S.groups.some((g) => g.key === key)) return;
  S.open = key;
  S.start = null;
  stopEditing();
  S.parts.rows.scrollTop = 0;
  draw();
}
function stepGroup(d) {
  const to = groupsStep(groupsData(S.groups, S.groups.find((g) => g.key === S.open)), d);
  if (to) openGroup(to.row);
}
function choose(key) {
  const i = S.rows.findIndex((r) => r.key === key);
  if (i < 0 || S.rows[i] === S.cur) return;
  S.at[S.open] = { key, i };
  S.start = null;
  stopEditing();
  draw();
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

// Return on the chosen setting: its choices, numbered, or the field with its value, on the right.
// Nothing is sent yet.
function change() {
  const r = S.cur;
  if (!r?.change || S.busy || S.editing || S.start !== null) return;
  S.said.delete(r.key);
  const c = r.change;
  if (c.kind === 'act') return send(r, c.op?.(), c.again);
  S.editing = { key: r.key, kind: c.kind };
  if (c.kind !== 'choice' && c.kind !== 'switches') {
    // What was typed and refused stands in the field again, so a long path is not typed twice.
    S.field = h('input', { class: `st-field${c.kind === 'number' ? ' number' : ''}`, type: 'text', value: S.typed.get(r.key) ?? c.text ?? '', placeholder: c.hint ?? null, maxlength: String(c.max ?? 200), spellcheck: 'false', autocomplete: 'off', 'aria-label': r.name, inputmode: c.kind === 'number' ? 'numeric' : null });
    draw();
    S.field.setSelectionRange(S.field.value.length, S.field.value.length);
    return;
  }
  draw();
  // A folder's switches are read again as they open: the daemon learns a folder's path a while
  // after its chats are first read and says so nowhere else, so the third switch may be there now.
  if (c.kind === 'switches') load(['cc']);
}

// A number key on an open choice: the one it is on already goes back with nothing sent; another is
// sent, once.
function pick(n) {
  const r = S.cur;
  if ((S.editing?.kind !== 'choice' && S.editing?.kind !== 'switches') || !r?.change) return;
  const o = picksOf(r.change)[n - 1];
  if (!o) return;
  stopEditing();
  if (o.v === o.now) { draw(); return; }
  return send(r, o.op(o.v), o.again);
}

// Return in the field: what was typed is sent, once, unless it is what was there.
function save() {
  const r = S.cur;
  const e = S.editing;
  if (e?.kind === 'line') return copyLine(S.field);
  if (!e || e.kind === 'choice' || e.kind === 'switches' || !r?.change) return;
  const text = String(S.field?.value ?? '').trim();
  stopEditing();
  S.typed.delete(r.key);
  if (text === String(r.change.text ?? '').trim()) { draw(); return; }
  return send(r, r.change.op(text), r.change.again, r.change.hint ? text : null);
}

// One owner op through begin and finish, as the Library sends asset_label, or an act with a route of
// its own (`post`); then the reads it changed read again. A refusal shows the daemon's reason where
async function send(r, op, again, typed = null) {
  const me = S;
  me.busy = r.key;
  me.said.delete(r.key);
  draw();
  try {
    const a = await (op ? me.api.act([op]) : me.api.post(...r.change.post));
    // A folder of footage that was taken and then could not be started: the daemon says why here.
    if (a?.ingest?.refused) throw Object.assign(new Error(), { line: a.ingest.refused });
    if (S === me) r.change?.took?.(a, r);
  } catch (e) {
    if (S !== me) return;
    me.busy = null;
    const why = plain(e?.line ?? e?.message ?? '', me.project);
    me.said.set(r.key, { line: r.change.refused?.(why, r) ?? `Not changed. ${why}`.trim(), refused: true });
    if (typed) me.typed.set(r.key, typed);
    draw();
    return;
  }
  if (S !== me) return;
  me.busy = null;
  if (me.editing) draw();
  await load(again);
}

// R on an analysed layer: that layer queued again for every clip, the earlier results kept.
async function analyse() {
  const r = S.cur;
  if (!r?.layer || S.busy) return;
  const me = S;
  if (r.blocked) { me.said.set(r.key, { line: r.blocked, refused: true }); draw(); return; }
  me.busy = r.key;
  me.said.delete(r.key);
  draw();
  try {
    const a = await me.api.post('/api/owner/reanalyse', { project: me.project, layer: r.layer });
    if (S !== me) return;
    const n = Number(a?.queued) || 0;
    const skipped = Number(a?.skipped) || 0;
    me.said.set(r.key, { line: n ? `${plural(n, 'clip')} queued again${skipped ? `, ${skipped} left out (held back or not on this Mac)` : ''}; the earlier results are kept.` : a?.note ? plain(a.note, me.project) : 'Nothing to analyse again.' });
  } catch (e) {
    if (S !== me) return;
    me.said.set(r.key, { line: `Not queued. ${plain(e?.line ?? '', me.project)}`.trim(), refused: true });
  }
  me.busy = null;
  await load(['state', 'analyzers', 'coverage']);
}
