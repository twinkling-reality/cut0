// What a film file is made of: the film's parts in order, the version of each that is in the film,
// and the movie exported of that version. Everything that stands in the way is named here, before
// anything is made: a part with no version or no file, one whose file is older than its version, one
// of another size, rate or colour, and one that holds footage the owner holds back.
//
// A part nobody exported a movie of can be made by cut0 from its clips (own.mjs), cuts and their own
// sound alone. In a film no part of which has a movie or comes from an editor, cut0 does so by itself;
// beside parts that were exported it is the person's to say.
//
// A problem is settled by the person: the part is exported again, left out (without), used as it is
// (anyway), or made from its clips (own). What was settled holds for that version and that file, and is not asked again until
// one of them changes. Held footage and another colour can only be left out: cut0 neither shows what
// is held nor converts a colour.
import fs from 'node:fs';
import path from 'node:path';
import { createProjectContext, filmForReader, expandSegments } from '../timeline-expand.mjs';
import { versionShotsOf, ruledWhen } from '../version-shots.mjs';
import { formatClock } from '../export-checks.mjs';
import { round6 } from '../records.mjs';
import { lookAt, markOf, sameMark, colorKey, colorSaid, sizeSaid, rateSaid, formatKey, pictureKey, wrapKey } from './look.mjs';
import { clipsOf, ownFormat, ownLook } from './own.mjs';

// An agent saves a version's movie and then the version's file, so a movie this much older than the
// change it belongs to is still its movie, when it is as long as the version.
const SAVED_FIRST_MS = 10 * 60 * 1000;
const LENGTH_OFF_S = 0.5;
const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const FINAL_CUT = /\.(fcpbundle|fcpcache|fcplibrary|imovielibrary|tvlibrary|photoslibrary)$/i;

const when = (ms) => new Date(ms).toLocaleString('sv-SE').slice(0, 16);
const length = (s) => (s >= 60 ? formatClock(s) : `${Math.round(s * 10) / 10} s`);

// Whether a path goes through a Final Cut library or another bundle of one: nothing there is read or written.
export const inLibrary = (p) => path.resolve(p).split(path.sep).some((x) => FINAL_CUT.test(x));

// The parts in the film's order: what plays, and the parts in which nothing plays yet.
function leavesOf(film) {
  const out = [];
  const walk = (n) => {
    if (n.plays === 'pick' || !n.children.length) { if (n !== film.root) out.push(n); return; }
    for (const c of n.children) walk(c);
  };
  walk(film.root);
  return out;
}

// When held footage plays in one item, in seconds of the part: the stretches of its source the owner
// holds, or all of it when they cannot be told (a changed speed, a project inside a project).
function heldIn(ctx, x) {
  const [from, to] = [x.at.toNumber(), (x.end ?? x.at.add(x.duration)).toNumber()];
  const hold = x.sourceIn && !x.retimed ? ctx.mergedHoldOf(x.libAsset ?? x.asset) : true;
  const shift = x.sourceIn ? from - x.sourceIn.toNumber() : 0;
  const spans = Array.isArray(hold) ? hold.map(([a, b]) => [Math.max(from, Number(a) + shift), Math.min(to, Number(b) + shift)]).filter(([a, b]) => b > a) : [];
  return (spans.length ? spans : [[from, to]]).map((s) => s.map(round6));
}

// Some [from, to] stretches as { from_s, to_s }, in order, with the ones that touch joined.
function joined(spans) {
  const out = [];
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && a <= last.to_s + 1e-6) last.to_s = Math.max(last.to_s, b); else out.push({ from_s: a, to_s: b });
  }
  return out;
}

// What a part shows and plays, kept with a film file that is made of it: [clip, its start in the part,
// its end, the same start in the clip or null when its speed is changed]. With it a film made earlier
// can be told to hold footage the owner holds back since, whatever its version became.
const showsOf = (exp) => exp.items.concat(exp.audioTracks).filter((x) => x.asset).map((x) => {
  const [from, to] = [x.at.toNumber(), (x.end ?? x.at.add(x.duration)).toNumber()];
  return [x.libAsset ?? x.asset, round6(from), round6(to), x.sourceIn && !x.retimed ? round6(x.sourceIn.toNumber()) : null];
});
export function heldShown(store, project, shows) {
  if (!store.hasHolds?.()) return [];
  const ctx = createProjectContext(store, project, OWNER_READER);
  return joined((shows ?? []).flatMap(([asset, from, to, source]) => {
    const hold = ctx.mergedHoldOf(asset);
    if (hold === null || Array.isArray(hold) && !hold.length) return [];
    if (!Array.isArray(hold) || source === null) return [[from, to]];
    return hold.map(([a, b]) => [Math.max(from, Number(a) - source + from), Math.min(to, Number(b) - source + from)]).filter(([a, b]) => b > a).map((s) => s.map(round6));
  }));
}

// The film's parts with the version that is in the film: { scene, n, name, version, cut, spans, seconds,
// held, unknown }. held: the stretches of the part that play held footage, from its start.
export function partsOf(store, project) {
  const ctx = createProjectContext(store, project, OWNER_READER);
  const film = filmForReader(ctx);
  const shots = versionShotsOf(store);
  const precedents = store.listPrecedents({ project, status: 'standing', kind: 'pick' });
  const counter = { count: 0 };
  return leavesOf(film).map((n, i) => {
    let version = n.pick?.version?.branch ?? null;
    let ruling = version ? precedents.find((p) => p.id === n.pick.ruling) : null;
    // A version picked for its movie alone, none of whose shots cut0 has, plays nothing in the film's
    // own clips: it is still the one the person picked.
    if (!version && n.plays === 'nothing') {
      const p = precedents.filter((x) => x.scene === n.id && x.branches && x.pick?.id && film.branchesById.get(x.pick.id)?.scene === n.id).sort((a, b) => Number(b.id.slice(1)) - Number(a.id.slice(1)))[0];
      if (p) { version = p.pick.id; ruling = p; }
    }
    const branch = version ? film.branchesById.get(version) ?? store.getBranch(version) : null;
    const turned = version && ruling && n.pick?.pinned ? ruledWhen(ruling) : null;
    const filed = version ? shots.spansOf(version, turned) : null;
    const exp = n.segs.length ? expandSegments(ctx, film, n.segs, { scene: n.id, opsCounter: counter }) : null;
    const held = joined(exp ? [...exp.items, ...exp.audioTracks].flatMap((x) => (x.held ? heldIn(ctx, x) : [])) : []);
    const given = version && filed ? shots.filedAt(version, turned ?? { event: Number.MAX_SAFE_INTEGER, time: null }) : null;
    const unknown = given ? given.filter((s) => !s.asset && typeof s.media === 'string').length : 0;
    return {
      scene: n.id, n: i + 1, name: n.row.name || n.row.key || `Part ${i + 1}`, name_class: n.row.name ? n.row.class : 'D',
      version, label: branch?.label ?? null, plays: n.plays,
      // What the version plays, pinned: another cut of the same version has another mark.
      cut: filed?.cut ?? null, pinned: !!turned,
      spans: filed?.spans ?? (branch?.time ? [{ from: branch.time, to: null, first: false }] : null), followed: !!filed,
      seconds: exp && !unknown && !(given ?? []).some((s) => s.unusable) ? round6(exp.duration.toNumber()) : null,
      held, shows: exp ? showsOf(exp) : [], unknown: exp ? unknown : null,
      // What it plays, clip by clip, and a song laid under it: what cut0 would make its movie of.
      line: exp?.items ?? [], song: !!branch?.song,
    };
  });
}

// Whether a file was made for the cut the film plays: null, or { kind, line } that says why not. another: a
// film was made with this very file while the part had another cut, so it is the movie of that one.
function staleness(part, look, saved, another) {
  if (!part.spans) return null;
  const long = part.seconds;
  const off = long === null ? 0 : Math.abs(look.seconds - long);
  const made = look.mark.mtime;
  let late = null;
  const fits = part.spans.some((s, i) => {
    const last = i === part.spans.length - 1 && s.to === null;
    const from = s.first ? -Infinity : Math.min(Date.parse(s.from), last && part.followed && saved ? saved : Infinity);
    const to = s.to === null ? Infinity : Date.parse(s.to);
    if (made >= to) { late = to; return false; }
    return made >= from || (!another && off < 0.1 && long !== null && made >= from - SAVED_FIRST_MS);
  });
  if (!fits && late !== null && part.pinned) return { kind: 'newer', line: `its version was changed at ${when(late)}, after it was picked, and the file was made later than that. Pick the version again to take the change, or say to go on with this file` };
  if (!fits) {
    const s = part.spans.at(-1);
    return { kind: 'older', line: `its file was made at ${when(made)}, before the version that is in the film (${when(Date.parse(s.from))}). Export it again` };
  }
  if (long !== null && off > LENGTH_OFF_S) return { kind: 'length', line: `its file is ${length(look.seconds)} long and the version that is in the film is ${length(long)}, so it may be the file of another version. Export it again` };
  return null;
}

// What the owner holds of a file itself, by its path or as a clip cut0 knows.
function fileHeld(store, file) {
  if (!store.hasHolds?.()) return false;
  if (store.holdOf(null, file)) return true;
  return store.db.prepare('SELECT DISTINCT asset FROM main.asset_paths WHERE path = ?').all(file).some((r) => store.heldOf(r.asset));
}

const HOW = { own: 'let cut0 make it from the clips, with cuts and their own sound alone', anyway: 'go on with it as it is', without: 'go on without it' };
// One thing in the way. line: what it is, what puts it right and what the person may say instead; said: the
// same for an agent, which settles nothing and is told no file name.
const problem = (p, kind, said, can, agent = said, why = null) => ({ scene: p.scene, part: p.n, name: p.name, kind, ...(why ? { why } : {}), said: `${p.name}: ${agent}.`, line: `${p.name}: ${said}, or ${can.map((x) => HOW[x]).join(', or ')}.`, can });

// The plan of a film file. given: files named by the person for this ask ({ scene: path }); kept: what
// is remembered of this film ({ files: { scene: { file, version, cut } }, settled: { scene: { how, version, cut, mark, kinds } } });
// back: parts whose settling is taken back; own: parts cut0 is to make from their clips. movieFor(project, version):
// the movie saved with a followed version. Nothing is written.
export async function planFilm({ store, project, movieFor = () => null, playFile = () => null, given = {}, without = [], anyway = [], own = [], back = [], kept = {}, look = lookAt }) {
  const parts = partsOf(store, project);
  const files = { ...(kept.files ?? {}) };
  // A film no part of which has a movie, or is of an editor's project: nobody exports its parts.
  const alone = parts.every((p) => !given[p.scene] && !files[p.scene] && !p.followed && !(p.version && movieFor(project, p.version)) && !p.line.some((x) => x.sequence || x.kind === 'sequence'));
  for (const p of parts) {
    p.problems = [];
    p.notes = [];
    const say = (kind, said, can = ['without'], agent, why) => p.problems.push(problem(p, kind, said, can, agent, why));
    if (!p.version && p.plays === 'nothing') { say('no version', 'no version of it is in the film yet. Pick one'); continue; }
    for (const h of p.held) {
      const held = `it plays footage the owner holds back, from ${formatClock(h.from_s)} to ${formatClock(h.to_s)} of the part. Take that footage out of the part`;
      say('held', `${held}, or release it`, ['without'], held);
    }
    const followed = p.version ? movieFor(project, p.version) : null;
    const was = files[p.scene];
    const file = given[p.scene] ?? (was && was.version === p.version ? was.file : null) ?? followed?.file ?? was?.file ?? null;
    if (given[p.scene]) files[p.scene] = { file, version: p.version, cut: p.cut };
    if (!file) {
      const made = clipsOf(store, project, p, playFile);
      const settled = kept.settled?.[p.scene];
      const said = settled?.how === 'own' && settled.version === p.version && settled.cut === p.cut && !back.includes(p.scene);
      if (made.clips && (alone || said || own.includes(p.scene))) { if (!p.held.length) p.own = made; continue; }
      if (made.clips) say('no file', 'cut0 has no movie of the version that is in the film. Export it and name the file', ['own', 'without']);
      else say('no file', `cut0 has no movie of the version that is in the film${p.followed ? '' : `, and cannot make one, because ${made.why}`}. Export it and name the file`, ['without'], undefined, p.followed ? null : made.why);
      continue;
    }
    p.file = file;
    if (inLibrary(file)) { say('no file', 'its file is inside a Final Cut library, which cut0 does not read. Export the part to a folder and name that file'); p.file = null; continue; }
    if (fileHeld(store, file)) { say('held', 'the owner holds its file back. Release it', ['without'], 'the owner holds its file back'); continue; }
    if (!markOf(file)) { say('no file', `its file ${path.basename(file)} is not there any more. Export it again`, ['without'], 'its file is not there any more. Export it again'); continue; }
    try { p.look = await look(file); } catch (e) {
      if (!e.why) throw e;
      say('no file', `${path.basename(file)} cannot be used: ${e.problems?.[0]?.fix ?? e.message} Export it again`.replace('.: ', ': '), ['without'], 'its file cannot be used. Export it again');
      continue;
    }
    const made = kept.film?.parts?.find((x) => x.scene === p.scene && x.file === file && sameMark(x.mark, p.look.mark));
    const stale = staleness(p, p.look, followed && followed.file === file ? followed.saved : null, !!made && (made.version !== p.version || made.cut !== p.cut));
    if (stale) say(stale.kind, stale.line, ['anyway', 'without']);
    if (p.unknown !== 0 && store.hasHolds?.()) say('unknown', `${p.unknown === null ? 'cut0 does not know what it plays' : `${p.unknown === 1 ? 'one of its shots is a clip' : `${p.unknown} of its shots are clips`} cut0 does not have`}, so it cannot say whether footage you hold back is in it. Look at it yourself`, ['anyway', 'without']);
    if (p.look.sounds > 1) say('tracks', `its file has ${p.look.sounds} sound tracks, and a film file has one: only the first would be used. Export it with one sound track`, ['anyway', 'without']);
  }

  // The format of the film is the one most of it has. Parts that are left out have no say in it.
  const settled = { ...(kept.settled ?? {}) };
  for (const x of back) delete settled[x];
  const still = (p) => {
    const s = settled[p.scene];
    const mark = p.file ? markOf(p.file) : null;
    return s && s.version === p.version && s.cut === p.cut && (s.mark ? sameMark(s.mark, mark) : !mark) ? s : null;
  };
  const out = new Set(without);
  const able = parts.filter((p) => p.look && !p.problems.some((x) => !x.can.includes('anyway')));
  const stays = (p) => !out.has(p.scene) && still(p)?.how !== 'without';
  let ref = formatOf(able.filter(stays).map((p) => p.look));
  // A part cut0 makes itself is made to fit the exported ones; with none, the clips say what the film is.
  const mine = parts.filter((p) => p.own);
  if (mine.length) {
    const want = ref ?? ownFormat((mine.some(stays) ? mine.filter(stays) : mine).flatMap((p) => p.own.clips));
    for (const p of mine) { p.own.want = { width: want.width, height: want.height, rate: want.rate, fps: want.fps }; p.look = ownLook(p.own.clips, p.own.want); able.push(p); }
    ref ??= formatOf(mine.filter(stays).map((p) => p.look));
  }
  for (const p of ref ? able : []) {
    const say = (kind, said, can = ['anyway', 'without']) => p.problems.push(problem(p, kind, said, can));
    if (p.look.width !== ref.width || p.look.height !== ref.height) say('size', `it is ${sizeSaid(p.look)} and the film is ${sizeSaid(ref)}. Export it again at ${sizeSaid(ref)}`);
    if (p.look.rate !== ref.rate) say('rate', `it has ${rateSaid(p.look)} and the film has ${rateSaid(ref)}. Export it again at that rate`);
    else if (!p.look.steady) say('rate', `its frames are not evenly spaced. Export it again at ${rateSaid(ref)}`);
    if (p.look.interlaced !== ref.interlaced) say('scan', `it is ${p.look.interlaced ? 'interlaced' : 'not interlaced'} and the film is ${ref.interlaced ? 'interlaced' : 'not'}. Export it again like the others`);
    if (colorKey(p.look) !== colorKey(ref)) say('colour', `its colour is ${colorSaid(p.look)} and the film's is ${colorSaid(ref)}. cut0 does not convert colour: export it again in ${colorSaid(ref)}`, ['without']);
  }

  // What was settled: for this ask, or before for the same version, cut and file.
  for (const p of parts) {
    const kinds = p.problems.map((x) => x.kind);
    const mark = p.file ? markOf(p.file) : null;
    const was = still(p);
    let how = null;
    if (out.has(p.scene)) how = 'without';
    else if (anyway.includes(p.scene) && p.problems.every((x) => x.can.includes('anyway'))) how = 'anyway';
    // A part left out for no reason but the person's own stays out until it is taken back or has another cut.
    else if (was && was.how !== 'own' && (kinds.length ? kinds.every((k) => was.kinds.includes(k)) : !was.kinds.length)) how = was.how;
    if (p.own && how !== 'without' && (own.includes(p.scene) || was?.how === 'own')) settled[p.scene] = { how: 'own', version: p.version, cut: p.cut, mark: null, kinds: [] };
    else if (how === 'without' || kinds.length && how) settled[p.scene] = { how, version: p.version, cut: p.cut, mark, kinds };
    else if (!kinds.length) delete settled[p.scene];
    p.how = how;
  }
  const left = parts.filter((p) => p.how === 'without');
  const used = parts.filter((p) => p.how !== 'without');
  return { parts, used, left, problems: used.flatMap((p) => (p.how === 'anyway' ? [] : p.problems)), ref, settled, files };
}

// Of some looks, one of the kind most of the running time is.
function mostOf(looks, keyOf) {
  const sums = new Map();
  for (const x of looks) { const k = keyOf(x); sums.set(k, { look: sums.get(k)?.look ?? x, s: (sums.get(k)?.s ?? 0) + x.seconds }); }
  return [...sums.values()].reduce((best, x) => (!best || x.s > best.s + 1e-6 ? x : best), null)?.look ?? null;
}

// The format most of the running time of some parts has.
export const formatOf = (looks) => mostOf(looks, formatKey);

const PARAMETER_SETS = new Set(['h264', 'hevc']);
const CODEC = { h264: 'H.264', hevc: 'HEVC', prores: 'ProRes' };
export const codecSaid = (c) => CODEC[c] ?? c;
const scaleOf = (rate) => { const n = Number(String(rate).split('/')[0]); return n >= 1000 ? n : n * 1000; };

// How the pictures of the used parts go into one file: { target, how: [{ scene, how, why }] }, how being
//   'as it is'    its picture is copied, not encoded again
//   'rewrapped'   the same, through a copy of the file with the clock of the others
//   'made'        its picture is encoded again, and why
export function howJoined(used, ref) {
  const looks = used.map((p) => p.look);
  const plain = looks.filter((x) => formatKey(x) === formatKey(ref) && x.steady && x.ticks && !x.rotation);
  const lead = mostOf(plain, pictureKey) ?? ref;
  const alike = looks.every((x) => plain.includes(x) && pictureKey(x) === pictureKey(lead));
  // A piece cut0 makes has its picture first in the file, so a part is used as it is only when it has too.
  const same = mostOf(plain.filter((x) => pictureKey(x) === pictureKey(lead) && x.stream === 0), wrapKey) ?? lead;
  // ProRes frames stand on their own, so parts that fit stay as they are beside one that is made again.
  const keeps = alike || lead.codec === 'prores' && !ref.interlaced && lead.sar === '1';
  const interlaced = ref.interlaced && alike;
  const codec = keeps || PARAMETER_SETS.has(lead.codec) ? lead.codec : 'prores';
  const target = {
    codec, tag: codec === lead.codec ? lead.tag : 'apch', pix: codec === lead.codec ? lead.pix : 'yuv422p10le', profile: codec === lead.codec ? lead.profile : 'HQ',
    width: ref.width, height: ref.height, sar: alike ? lead.sar : '1', rate: ref.rate, fps: ref.fps, interlaced, color: lead.color, 
    timescale: keeps && plain.length ? same.timescale : scaleOf(ref.rate), ext: PARAMETER_SETS.has(codec) ? 'mp4' : 'mov',
  };
  const how = used.map((p) => {
    const x = p.look;
    if (keeps && plain.includes(x) && pictureKey(x) === pictureKey(lead)) return { scene: p.scene, how: x.stream === 0 && wrapKey(x) === wrapKey(same) ? 'as it is' : 'rewrapped', why: null };
    const why = x.width !== ref.width || x.height !== ref.height ? `it is ${sizeSaid(x)}, fitted into ${sizeSaid(ref)} with bars where it does not fill it`
      : x.rate !== ref.rate ? `it has ${rateSaid(x)}, made into ${rateSaid(ref)} by leaving out or repeating frames`
        : !x.steady || !x.ticks ? 'its frames are not evenly spaced'
          : x.interlaced !== interlaced ? `it is ${x.interlaced ? 'interlaced, and the film is made without' : 'not interlaced, and the film is'}`
            : x.rotation ? 'it is stored on its side'
              : x.codec !== lead.codec ? `it is ${codecSaid(x.codec)} and most of the film is ${codecSaid(lead.codec)}`
                : pictureKey(x) === pictureKey(lead) ? `${codecSaid(x.codec)} parts follow each other without encoding only when every one has the same settings, and another part has not`
                  : `it was exported as ${codecSaid(x.codec)} with other settings than the other parts`;
    return { scene: p.scene, how: 'made', why };
  });
  return { target, how };
}

// A file by its one plain path, or null when it is not there.
export const realOf = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
