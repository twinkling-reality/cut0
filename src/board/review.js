// Review: what cut0's checks found in the cut, and the notes on the film, opened over the board and
//
import { h } from './view.js';
import { frameOf, frameBar, frameLine } from './frame.js';

let R = null;
export const reviewOpen = () => !!R;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// A place in the film: 2:14, or 1:02:14 past an hour.
const time = (t) => {
  const s = Math.max(0, Math.round(Number(t) || 0));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
};
// An amount of time: 0.4 s, 42 s, 18 min.
const span = (t) => {
  const s = Math.max(0, Number(t) || 0);
  if (s < 10) return `${Math.round(s * 10) / 10} s`;
  if (s < 60) return `${Math.round(s)} s`;
  return `${Math.round(s / 60)} min`;
};
const one = (v) => Math.round(Math.abs(Number(v) || 0) * 10) / 10;
const plural = (n, a, many = `${a}s`) => `${n} ${n === 1 ? a : many}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const when = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const JOIN = { audio: 'Between two clips', cut: 'Between two clips', scene: 'Between two parts', song: 'Between two songs' };
const frames = (n) => plural(Math.round(Math.abs(n)), 'frame');

const KINDS = {
  off_beat_cuts: {
    name: 'Cuts off the beat',
    say: (f, at) => (num(f.offset_frames) != null ? `The cut${at ? ` at ${at}` : ''} lands ${frames(f.offset_frames)} ${f.offset_frames < 0 ? 'before' : 'after'} the nearest beat of the music.` : `The cut${at ? ` at ${at}` : ''} has no beat near it.`),
    looks: 'A cut that lands more than 2 frames away from the nearest beat of the music playing under it.',
    line: (f) => (num(f.offset_frames) != null ? `${frames(f.offset_frames)} ${f.offset_frames < 0 ? 'before' : 'after'} the beat` : 'No beat near this cut'),
    rows: (f) => [
      num(f.offset_frames) != null && ['Off by', `${frames(f.offset_frames)} ${f.offset_frames < 0 ? 'before' : 'after'} the beat`],
      num(f.offset_s) != null && ['That is', `${one(f.offset_s)} s`],
      num(f.nearest_beat_s) != null && ['Beat at', time(f.nearest_beat_s)],
    ],
  },
  join_level_jump: {
    name: 'Level jumps at a join',
    looks: 'Where one clip, part or song meets the next, the sound level changes by more than 8 LU in an instant.',
    say: (f, at) => { const d = f.detail ?? f; return `${at ? `At ${at} the` : 'The'} sound gets ${one(d.delta_lu)} LU ${d.delta_lu < 0 ? 'quieter' : 'louder'} in an instant, ${(JOIN[d.join_kind] ?? 'at a join').toLowerCase()}.`; },
    line: (f) => { const d = f.detail ?? f; return `${one(d.delta_lu)} LU ${d.delta_lu < 0 ? 'quieter' : 'louder'}${d.join_kind === 'song' ? ' at a song change' : d.join_kind === 'scene' ? ' into a new part' : ''}`; },
    rows: (f) => { const d = f.detail ?? f; return [
      ['Jump', `${one(d.delta_lu)} LU ${d.delta_lu < 0 ? 'quieter' : 'louder'}`],
      JOIN[d.join_kind] && ['Join', JOIN[d.join_kind]],
    ]; },
  },
  loudness_jumps: {
    name: 'Loudness jumps',
    looks: 'Where one clip or part meets the next, the sound level changes by more than 8 LU in an instant.',
    line: (f) => `${one(f.delta_lu)} LU ${f.delta_lu < 0 ? 'quieter' : 'louder'} at a cut`,
    rows: (f) => [['Jump', `${one(f.delta_lu)} LU ${f.delta_lu < 0 ? 'quieter' : 'louder'}`], JOIN[f.boundary] && ['Join', JOIN[f.boundary]]],
  },
  gaps: {
    name: 'Gaps',
    say: (f, at) => `A gap of ${span(f.duration_s)} on the main storyline${at ? ` at ${at}` : ''}: nothing plays there.`,
    looks: 'An empty stretch on the main storyline, where nothing plays and the picture goes black.',
    line: (f) => `Gap of ${span(f.duration_s)}`,
    rows: (f) => [['Length', `${span(f.duration_s)}${num(f.frames) != null ? `, ${frames(f.frames)}` : ''}`]],
  },
  flash_frames: {
    name: 'Flash frames',
    looks: 'A clip shorter than 4 frames: too short to read as a shot, it flashes past.',
    line: (f) => `A clip of only ${frames(f.frames)}`,
    rows: (f) => [['Length', frames(f.frames)]],
  },
  duplicate_footage: {
    name: 'Footage used twice',
    looks: 'The same stretch of one clip appears twice in the film.',
    line: (f) => `The same ${span(f.detail?.overlap?.duration_s)} of a clip is used twice${f.detail?.same_scene ? ' in one part' : ''}`,
    rows: (f) => [
      ['Shared', span(f.detail?.overlap?.duration_s)],
      f.ranges?.[1] && ['Again at', `${time(f.ranges[1].film_in_s)}${f.ranges[1].scene_name ? ` in ${f.ranges[1].scene_name}` : ''}`],
    ],
  },
  adjacent_same_moment: {
    name: 'Same moment twice',
    say: (f, at) => `Two clips in a row${at ? ` at ${at}` : ''} show the same moment${reasonOf(f) ? `: ${reasonOf(f)}` : ''}.`,
    looks: 'Two clips back to back that show the same moment: the same stretch of one clip, one detected moment, or two takes within 3 s with the same words.',
    line: (f) => sameShort(reasonOf(f)),
    rows: (f) => [reasonOf(f) && ['Why', cap(reasonOf(f))]],
  },
  weak_drop_pick: {
    name: 'Drop on a quiet shot',
    looks: 'A drop, lift or accent in the song lands on a still or quiet shot, or on a gap.',
    line: (f) => `The song's ${f.detail?.mark_kind ?? 'drop'} lands on a low-energy shot`,
    rows: (f) => [['Mark', cap(f.detail?.mark_kind ?? 'drop')], reasonOf(f) && ['Why', cap(reasonOf(f))]],
  },
  song_fade_cut: {
    name: 'Song change by fade',
    looks: 'One song fades out and the next fades in with nothing carrying across: no crossfade and no bridge.',
    line: (f) => `Song fades out over ${span(f.detail?.fade_out_s)}, the next fades in over ${span(f.detail?.fade_in_s)}`,
    rows: (f) => [['Fade out', span(f.detail?.fade_out_s)], ['Fade in', span(f.detail?.fade_in_s)], num(f.detail?.gap_s) && ['Silence', span(f.detail.gap_s)]],
  },
  camera_clash: {
    name: 'Camera jump',
    looks: "A cut from one camera's footage to another's with no transition, sound bridge or music carrying it.",
    line: (f) => `Cut from ${f.detail?.from_camera ?? 'one camera'} to ${f.detail?.to_camera ?? 'another'} with nothing carrying it`,
    rows: (f) => [['From', f.detail?.from_camera], ['To', f.detail?.to_camera]],
  },
  placeholder_done: {
    name: 'Placeholder left in',
    looks: 'A part marked done or exported still holds a gap, a stand-in title, a todo marker or a held note.',
    line: (f) => ({ gap: 'A gap left in a finished part', 'stand-in': 'A stand-in left in a finished part', marker: 'A todo marker left in a finished part', 'held-note': 'A finished part still has a held note' }[f.detail?.placeholder_kind] ?? 'A placeholder left in a finished part'),
    rows: (f) => [f.detail?.status && ['Part is', f.detail.status]],
  },
  mid_word_cut: {
    name: 'Cut mid-word',
    looks: "A clip's sound starts or ends inside a word someone is saying.",
    line: (f) => `The clip's sound ${f.detail?.edge === 'in' ? 'starts' : 'ends'} in the middle of a word`,
    rows: (f) => [['Edge', f.detail?.edge === 'in' ? 'Where the clip starts' : 'Where the clip ends']],
  },
  unducked_music: {
    name: 'Music over speech',
    looks: 'Music stays louder than -4 dB for half a second or more while someone is speaking.',
    line: (f) => `Music stays up over ${span(f.detail?.overlap_s)} of speech`,
    rows: (f) => [['Music at', `${Math.round((f.detail?.music_db ?? 0) * 10) / 10} dB`], ['Over speech', span(f.detail?.overlap_s)]],
  },
  song_mid_phrase_cut: {
    name: 'Music cut mid-phrase',
    looks: 'A song comes in or goes out in the middle of a musical phrase, not at a phrase start, an ending, a drop or a crossfade.',
    line: (f) => `The music ${f.detail?.edge === 'entry' ? 'comes in' : 'goes out'} in the middle of a phrase`,
    rows: (f) => [['Music', f.detail?.edge === 'entry' ? 'Comes in' : 'Goes out'], num(f.detail?.song_at_s) != null && ['In the song', time(f.detail.song_at_s)]],
  },
  clipped_before_payoff: {
    name: 'Cut before the payoff',
    looks: 'A clip ends up to 4 s before a moment it was building to has finished, a payoff noted on that clip.',
    line: (f) => `The clip ends ${span(f.detail?.clipped_by_s)} before its ${f.detail?.label ?? f.detail?.kind ?? 'payoff'} finishes`,
    rows: (f) => [['Short by', span(f.detail?.clipped_by_s)], (f.detail?.label || f.detail?.kind) && ['Payoff', cap(f.detail.label ?? f.detail.kind)]],
  },
  outside_group_face: {
    name: 'Face outside the group',
    looks: 'A face seen in only one clip, not one of the people who recur across the film.',
    line: () => 'A face seen nowhere else in the film',
    rows: (f) => [num(f.detail?.recurring_group_size) != null && ['Group', plural(f.detail.recurring_group_size, 'recurring face')]],
  },
};
const ALIAS = { clip_used_twice: 'duplicate_footage' };
const NOT_CHECKS = new Set(['song_joins', 'findings', 'total_issues', 'clip_used_twice']);
const cap = (s) => { const t = String(s ?? '').trim(); return t ? t[0].toUpperCase() + t.slice(1) : t; };
const reasonOf = (f) => f.detail?.reason ?? f.reason ?? (typeof f.message === 'string' ? /\(([^)]+)\)\.?$/.exec(f.message)?.[1] : null) ?? null;
const sameShort = (r) => (/overlapping/.test(r ?? '') ? 'Same stretch of one clip, back to back' : /detected moment/.test(r ?? '') ? 'Both from one detected moment' : /repeated take/.test(r ?? '') ? 'A take repeated within 2 s' : /speech/.test(r ?? '') ? 'Same words within 3 s' : 'Two clips in a row, one moment');
const words = (k) => cap(String(k).replace(/_/g, ' '));

// The daemon's own message, for a kind of check this screen does not know: clip ids out, seconds
// as places in the film.
function plainMessage(m) {
  return String(m ?? '').replace(/\s*\ba[0-9a-f]{16}\b/g, '').replace(/(\d+\.\d{2,})\s?s\b/g, (_, s) => `${one(s)} s`).trim();
}

// ---------- the reads, made into lines ----------

function partOf(x) {
  const p = x?.pin?.part;
  if (p) return { id: p.id ?? null, name: p.name ?? null };
  const r = x?.ranges?.[0] ?? x?.clips?.[0] ?? null;
  const id = x?.scene ?? x?.to_scene ?? r?.scene ?? null;
  const name = x?.scene_name ?? x?.to_scene_name ?? r?.scene_name ?? null;
  return id || name ? { id, name } : null;
}
function placeOf(x) {
  return num(x?.pin?.film_s) ?? num(x?.at_s) ?? num(x?.film_at_s) ?? num(x?.film_in_s) ?? num(x?.ranges?.[0]?.film_in_s) ?? null;
}
function findingOf(kind, x) {
  const k = KINDS[kind];
  const line = k ? k.line(x) : plainMessage(x.message) || words(kind);
  return { kind, film_s: placeOf(x), part: partOf(x), line, rows: k ? k.rows(x).filter((r) => r && r[1]) : [], raw: x };
}
function checksOf(c) {
  const by = new Map();
  const add = (kind, x) => { if (!by.has(kind)) by.set(kind, []); by.get(kind).push(findingOf(kind, x)); };
  for (const f of c?.findings ?? []) add(ALIAS[f.check] ?? f.check, f);
  for (const x of c?.beat_sync?.off_beat_cuts ?? []) add('off_beat_cuts', x);
  if (!by.has('gaps')) for (const x of c?.gaps ?? []) add('gaps', x);
  if (!by.has('flash_frames')) for (const x of c?.flash_frames ?? []) add('flash_frames', x);
  if (c?.counts && !('join_level_jump' in c.counts) && !by.has('loudness_jumps')) for (const x of c?.loudness_jumps ?? []) add('loudness_jumps', x);
  for (const list of by.values()) list.sort((a, b) => (a.film_s ?? 1e12) - (b.film_s ?? 1e12));
  const ran = new Set(Object.keys(c?.counts ?? {}).map((k) => ALIAS[k] ?? k).filter((k) => !NOT_CHECKS.has(k)));
  if ('join_level_jump' in (c?.counts ?? {})) ran.delete('loudness_jumps');
  for (const k of by.keys()) ran.add(k);
  const order = Object.keys(KINDS);
  const rank = (k) => (order.includes(k) ? order.indexOf(k) : order.length);
  const kinds = [...ran].sort((a, b) => (by.get(b)?.length ?? 0) - (by.get(a)?.length ?? 0) || rank(a) - rank(b) || a.localeCompare(b));
  return { by, found: kinds.filter((k) => by.get(k)?.length), nothing: kinds.filter((k) => !by.get(k)?.length) };
}
// Nothing has run when the daemon measured no cut at all and found nothing.
const nothingRan = (c) => !c || (!(c.findings?.length) && !(c.beat_sync?.total) && !(c.gaps?.length) && !(c.flash_frames?.length) && !(c.counts?.total_issues));

const STATE = (n) => (n.verified ? 'verified' : n.status === 'answered' ? 'answered' : 'open');
const STATES = [['open', 'Open'], ['answered', 'Answered'], ['verified', 'Verified']];
function byOf(b) {
  if (!b || b.kind === 'owner') return 'You';
  if (b.kind === 'critic') return 'cut0 critic';
  return b.role ? cap(b.role) : b.name ? cap(b.name) : 'An agent';
}
function noteOf(n) {
  return { kind: 'note', id: n.id, film_s: num(n.pin?.film_s), part: n.pin?.part ?? (n.scene_name ? { id: n.scene, name: n.scene_name } : null), line: String(n.text ?? '').replace(/\s+/g, ' ').trim(), raw: n };
}

// ---------- open and close ----------

// Opens Review over the board. `onGoto({ part, film_s })` is called on Return with the chosen
// finding's or note's place in the film; `closed` when it closes.
export async function openReview({ api, project, title, onGoto = null, closed = () => {} } = {}) {
  if (R || !api || !project) return;
  R = {
    api, project, title, onGoto, closed,
    cont: null, notes: null, said: '', checks: { by: new Map(), found: [], nothing: [] },
    open: null, row: null, list: [], chosen: 0, nothingOpen: false, sending: false, rows: [],
  };
  const me = R;
  await styled();
  if (R !== me) return;
  build();
  addEventListener('keydown', onKey, true);
  addEventListener('resize', draw);
  draw();
  const [cont, notes] = await Promise.all([
    api.read(`/api/board/continuity?${new URLSearchParams({ project })}`).catch((e) => ({ failed: e?.line ?? '' })),
    api.read(`/api/board/notes?${new URLSearchParams({ project })}`).catch((e) => ({ failed: e?.line ?? '' })),
  ]);
  if (R !== me) return;
  me.cont = cont;
  me.notes = notes;
  me.checks = cont?.failed === undefined ? checksOf(cont) : { by: new Map(), found: [], nothing: [] };
  const open = (notes?.notes ?? []).filter((n) => STATE(n) === 'open').length;
  if (open) { me.open = 'notes'; me.row = 'note:open'; }
  else if (me.checks.found.length) { me.open = 'checks'; me.row = `check:${me.checks.found[0]}`; }
  else { me.open = 'notes'; me.row = (notes?.notes ?? []).length ? `note:${STATE(notes.notes[0])}` : null; }
  relist();
  draw();
}

export function closeReview() {
  if (!R) return;
  removeEventListener('keydown', onKey, true);
  removeEventListener('resize', draw);
  R.el?.remove();
  document.getElementById('board')?.removeAttribute('aria-hidden');
  const was = R;
  R = null;
  was.closed();
}

function styled() {
  if (document.querySelector('link[data-review]')) return Promise.resolve();
  const link = h('link', { rel: 'stylesheet', href: '/review.css', 'data-review': '' });
  const done = new Promise((r) => { link.onload = r; link.onerror = r; });
  document.head.append(link);
  return done;
}

function build() {
  const el = h('section', { class: 'review', 'aria-label': 'Review' });
  const list = h('div', { class: 'rv-list' });
  el.append(h('header', { class: 'rv-top' }), h('nav', { class: 'rv-groups' }), list, h('div', { class: 'rv-words' }), h('div', { class: 'rv-commands' }));
  document.body.append(el);
  document.getElementById('board')?.setAttribute('aria-hidden', 'true');
  R.el = el;
  R.parts = { top: el.querySelector('.rv-top'), groups: el.querySelector('.rv-groups'), list, words: el.querySelector('.rv-words'), commands: el.querySelector('.rv-commands') };
}

// ---------- the rows on the left ----------

function notesList() { return (R.notes?.notes ?? []).map(noteOf); }
function rowsOf() {
  const notes = R.notes?.notes ?? [];
  const noteRows = STATES.map(([k, text]) => ({ key: `note:${k}`, group: 'notes', text, count: notes.filter((n) => STATE(n) === k).length }));
  const checkRows = R.checks.found.map((k) => ({ key: `check:${k}`, group: 'checks', kind: k, text: KINDS[k]?.name ?? words(k), count: R.checks.by.get(k).length }));
  return { noteRows, checkRows };
}
function relist() {
  const was = R.list[R.chosen];
  const row = R.row ?? '';
  if (row.startsWith('note:')) {
    const k = row.slice(5);
    R.list = notesList().filter((n) => STATE(n.raw) === k).sort((a, b) => (a.film_s ?? 1e12) - (b.film_s ?? 1e12));
  } else if (row.startsWith('check:')) R.list = R.checks.by.get(row.slice(6)) ?? [];
  else R.list = [];
  const at = was?.id ? R.list.findIndex((x) => x.id === was.id) : R.list.indexOf(was);
  R.chosen = at >= 0 ? at : clamp(R.chosen, 0, Math.max(0, R.list.length - 1));
}
function pickRow(key) {
  if (R.row === key) return;
  R.row = key;
  R.open = key.startsWith('note:') ? 'notes' : 'checks';
  R.chosen = 0;
  R.list = [];
  relist();
  R.parts.list.scrollTop = 0;
  draw();
}
function toggle(g) {
  R.open = R.open === g ? null : g;
  draw();
}

// ---------- drawing ----------

const ROW_H = 28;
function layoutOf(W, H) {
  const fr = frameOf(W, H);
  const mid = Math.round(0.56 * W);
  const left = { x: fr.left, r: mid - 20 };
  const right = { x: mid + 20, r: fr.right };
  const end = fr.barTop - 24;
  const groupsW = Math.round(clamp(0.14 * W, 176, 220));
  const lx = left.x + groupsW + 28;
  return { fr, top: fr.top, mid, left, right, end, bottom: fr.barTop - 20, groupsW, list: { x: lx, y: fr.top, w: left.r - lx, h: end - fr.top } };
}

function draw() {
  if (!R?.el) return;
  const lay = layoutOf(innerWidth, innerHeight);
  R.lay = lay;
  const P = R.parts;
  const n = R.cont && R.cont.failed === undefined && !nothingRan(R.cont) ? R.checks.found.reduce((s, k) => s + R.checks.by.get(k).length, 0) : null;
  const m = R.notes && R.notes.failed === undefined ? (R.notes.notes ?? []).length : null;
  const count = [n != null && plural(n, 'finding'), m != null && plural(m, 'note')].filter(Boolean).join(', ');
  frameLine(P.top, lay.fr, [h('span', { class: 'frame-title rv-film', text: R.title ?? '' }), h('span', { class: 'frame-title rv-name', text: 'Review' }), h('span', { class: 'rv-count', text: count })]);
  drawGroups(lay);
  drawList(lay);
  drawChosen(lay);
  drawCommands(lay);
}

function drawGroups(lay) {
  const P = R.parts;
  const kids = [];
  const { noteRows, checkRows } = rowsOf();
  R.rows = [];
  const loaded = R.cont !== null;
  const head = (g, title, rows) => {
    const open = R.open === g;
    const on = rows.find((r) => r.key === R.row);
    kids.push(h('button', { class: `rv-group${open ? ' open' : ''}`, type: 'button', 'data-group': g, onclick: () => toggle(g) },
      h('span', { class: 'rv-group-title', text: title }), on && !open ? h('span', { class: 'rv-group-on', text: on.text }) : null));
    return open;
  };
  const row = (r) => {
    R.rows.push(r);
    kids.push(h('button', { class: `rv-row${r.key === R.row ? ' on' : ''}${r.count ? '' : ' pale'}`, type: 'button', 'data-group': r.group, 'data-row': r.key, onclick: () => pickRow(r.key) },
      h('span', { class: 'rv-row-text', text: r.text }), h('span', { class: 'rv-row-count', text: String(r.count) })));
  };
  if (head('notes', 'Notes', noteRows)) {
    if (!loaded) { /* the reads are on their way */ } else if (R.notes?.failed !== undefined) kids.push(h('p', { class: 'rv-pale', 'data-empty': 'notes', text: 'The notes could not be read.' }));
    else if (!(R.notes?.notes ?? []).length) kids.push(h('p', { class: 'rv-pale', 'data-empty': 'notes', text: 'No notes.' }));
    else noteRows.forEach(row);
  } else if (loaded) noteRows.filter((r) => r.count).forEach((r) => R.rows.push(r));
  if (head('checks', 'Checks', checkRows)) {
    if (!loaded) { /* waiting */ } else if (R.cont?.failed !== undefined) kids.push(h('p', { class: 'rv-pale', 'data-empty': 'checks', text: 'The checks could not be read.' }));
    else if (nothingRan(R.cont)) kids.push(h('p', { class: 'rv-pale', 'data-empty': 'checks', text: 'No checks have run on this film yet.' }));
    else {
      checkRows.forEach(row);
      const none = R.checks.nothing;
      if (none.length) {
        kids.push(h('button', { class: `rv-nothing${R.nothingOpen ? ' open' : ''}`, type: 'button', 'data-nothing': '', onclick: () => { R.nothingOpen = !R.nothingOpen; draw(); } },
          h('span', { class: 'rv-row-text', text: !checkRows.length ?`All ${plural(none.length, 'check')} found nothing` : `${plural(none.length, 'check')} found nothing` })));
        if (R.nothingOpen) for (const k of none) kids.push(h('p', { class: 'rv-none', 'data-kind': k, text: KINDS[k]?.name ?? words(k) }));
      }
    }
  } else if (loaded) checkRows.forEach((r) => R.rows.push(r));
  if (R.said) kids.unshift(h('p', { class: 'rv-said', text: R.said }));
  P.groups.replaceChildren(...kids);
  Object.assign(P.groups.style, { left: `${lay.left.x}px`, top: `${lay.top}px`, width: `${lay.groupsW}px`, maxHeight: `${lay.end - lay.top}px` });
}

function drawList(lay) {
  const P = R.parts;
  const box = P.list;
  Object.assign(box.style, { left: `${lay.list.x - 8}px`, top: `${lay.list.y}px`, width: `${lay.list.w + 8}px`, height: `${lay.list.h}px` });
  const partW = Math.round(clamp(0.26 * lay.list.w, 64, 140));
  const kids = [];
  if (R.cont === null) kids.push(h('p', { class: 'rv-pale rv-list-empty', text: 'Reading the checks and notes.' }));
  else if (!R.list.length) {
    const row = R.row ?? '';
    const text = !row || (row.startsWith('note:') && !(R.notes?.notes ?? []).length) ? 'No notes.' : row.startsWith('note:') ? (row === 'note:open' ? 'No open notes.' : row === 'note:answered' ? 'No answered notes.' : (R.notes?.notes ?? []).length ? 'No verified notes.' : 'No notes.')
      : nothingRan(R.cont) ? 'No checks have run on this film yet.' : 'Nothing found.';
    kids.push(h('p', { class: 'rv-pale rv-list-empty', 'data-empty': 'list', text }));
  }
  R.list.forEach((x, i) => {
    kids.push(h('button', { class: `rv-line${i === R.chosen ? ' chosen' : ''}`, type: 'button', 'data-i': String(i), onclick: () => { R.chosen = i; draw(); } },
      h('span', { class: 'rv-at', text: x.film_s == null ? '' : time(x.film_s) }),
      h('span', { class: 'rv-part', style: { width: `${partW}px` }, text: x.part?.name ?? 'Film' }),
      h('span', { class: 'rv-text', text: x.line })));
  });
  const top = box.scrollTop;
  box.replaceChildren(...kids);
  box.scrollTop = top;
}
function reveal() {
  const box = R.parts.list;
  const y = R.chosen * ROW_H;
  if (y < box.scrollTop) box.scrollTop = y;
  else if (y + ROW_H > box.scrollTop + box.clientHeight - 32) box.scrollTop = y + ROW_H - box.clientHeight + 32;
}

function chosen() { return R.list[R.chosen] ?? null; }

function drawChosen(lay) {
  const P = R.parts;
  const x = chosen();
  Object.assign(P.words.style, { left: `${lay.right.x}px`, top: `${lay.top}px`, width: `${lay.right.r - lay.right.x}px`, maxHeight: `${lay.bottom - lay.top}px` });
  if (!x) { P.words.replaceChildren(); delete P.words.dataset.kind; return; }
  const kids = [];
  const rows = [];
  if (x.kind === 'note') {
    const n = x.raw;
    const st = STATE(n);
    kids.push(h('p', { class: 'rv-title', text: 'Note' }), h('p', { class: 'rv-sub', text: `${R.chosen + 1} of ${R.list.length}` }));
    kids.push(h('p', { class: 'rv-message', text: x.line }));
    if (x.film_s != null) rows.push(['Where', time(x.film_s), 'where']);
    rows.push(['Part', x.part?.name ?? 'Whole film', 'part']);
    rows.push(['Written by', byOf(n.by), 'by']);
    if (when(n.at)) rows.push(['Written', when(n.at), 'at']);
    rows.push(['State', st === 'verified' ? 'Answered, and you checked it' : st === 'answered' ? 'Answered' : 'Open', 'state']);
    if (n.latest_answer) rows.push(['Answered in', `${n.latest_answer.label ?? (n.latest_answer.kind === 'export' ? 'an export' : 'a new version')}, by ${byOf(n.latest_answer.by).replace(/^You$/, 'you')}`, 'answer']);
  } else {
    const k = KINDS[x.kind];
    kids.push(h('p', { class: 'rv-title', text: k?.name ?? words(x.kind) }), h('p', { class: 'rv-sub', text: `${R.chosen + 1} of ${R.list.length}` }));
    kids.push(h('p', { class: 'rv-message', text: (k?.say ?? ((f, at) => `${x.line}${at ? `, at ${at}` : ''}.`))(x.raw, x.film_s != null ? time(x.film_s) : null) }));
    if (x.film_s != null) rows.push(['Where', time(x.film_s), 'where']);
    rows.push(['Part', x.part?.name ?? 'Whole film', 'part']);
    const r0 = x.raw.ranges?.[0] ?? x.raw.clips?.[0] ?? null;
    const r1 = x.raw.ranges?.[1] ?? x.raw.clips?.[1] ?? null;
    if (r0 && num(r0.film_in_s) != null && num(r0.film_out_s) != null) rows.push([r1 ? 'Clips' : 'Clip', r1 ? `${time(r0.film_in_s)} to ${time(r0.film_out_s)}, then ${time(r1.film_in_s)} to ${time(r1.film_out_s)}` : `${time(r0.film_in_s)} to ${time(r0.film_out_s)}`, 'clip']);
    for (const [a, b] of x.rows) rows.push([a, b, 'number']);
    const bs = R.cont?.beat_sync;
    if (x.kind === 'off_beat_cuts' && bs?.total) rows.push(['In the film', `${bs.aligned} of ${plural(bs.total, 'cut')} on the beat`, 'beats']);
    if (k) rows.push(['Looks for', k.looks, 'looks']);
  }
  const dl = h('dl', { class: 'rv-rows' });
  for (const [a, b, id] of rows) dl.append(h('dt', { text: a }), h('dd', { 'data-row': id, class: id === 'looks' ? 'rv-looks' : '', text: b }));
  kids.push(dl);
  P.words.replaceChildren(...kids);
  P.words.dataset.kind = x.kind;
}

// ---------- commands and keys ----------

function noteActions(x) {
  if (x?.kind !== 'note' || R.sending) return [];
  const st = STATE(x.raw);
  return [
    st === 'open' && { id: 'answered', keys: ['A'], label: 'Answered' },
    st !== 'verified' && { id: 'verify', keys: ['V'], label: 'Verify' },
    st !== 'open' && { id: 'reopen', keys: ['O'], label: 'Reopen' },
  ].filter(Boolean);
}
function drawCommands(lay) {
  const x = chosen();
  const cmds = [
    R.list.length > 1 && { id: 'lines', keys: ['↑', '↓'], label: x?.kind === 'note' ? 'Notes' : 'Findings' },
    R.rows.length > 1 && { id: 'rows', keys: ['←', '→'], label: 'Checks' },
    x && R.onGoto && x.film_s != null && { id: 'goto', keys: ['Return'], label: 'Go to' },
    ...noteActions(x),
    { id: 'back', keys: ['Esc'], label: 'Film' },
  ].filter(Boolean);
  frameBar(R.parts.commands, lay.fr, cmds, command);
}
function command(id) {
  if (id === 'lines') return move(1);
  if (id === 'rows') return step(1);
  if (id === 'goto') return goto();
  if (id === 'answered' || id === 'verify' || id === 'reopen') return act(id);
  if (id === 'back') return closeReview();
}
function move(d) {
  if (!R.list.length) return;
  R.chosen = clamp(R.chosen + d, 0, R.list.length - 1);
  draw();
  reveal();
}
// To the row before or after among those with something in them, opening its group.
function step(d) {
  const rows = R.rows.filter((r) => r.count);
  if (!rows.length) return;
  const at = rows.findIndex((r) => r.key === R.row);
  const to = rows[clamp(at < 0 ? 0 : at + d, 0, rows.length - 1)];
  pickRow(to.key);
}
function goto() {
  const x = chosen();
  if (!x || !R.onGoto || x.film_s == null) return;
  R.onGoto({ part: x.part ?? null, film_s: x.film_s });
}
async function act(id) {
  const x = chosen();
  if (x?.kind !== 'note' || R.sending || !noteActions(x).some((c) => c.id === id)) return;
  const op = id === 'answered' ? { op: 'note_status', project: R.project, note: x.id, status: 'answered', verified: false }
    : id === 'verify' ? { op: 'note_verify', project: R.project, note: x.id }
      : { op: 'note_reopen', project: R.project, note: x.id };
  const me = R;
  me.sending = true;
  me.said = '';
  draw();
  try { await me.api.act([op]); } catch (e) {
    if (R !== me) return;
    me.sending = false;
    me.said = `Nothing was changed. ${e?.line ?? ''}`.trim();
    draw();
    return;
  }
  if (R !== me) return;
  const notes = await me.api.read(`/api/board/notes?${new URLSearchParams({ project: me.project })}`).catch(() => null);
  if (R !== me) return;
  me.sending = false;
  if (notes) me.notes = notes;
  relist();
  draw();
}
function onKey(ev) {
  if (!R) return;
  // While Review is open every key is its own.
  ev.stopPropagation();
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const k = ev.key;
  const map = { ArrowUp: () => move(-1), ArrowDown: () => move(1), ArrowLeft: () => step(-1), ArrowRight: () => step(1), Enter: goto, Escape: closeReview, a: () => act('answered'), A: () => act('answered'), v: () => act('verify'), V: () => act('verify'), o: () => act('reopen'), O: () => act('reopen') };
  if (!map[k]) return;
  ev.preventDefault();
  map[k]();
}
