// What the owner keeps, locks and asks back, on the storyboard's made-up film (shots-made.mjs), in the
// shapes the daemon answers: the film with its versions under ids of cut0's own ("b12"), as only such
// a version can be kept from, locked or asked about, and a stand-in for the engine's keeper, which
// takes the owner's acts and answers /api/board/keeps, /asks and /lanes, the `keeps` on a version
// (src/keeps.mjs forVersion) and the `owner_kept` on its shots. What holds a kept shot and what a
// version changes of a locked part are the engine's own functions (read only), so the made-up film
// says what the engine would; shots-9.test.mjs holds these shapes against a real test daemon.
//
// The film: Ferry to the island has First crossing (b12, 15 shots, two he liked) and Slower crossing
// after it (b14, 14 shots: 3 gone, one of them liked), both from the work folder. `arriveSame` adds
// Same again (b20), which changes nothing; `arrive` adds
// Tighter crossing after that (b21): 13 shots, 5 of b14's gone, 4 new, 2 moved and 1 trimmed at its
// end, 12 changed in all. Arrival has Shorter (b2, cut0's own, 58 shots) and With the song (b3, from
// the folder, in the film, a ready movie). Market morning has Smoke first (b7) and Faces first (b8),
// both cut0's own, made by the story agent. Every name, word and picture is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { holdingOf } from '../src/keeps.mjs';
import { matchShots, changesOf, removedOf } from '../src/work-folders/changes.mjs';
import { launchChrome } from './cdp.mjs';
import { makeCanvasMedia } from './canvas-harness.mjs';
import { openPage, serveShots, madeStory, madeShots, madeChangesShots, changedVersions, folderVersion, folderShots, folderOption, fileShot, versions, P } from './shots-made.mjs';

const PROJECT = 'film';
const IDS = { 'arrival-first': 'b1', 'arrival-shorter': 'b2', 'arrival-song': 'b3', 'market-a': 'b7', 'market-b': 'b8', 'market-c': 'b9', 'night-late': 'b10', 'home-plan': 'b11', 'ferry-first': 'b12', 'ferry-slow': 'b14', 'ferry-tight': 'b21' };
// Every id of a version said as cut0's own, wherever a read names it; a shots list keeps the read's
// other fields on it (`top`).
function renamed(x) {
  if (typeof x === 'string') return IDS[x] ?? x;
  if (Array.isArray(x)) { const out = x.map(renamed); if (x.top) out.top = renamed(x.top); return out; }
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, renamed(v)]));
  return x;
}
const r3 = (x) => Math.round(x * 1000) / 1000;
// Tighter crossing: the fourth, seventh, ninth, tenth and thirteenth shots of Slower crossing are
// gone, its last stands first, its fifth after its eleventh, its third ends half a second sooner.
function tighter(slow) {
  const s = slow.shots;
  const fresh = (n, what, why) => fileShot(n, 0.5, 1.5, { what, why });
  const shots = [s[13], s[0], s[1], { ...s[2], out: r3(s[2].out - 0.5) }, fresh(930, 'Quay from above', 'Starts where the old cut ended.'), s[5], s[7], fresh(931, 'Ticket booth', 'The crossing as a small trade.'),
    s[10], s[4], fresh(932, 'Queue of cars', 'Everyone waits for the same boat.'), s[11], fresh(933, 'Bow door opens', 'The boat takes us in.')].map((x) => ({ ...x }));
  return folderVersion({ id: 'wf6a6a6a6a6a6a', branch: 'ferry-tight', part: P.p2, version: 'Tighter crossing', line: 'Gets to the island sooner and opens on the ramp coming down.', shots, after: slow, changed: '2026-12-18T21:40:00Z', fps: 30 });
}
export function madeKeptFilm() {
  const read = madeStory();
  const v = changedVersions();
  const tight = tighter(v.slow);
  const ferry = read.film.children.find((p) => p.id === 'p2');
  ferry.choices = [versions('p2', [folderOption(v.first, { time: '2026-12-15T16:00:00Z' }), folderOption(v.slow, { time: '2026-12-16T10:30:00Z' })], 'open')];
  const story = renamed(read);
  const made = { ...madeShots(), 'version=ferry-first': madeChangesShots()['version=ferry-first'], 'version=ferry-slow': madeChangesShots()['version=ferry-slow'] };
  const shots = Object.fromEntries(Object.entries(made).map(([k, x]) => [k.startsWith('version=') ? `version=${IDS[k.slice(8)] ?? k.slice(8)}` : k, renamed(x)]));
  // The clips of the version that comes later are among the film's from the start.
  const arrives = { option: renamed(folderOption(tight, { time: '2026-12-18T21:40:00Z' })), shots: renamed(folderShots(tight)) };
  return {
    story, shots, clips: arrives.shots,
    arrive() {
      story.film.children.find((p) => p.id === 'p2').choices[0].options.push(arrives.option);
      shots['version=b21'] = arrives.shots;
    },
    // A version of Slower crossing with the wake behind the boat back in it, whole, fourth.
    arriveBack() {
      const back = [...v.slow.shots.slice(0, 3), v.first.shots[3], ...v.slow.shots.slice(3)].map((x) => ({ ...x }));
      const again = folderVersion({ id: 'wf8a8a8a8a8a8a', branch: 'b22', part: P.p2, version: 'Wake again', line: 'The wake is back where it was.', shots: back, after: v.slow, changed: '2026-12-18T22:30:00Z', fps: 30 });
      story.film.children.find((p) => p.id === 'p2').choices[0].options.push(renamed(folderOption(again, { time: '2026-12-18T22:30:00Z' })));
      shots['version=b22'] = renamed(folderShots(again));
    },
    // A version with every shot of Slower crossing as it was.
    arriveSame() {
      const same = folderVersion({ id: 'wf7a7a7a7a7a7a', branch: 'b20', part: P.p2, version: 'Same again', line: 'The same shots with the sound mixed again.', shots: v.slow.shots.map((x) => ({ ...x })), after: v.slow, changed: '2026-12-18T20:10:00Z', fps: 30 });
      story.film.children.find((p) => p.id === 'p2').choices[0].options.push(renamed(folderOption(same, { time: '2026-12-18T20:10:00Z' })));
      shots['version=b20'] = renamed(folderShots(same));
    },
  };
}

// A chat as the lanes read gives it (src/activity.mjs profile, owner-views.mjs workSummary).
const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
export const madeLane = (lane, { called = 5, minted = 60, live = 1, revoked = 0, work = null, budget = null, scopes = ['read', 'propose'] } = {}) => ({
  lane, scopes, budget, tokens: { live, revoked, minted: minted == null ? null : ago(minted) }, model: null, client: null,
  calls: called == null ? 0 : 12, refused: 0, first_call: called == null ? null : ago(called + 30), last_call: called == null ? null : ago(called),
  work: work && { project: PROJECT, scene: null, thread: null, run: null, by: lane, time: ago(called ?? 1), ...work },
});

// The keeper. `kept` and `locked`: what he keeps from the start, each { version, shot?, time, event }
// with an event before a version's number where he kept it before that version was made. `lanes`: the
// chats. It holds `late` (a refusal at finish) and `slow` (how long an act takes) for a test to set.
export function madeKeeper(film, { kept = [], locked = [], lanes = [] } = {}) {
  let next = 100;
  const checks = [];
  const asks = [];
  const K = { late: null, slow: 0, lanesNow: lanes };
  const parts = () => film.story.film.children.map((p) => ({ part: p, options: p.choices.flatMap((c) => c.options) }));
  const all = () => parts().flatMap(({ part, options }) => options.filter((o) => /^b\d+$/.test(o.branch)).map((o) => ({ id: o.branch, n: Number(o.branch.slice(1)), scene: part.id, part: part.name, label: o.label, option: o })));
  const versionOf = (id) => all().find((v) => v.id === id) ?? null;
  const playsOf = (id) => { const l = film.shots[`version=${id}`]; return Array.isArray(l) ? l.map((s) => ({ index: s.index, asset: s.clip ?? null, media: s.media ?? (s.clip ? undefined : `nothing named ${s.what ?? ''}`), in: s.source_in_s, out: s.source_out_s, speed: s.speed ?? undefined, what: s.what ?? null })) : null; };
  const within = (id) => { const fps = film.shots[`version=${id}`]?.top?.fps ?? (film.shots[`version=${id}`]?.top ? 0 : 30); return fps ? 1 / fps : 0.05; };
  const holds = (c, id) => { const p = playsOf(id); return p?.length ? holdingOf(c, p, { within: within(id) }) : null; };
  const newest = (scene) => all().filter((v) => v.scene === scene).sort((a, b) => a.n - b.n).at(-1);
  const reached = (c, v) => v.n > c.event || newest(v.scene)?.id === v.id;
  const named = (id) => { const l = versionOf(id)?.label; return l ? `${l} (${id})` : id; };
  const spanOf = (c) => `${r3(c.in_s)} to ${r3(c.out_s)} s of ${c.asset}`;
  const says = (line) => line;

  function keep({ version, shot, time = new Date().toISOString(), event = next }) {
    const s = playsOf(version).find((x) => x.index === shot);
    const c = { id: `q${next++}`, event, time, asset: s.asset, in_s: s.in, out_s: s.out, from: { version, shot }, scene: null, what: s.what, text: null };
    checks.push({ kind: 'keep', ...c });
  }
  function lock({ version, time = new Date().toISOString(), event = next }) {
    const v = versionOf(version);
    const was = checks.findIndex((c) => c.kind === 'lock' && c.scene === v.scene);
    if (was >= 0) checks.splice(was, 1);
    checks.push({ kind: 'lock', id: `q${next++}`, event, time, scene: v.scene, part: v.part, version, stood: playsOf(version) });
  }
  for (const k of kept) keep(k);
  for (const l of locked) lock(l);
  const keptNow = () => checks.filter((c) => c.kind === 'keep');
  const lastWith = (c, v) => all().filter((x) => x.scene === v.scene && x.n < v.n).sort((a, b) => b.n - a.n).find((x) => holds(c, x.id)?.state === 'kept') ?? null;
  function outcome(id) {
    const v = versionOf(id);
    const out = { kept: [], broken: [], locked: [] };
    const plays = v && playsOf(id);
    if (!plays?.length) return out;
    for (const c of keptNow()) {
      const h = holds(c, id);
      if (h.state === 'kept') { out.kept.push({ c, shot: h.shot }); continue; }
      const from = versionOf(c.from.version);
      if (!reached(c, v) || from?.scene !== v.scene) continue;
      const last = lastWith(c, v);
      out.broken.push({
        check: c.id, what: c.what, text: c.text, clip: c.asset, in_s: c.in_s, out_s: c.out_s, state: h.state, shot: h.shot, held: h.held ?? null,
        lost_s: h.state === 'gone' ? r3(c.out_s - c.in_s) : h.lost_s, lost_start_s: h.lost_start_s ?? null, lost_end_s: h.lost_end_s ?? null, other_shots: h.other.map((i) => plays[i].index), replaced_by: null,
        stood: last ? { version: last.id, shot: holds(c, last.id).shot } : null, line: says(`A kept shot is ${h.state === 'gone' ? 'missing' : 'cut too short'}: ${c.what ? `${c.what}, ` : ''}${spanOf(c)}.`),
      });
    }
    for (const l of checks.filter((c) => c.kind === 'lock' && c.scene === v.scene)) {
      if (l.version === id || !reached(l, v)) continue;
      const to = matchShots(plays, l.stood);
      const ch = changesOf(plays, l.stood, to, within(id));
      const changed = ch.map((c, i) => ({ shot: plays[i].index, change: c.change === 'new' ? 'added' : c.change, ...(c.trimmed ? { trimmed: true } : {}), was: c.was === undefined ? null : l.stood[c.was].index })).filter((c) => c.change !== 'same');
      const gone = removedOf(l.stood, to).map((j) => ({ was: l.stood[j].index, clip: l.stood[j].asset, in_s: l.stood[j].in, out_s: l.stood[j].out }));
      const n = (k) => changed.filter((s) => s.change === k).length;
      out.locked.push({ check: l.id, scene: l.scene, scene_name: l.part, version: l.version, version_label: versionOf(l.version)?.label ?? null, text: null, changes: changed.length + gone.length, trimmed: changed.filter((s) => s.change === 'trimmed' || s.trimmed).length, moved: n('moved'), removed: gone.length, added: n('added'), adjusted: n('adjusted'), shots: changed.slice(0, 40), lost: gone.slice(0, 40), line: `${l.part} is locked as it stands in ${named(l.version)}.` });
    }
    return out;
  }
  function keepsOf(id) {
    const o = outcome(id);
    if (!o.kept.length && !o.broken.length && !o.locked.length) return null;
    return { covered: o.kept.length + o.broken.length, kept: o.kept.length, broken: o.broken, locked: o.locked, line: [...o.locked, ...o.broken].map((x) => x.line).join(' ') || `Holds all ${o.kept.length} kept shots that reach it.` };
  }
  const brokenIn = (id) => all().filter((v) => newest(v.scene)?.id === v.id).filter((v) => { const o = outcome(v.id); return o.broken.some((b) => b.check === id) || o.locked.some((l) => l.check === id && l.changes); }).map((v) => v.id);

  // The reads.
  K.keeps = () => {
    const shots = keptNow().map((c) => ({ id: c.id, scene: null, scene_name: null, time: c.time, clip: c.asset, in_s: c.in_s, out_s: c.out_s, what: c.what, text: null, from: { version: c.from.version, label: versionOf(c.from.version)?.label ?? null, shot: c.from.shot }, line: `Kept: ${spanOf(c)}, anywhere in the film.`, broken_in: brokenIn(c.id) }));
    const locks = checks.filter((c) => c.kind === 'lock').map((l) => ({ id: l.id, scene: l.scene, scene_name: l.part, version: l.version, version_label: versionOf(l.version)?.label ?? null, shots: l.stood.length, time: l.time, text: null, line: `${l.part} is locked as it stands in ${named(l.version)}: ${l.stood.length} shots.`, changed_in: brokenIn(l.id) }));
    return { project: PROJECT, kept_shots: shots, locked_parts: locks, line: `${shots.length} shots kept, ${locks.length} parts locked.` };
  };
  K.asks = (status) => ({ project: PROJECT, asks: asks.filter((a) => (status === 'all' ? a.status !== 'taken_back' : a.status === status)).reverse() });
  K.lanes = () => ({ lanes: K.lanesNow });
  K.story = (read) => {
    const out = structuredClone(read);
    for (const p of out.film.children) for (const o of p.choices.flatMap((c) => c.options)) { const k = keepsOf(o.branch); if (k) o.keeps = k; }
    return out;
  };
  K.shots = (read) => {
    if (!/^b\d+$/.test(String(read.version))) return read;
    const marks = new Map();
    for (const r of outcome(read.version).kept) marks.set(r.shot, [...(marks.get(r.shot) ?? []), r.c.id]);
    return { ...read, keeps: keepsOf(read.version), shots: read.shots.map((s) => (marks.has(s.index) ? { ...s, owner_kept: marks.get(s.index) } : s)) };
  };

  // The acts: what begin refuses, in the engine's words, then what finish does.
  const no = (field, fix, status) => ({ field, fix, status });
  function shotOf(b) {
    const v = versionOf(b.version);
    if (b.check) { const c = keptNow().find((x) => x.id === b.check); const last = lastWith(c, v); return { v, clip: c.asset, in_s: c.in_s, out_s: c.out_s, what: c.what, from: last.id, shot: holds(c, last.id).shot }; }
    const s = playsOf(b.from).find((x) => x.index === b.shot);
    return { v, clip: s.asset, in_s: s.in, out_s: s.out, what: s.what, from: b.from, shot: b.shot };
  }
  K.check = (ops) => {
    for (const op of ops) {
      if (op.op === 'keep' && op.version) {
        const s = playsOf(op.version)?.find((x) => x.index === op.shot);
        if (!s?.asset) return no('shot', `cut0 does not have the clip of shot ${op.shot} of ${op.version}, so it cannot keep it.`);
        const twin = keptNow().find((c) => c.asset === s.asset && c.in_s === s.in && c.out_s === s.out);
        if (twin) return no('shot', `this shot is kept already (${twin.id}).`, 409);
      }
      if (op.op === 'lock' && op.version && !playsOf(op.version)?.length) return no('version', `cut0 cannot read the shots of ${op.version}, so it cannot lock the part as it stands there.`);
      if (op.op === 'ask_agent' && op.shot_back) {
        const b = shotOf(op.shot_back);
        if (asks.some((a) => a.status === 'open' && a.shot_back.clip === b.clip && a.shot_back.in_s === b.in_s)) return no('shot_back', 'you asked for this shot back already, and it is still open.', 409);
      }
    }
    return null;
  };
  K.act = (ops) => {
    for (const op of ops) {
      if (op.op === 'keep' && op.version) keep(op);
      else if (op.op === 'keep' || (op.op === 'lock' && op.unlock)) { const id = op.let_go ?? op.unlock; const i = checks.findIndex((c) => c.id === id); if (i >= 0) checks.splice(i, 1); }
      else if (op.op === 'lock') lock(op);
      else if (op.op === 'ask_agent' && op.take_back) asks.find((a) => a.id === op.take_back).status = 'taken_back';
      else if (op.op === 'ask_agent') {
        const b = shotOf(op.shot_back);
        const label = (id) => versionOf(id)?.label ?? null;
        asks.push({
          id: `k${next++}`, event: next, time: new Date().toISOString(), project: PROJECT, lane: b.v.option.followed ? null : b.v.option.by?.lane ?? null, role: null, scene: b.v.scene, branch: b.v.id, text: op.text, status: 'open',
          answered_by: null, answered_event: null, answered_time: null, answered_ref: null, answer_text: null, model: null, answers: [], class: 'D',
          shot_back: { clip: b.clip, in_s: b.in_s, out_s: b.out_s, what: b.what, state: 'gone', ...(op.shot_back.check ? { check: op.shot_back.check } : {}), stood: { version: b.from, label: label(b.from), shot: b.shot, of: playsOf(b.from).length }, lost_in: { version: b.v.id, label: label(b.v.id), shot: null, after_shot: null }, line: `Put this shot back whole: ${b.what}.` },
        });
      }
    }
  };
  // An agent's answer to an open ask, which closes nothing; and a version that came in since: an ask
  // for a shot it plays again is done (src/shot-back.mjs).
  K.answer = (text, by = 'lane-story') => { for (const a of asks) if (a.status === 'open') a.answers.push({ by, event: next++, time: new Date().toISOString(), ref: null, text, model: null }); };
  K.found = () => {
    for (const a of asks.filter((x) => x.status === 'open')) {
      const hit = all().find((v) => v.scene === a.scene && v.id !== a.branch && v.n > Number(a.branch.slice(1)) && holdingOf({ asset: a.shot_back.clip, in_s: a.shot_back.in_s, out_s: a.shot_back.out_s }, playsOf(v.id) ?? [], { within: within(v.id) }).state === 'kept');
      if (hit) Object.assign(a, { status: 'answered', answered_by: 'cut0', answered_ref: hit.id, answered_time: new Date().toISOString(), answer_text: `${hit.label} plays it again.` });
    }
  };
  K.checks = checks;
  K.asked = asks;
  return K;
}

// Everything the storyboard says at one moment, read off the page: the top line and what of it is in
// the fault colour; the gone shots' words and the film's tiles' (those in view); the shot in hand; the
// open part's rows as "name | Locked | count"; the words on the right with their facts, and which of
// those words are in the fault colour; everything in it; the commands;
// the panel when it is open; and any word that is no word.
export const PAGE_SAYS = `
  const fault = (e) => getComputedStyle(e).color === 'rgb(194, 65, 12)';
  const t = (s) => document.querySelector(s)?.textContent ?? null;
  const tiles = [...document.querySelectorAll('.sv-tile')];
  const said = (e) => e.querySelector('.sv-tile-at').textContent;
  const at = document.querySelector('.sv-tile.chosen');
  const ask = [...document.querySelectorAll('.sv-ask .chapter-ask')].find((e) => e.dataset.open === '1' && e.style.display !== 'none');
  const field = ask?.querySelector('input');
  const all = document.querySelector('.shots-view').innerText;
  return {
    top: t('.sv-count'), topFault: [...document.querySelectorAll('.sv-count .sv-fault')].map((e) => e.textContent),
    gone: tiles.filter((e) => e.dataset.gone != null).map(said), film: Object.fromEntries(tiles.filter((e) => e.dataset.i != null).map((e) => [Number(e.dataset.i) + 1, said(e)])),
    inHand: at ? (at.dataset.gone != null ? 'gone ' : 'shot ') + (Number(at.dataset.gone ?? at.dataset.i) + 1) : null,
    rows: [...document.querySelectorAll('.sv-groups .grp-row:not(.grp-more)')].map((e) => [...e.querySelectorAll('.grp-text, .sv-locked, .grp-count')].map((x) => x.textContent).join(' | ')),
    chosen: t('.sv-groups .grp-row.chosen-band .grp-text'),
    name: t('.sv-name'), sub: t('.sv-sub'), why: t('.sv-sentence[data-why]'), refused: t('[data-said="refused"]'),
    facts: Object.fromEntries([...document.querySelectorAll('.sv-rows dd')].map((d) => [d.previousSibling.textContent, d.textContent])), faults: [...document.querySelectorAll('.sv-rows dd, .sv-rows dd *')].filter(fault).map((e) => [e.closest('dd').previousSibling.textContent, e.textContent]),
    reds: [...document.querySelectorAll('.shots-view *')].filter((e) => fault(e) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())).map((e) => e.textContent),
    commands: [...document.querySelectorAll('.shots-view .frame-command')].map((e) => [...e.querySelectorAll('.frame-key')].map((k) => k.textContent).join('') + ' ' + e.querySelector('.frame-label').textContent),
    panel: ask ? { about: ask.querySelector('.ask-head-name').textContent, sends: ask.querySelector('.ask-answer').textContent, line: ask.querySelector('.ask-by').textContent, hint: field.placeholder, text: field.value, typing: document.activeElement === field } : null,
    odd: ['null', 'undefined', 'NaN', '[object'].filter((w) => all.includes(w) || (field?.placeholder ?? '').includes(w)),
  };`;
// Wherever the page is asked what it says, it says nothing that is no word, never more than four
// commands, and nothing on it is cut: no tile's line, fact or row runs past its own box, nor what will
// be sent. (The panel's heading is one line, as on the film: a shot named by a sentence ends in dots.)
export const CUT_OFF = `return [...document.querySelectorAll('.sv-tile-at, .sv-rows dd, .sv-groups .grp-text, .sv-locked, .sv-count, .sv-ask .ask-answer, .sv-ask .ask-by')].filter((e) => e.offsetParent && (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' || e.scrollHeight > e.clientHeight + 2)).map((e) => e.className + ': ' + e.textContent);`;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// Pictures of what the tests look at, in CUT0_SHOTS_SHOTS=<folder>.
const SHOTS = process.env.CUT0_SHOTS_SHOTS ?? null;
// The stand-ins still up: one whose test failed is closed with the browser.
const open = new Set();
// One film, its keeper and a page on one of its versions; `says()` is what the page says now, with
// what must hold on it always checked on the way.
export async function stage(chrome, movie, [width, height], version, { with: more = () => ({}), prepare = () => {} } = {}) {
  const film = madeKeptFilm();
  const keeper = madeKeeper(film, more(film));
  prepare(film, keeper);
  const d = await serveShots({ story: film.story, shots: film.shots, movie, keeper });
  const p = await openPage(chrome, `${d.url}shots-test.html#${version}`, { width, height }, SHOTS);
  open.add(d);
  const size = `${width} by ${height}`;
  const says = async () => {
    const s = await p.ev(PAGE_SAYS);
    assert.deepEqual(s.odd, [], `${size}: no word that is no word`);
    assert.ok(s.commands.length <= 4, `${size}: four commands at most: ${s.commands}`);
    return s;
  };
  const ready = () => p.wait("return document.querySelectorAll('.sv-tile img').length >= 4 && document.fonts.status === 'loaded'");
  await ready();
  await pause(250);
  const until = async (what, f) => { for (let i = 0; i < 60; i++) { const s = await says(); if (f(s)) return s; await pause(50); } assert.fail(`${size}: ${what}: ${JSON.stringify(await says())}`); };
  const go = async (k, n) => { for (let i = 0; i < n; i++) await p.key(k, 60); };
  const click = async (js) => {
    const at = await p.ev(`const e = ${js}; if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
    assert.ok(at, `${size}: there is something to press: ${js}`);
    for (const type of ['mousePressed', 'mouseReleased']) await p.tab.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
    await pause(150);
  };
  const reload = async () => { await p.tab.send('Page.reload'); await pause(300); await ready(); await pause(250); };
  const close = async () => { assert.deepEqual(p.errors, [], `${size}: no page errors`); await p.close(); await d.close(); open.delete(d); };
  return { film, keeper, d, p, size, says, until, go, click, reload, close, picture: (n) => p.shot(`${width}x${height}-${n}`) };
}
export const command = (id) => `document.querySelector('.shots-view .frame-command[data-command="${id}"]')`;
// `run` with headless Chrome and the made-up movie.
export async function inChrome(run) {
  const clips = await makeCanvasMedia(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-keeps-clip-')));
  const chrome = await launchChrome();
  try { await run(chrome, path.join(clips, 'c1.mp4')); } finally { await chrome.close(); for (const d of open) await d.close(); open.clear(); }
}
