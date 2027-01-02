// What a cut sets up, and where that comes back: two places of the film, the thing in a few words and what becomes of it,
// as the agent that made it says it. It gives them when it sends the cut (cut0 kit send --set-ups <file>), and they stand beside the cut, in what
// the kit writes of it (SENT.json), as its replies to comments do. They stand for every later cut until others are given:
// each place is a moment of a clip, looked for in the lists of the cut that is asked about, so that one that lost its
// payoff on the way is known at once.
//
// cut0 never writes one. What it measured itself, that something comes back after a long time away, is told as that
// (film-stretches.mjs comesBack).
import path from 'node:path';
import { STAYS } from './clips-out.mjs';
import { formatClock } from './clock.mjs';
import { parseEditTableTsv } from './edit-table-parse.mjs';
import { parseTimecode } from './timecode.mjs';

// They stand on one line of the page: "The hole in the boat, closed at 11:05."
export const MOST_LETTERS = 60;
export const MOST_HOW = 24;
export const SET_UPS_ARE = `Set-ups are a list like [{"at":"0:42","back":"11:05","text":"The hole in the boat","how":"closed"}]: "text" is the thing in a few words (${MOST_LETTERS} letters at most), and "how" what becomes of it where it comes back, in a word or two (${MOST_HOW} letters at most). Leave "back" and "how" out where it does not come back yet.`;
const at = (s) => formatClock(s, { hours: true, floor: true });
const oneLine = (x) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim() : '');

// The shots of a cut from its lists: [{ in_s, out_s, kind, clip, src_in, src_out }]. parts: [{ text, frames? }] in order; a part
// is as long as it was made, or as its list says.
const nameOf = (r) => (r.file ? path.basename(r.file) : r.media ?? '').toLowerCase();
export function shotsInLists(parts, fps) {
  const shots = [];
  let start = 0;
  for (const { text, frames = null } of parts) {
    const rows = parseEditTableTsv(text).rows.filter((r) => r.kind !== 'snd' && !r.lane && r.rec_out > r.rec_in);
    for (const r of rows) shots.push({ in_s: (start + r.rec_in) / fps, out_s: (start + r.rec_out) / fps, kind: r.kind, clip: nameOf(r), src_in: r.src_in, src_out: r.src_out });
    start += frames ?? rows.reduce((n, r) => Math.max(n, r.rec_out), 0);
  }
  return { shots, duration_s: start / fps };
}
const shotAt = (shots, t) => shots.find((s) => t >= s.in_s - 1e-3 && t < s.out_s - 1e-3) ?? null;

// What an agent gave with a cut, checked against it: [{ at_s, back_s, text, how? }]. Says what is wrong with the first that is.
export function setUpsGiven(raw, { shots, duration_s, name }) {
  const no = (why) => { throw new Error(`${why} Nothing was sent.`); };
  if (!Array.isArray(raw)) no(SET_UPS_ARE);
  return raw.map((x) => {
    const text = oneLine(x?.text);
    if (!text) no(`Each set-up names what is set up. ${SET_UPS_ARE}`);
    if (text.length > MOST_LETTERS) no(`"${text.slice(0, 40)}..." is ${text.length} letters. Name the thing in a few words, ${MOST_LETTERS} letters at most, like "The hole in the boat", and what becomes of it in "how", like "closed".`);
    const how = oneLine(x.how);
    if (how.length > MOST_HOW) no(`"${text}": "how" is ${how.length} letters. Say what becomes of it in a word or two, ${MOST_HOW} letters at most, like "closed".`);
    const place = (v, what) => {
      let s;
      try { s = parseTimecode(v).s; } catch { no(`"${text}" gives ${JSON.stringify(v)} as ${what}. Write it like "0:42".`); }
      if (s >= duration_s) no(`"${text}" names ${at(s)}, and ${name} ends at ${at(duration_s)}.`);
      const shot = shotAt(shots, s);
      if (!shot || shot.kind === 'gap') no(`"${text}" names ${at(s)}, and nothing is seen there in ${name}.`);
      return { s, shot };
    };
    if (x.at === undefined || x.at === null) no(`"${text}" does not say where it is set up. ${SET_UPS_ARE}`);
    const first = place(x.at, 'where it is set up');
    const back = x.back === undefined || x.back === null ? null : place(x.back, 'where it comes back');
    if (back && back.shot === first.shot) no(`"${text}" is set up and comes back in one shot, at ${at(first.s)}.`);
    if (back && back.s < first.s) no(`"${text}" comes back at ${at(back.s)}, before it is set up at ${at(first.s)}.`);
    if (how && !back) no(`"${text}" is ${how}, and nothing says where. Give "back", or leave "how" out.`);
    return { at_s: first.s, back_s: back?.s ?? null, text, ...(how ? { how } : {}) };
  });
}

// Where a moment of one cut is in another: the same second of the same clip, else the nearest second of it that plays,
// else, of a picture that has no seconds, where it stands. Null where none of it plays.
function movedTo(shots, from, t) {
  const was = shotAt(from, t);
  if (!was?.clip) return null;
  const long = was.out_s - was.in_s;
  const second = was.src_out > was.src_in ? was.src_in + ((t - was.in_s) * (was.src_out - was.src_in)) / long : null;
  let best = null;
  for (const s of shots) {
    if (s.clip !== was.clip) continue;
    if (second === null || !(s.src_out > s.src_in)) { if (!best) best = { off: 0, t: s.in_s }; continue; }
    if (Math.min(s.src_out, was.src_out) - Math.max(s.src_in, was.src_in) < 0.04) continue;
    const near = Math.min(s.src_out - 0.04, Math.max(s.src_in, second));
    const off = Math.abs(near - second);
    if (!best || off < best.off - 1e-6) best = { off, t: s.in_s + ((near - s.src_in) * (s.out_s - s.in_s)) / (s.src_out - s.src_in) };
  }
  return best ? Math.round(best.t * 1000) / 1000 : null;
}

// The set-ups that stand for a cut, with where they are in it: [{ text, how?, at_s, back_s, state, was }]. state: 'paid', 'open'
// (nobody said where it comes back), 'lost' (its payoff is not in this cut), 'unset' (the payoff is there and what sets it up
// is not) or 'turned' (the payoff comes before it). was: { cut, at_s, back_s }, as it was given. One of which nothing is left
// is no longer one.
//   given: { name, shots, list } of the newest cut, this one or before it, that was sent with some
export function setUpsIn(given, shots) {
  return (given?.list ?? []).flatMap(({ at_s, back_s, text, how }) => {
    const here = movedTo(shots, given.shots, at_s);
    const there = back_s === null ? null : movedTo(shots, given.shots, back_s);
    if (here === null && there === null) return [];
    const state = here === null ? 'unset' : back_s === null ? 'open' : there === null ? 'lost' : there < here ? 'turned' : 'paid';
    return [{ text, ...(how ? { how } : {}), at_s: here, back_s: there, state, was: { cut: given.name, at_s, back_s } }];
  }).sort((a, b) => (a.at_s ?? a.back_s) - (b.at_s ?? b.back_s));
}

// The set-ups in the log (propose: setups, payoffs), which are of ranges of clips and may be paid off in another film: those
// whose range plays in this cut, the same way. best: the clip a clip is a copy of.
export function setUpsInLog(store, project, shots, { best = (id) => id, seen = () => true } = {}) {
  const rows = store.db.prepare(`SELECT id, kind, author, target, asset, in_s, out_s, class, data FROM level_records AS r WHERE project = ? AND kind IN ('setup', 'payoff') AND ${STAYS('r')} ORDER BY event`).all(project).filter((r) => seen(r.class));
  const at = (r) => { const s = shots.find((x) => x.clip === best(r.asset) && (r.in_s === null || (x.src_in < r.out_s && x.src_out > r.in_s))); return s ? Math.round((s.in_s + (r.in_s > s.src_in ? ((r.in_s - s.src_in) * (s.out_s - s.in_s)) / (s.src_out - s.src_in) : 0)) * 1000) / 1000 : null; };
  return rows.filter((r) => r.kind === 'setup').flatMap((r) => {
    const here = at(r);
    if (here === null) return [];
    const { promise } = JSON.parse(r.data);
    const paid = rows.filter((p) => p.kind === 'payoff' && p.target === r.id).map(at).find((t) => t !== null) ?? null;
    return promise ? [{ text: promise, at_s: here, back_s: paid, state: paid === null ? 'open' : paid < here ? 'turned' : 'paid', record: r.id, ...(r.author === 'owner' ? { owner: true } : {}) }] : [];
  });
}

// What an agent is told of them in one line, or null: what this cut lost first.
export function setUpsLine(list, { name, given, back = [] }) {
  const quoted = (x) => `"${x.text.replace(/[.\s]+$/, '')}"`;
  const lost = list.filter((x) => x.state === 'lost');
  const unset = list.filter((x) => x.state === 'unset');
  const turned = list.filter((x) => x.state === 'turned');
  const open = list.filter((x) => x.state === 'open');
  const bits = [
    ...lost.map((x) => `${name} lost a payoff: ${quoted(x)} is set up at ${at(x.at_s)}, and where it came back in ${x.was.cut}, at ${at(x.was.back_s)}, is not in it.`),
    ...unset.map((x) => `${name} pays off what it no longer sets up: ${quoted(x)}, at ${at(x.back_s)}.`),
    ...turned.map((x) => `${quoted(x)} now comes back at ${at(x.back_s)}, before it is set up at ${at(x.at_s)}.`),
    ...(open.length ? [`Set up and not paid off: ${open.map((x) => `${quoted(x)} at ${at(x.at_s)}`).join('; ')}.`] : []),
  ];
  if (lost.length || unset.length || turned.length) bits.push('Put it right, or send the cut again with --set-ups and what it sets up now.');
  if (!given) bits.push(`Nobody has said what ${name} sets up and where that comes back. If something does, say it with the next send: --set-ups <file>. ${SET_UPS_ARE}`);
  if (!given && back.length) bits.push(`Measured, for you to judge: ${back.slice(0, 3).map((b) => `${b.said} is at ${at(b.first.from_s)} and comes back at ${at(b.back.from_s)}`).join('; ')}.`);
  return bits.length ? bits.join(' ') : null;
}
