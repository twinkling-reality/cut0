// The shape of the film, drawn over its parts in Story (cut-story.js): how strong it is all along it, as measured, with
// the songs under it, and the one place where all of it is at its peak and the longest stretch where nothing new comes, each
// with its word where it is. All that is drawn was measured, and what an agent says is in the list under it (toldOf): the place says
// whose word a thing is. A press plays from there; on one of the two words it says too in a sentence what was measured.
//
// What it was made after, looked at as pictures: the profile of a stage of a bicycle race (one filled outline of the
// whole day with nothing drawn on it but the names of its summits, each at its own); Wattenberg's Shape of Song (an arc
// from a place to where it comes back, over one line of time; here for the open part alone, since of many nobody can tell
// what they join); Vonnegut's shapes of stories (no axis and no numbers: a beginning and an end); Cutting's curves of a
// hundred and fifty films (parted where the acts part); and the song as one bar along the time, as an arranger has it.
// Cinemetrics' bar for every shot was left out: of two hundred shots it shows the shots and not the film.
import { h } from './view.js';
import { icon } from './icons.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs, ...kids) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v !== null) el.setAttribute(k, v); el.append(...kids); return el; };
// How high the outline is and the least of it, so that a low place is still seen to be there; how thick the line of a
// song is at its quietest and at its loudest.
const HIGH = 100;
const LEAST = 9;
const SONG = [2, 6];
const two = (n) => String(n).padStart(2, '0');
export const clock = (t) => { const s = Math.max(0, Math.floor(t + 1e-3)); return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`; };

const COUNT = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const many = (n, one) => `${COUNT[n] ?? n} ${n === 1 ? one : `${one}s`}`;
const upper = (t) => `${t[0]?.toUpperCase() ?? ''}${t.slice(1)}`;
// A song's file name as a name: "slow-harbour" is Slow harbour. One that somebody wrote as a name stays as it is.
const asName = (name) => upper(/[\sA-Z]/.test(name) && !name.includes('_') ? name : name.replace(/[-_]+/g, ' ').trim());
const cutWords = (name) => (name ?? 'a cut before it').replace(/^cut[-_ ]?(?=\d+$)/i, 'cut ');
const inside = (p, t) => t !== null && t >= p.from_s - 0.05 && t < p.to_s - 0.05;

// How far under the top the outline is at a time.
function under({ line, step_s }, t) {
  const k = Math.min(line.length - 1, Math.max(0, t / step_s));
  const i = Math.floor(k);
  const [a, b] = [line[i] ?? line[i + 1] ?? 0, line[i + 1] ?? line[i] ?? 0];
  return (HIGH - LEAST) * (1 - a - (b - a) * (k - i));
}
// The outline of one part from a to b, as a path that is closed at its foot or open.
function outline(r, a, b, closed) {
  const n = Math.max(2, Math.ceil((b - a) / Math.max(r.step_s, 1)));
  const pts = Array.from({ length: n + 1 }, (_, i) => { const t = a + ((b - a) * i) / n; return `${t.toFixed(2)} ${under(r, t).toFixed(1)}`; });
  return `M${pts.join('L')}${closed ? `L${b.toFixed(2)} ${HIGH}L${a.toFixed(2)} ${HIGH}Z` : ''}`;
}

// ---------- what was measured, as a person says it; the numbers are for agents ----------

// which: 'none', the stretch where nothing new comes, or 'top', the film's peak.
export function measuredOf(r, which) {
  if (which === 'none') {
    const [{ same, shots, shot_s, twice }] = r.nothing_new;
    const bits = [];
    if (same.place) bits.push(same.places?.[0] ? `all at ${same.places[0]}` : 'one place');
    if (same.nobody) bits.push('nobody in it');
    else if (same.people_named?.length && same.people === same.people_named.length) bits.push(`only ${same.people_named.join(' and ')}`);
    else if (Number.isFinite(same.people)) bits.push('nobody new');
    if (same.song) bits.push('the song the same');
    if (shots) bits.push(`${many(shots, 'shot')}${Number.isFinite(shot_s) ? ' of about the same length' : ''}`);
    if (twice) bits.push(`${twice === 1 ? 'two' : 'some'} of them nearly alike`);
    return bits.length ? `${upper(bits.join(', '))}.` : null;
  }
  const { by, most = [], against } = r.highest;
  const near = against?.biggest && Math.abs(against.apart_s) < 4;
  const word = (n, top, high) => (by.includes(n) ? [most.includes(n) ? top : high] : []);
  const bits = [...word('cuts', 'the fastest cutting', 'fast cutting'), ...word('moves', 'the most movement', 'much movement'), ...(near ? ['the song at its loudest'] : word('loud', 'the loudest sound', 'loud sound')),
    ...(against?.biggest && !near ? [`the song at its loudest ${many(Math.round(Math.abs(against.apart_s)), 'second')} ${against.apart_s > 0 ? 'later' : 'earlier'}`] : [])];
  return bits.length > 1 ? `${upper(bits.slice(0, -1).join(', '))}${bits.length > 2 ? ',' : ''} and ${bits.at(-1)}.` : bits.length ? `${upper(bits[0])}.` : null;
}
// Where one of them is, for as long as its sentence stands.
export const spanOf = (r, which) => (which === 'none' ? { from: r.nothing_new[0].from_s, to: r.nothing_new[0].to_s } : { from: Math.max(0, r.highest.at_s - 3), to: Math.max(r.highest.to_s, r.highest.at_s + 4) });

// ---------- the songs ----------

// So much of the film two songs may share and still be one line, the one going on where the other ends.
const SHARED = 0.012;
// Which line each song is on: 0, or 1 where it plays over another for longer.
const linesOf = (songs, long) => { const ends = []; return songs.map((s) => { let k = ends.findIndex((e) => s.from_s >= e - long * SHARED); if (k < 0) k = Math.min(1, ends.length); ends[k] = Math.max(ends[k] ?? 0, s.to_s); return k; }); };
const SMALL = new Set(['a', 'an', 'the', 'of', 'on', 'in', 'and', 'to', 'at', 'with', 'for', 'by', 'from', 'over', 'under', 'into', 'my', 'your', 'is', 'or', '&', '-']);
// As many whole words of a name as fit, and none where so few letters of it say nothing. fits(text): whether it does.
const LEAST_LETTERS = 8;
export function nameIn(name, fits) {
  const words = name.split(' ');
  for (let n = words.length; n; n--) {
    if (n < words.length && SMALL.has(words[n - 1].toLowerCase())) continue;
    const text = words.slice(0, n).join(' ').replace(/[\s,;:(-]+$/, '');
    if (fits(text)) return n === words.length || text.length >= LEAST_LETTERS ? text : null;
  }
  return null;
}
// The names under the songs, once they stand on the page: each from where its song begins, and only where there is room before
// the next one. The longest is written first; a song of a moment does not stop the name of a long one.
export function nameSongs(shape) {
  const row = shape.querySelector('.shape-titles');
  if (!row) return;
  const wide = row.clientWidth;
  const songs = [...row.children].map((el) => ({ el, from: Number(el.dataset.from), to: Number(el.dataset.to) }));
  const placed = [];
  for (const s of [...songs].sort((a, b) => (b.to - b.from) - (a.to - a.from))) {
    const word = s.el.lastChild;
    const at = s.from * wide;
    const next = Math.min(wide, ...songs.filter((o) => o.from > s.from && o.to - o.from > (s.to - s.from) / 3).map((o) => o.from * wide - 8), ...placed.filter(([a]) => a > at).map(([a]) => a - 8));
    s.el.hidden = false;
    const text = placed.some(([a, b]) => at < b + 8 && at >= a) ? null : nameIn(s.el.dataset.name, (t) => { word.textContent = t; return at + s.el.offsetWidth <= next; });
    s.el.hidden = !text;
    if (text) placed.push([at, at + s.el.offsetWidth]);
  }
}
// One song alone, by its whole name, while a pointer or a press is on it; null: as they were.
function nameOne(shape, k) {
  const row = shape.querySelector('.shape-titles');
  if (!row || row.dataset.on === String(k ?? '')) return;
  for (const el of shape.querySelectorAll('[data-song].on')) { el.classList.remove('on'); if (el.parentNode === row) el.style.left = `${(Number(el.dataset.from) * 100).toFixed(3)}%`; }
  row.dataset.on = k ?? '';
  if (k === null) { nameSongs(shape); return; }
  const wide = row.clientWidth;
  for (const el of row.children) el.hidden = el.dataset.song !== String(k);
  for (const el of shape.querySelectorAll(`[data-song="${k}"]`)) {
    el.classList.add('on');
    if (el.parentNode !== row) continue;
    el.lastChild.textContent = nameIn(el.dataset.name, (t) => { el.lastChild.textContent = t; return el.offsetWidth <= wide; }) ?? el.dataset.name;
    el.style.left = `${Math.max(0, Math.min(Number(el.dataset.from) * wide, wide - el.offsetWidth))}px`;
  }
}
// The song a pointer is on or next to, by its number; null where there is none.
const NEAR_PX = 7;
function songAt(shape, ev) {
  if (!ev.target.closest?.('.shape-songs, .shape-titles')) return null;
  const all = [...shape.querySelectorAll('.shape-bar')].map((el) => { const b = el.getBoundingClientRect(); return { k: Number(el.dataset.song), away: Math.max(b.left - ev.clientX, ev.clientX - b.right, 0), long: b.width }; });
  return all.filter((x) => x.away <= NEAR_PX).sort((a, b) => a.away - b.away || a.long - b.long)[0]?.k ?? null;
}

// ---------- the drawing ----------

// The room it takes, before it is there: nothing under it moves when it comes. r: { songs, set_ups } as the story of the cut
// has them (film-story.mjs), low as below.
export const shapeRoom = ({ songs, set_ups, duration_s }, { low }) => h('div', { class: `shape wait${low ? ' low' : ''}` },
  h('span', { class: 'shape-names' }), h('span', { class: 'shape-hill' }), songs.length ? h('span', { class: `shape-songs${linesOf(songs, duration_s).includes(1) ? ' two' : ''}` }) : null,
  low && set_ups.some((x) => x.at_s !== null && x.back_s !== null) ? h('span', { class: 'shape-back' }) : null, songs.length ? h('span', { class: 'shape-names' }) : null);

// r: as /api/board/film-cut/shape gives it. play(t): from there. point(which): one of the two places above.
// low: while it plays, the outline alone, and what the part that is open (`part`, its number) sets up. says: a sentence
// stands under it.
export function drawShape(r, { play, point, low, part = null, says = false }) {
  const long = r.duration_s;
  const pc = (t) => `${((100 * t) / long).toFixed(3)}%`;
  const [dull] = r.nothing_new;
  const top = r.highest;
  const gap = long / 190;
  // Where cut0 knows no shot nothing is drawn, and the stretch where nothing new comes is left empty: only its outline stands.
  const less = (runs, x) => runs.flatMap(([m, n]) => (x.from_s >= n || x.to_s <= m ? [[m, n]] : [[m, x.from_s], [x.to_s, n]])).filter(([m, n]) => n - m > 0.5);
  const bits = r.parts.flatMap((p, k) => {
    const [a, b] = [p.from_s, k === r.parts.length - 1 ? p.to_s : p.to_s - gap];
    const seen = (r.unseen ?? []).reduce(less, [[a, b]]);
    const [x, y] = dull ? [Math.max(a, dull.from_s), Math.min(b, dull.to_s)] : [0, 0];
    return [...(dull ? less(seen, dull) : seen).map(([m, n]) => svg('path', { class: 'shape-part', 'data-part': k, d: outline(r, m, n, true) })), ...(y > x ? [svg('path', { class: 'shape-dull', d: outline(r, x, y, false), 'vector-effect': 'non-scaling-stroke' })] : [])];
  });
  const loudest = Math.max(...r.songs.flatMap((s) => s.sections.map((x) => x.level_db ?? -Infinity)), -60);
  const thick = (db) => (db === null ? 3 : SONG[0] + (SONG[1] - SONG[0]) * Math.min(1, Math.max(0, 1 - (loudest - db) / 14)));
  const lines = linesOf(r.songs, long);
  // Where the next one takes over on the same line, this one ends.
  const ends = r.songs.map((s, k) => Math.min(s.to_s, ...r.songs.filter((o, j) => j > k && lines[j] === lines[k]).map((o) => o.from_s)));
  const song = (s, k) => {
    const [a, b] = [s.from_s, Math.max(ends[k], s.from_s + 0.1)];
    const share = (t) => `${((100 * (t - a)) / (b - a)).toFixed(2)}%`;
    return h('span', { class: `shape-bar${lines[k] ? ' under' : ''}`, 'data-song': k, style: { left: pc(a), width: pc(b - a) } },
      ...(s.sections.length ? s.sections : [{ from_s: a, to_s: b, level_db: null }]).filter((x) => x.from_s < b).map((x) => h('i', { style: { left: share(x.from_s), width: share(a + Math.min(b, x.to_s) - x.from_s), height: `${thick(x.level_db).toFixed(1)}px` } })));
  };
  const arcs = r.set_ups.filter((x) => x.at_s !== null && x.back_s !== null);
  const own = arcs.filter((x) => part !== null && inside(r.parts[part], x.at_s));
  const deep = (x) => (6 + 14 * Math.sqrt(Math.abs(x.back_s - x.at_s) / long)) * 1.33;
  // The two words stand over the hill, never on it: that of the stretch on a line down to it, moved aside where the other one is
  // near. Where there is little room at that side it is said shorter, and where there is none the summit has no word.
  const mid = dull && (dull.from_s + dull.to_s) / 2;
  const none = dull && `Nothing new for ${clock(Math.round(dull.long_s))}`;
  const near = !!top && !!dull && Math.abs(top.at_s - mid) < long * 0.29;
  const beside = near ? (top.at_s > mid ? top.at_s : long - top.at_s) / long : 1;
  const [half, side] = beside < 0.5 ? [32, 54] : [58, 80];
  const alone = beside < 0.3;
  const noneAt = !dull ? '' : !near || alone ? pc(mid) : top.at_s > mid ? `min(${pc(mid)}, ${pc(top.at_s)} - ${side}px)` : `max(${pc(mid)}, ${pc(top.at_s)} + ${side}px)`;
  const word = (cls, text, at, room) => h('span', { class: `shape-word ${cls}`, text, style: { left: `clamp(${room}px, ${at}, 100% - ${room}px)` } });
  const share = (t) => (t / long).toFixed(5);
  return h('button', {
    class: `shape${low ? ' low' : ''}`, type: 'button', 'data-act': 'shape',
    'aria-label': ['The shape of the film', top && `its peak at ${clock(top.at_s)}`, dull && `${none.toLowerCase()} from ${clock(dull.from_s)}`].filter(Boolean).join(', '),
    onpointermove: (ev) => {
      const el = ev.currentTarget;
      el.style.setProperty('--at', `${ev.clientX - el.getBoundingClientRect().left}px`);
      if (ev.pointerType === 'mouse') nameOne(el, songAt(el, ev));
    },
    onpointerleave: (ev) => { if (ev.pointerType === 'mouse') nameOne(ev.currentTarget, null); },
    onclick: (ev) => {
      const el = ev.currentTarget;
      const box = el.getBoundingClientRect();
      const on = (cls) => !!ev.target.closest(cls);
      // On a song whose name is not there the name comes; where it is, the film plays from there as anywhere.
      const k = ev.detail ? songAt(el, ev) : null;
      if (k !== null && el.querySelector('.shape-titles') && el.querySelector('.shape-titles').dataset.on !== String(k)) { nameOne(el, k); return; }
      // A key has no place on it: it begins at the start.
      const t = ev.detail === 0 ? 0 : Math.min(1, Math.max(0, (ev.clientX - box.left) / box.width)) * long;
      if (on('.shape-none')) point('none');
      else if (on('.shape-top') || (ev.detail && top && Math.abs(t - top.at_s) < long / 60)) point('top');
      else if (ev.detail && dull && t >= dull.from_s && t <= dull.to_s) point('none');
      else play(t);
    },
  },
  h('span', { class: 'shape-names' }, dull ? word('shape-none', half < 58 ? 'Nothing new' : none, noneAt, half) : null, top && !alone ? word('shape-top', 'Peak', pc(top.at_s), 13) : null),
  h('span', { class: 'shape-hill' }, svg('svg', { viewBox: `0 0 ${long} ${HIGH}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, ...bits), dull ? h('i', { class: 'shape-lead', style: { left: pc(mid), height: `${under(r, mid).toFixed(1)}%` } }) : null, h('i', { class: 'shape-now' })),
  r.songs.length ? h('span', { class: `shape-songs${lines.includes(1) ? ' two' : ''}` }, ...r.songs.map(song)) : null,
  // What the open part sets up, joined to where it comes back. Its room is there under every part, so that nothing
  // jumps, but where a sentence takes it.
  low && arcs.length && (own.length || !says) ? h('span', { class: 'shape-back' }, svg('svg', { viewBox: `0 0 ${long} 22`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, ...own.map((x) => svg('path', { d: `M${x.at_s} 0C${x.at_s} ${deep(x).toFixed(1)} ${x.back_s} ${deep(x).toFixed(1)} ${x.back_s} 0`, 'vector-effect': 'non-scaling-stroke' })))) : null,
  r.songs.length ? h('span', { class: 'shape-names shape-titles' }, ...r.songs.flatMap((s, k) => (s.name ? [h('span', { class: 'shape-song', 'data-song': k, 'data-name': asName(s.name), 'data-from': share(s.from_s), 'data-to': share(s.to_s), style: { left: pc(s.from_s) } }, icon('song'), h('span', { text: asName(s.name) }))] : []))) : null);
}

// ---------- what an agent told ----------

// A sentence as it stands before the film plays, where it is longer than its lines: up to its last comma, semicolon or full stop
// that fits, so that it still says something whole. A clause that turns round what was said before it is no end, nor are the
// first two words. null where no such place fits. fits(text): whether it does.
const TURNS = /^(but|unless|except|until|though|although|yet)\b/i;
export function restOf(text, fits) {
  const marks = [...text.matchAll(/[,;.](?=\s)/g)].map((m) => m.index);
  for (let i = marks.length - 1; i >= 0; i--) {
    const said = text.slice(0, marks[i]);
    if (TURNS.test(text.slice(i ? marks[i - 1] + 1 : 0, marks[i]).trim()) || said.split(/\s+/).length < 3) continue;
    if (fits(said)) return said;
  }
  return null;
}
// What a part sets up, a line each: [{ text, when, more, from, back, news, owner }]. `when` is the time at which it comes back,
// which plays when it is pressed. news: it never comes back, or this cut lost one of its two places.
export function toldOf(r, k) {
  return r.set_ups.filter((x) => inside(r.parts[k], x.at_s ?? x.back_s)).map((x) => {
    const how = x.how ?? 'back';
    const thing = x.text.replace(/[.\s]+$/, '');
    const line = { from: x.at_s ?? x.back_s, back: x.back_s, when: null, more: null, news: x.state !== 'paid' };
    if (x.state === 'open') return { ...line, text: `${thing} never comes back.` };
    if (x.state === 'lost') return { ...line, text: `${thing}, ${how} in ${cutWords(x.was?.cut)} and not in this one.` };
    return { ...line, text: `${thing}, ${how} at\u00a0`, when: clock(x.back_s), more: { paid: '.', turned: ', before it is first there.', unset: ', and not there before it in this cut.' }[x.state] };
  }).sort((a, b) => a.from - b.from);
}

// Whose word the list is, said once at its foot. story: as /api/board/film-cut/story gives it; shape: that of the cut, or null.
export function writtenBy(story, shape) {
  const said = story.parts.filter((p) => p.by);
  const sets = shape?.set_ups ?? [];
  const mine = [...(story.premise && story.premise_by === 'owner' ? ['the first sentence'] : []), ...said.filter((p) => p.by === 'owner').map((p) => p.name)];
  const asked = sets.some((x) => x.owner);
  if (!said.some((p) => p.by === 'agent') && !sets.some((x) => !x.owner)) return said.length || asked ? 'You wrote this.' : null;
  // The cut it was written with, where all of it was written with one.
  const withs = new Set([...(said.some((p) => p.by === 'agent') ? [story.written_with ?? null] : []), ...(sets.some((x) => x.was) ? [shape.set_ups_given] : [])]);
  const [name] = withs.size === 1 ? withs : [null];
  const cut = name ? ` with ${cutWords(name)}` : '';
  if (mine.length > 2 || asked) return 'You and your agent wrote this.';
  return mine.length ? `${upper(mine.join(' and '))} ${mine.length > 1 ? 'are' : 'is'} yours. Your agent wrote the rest${cut}.` : `Your agent wrote this${cut}.`;
}
