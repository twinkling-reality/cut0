// The clips and version files an agent names as it knows them: by a file name, by the number of a clip
// ("#358", clip-numbers.mjs), or by a version file it
// saved in a followed folder. An agent has those, and cut0's ids it has only after it asked. Each name
// is taken out of what it sent and an id is put in its place, before anything is checked or kept, so no
// name goes into a record. What goes back is the id, at the place the name stood.
//
// File names are class N: nothing is said of them that the agent did not say itself. A name is matched
// whole, never by how it starts, or names could be guessed letter by letter. A clip the owner keeps
// back and a clip of another film are answered word for word as one that is not there.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Refusal } from './refusal.mjs';
import { ASSET_ID, readTime } from './records.mjs';
import { HELD } from './graph.mjs';
import { looksLikeFile } from './door-filter.mjs';
import { sceneKey } from './scenes.mjs';
import { versionShotsOf } from './version-shots.mjs';
import { clipNumbered, noNumber } from './clip-numbers.mjs';
import { readNumber } from './number-log.mjs';
import { SOURCE } from './work-folders/settings.mjs';

// Where a clip may stand in what propose takes. * is each item of a list.
const CLIPS = [
  'branches.*.ranges.*', 'branches.*.song', 'claims.*', 'claims.*.subject', 'range_facts.*', 'facts.*',
  'decisions.*.about.*', 'decisions.*.options.*.media.*', 'decisions.*.options.*.song', 'version_states.*.held_about.*', 'guides.*.made.clips.*',
].map((p) => p.split('.'));
const MOST_SAID = 20;
const isMap = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const isUri = (s) => /^cut0:/i.test(s);
const numbers = (list) => `${list.slice(0, MOST_SAID).join(', ')}${list.length > MOST_SAID ? ` and ${list.length - MOST_SAID} more` : ''}`;

const NO_CLIP = (project) => `no clip of ${project} has that file name: give the whole name as the file has it, or the id of an asset. cut0://footage/${project}?q=<what is in it> finds clips by what they show.`;
const NO_FILE = (project) => `no version file in a folder cut0 follows for ${project} has that name: give its name, or its path inside the folder. cut0 reads a file a moment after it is saved, and follows a folder once the owner turns it on.`;

// What an object at one of those places names by a file, or null: { key, name }.
const named = (s) => !isUri(s) && (looksLikeFile(s) || readNumber(s) !== null);
function nameIn(x) {
  if (typeof x === 'string') return named(x) ? { key: null, name: x } : null;
  if (!isMap(x)) return null;
  if (typeof x.file === 'string' && x.asset === undefined) return { key: 'file', name: x.file };
  if (typeof x.asset === 'string' && !ASSET_ID.test(x.asset) && !isUri(x.asset)) return { key: 'asset', name: x.asset };
  return typeof x.subject === 'string' && x.asset === undefined && named(x.subject) ? { key: 'subject', name: x.subject } : null;
}
// put(x, at) in place of what stands at one of the places above.
function replaced(x, steps, at, put) {
  if (!steps.length) return put(x, at);
  const [step, ...rest] = steps;
  if (step === '*') return Array.isArray(x) ? x.map((y, i) => replaced(y, rest, `${at}[${i}]`, put)) : x;
  return isMap(x) && x[step] !== undefined ? { ...x, [step]: replaced(x[step], rest, at ? `${at}.${step}` : step, put) } : x;
}

// The same arguments for the activity log, with no name in them.
const NAMED = '[file name]';
export function withoutNames(args, more = []) {
  const one = (x, paths) => {
    let out = x;
    for (const p of paths) out = replaced(out, p, '', (y) => { const n = nameIn(y); return !n ? y : n.key ? { ...y, [n.key]: NAMED } : NAMED; });
    return replaced(out, ['branches', '*'], '', (b) => (isMap(b) && b.version_file !== undefined ? { ...b, version_file: NAMED } : b));
  };
  return isMap(args) && Array.isArray(args.items) ? { ...args, items: args.items.map((x) => one(x, [[], ['subject'], ...CLIPS])) } : one(args, [...more, ...CLIPS]);
}

// What the names turned out to be, in one line.
export function namedLine(named) {
  const clips = named.filter((n) => n.asset).length;
  const files = named.filter((n) => n.ranges && !n.version).length;
  const known = named.filter((n) => n.version).map((n) => n.version);
  return [
    clips + files ? 'The ids of what you named by file are in named: use them from here on.' : '',
    named.some((n) => n.other_ending) ? 'other_ending: cut0 has that name with another ending (of a version file, at those shots). Check that it is the clip you mean.' : '',
    known.length ? `cut0 follows ${known.length === 1 ? 'that file and has it' : 'those files and has them'} as ${known.join(', ')}, so nothing was added twice: change the file to change the version, and say more of it with version_states.` : '',
  ].filter(Boolean).join(' ');
}

const secs = (t) => (t === null || t === undefined ? null : readTime(t)?.toNumber() ?? null);

export function createNamedClips({ store, workFolders = null, heldOf, shown }) {
  const plays = versionShotsOf(store);
  // A folder is looked at for the folder's sake, not as this agent's own call.
  const outside = AsyncLocalStorage.snapshot();

  // The clips of the film an agent may know of that have this file name, else the ones that have it with another
  // ending (a camera's original, converted for the edit), as the shots of a version file are matched
  // (version-shots.mjs): one alone is it when it holds the range, if one is given. { hits, other }. A clip
  // that is kept back counts as one that is not there.
  const known = (list) => list.filter((c) => heldOf(c.own) !== true && heldOf(c.asset) !== true);
  const idsOf = (list) => [...new Set(list.map((c) => c.asset))];
  function clipsCalled(project, name, times = null) {
    const n = readNumber(name);
    if (n !== null) return { hits: [clipNumbered(store, project, n)].filter(Boolean), other: false };
    const whole = idsOf(known(plays.clipsCalled(project, name)));
    if (whole.length) return { hits: whole, other: false };
    const others = known(plays.othersCalled(project, name));
    const hits = idsOf(others);
    return hits.length > 1 || (hits.length && (!times || plays.holds(others[0], times))) ? { hits, other: true } : { hits: [], other: false };
  }

  // The shots of a version file as ranges of clips, or why it cannot be one.
  function rangesOf(project, state, field) {
    const none = []; const unusable = []; const ending = [];
    const shots = state.shots.map((s, i) => {
      if (s.unusable) { unusable.push(i + 1); return s; }
      const { hits, other } = s.media ? clipsCalled(project, s.media, s) : { hits: [], other: false };
      // A shot may name its clip by the start of a name or of an id, as the file's own reader takes it.
      const asset = hits.length === 1 ? hits[0] : plays.clipMatch(project, s.media ?? '', s).asset;
      if (!asset || heldOf(asset) === true) { none.push(i + 1); return s; }
      if (other && hits.length === 1) ending.push(i + 1);
      return { ...s, asset };
    });
    const bad = [];
    if (none.length) bad.push({ field, fix: `of that file's ${state.shots.length} shots, cut0 finds no clip of ${project} for ${numbers(none)}: name each clip by its whole file name or its asset id, or give ranges for the shots there are.` });
    if (unusable.length) bad.push({ field, fix: `that file does not say enough of shots ${numbers(unusable)}: each needs media, in and out, in seconds.` });
    if (bad.length) throw new Refusal(bad);
    const cut = plays.cutOf({ ...state, project, shots });
    if (!cut.ranges.length) throw new Refusal({ field, fix: `that file gives no ranges to play: ${cut.refused ?? 'it has no shots'}.` });
    return { ranges: cut.ranges, ending };
  }

  // What propose was given, with ids where names stood: { input, named, already }. named: what each name
  // turned out to be. already: versions cut0 has, because it follows their file, by their place in branches.
  // mayAsk: whether this agent works on this film; another is answered as if the film had no such clip.
  // item: the place of one item of propose_many, which may be a claim or a label itself.
  function take(project, given, { mayAsk = true, item = null } = {}) {
    const named = [];
    const problems = [];
    const already = new Map();
    if (typeof project !== 'string') return { input: given, named, already };
    const put = (x, at) => {
      const n = nameIn(x);
      if (!n) return x;
      const [from, to] = isMap(x) ? [secs(x.in ?? x.from_s), secs(x.out ?? x.to_s)] : [null, null];
      const { hits, other } = mayAsk ? clipsCalled(project, n.name, from !== null && to !== null ? { in: from, out: to } : null) : { hits: [], other: false };
      if (hits.length === 1) {
        named.push({ at, asset: hits[0], ...(other ? { other_ending: true } : {}) });
        if (n.key === null) return `cut0://asset/${hits[0]}`;
        const { file: _file, ...rest } = x;
        return n.key === 'subject' ? { ...rest, subject: `cut0://asset/${hits[0]}` } : { ...rest, asset: hits[0] };
      }
      // Not a file's name, only not an id: it is refused as any id that is not there.
      const number = readNumber(n.name);
      if (!hits.length && n.key === 'asset' && number === null && !looksLikeFile(n.name)) return x;
      problems.push({ field: n.key ? `${at}.${n.key}` : at, fix: hits.length ? `${hits.length} clips of ${project} have that file name${other ? ' with another ending' : ''}: ${numbers(hits)}. Give the id of the one you mean.` : number !== null ? noNumber(project, number) : NO_CLIP(project) });
      return x;
    };
    let input = given;
    for (const p of item ? [[], ['subject'], ...CLIPS] : CLIPS) input = replaced(input, p, item ?? '', put);
    if (Array.isArray(input?.branches) && input.branches.some((b) => isMap(b) && b.version_file !== undefined)) {
      outside(() => workFolders?.lookAgain?.());
      input = { ...input, branches: input.branches.map((b, i) => {
        if (!isMap(b) || b.version_file === undefined) return b;
        const field = `${item ? `${item}.` : ''}branches[${i}].version_file`;
        const { version_file: name, ...rest } = b;
        const fail = (fix) => { problems.push({ field, fix }); return rest; };
        if (typeof name !== 'string' || !name.trim()) return fail('version_file is the name of a version file you saved in a followed folder, or its path inside the folder.');
        if (b.ranges !== undefined) return fail('give version_file or ranges, not both: the file says what the version plays.');
        const hit = mayAsk ? workFolders?.fileCalled?.(project, name) ?? null : null;
        if (!hit) return fail(NO_FILE(project));
        if (hit.more) return fail(`${hit.more} version files of ${project} have that name: give the path of yours inside the folder.`);
        if (hit.problem) return fail(`that file cannot be read as a version: ${hit.problem}.`);
        try {
          // One that only stands where it does because its file names no part of the film goes where the agent says.
          const goes = hit.stands && b.scene !== undefined && b.scene !== null && b.scene !== hit.stands.id && sceneKey(b.scene) !== sceneKey(hit.stands.name);
          if (hit.branch && !goes) { already.set(i, hit.branch); named.push({ at: field, version: hit.branch, ranges: plays.playing(hit.branch, project, {})?.ranges ?? [] }); return rest; }
          const { ranges, ending } = rangesOf(project, hit.state, field);
          named.push({ at: field, ranges, ...(ending.length ? { other_ending: ending } : {}) });
          // The file goes on being followed as this version.
          return { ...rest, ranges: ranges.map((r) => ({ asset: r.asset, in: r.in, out: r.out })), ...(rest.source === undefined ? { source: { system: SOURCE, id: goes ? `${hit.state.id}:${hit.branch}` : hit.state.id } } : {}) };
        } catch (e) { if (!(e instanceof Refusal)) throw e; problems.push(...e.problems); return rest; }
      }) };
    }
    if (problems.length) throw new Refusal(problems.slice(0, MOST_SAID), 404);
    if (already.size) {
      const left = input.branches.filter((_, i) => !already.has(i));
      input = { ...input, branches: left };
      if (!left.length) delete input.branches;
    }
    return {
      input, already,
      named: named.map((n) => (n.ranges ? { ...n, ranges: n.ranges.map((r) => (shown({ asset: r.asset, in_s: secs(r.in), out_s: secs(r.out) }) ? r.uri : HELD)) } : n)),
    };
  }
  return { take, clipsCalled };
}
