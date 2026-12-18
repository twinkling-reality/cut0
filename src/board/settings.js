//
// Reads, all from this daemon only: /api/board/state (the film's title and settings, its clips, its
import { h } from './view.js';
import { frameOf, frameBar, frameLine, viewsRow } from './frame.js';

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
const WAITS = [0, 30, 60, 120, 300, 600, 900, 1800, 3600];
// The layers POST /api/owner/reanalyse takes (ingest.mjs reanalyseLayer), in plain words, with the
// kinds of clip each reads.
const LAYERS = [
  ['speech', 'Speech', ['video', 'audio'], 'Writes down the words said in each clip with their times, on this Mac with Apple\'s speech recogniser.'],
  ['sound', 'Sound', ['video', 'audio'], 'Names the sounds heard in each clip, such as speech, music, wind and traffic, on this Mac.'],
  ['vision', 'Pictures', ['video', 'image'], 'Names what is seen in each clip and counts the people in frame, on this Mac with Apple Vision.'],
  ['faces', 'Faces', ['video', 'image'], 'Finds faces in each clip on this Mac, without names, while Find faces is on.'],
  ['motion', 'Motion', ['video'], 'Measures how much each frame changes from the one before, to tell held shots from moving ones.'],
  ['loudness', 'Loudness', ['video', 'audio'], 'Measures how loud each clip is over its length.'],
  ['music', 'Beats', ['audio', 'video'], 'Finds the beats and the changes in each song, to cut on them.'],
  ['segment', 'Moments', ['video', 'audio'], 'Cuts each clip into moments from what the other layers found in it.'],
  ['meta', 'Camera and date', ['video', 'image', 'audio'], 'Reads from each file the camera it was shot on and when and where it was taken.'],
  ['prints', 'Frame lookup', ['video', 'image'], 'Keeps a print of the frames, so a screenshot can be traced back to its clip and time.'],
];
const AGENTS_SHOWN = 12;
const ACTIVE_MS = 10 * 60 * 1000;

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
const dayOf = (t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? null : `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const whenOf = (t, now = Date.now()) => {
  const ms = now - Date.parse(t);
  if (!Number.isFinite(ms)) return null;
  if (ms < 60000) return 'now';
  if (ms < 3600000) return `${Math.floor(ms / 60000)} min ago`;
  if (ms < 86400000) return `${Math.floor(ms / 3600000)} h ago`;
  return dayOf(t);
};
// A model as a film person says it: "claude-opus-4-5-20251101" as Opus 4.5; any other as given.
const modelOf = (m) => {
  if (typeof m !== 'string' || !m.trim()) return null;
  const x = /claude-(?:(\d+)-(\d+)-)?(opus|sonnet|haiku|fable)(?:-(\d+)(?:-(\d{1,2}))?)?/i.exec(m);
  if (!x) return m.trim();
  const name = x[3][0].toUpperCase() + x[3].slice(1).toLowerCase();
  const ver = x[4] ? `${x[4]}${x[5] ? `.${x[5]}` : ''}` : x[1] ? `${x[1]}.${x[2]}` : '';
  return ver ? `${name} ${ver}` : name;
};
// A Claude Code folder's name (the working folder's path with its slashes as dashes) without the
// home folder in front: "-Users-me-dev-film" as "dev-film".
const folderName = (n) => String(n ?? '').replace(/^-Users-[^-]+-/, '').replace(/^-/, '') || String(n ?? '');


const SWITCH = (v) => (v ? 'On' : 'Off');
const SETTING = {
  'share.speech': { label: 'Read what is said in the footage', value: SWITCH,
    what: 'On, every agent connected to this film can read the words said in its footage, line by line with their times; an agent\'s model may run in the cloud, so those words leave this Mac when it reads them.' },
  'share.private': { label: 'Read private names and notes', value: SWITCH,
    what: 'On, every agent connected to this film can read what is kept private: the names of people and places, the names of your Final Cut projects and events, your notes and decisions; an agent\'s model may run in the cloud, so they leave this Mac when it reads them.' },
  'agent.film_parts': { label: 'Change the film\'s parts and versions', value: SWITCH,
    what: 'On, a connected agent may regroup your Final Cut projects into the film\'s parts and their versions even after you have arranged or ruled on them yourself; off, it may only until you have.' },
  'vision.faces': { label: 'Find faces', value: SWITCH,
    what: 'On, cut0 looks for faces in the clips on this Mac with Apple Vision, without names and never in a clip you hold back; off, no face is looked for.' },
  'run.route': { label: 'Where cut0\'s own agent runs', value: (v) => (v === 'fireworks' ? 'Fireworks, Nexus Auto' : 'Anthropic'),
    what: 'At Fireworks, the runs cut0 starts for this film send their model calls to Fireworks, where Nexus Auto picks the model for each turn and no Anthropic login goes along; the change is refused while either reading switch is on, and a run then starts only if cut0 was started with its Fireworks key and Providers a run may use is not Anthropic only.' },
  'run.provider': { label: 'Providers a run may use', value: (v) => (v === 'anthropic' ? 'Anthropic only' : 'Any provider'),
    what: 'At Anthropic only, a run whose model calls would go anywhere else, Fireworks included, is refused before it starts and ended if its first answer says so; at Any provider, a run goes where cut0\'s own agent runs.' },
  'run.versions_max': { label: 'Most versions a run makes', value: (v) => String(v),
    what: 'The most versions one run may make, whatever its plan asks for.' },
  'run.start_after_s': { label: 'A planned run starts', value: (v) => (Number(v) > 0 ? `After ${span(v)}` : 'When you say go'),
    what: 'How long a planned run waits for you before it starts by itself; at When you say go it waits for your go.' },
  'run.critic': { label: 'Check versions before showing them', value: SWITCH,
    what: 'On, each version a run makes is checked against the craft checks and the measured references before it is shown to you.' },
  'run.keep_awake': { label: 'Keep the Mac awake during runs', value: SWITCH,
    what: 'On, cut0 keeps this Mac from sleeping while a run is going.' },
};
const flipped = (name, v) => {
  const kind = ALLOWED[name];
  if (kind === 'boolean' || typeof v === 'boolean') return !v;
  if (Array.isArray(kind)) return kind[(kind.indexOf(v) + 1) % kind.length];
  return v;
};
const stepsOf = (name) => {
  const k = ALLOWED[name];
  if (name === 'run.start_after_s') return WAITS;
  return Array.from({ length: k.max - k.min + 1 }, (_, i) => k.min + i);
};

// value as the screen shows it, the film's id as "this film".
function plain(line, project) {
  let s = String(line ?? '').replace(/^Refused:\s*/, '').trim();
  for (const name of Object.keys(SETTING).sort((a, b) => b.length - a.length)) {
    const esc = name.replace('.', '\\.');
    s = s.replace(new RegExp(`\\b${esc}(?: "([a-z]+)")?`, 'g'), (_, v) => `"${SETTING[name].label}"${v ? ` at ${SETTING[name].value(v)}` : ''}`);
  }
  if (project) s = s.replace(new RegExp(`\\bfor ${project.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), 'for this film');
  s = s.replace(/"(anthropic|fireworks)"/g, (_, v) => (v === 'fireworks' ? 'Fireworks' : 'Anthropic'));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------- open and close ----------

// Opens Settings over the board: `api` the board's daemon calls, `project` the film, `title` its
export async function openSettings(hostOrDeps, maybeDeps) {
  const host = hostOrDeps instanceof Element ? hostOrDeps : document.body;
  const { api, project, title = null, closed = () => {} } = (hostOrDeps instanceof Element ? maybeDeps : hostOrDeps) ?? {};
  if (S || !project || !api) return;
  S = {
    api, project, title, closed, host,
    d: {}, failed: new Set(),
    open: 'film', focus: 'groups', rcur: { film: 0, footage: 0, agents: 0, runs: 0, connected: 0, other: 0 },
    unfold: new Set(), editing: null, said: new Map(), busy: null,
  };
  const me = S;
  await styled();
  if (S !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  await load();
}

export function closeSettings() {
  if (!S) return;
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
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
  cc: () => '/api/board/claude-code',
  lanes: () => '/api/board/lanes',
  agents: () => '/api/board/agents',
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
    drawSoon();
  }));
}

let soon = 0;
function drawSoon() { if (!soon) soon = requestAnimationFrame(() => { soon = 0; draw(); }); }

// ---------- the rows ----------

const projectOf = () => (S.d.state?.projects ?? []).find((p) => p.id === S.project) ?? null;
const settingOf = (name) => { const v = projectOf()?.settings?.[name]; return v === undefined ? DEFAULTS[name] : v; };

const isSet = (name) => projectOf()?.settings?.[name] !== undefined;
const waiting = (k) => !S.d[k] && !S.failed.has(k);
const unread = (k) => (S.failed.has(k) ? 'Could not be read' : null);

function settingRow(name) {
  const m = SETTING[name];
  const kind = ALLOWED[name];
  const v = settingOf(name);
  return {
    key: name, label: m.label, value: S.d.state ? m.value(v) : '', what: m.what, setting: name,
    change: Array.isArray(kind) || kind === 'boolean' ? 'flip' : 'pick',
    facts: S.d.state && !isSet(name) ? [['', 'Never changed: this is how cut0 starts.']] : [],
  };
}

function groupsOf() {
  const p = projectOf();
  const st = S.d.state;
  const counts = p?.assets ?? {};
  const jobs = st?.jobs?.by_kind ?? {};
  const film = [];
  const title = p?.title ?? S.title ?? '';
  film.push({ key: 'title', label: 'Title', value: st ? title : '', pale: st && !title ? 'None yet' : null, what: 'The film\'s name, as every view and every agent reads it.', change: 'text', text: title, max: 200, read: 'state' });
  const premise = S.d.explain?.film?.premise?.text ?? null;
  film.push({ key: 'premise', label: 'Premise', value: premise ?? '', full: premise, pale: S.d.explain && !premise ? 'None yet' : unread('explain'), what: 'One sentence on what the film is about; agents read it as the film\'s brief.', change: 'text', text: premise ?? '', max: 400, read: 'explain' });
  const f = S.d.film;
  const found = f?.projects?.length ?? 0;
  const chosen = f?.chosen?.length ?? 0;
  film.push({ key: 'fcp', label: 'Final Cut projects', value: f ? (!found ? '' : chosen ? `${chosen} in the film, ${found} found` : `None chosen, ${found} found`) : '', pale: f && !found ? 'None found' : unread('film'), what: 'The Final Cut projects cut0 read from your library, and how many of them make up the film.' });

  const footage = [];
  const clips = counts.video ?? 0;
  const others = [counts.image ? plural(counts.image, 'still') : null, counts.audio ? plural(counts.audio, 'sound') : null].filter(Boolean);
  footage.push({ key: 'clips', label: 'Clips', value: st ? [String(clips), ...others].join(', ') : '', what: 'Every clip cut0 holds for this film.' });
  const folders = S.d.folders?.folders ?? [];
  const open = S.unfold.has('folders');
  footage.push({ key: 'folders', label: 'Folders', value: S.d.folders ? String(folders.length) : '', pale: unread('folders'), what: 'The folders on this Mac that cut0 takes the film\'s clips from.', change: folders.length ? 'unfold' : null, unfolded: open });
  if (open) for (const x of folders) footage.push({ key: `folder:${x.id ?? x.path}`, label: x.name || x.path, value: String(x.count ?? 0), sub: true, full: x.path, whole: true, what: `${plural(x.count ?? 0, 'clip')} of this film come from this folder.` });
  footage.push(settingRow('vision.faces'));
  footage.push({ head: 'Analysed' });
  const inv = S.d.analyzers?.analyzers ?? [];
  const layerRows = [];
  for (const [layer, word, types, what] of LAYERS) {
    const groups = inv.filter((g) => g.extractor === `cut0.${layer}`).sort((a, b) => String(b.last_time ?? '').localeCompare(String(a.last_time ?? '')));
    const j = jobs[layer] ?? {};
    const going = (j.running ?? 0) + (j.queued ?? 0);
    if (!groups.length && !going) continue;
    const total = types.reduce((s, t) => s + (counts[t] ?? 0), 0);
    const now = groups[0];
    const version = now ? String(now.version ?? now.tool ?? '').replace(/;\s*/g, ', ') : '';
    const facts = [];
    if (now) {
      facts.push(['Analyser', [now.tool, version].filter(Boolean).join(', ')]);
      facts.push(['Last run', `${dayOf(now.last_time) ?? ''}${now.runs ? `, ${plural(now.runs, 'run')}` : ''}`]);
    }
    for (const g of groups.slice(1, 4)) facts.push(['Earlier', `${String(g.version ?? g.tool ?? '').replace(/;\s*/g, ', ')}: ${plural(g.assets, 'clip')}, ${dayOf(g.last_time) ?? ''}`]);
    if (groups.length > 4) facts.push(['', `and ${groups.length - 4} earlier versions`]);
    if (going) facts.push(['Now', `analysing ${plural(going, 'clip')}${j.running ? `, ${j.running} at work` : ''}`]);
    layerRows.push({
      key: `layer:${layer}`, layer, label: word, value: now ? `${now.assets} of ${plural(total, 'clip')}` : 'Not yet',
      note: going ? `analysing, ${going} to go` : version.split(',')[0], what, facts, change: 'analyse',
      blocked: layer === 'faces' && settingOf('vision.faces') !== true ? 'Find faces is off, so faces are not looked for again.' : null,
    });
  }
  if (layerRows.length) footage.push(...layerRows);
  else footage.push({ pale: waiting('analyzers') ? '' : unread('analyzers') ?? 'Nothing analysed yet' });

  const agents = [settingRow('share.speech'), settingRow('share.private'), settingRow('agent.film_parts')];
  const runs = ['run.route', 'run.provider', 'run.versions_max', 'run.start_after_s', 'run.critic', 'run.keep_awake'].map(settingRow);

  const connected = [{ head: 'Claude Code folders' }];
  const cc = S.d.cc;
  const ccFolders = (cc?.folders ?? []).slice().sort((a, b) => Number(!!b.on) - Number(!!a.on) || a.name.localeCompare(b.name));
  if (!cc) connected.push({ pale: unread('cc') ?? '' });
  else if (!ccFolders.length) connected.push({ pale: cc.found === false ? 'No Claude Code folders on this Mac' : 'No Claude Code folders yet' });
  for (const x of ccFolders) {
    const theirs = x.on && x.project && x.project !== S.project;
    connected.push({
      key: `cc:${x.name}`, folder: x.name, label: folderName(x.name), whole: true, value: x.skipped ? 'Never read' : x.on ? 'On' : 'Off',
      full: x.name,
      what: x.skipped ? 'cut0 runs its own agents in this folder, so it is never read here.' : 'On, cut0 reads the Claude Code sessions in this folder on this Mac and shows their agents\' steps as work on this film; their prompts and their own words are not read.',
      facts: [x.sessions != null ? ['Sessions', String(x.sessions)] : null, x.on && x.since ? ['Since', dayOf(x.since)] : null, theirs ? ['Film', 'Followed for another film'] : null].filter(Boolean),
      change: x.skipped ? null : 'connector', on: !!x.on,
    });
  }
  connected.push({ head: 'Agents connected now' });
  const lanes = S.d.lanes?.lanes;
  const now = Date.now();
  const titles = new Map((S.d.agents?.agents ?? []).filter((a) => a?.lane && typeof a.title === 'string' && a.title.trim()).map((a) => [a.lane, a.title.trim()]));
  const live = (lanes ?? []).filter((l) => (l.tokens?.live ?? 0) > 0 || (l.last_call && now - Date.parse(l.last_call) < ACTIVE_MS))
    .sort((a, b) => String(b.last_call ?? '').localeCompare(String(a.last_call ?? '')));
  if (!lanes) connected.push({ pale: unread('lanes') ?? '' });
  else if (!live.length) connected.push({ pale: 'No agent is connected now' });
  for (const l of live.slice(0, AGENTS_SHOWN)) {
    const title = titles.get(l.lane) ?? (typeof l.work?.scene_name === 'string' && l.work.scene_name.trim() ? l.work.scene_name.trim() : null) ?? 'Untitled agent';
    const client = l.client && typeof l.client === 'object' ? [l.client.name, l.client.version].filter(Boolean).join(' ') : null;
    connected.push({
      key: `lane:${l.lane}`, label: title, whole: true, value: modelOf(l.model) ?? 'Model not said',
      what: 'Connected to cut0 now; what it may read and change is set under Agents may.',
      facts: [client ? ['Client', client] : null, l.first_call ? ['First call', dayOf(l.first_call)] : null, l.last_call ? ['Last call', whenOf(l.last_call, now)] : null].filter(Boolean),
    });
  }
  if (live.length > AGENTS_SHOWN) connected.push({ pale: `and ${live.length - AGENTS_SHOWN} more` });

  const other = Object.keys(projectOf()?.settings ?? {}).filter((n) => !SETTING[n]).sort().map((n) => {
    const v = projectOf().settings[n];
    return { key: `other:${n}`, label: n, value: typeof v === 'boolean' ? SWITCH(v) : typeof v === 'string' || typeof v === 'number' ? String(v) : JSON.stringify(v),
      what: 'cut0 has this setting; this screen does not describe it yet.', setting: n, change: typeof v === 'boolean' ? 'flip' : null, whole: true };
  });
  return [
    { key: 'film', title: 'Film', rows: film },
    { key: 'footage', title: 'Footage', rows: footage },
    { key: 'agents', title: 'Agents may', rows: agents },
    { key: 'runs', title: 'Runs', rows: runs },
    { key: 'connected', title: 'Connected', rows: connected },
    ...(other.length ? [{ key: 'other', title: 'Other', rows: other }] : []),
  ];
}
const choosable = (g) => g.rows.filter((r) => r.key);

// ---------- the page ----------

function build() {
  const el = h('section', { class: 'settings', 'aria-label': 'Settings' },
    h('header', { class: 'st-top' }), h('nav', { class: 'st-groups' }), h('div', { class: 'st-rows' }), h('div', { class: 'st-detail' }), h('div', { class: 'st-commands' }));
  S.host.append(el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  S.el = el;
  S.parts = { top: el.querySelector('.st-top'), groups: el.querySelector('.st-groups'), rows: el.querySelector('.st-rows'), detail: el.querySelector('.st-detail'), commands: el.querySelector('.st-commands') };
}

function layoutOf(W, H) {
  const fr = frameOf(W, H);
  const groupsW = Math.round(clamp(0.12 * W, 176, 200));
  const rx = fr.left + groupsW + 28;
  const rw = Math.round(clamp(0.34 * W, 320, 460));
  const dx = rx + rw + 56;
  return { fr, top: fr.top, end: fr.barTop - 24, groups: { x: fr.left, w: groupsW }, rows: { x: rx, w: rw }, detail: { x: dx, w: fr.right - dx } };
}

function draw() {
  if (!S?.el) return;
  const lay = layoutOf(innerWidth, innerHeight);
  S.lay = lay;
  const P = S.parts;
  const name = projectOf()?.title ?? S.title ?? '';
  // The film's name as on the film; SETTINGS is said once, in the row of views.
  frameLine(P.top, lay.fr, [h('span', { class: 'frame-title', text: name })], viewsRow('settings'));
  const groups = groupsOf();
  S.groups = groups;
  const g = groups.find((x) => x.key === S.open) ?? groups[0];
  const rows = choosable(g);
  S.rcur[g.key] = clamp(S.rcur[g.key] ?? 0, 0, Math.max(0, rows.length - 1));
  const cur = rows[S.rcur[g.key]] ?? null;
  S.cur = cur;
  drawGroups(lay, groups);
  drawRows(lay, g, cur);
  drawDetail(lay, cur);
  drawCommands(lay, cur);
}

function drawGroups(lay, groups) {
  const kids = groups.map((g) => h('button', { class: `st-group${S.open === g.key ? ' open' : ''}${S.focus === 'groups' && S.open === g.key ? ' cur' : ''}`, type: 'button', 'data-group': g.key,
    onclick: () => { S.open = g.key; S.focus = 'groups'; S.editing = null; draw(); } }, h('span', { class: 'st-group-title', text: g.title })));
  S.parts.groups.replaceChildren(...kids);
  Object.assign(S.parts.groups.style, { left: `${lay.groups.x}px`, top: `${lay.top}px`, width: `${lay.groups.w}px`, maxHeight: `${lay.end - lay.top}px` });
}

function valueOf(r) {
  if (S.editing?.key === r.key && S.editing.kind === 'text') {
    return h('input', { class: 'st-field', type: 'text', value: S.editing.value, maxlength: String(r.max ?? 200), spellcheck: 'false', autocomplete: 'off', 'aria-label': r.label });
  }
  if (S.editing?.key === r.key && S.editing.kind === 'pick') {
    return h('span', { class: 'st-value st-picking', text: SETTING[r.setting].value(S.editing.value) });
  }
  if (r.pale && !r.value) return h('span', { class: 'st-value pale', text: r.pale });
  return h('span', { class: 'st-value' }, r.value, r.note ? h('span', { class: 'st-note', text: r.note }) : null);
}

function drawRows(lay, g, cur) {
  const box = S.parts.rows;
  const kids = [];
  for (const r of g.rows) {
    if (r.head) { kids.push(h('p', { class: 'st-head', text: r.head })); continue; }
    if (!r.key) { if (r.pale) kids.push(h('p', { class: 'st-pale', text: r.pale })); continue; }
    const on = cur && r.key === cur.key;
    kids.push(h('button', { 'data-whole': r.whole ? '' : null, class: `st-row${r.sub ? ' sub' : ''}${on ? ' chosen' : ''}${on && S.focus === 'rows' ? ' cur' : ''}${S.busy === r.key ? ' busy' : ''}`, type: 'button', 'data-row': r.key,
      onclick: () => { if (S.editing && S.editing.key !== r.key) S.editing = null; S.focus = 'rows'; S.rcur[g.key] = choosable(g).findIndex((x) => x.key === r.key); draw(); } },
    h('span', { class: 'st-label', text: r.label }), valueOf(r)));
    const said = S.said.get(r.key);
    if (said) kids.push(h('p', { class: `st-said${said.refused ? ' refused' : ''}`, 'data-said': r.key, text: said.line }));
  }
  const top = box.scrollTop;
  box.replaceChildren(...kids);
  box.scrollTop = top;
  Object.assign(box.style, { left: `${lay.rows.x}px`, top: `${lay.top}px`, width: `${lay.rows.w}px`, maxHeight: `${lay.end - lay.top}px` });
  const input = box.querySelector('.st-field');
  if (input && document.activeElement !== input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  const el = cur && box.querySelector(`[data-row="${CSS.escape(cur.key)}"]`);
  if (el) {
    const said = box.querySelector(`[data-said="${CSS.escape(cur.key)}"]`);
    const a = el.offsetTop;
    const b = (said ?? el).offsetTop + (said ?? el).offsetHeight;
    if (a < box.scrollTop) box.scrollTop = a;
    else if (b > box.scrollTop + box.clientHeight - 32) box.scrollTop = b - box.clientHeight + 32;
  }
}

function drawDetail(lay, r) {
  const kids = [];
  if (r) {
    kids.push(h('p', { class: 'st-d-label', text: r.label }));
    const v = S.editing?.key === r.key && S.editing.kind === 'pick' ? SETTING[r.setting].value(S.editing.value) : r.full ?? (r.value ? [r.value, r.note].filter(Boolean).join(', ') : r.pale);
    if (v) kids.push(h('p', { class: `st-d-value${r.full || r.value ? '' : ' pale'}`, text: v }));
    kids.push(h('p', { class: 'st-d-what', text: r.what }));
    const facts = (r.facts ?? []).filter((x) => x && x[1] && x[0]);
    if (facts.length) kids.push(h('dl', { class: 'st-facts' }, ...facts.flatMap(([k, x]) => [h('dt', { text: k }), h('dd', { text: x })])));
    for (const [, x] of (r.facts ?? []).filter((y) => y && y[1] && !y[0])) kids.push(h('p', { class: 'st-d-note', text: x }));
  }
  S.parts.detail.replaceChildren(...kids);
  Object.assign(S.parts.detail.style, { left: `${lay.detail.x}px`, top: `${lay.top}px`, width: `${lay.detail.w}px`, maxHeight: `${lay.end - lay.top}px` });
}

// ---------- commands and keys ----------

function commandsOf(r) {
  const out = { id: 'back', keys: ['Esc'], label: 'Film' };
  if (S.editing?.kind === 'text') return [{ id: 'save', keys: ['Return'], label: 'Save' }, { id: 'cancel', keys: ['Esc'], label: 'Cancel' }];
  if (S.editing?.kind === 'pick') return [{ id: 'step', keys: ['↑', '↓'], label: 'Change' }, { id: 'save', keys: ['Return'], label: 'Save' }, { id: 'cancel', keys: ['Esc'], label: 'Cancel' }];
  const cmds = [{ id: 'side', keys: ['←', '→'], label: S.focus === 'groups' ? 'Rows' : 'Groups' }];
  if (S.focus === 'rows' && r && !S.busy) {
    if (r.change === 'analyse') cmds.push({ id: 'analyse', keys: ['R'], label: 'Analyse again' });
    else if (r.change === 'unfold') cmds.push({ id: 'change', keys: ['Return'], label: r.unfolded ? 'Close' : 'Open' });
    else if (r.change) cmds.push({ id: 'change', keys: ['Return'], label: 'Change' });
  }
  cmds.push(out);
  return cmds;
}
function drawCommands(lay, r) {
  frameBar(S.parts.commands, lay.fr, commandsOf(r), command);
}
function command(id) {
  if (id === 'back') return closeSettings();
  if (id === 'cancel') { S.editing = null; draw(); return; }
  if (id === 'save') return save();
  if (id === 'change') return change();
  if (id === 'analyse') return analyse();
  if (id === 'step') return step(1);
  if (id === 'side') { S.focus = S.focus === 'groups' ? 'rows' : 'groups'; draw(); }
}

function onKey(ev) {
  if (!S) return;
  // While Settings is open every key is its own; nothing reaches the main screen.
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const k = ev.key;
  if (ev.target instanceof HTMLInputElement && ev.target.classList.contains('st-field')) {
    if (S.editing) S.editing.value = ev.target.value;
    if (k === 'Enter') { ev.preventDefault(); save(); } else if (k === 'Escape') { ev.preventDefault(); S.editing = null; draw(); }
    return;
  }
  const done = () => ev.preventDefault();
  if (S.editing?.kind === 'pick') {
    if (k === 'ArrowUp' || k === 'ArrowRight') { done(); step(1); } else if (k === 'ArrowDown' || k === 'ArrowLeft') { done(); step(-1); } else if (k === 'Enter') { done(); save(); } else if (k === 'Escape') { done(); S.editing = null; draw(); }
    return;
  }
  if (k === 'Escape') { done(); closeSettings(); return; }
  if (k === 'r' || k === 'R') { done(); if (S.focus === 'rows' && S.cur?.change === 'analyse') analyse(); return; }
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(k)) return;
  done();
  const g = S.groups.find((x) => x.key === S.open);
  if (S.focus === 'groups') {
    const i = S.groups.indexOf(g);
    if (k === 'ArrowUp' || k === 'ArrowDown') S.open = S.groups[clamp(i + (k === 'ArrowUp' ? -1 : 1), 0, S.groups.length - 1)].key;
    else if ((k === 'ArrowRight' || k === 'Enter') && choosable(g).length) S.focus = 'rows';
    draw();
    return;
  }
  if (k === 'ArrowLeft') { S.focus = 'groups'; draw(); return; }
  if (k === 'ArrowUp' || k === 'ArrowDown') {
    S.rcur[g.key] = clamp(S.rcur[g.key] + (k === 'ArrowUp' ? -1 : 1), 0, choosable(g).length - 1);
    draw();
    return;
  }
  if (k === 'Enter') change();
}

// ---------- changes ----------

function step(d) {
  const e = S.editing;
  if (!e || e.kind !== 'pick') return;
  const steps = stepsOf(e.setting);
  let i = steps.indexOf(e.value);
  if (i < 0) i = steps.findIndex((x) => x > e.value) - (d > 0 ? 1 : 0);
  e.value = steps[clamp(i + d, 0, steps.length - 1)];
  draw();
}

function change() {
  const r = S.cur;
  if (S.focus !== 'rows' || !r || !r.change || S.busy) return;
  S.said.delete(r.key);
  if (r.change === 'unfold') { if (S.unfold.has(r.key)) S.unfold.delete(r.key); else S.unfold.add(r.key); draw(); return; }
  if (r.change === 'analyse') return;
  if (r.change === 'text') { S.editing = { key: r.key, kind: 'text', value: r.text ?? '' }; draw(); return; }
  if (r.change === 'pick') { S.editing = { key: r.key, kind: 'pick', setting: r.setting, value: settingOf(r.setting), was: settingOf(r.setting) }; draw(); return; }
  if (r.change === 'flip') return send(r, { op: 'setting', project: S.project, name: r.setting, value: flipped(r.setting, settingOf(r.setting)) }, ['state']);
  if (r.change === 'connector') return send(r, r.on ? { op: 'connector', folder: r.folder, on: false } : { op: 'connector', folder: r.folder, on: true, project: S.project }, ['cc']);
}

function save() {
  const e = S.editing;
  if (!e) return;
  const r = S.cur?.key === e.key ? S.cur : null;
  S.editing = null;
  if (!r) { draw(); return; }
  if (e.kind === 'pick') {
    if (e.value === e.was) { draw(); return; }
    return send(r, { op: 'setting', project: S.project, name: e.setting, value: e.value }, ['state']);
  }
  const text = String(S.parts.rows.querySelector('.st-field')?.value ?? e.value).trim();
  if (text === (r.text ?? '').trim()) { draw(); return; }
  if (r.key === 'title') return send(r, { op: 'project_title', project: S.project, title: text }, ['state']);
  if (r.key === 'premise') return send(r, { op: 'project_premise', project: S.project, premise: text || null }, ['explain']);
  draw();
}

async function send(r, op, again) {
  const me = S;
  me.busy = r.key;
  draw();
  try {
    await me.api.act([op]);
  } catch (e) {
    if (S !== me) return;
    me.busy = null;
    me.said.set(r.key, { line: `Not changed. ${plain(e?.line ?? e?.message ?? '', me.project)}`.trim(), refused: true });
    draw();
    return;
  }
  if (S !== me) return;
  me.busy = null;
  await load(again);
}

// R on an analysed layer: that layer queued again for every clip, the earlier results kept.
async function analyse() {
  const r = S.cur;
  if (!r || r.change !== 'analyse' || S.busy) return;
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
  await load(['state', 'analyzers']);
}
