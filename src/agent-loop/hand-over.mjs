// The one line a chat gives the person it works for when it has made something they can look at: what it
// is and the address that opens cut0 on it (links.mjs). cut0 writes it as the chat's turn ends, so that
// nobody has to know of the board, or remember to look at it.
//
// Once for each thing, one address a turn: what was handed over is kept (told.mjs shown) with its state,
// and a version whose file says another thing since is a new thing. Nothing for a version being built, or
// with nothing to play yet, one its own maker replaced, and one another version of the same turn was made
// from; and nothing for a helper, whose work the chat that started it hands over. Versions that the newest cut they were
// sent plays are given as that cut, in the words and with the address `cut0 kit send` gave.
import { FILM } from '../scenes.mjs';
import { MOST_LINKED, cutLine, filmAt, linkTo } from '../links.mjs';
import { MOST_TITLE, clock, listed, safeWords } from './words.mjs';

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const count = (n) => WORDS[n] ?? String(n);
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth'];
// What the person did with a thing that was handed to them, by the kind of the news of it (news.mjs).
const DID = {
  pick: (it) => `they picked ${it}`, no: (it) => `they said no to ${it}`, answer: (it) => `they answered ${it}`, ask: (it) => `they ask about ${it}`,
  verdict: (it) => `they gave ${it} their verdict`, keep: (it) => `they locked the part as ${it} has it`,
};
const first = (t) => t[0].toUpperCase() + t.slice(1);
const NOT_YET = new Set(['building', 'not built', 'superseded']);

// Nothing they turned down, and nothing older than that (downAmong, stands.mjs).
//
// newestCut(project): the newest cut that was sent, with the versions it plays (film-cut.mjs playing), or null.
export function createHandOver({ store, graph, follows = null, told, origin, newestCut = () => null, carries = () => false, downAmong = () => new Map() }) {
  const { plain, quoted } = safeWords(carries);
  // A version cut0 cannot play from its own clips is there to be looked at once its movie is beside its file:
  // while cut0 still reads that movie, the page says so and then plays it.
  const notYet = (b) => NOT_YET.has(b?.state) && !(b.state === 'not built' && ['pending', 'ready'].includes(follows?.said?.(b.project, b.id)?.preview));
  const db = store.db;
  const q = {
    branches: db.prepare('SELECT id, event FROM branches WHERE project = ? AND author = ? AND event > ? ORDER BY event DESC LIMIT 200'),
    decisions: db.prepare('SELECT id, event, scene FROM decisions WHERE project = ? AND author = ? AND event > ? AND superseded_by IS NULL ORDER BY event DESC LIMIT 50'),
    posts: db.prepare("SELECT id, event FROM posts WHERE project = ? AND lane = ? AND event > ? AND kind = 'decision' AND superseded_by IS NULL ORDER BY event DESC LIMIT 50"),
    held: db.prepare('SELECT branch, held_time FROM branch_states WHERE project = ? AND held IS NOT NULL AND held_by = ?'),
    at: db.prepare('SELECT time FROM events WHERE id = ?'),
    scene: db.prepare('SELECT name, author, class FROM scenes WHERE project = ? AND id = ?'),
    others: db.prepare("SELECT id FROM scenes WHERE project = ? AND id <> ? AND status = 'live'"),
    inPart: db.prepare('SELECT id, parent FROM branches WHERE project = ? AND scene = ?'),
  };
  // A part by its name: as it stands when the owner gave it, else in quotes, cut short. Null for a name the
  // chat may not read, and one that cannot be said.
  function partName(project, scene) {
    if (!scene || scene === FILM) return 'the film';
    const s = q.scene.get(project, scene);
    const name = s && graph.reader().seen(project, s.class) ? plain(s.name) : '';
    if (!name || name.startsWith('[')) return null;
    return s.author === 'owner' && [...name].length <= MOST_TITLE ? name : quoted(s.name, MOST_TITLE);
  }

  // Whether a part was made for these versions, in a film that has parts of its own: the person has not
  // seen it before.
  function isNew(project, scene, refs) {
    const forFiles = store.scenesForFiles(project);
    if (!forFiles.has(scene) || !q.others.all(project, scene).some((x) => x.id !== FILM && !forFiles.has(x.id))) return false;
    const rows = q.inPart.all(project, scene);
    const before = new Set(rows.map((r) => r.parent));
    return rows.every((r) => refs.includes(r.id) || before.has(r.id) || store.getBranch(r.id)?.state === 'superseded');
  }

  // Of these things those they did not turn down, with a question that is of such a version.
  function wanted(project, things) {
    const down = downAmong(project, [...new Set(things.map((x) => x.ref).filter((id) => /^b\d/.test(id)))]);
    return down.size ? things.filter((x) => !down.has(x.ref)) : things;
  }

  // What there is to look at that this chat has not handed over: [{ ref, kind, scene, state, event }],
  // the oldest first. files: the versions its files made, [{ branch, state }], which are in nobody's name.
  function fresh({ project, lane, since: began, files = [] }) {
    const since = Math.max(began, told.shownFrom());
    const states = new Map(files.map((v) => [v.branch, v.state]));
    const rows = q.branches.all(project, lane, since);
    for (const v of files) if (!rows.some((r) => r.id === v.branch)) rows.push({ id: v.branch, event: v.state });
    const made = rows.map((r) => ({ ...r, b: store.getBranch(r.id) })).filter(({ b }) => b && b.project === project && !notYet(b));
    const before = new Set(made.map(({ b }) => b.parent).filter(Boolean));
    const out = [];
    const add = (x) => { if (!told.shownOnce(lane, x.ref, x.state)) out.push(x); };
    for (const { id, event, b } of made) if (!b.held && !before.has(id)) add({ ref: id, kind: 'version', scene: b.scene, state: states.get(id) ?? 0, event });
    for (const d of q.decisions.all(project, lane, since)) if (store.getDecision(d.id)?.status === 'open') add({ ref: d.id, kind: 'question', scene: d.scene, state: 0, event: d.event });
    for (const p of q.posts.all(project, lane, since)) if (store.getPost(p.id)?.status === 'open') add({ ref: p.id, kind: 'question', scene: null, state: 0, event: p.event });
    const from = q.at.get(since)?.time ?? '';
    for (const h of q.held.all(project, lane)) {
      if ((h.held_time ?? '') <= from) continue;
      const b = store.getBranch(h.branch);
      // Another question on the same version is another thing.
      if (b && b.state !== 'superseded') add({ ref: b.id, kind: 'question', scene: b.scene, state: Date.parse(h.held_time) || 0, event: 0 });
    }
    return wanted(project, out).sort((a, b) => a.event - b.event).slice(-MOST_LINKED);
  }

  // "Three versions of Opening are ready to compare", "Two versions of Opening and one of Market are ready
  // to look at, and one question needs your answer". A part made for them is "the new part", and
  // one with no name to say is left out of it.
  function sentence(project, things) {
    const parts = new Map();
    const versions = things.filter((x) => x.kind === 'version');
    for (const x of versions) parts.set(x.scene, (parts.get(x.scene) ?? 0) + 1);
    const nameOf = (scene) => { const name = partName(project, scene); return name && isNew(project, scene, versions.map((x) => x.ref)) ? `the new part ${name}` : name; };
    const asks = things.filter((x) => x.kind === 'question').length;
    const folder = things.find((x) => x.kind === 'setup');
    const total = things.filter((x) => x.kind === 'version').length;
    const said = [];
    if (parts.size) {
      const names = [...parts.keys()].map(nameOf);
      const of = [...parts].map(([scene, n], i) => `${count(n)}${i ? '' : ` version${n === 1 ? '' : 's'}`} of ${names[i] ?? (i ? 'another part' : 'a part')}`);
      const only = names.length === 1 && (total === 1 ? 'a new version' : `${count(total)} versions`);
      const one = only && `${only}${names[0] ? ` of ${names[0]}` : ''}`;
      said.push(`${one || listed(of.length > 4 ? [...of.slice(0, 3), `${count(of.length - 3)} more parts`] : of)} ${total === 1 ? 'is ready to look at' : parts.size === 1 ? 'are ready to compare' : 'are ready to look at'}`);
    }
    if (asks) said.push(`${count(asks)} question${asks === 1 ? ' needs' : 's need'} your answer`);
    if (folder) said.push(`${said.length ? 'versions' : 'versions were saved'} in the folder ${quoted(folder.name, MOST_TITLE)}${said.length ? ' need' : ', which needs'} your yes to show in cut0`);
    return first(said.join(', and '));
  }
  // In the order the words name them: what there is to look at, then what is asked.
  const inOrder = (things) => [...things.filter((x) => x.kind === 'version'), ...things.filter((x) => x.kind !== 'version')];
  function give(project, things) {
    const cut = cutWith(project, things);
    const rest = cut ? things.filter((x) => !cut.has(x)) : things;
    if (cut && !rest.length) return { line: cutLine(origin, project, cut.name), url: filmAt(origin, project) };
    // Another version of a part stands beside the one in the cut, on the page of the film; a question has a page of its own.
    const url = cut && rest.every((x) => x.kind === 'version') ? filmAt(origin, project) : linkTo(origin, inOrder(things).map((x) => x.ref));
    const said = sentence(project, rest);
    return { line: `${cut ? `${plain(cut.name)} is ready to watch, and ${said[0].toLowerCase()}${said.slice(1)}` : said}: ${url}`, url };
  }
  // The newest cut they were sent where it plays one of these versions: { name, has(thing) }, or null.
  function cutWith(project, things) {
    if (!things.some((x) => x.kind === 'version')) return null;
    const cut = newestCut(project);
    const plays = new Set(cut?.parts.flatMap((p) => p.made) ?? []);
    const has = (x) => x.kind === 'version' && plays.has(x.ref);
    return things.some(has) ? { name: cut.name, has } : null;
  }
  // Of a turn's things those that still stand: not what its maker replaced since, or made another from.
  function standing(project, things) {
    const of = new Map(things.filter((x) => x.kind === 'version').map((x) => [x.ref, store.getBranch(x.ref)]));
    const before = new Set([...of.values()].map((b) => b?.parent).filter(Boolean));
    return wanted(project, things.filter((x) => !of.has(x.ref) || (!before.has(x.ref) && !notYet(of.get(x.ref))))).slice(-MOST_LINKED);
  }

  // What the person did, said as the answer to what this chat handed them: "You sent three versions of
  // Opening at 12:40: they picked the second." before the news of it. item: one of news.mjs, with the ids it
  // is about. Null for what it never handed over, and for what they did before it had.
  function answered(project, lane, item) {
    const time = q.at.get(item.event)?.time ?? '';
    for (const ref of item.about ?? []) {
      const sent = told.sentWith(lane, ref, time);
      if (!sent) continue;
      const kind = sent.things.find((x) => x.ref === ref)?.kind;
      const did = kind === 'version' ? DID[item.group] ?? ((it) => `they wrote about ${it}`) : DID.answer;
      const of = (id) => store.getBranch(id)?.scene ?? null;
      if (kind !== 'version') return `You sent them a question at ${clock(sent.time)}: ${did('it')}.`;
      const same = sent.things.filter((x) => x.kind === 'version' && of(x.ref) === of(ref)).map((x) => x.ref);
      const part = partName(project, of(ref));
      const ofPart = part ? ` of ${part}` : '';
      return same.length > 1 ? `You sent them ${count(same.length)} versions${ofPart} at ${clock(sent.time)}: ${did(`the ${ORDINALS[same.indexOf(ref)]}`)}.` : `You sent them a version${ofPart} at ${clock(sent.time)}: ${did('it')}.`;
    }
    return null;
  }

  return { fresh, give, standing, answered, inOrder, cutWith };
}
