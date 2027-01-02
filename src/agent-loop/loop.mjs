// What an agent hears without asking: what the owner decided since it last heard (news.mjs), what is
// wrong with a version the moment it is saved (faults.mjs), and a short brief when it starts (brief.mjs).
// The program an agent runs in asks for them by itself, on a command cut0 gives it (client.mjs); any
// other program runs the same three commands.
//
// Three rules hold for every answer. It is read with the agent's own key, through the door, so it holds
// nothing the key may not read. It is text that is empty when there is nothing to say: an empty answer
// costs the agent nothing. And it is heard only once the command that fetched it has printed it and said
// so (heard): an answer nobody saw is given again.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Refusal, unknownFields } from '../refusal.mjs';
import { scopeOf, writeScopeOf } from '../scene-work.mjs';
import { createTold, agentOf } from './told.mjs';
import { createNews } from './news.mjs';
import { createAside } from './left-out.mjs';
import { createFaults, TO_KNOW } from './faults.mjs';
import { createBrief } from './brief.mjs';
import { createStands } from './stands.mjs';
import { createWakes } from './wakes.mjs';
import { createHandOver } from './hand-over.mjs';
import { cutSays, firstSays } from './cut-told.mjs';
import { fitting, listed, plural, safeWords } from './words.mjs';
import { moreLine } from './ask.mjs';
import { hearsByItself, toldBeside } from './connection.mjs';
import { idsOf } from '../links.mjs';
import { problemsAt } from '../problems.mjs';
import { cutUsed } from '../work-folders/edit-names.mjs';
import { SIGN_IN_LINE } from './lines.mjs';
import { readSentLedger } from '../sent-films.mjs';

// The most characters of a turn's news, of a version's faults as a step ends, and of them when asked.
const MOST_NEWS = 1800;
const DAY_MS = 24 * 3600000;
// How long a session counts as at work in a folder, and how long a version nobody named waits there.
const BESIDE_MS = 30 * 60000;
const UNNAMED_MS = 60000;
// How long what a chat with no hooks made counts as one turn of its.
const TURN_MS = 30 * 60000;
const MOST_FAULTS = 1200;
// The most of the whole answer at a save, with the names over those faults and what else stands in it.
const MOST_SAVE = 1700;
const MOST_ASKED = 4000;
// Several presses of the owner's in a row are told as one thing between two steps.
const SETTLE_MS = 15000;
const MOST_FILES = 8;
const MOST_VERSIONS = 5;
const MOST_HELD = 500;
// How long what one step was handed is not handed to another that ends beside it, unless it was printed
// and is told: tools that run at the same time end together.
const HANDED_MS = 5000;
const BRIEF = 'brief';
const SEEN = 'seen';
// After so many messages to a session, of which its chat passed on nothing, it is told so.
const MANY_TYPED = 5;
// How a version's file says where the sound of a shot starts and ends: told to a chat once, beside what
// cut0 says of a version it saved whose file says neither; a table has rows of their own for it. SOUND: the name it is kept by as told.
const SOUND = 'sound';
const SOUND_WORDS = "When a shot's sound starts before its picture or runs on after it, write sound_in and sound_out.";
const QUIET = Object.freeze({ text: '' });
const SAME = { twice: 'moments shown twice', word: 'cuts inside a word', line: 'lines that are cut short', near: 'one clip again within a few shots', level: 'sound that changes at a cut', words: 'the same words in two clips', ends: 'pieces that run into another shot of their clip', 'ends yet': 'clips still read for where their shots end', 'put on': 'what was put on its footage before', 'asks out': 'a clip in which somebody asks that it stays out', missing: 'shots with no clip', 'missing yet': 'clips still to be found', why: 'reasons not given', preview: 'no preview', movie: 'what the checks on its movie found' };
const ID = /^[A-Za-z0-9_.:-]{1,100}$/;

// The tools a chat's own program calls by itself: counted apart from what the agent asks, and in no
// activity log when they had nothing to say.
export const LOOP_TOOLS = Object.freeze(['turn_news', 'version_faults', 'session_brief']);
// Such a call as the activity log keeps it: no path of a file, and no id of a session.
export const loopArgsForLog = (a) => (a && typeof a === 'object' ? {
  ...(a.helper ? { helper: true } : {}), ...(Array.isArray(a.files) ? { files: a.files.length } : {}),
  ...(typeof a.version === 'string' ? { version: a.version.slice(0, 40) } : {}), ...(typeof a.cut === 'string' ? { cut: true } : {}), ...(typeof a.at === 'string' ? { at: a.at.slice(0, 10) } : {}), ...(a.wait === true ? { wait: true } : {}),
} : {});

// filmOf(ctx): the film a lane is on, as lane_resume finds it, or null. need: the door's scope check.
// follows: the followed folders, as an agent may know them (work-folders/follower.mjs story).
export function createAgentLoop({ store, graph, need, filmOf, origin = '', follows = null, newestCut, cutsWith, keyDir = null, carries = () => false, little = () => null, log = () => {}, timing: { stepMs = SETTLE_MS, handedMs = HANDED_MS, ...waits } = {}, now = () => Date.now() }) {
  const { plain, clean } = safeWords(carries);
  // Its tables come within a write of the store's own, so the store knows them for its own and a stop
  // right after keeps the state the next start is fast by.
  const told = store.atomic(() => createTold({ db: store.db, now }));
  const news = createNews({ store, graph, carries, log });
  const aside = createAside(log);
  const faults = createFaults({ store, graph, follows, news, carries, aside });
  let offers = null;
  const stands = createStands({ store, graph, carries, aside, cutsWith });
  const brief = createBrief({ store, graph, follows, news, carries, aside, stands, little });
  // Those of these versions that they turned down, and what is older (stands.mjs): a chat is told of none of them by itself.
  const downAmong = (project, ids) => aside(project, 'What they turned down', () => stands.turnedDownAmong(project, ids)) ?? new Map();
  const hands = createHandOver({ store, graph, follows, told, origin, newestCut, carries, downAmong });
  const wakes = createWakes({ store, log, now, ...waits });
  // A file read for an agent is cut0's own reading, in nobody's name.
  const outside = AsyncLocalStorage.snapshot();
  const newest = store.db.prepare("SELECT time FROM events WHERE actor_type = 'owner' ORDER BY id DESC LIMIT 1");
  const keyMade = store.db.prepare('SELECT max(event) AS event FROM tokens WHERE lane = ?');

  // ---------- who asks, and how far it has heard ----------

  function who(ctx, a) {
    need(ctx, 'read');
    for (const k of ['session', 'helper']) if (a[k] !== undefined && a[k] !== null && !(typeof a[k] === 'string' && ID.test(a[k]))) throw new Refusal({ field: k, fix: `${k} is the id the program you run in gives it: up to 100 letters, digits and dashes.` });
    const { lane } = ctx;
    const project = filmOf(ctx);
    if (!project || !store.getProject(project)) return null;
    const scope = scopeOf(store, lane);
    const work = scope ? null : store.activeWorkOf?.(lane);
    const w = {
      lane, project, agent: agentOf(a), session: a.session ?? null, helper: a.helper ?? null,
      scope: scope?.project === project ? scope : null, scene: scope?.scene ?? (work?.project === project ? work.scene ?? null : null),
    };
    const had = told.place(lane, w.agent);
    const head = store.head().id;
    // A new session goes on from where the chat's last one was; a helper from where it was started.
    const from = had ? had.upto : w.helper ? head : told.chatPlace(lane) ?? Math.max(store.lastCheckpoint(lane)?.cursor ?? 0, keyMade.get(lane)?.event ?? 0);
    return { ...w, head, upto: from, saves: had?.saves ?? head, began: had?.began ?? head, briefed: !!had?.briefed, known: !!had };
  }
  const move = (w, { upto = w.upto, saves = w.saves, briefed = false }) => told.put(w.lane, w.agent, { upto, saves, began: w.began, briefed });

  // ---------- heard once it was printed ----------

  const held = new Map();
  // gave: what is in it, by the names below, for the steps that end beside this one.
  function answer(w, text, heard, gave = []) {
    const id = randomUUID();
    held.set(id, { lane: w.lane, agent: w.agent, at: now(), gave, heard });
    if (held.size > MOST_HELD) held.delete(held.keys().next().value);
    return { text: clean(text), heard: id };
  }
  const itemName = (x) => `e${x.event}`;
  const stateName = (branch, state) => `${branch}@${state}`;
  // What an agent was handed a moment ago and has not said it printed.
  function handed(w) {
    const out = new Set();
    for (const h of held.values()) if (h.lane === w.lane && h.agent === w.agent && now() - h.at < handedMs) for (const x of h.gave) out.add(x);
    return out;
  }
  function settle(lane, id) {
    const h = held.get(id);
    if (h?.lane !== lane) return QUIET;
    held.delete(id);
    store.atomic(h.heard);
    return QUIET;
  }

  // ---------- the three answers ----------

  const NONE = new Set();
  // What the person did with something this chat handed them is said as the answer to it, and first: a line
  // of its own over the news, whose line begins with its id as every other does.
  function look(w) {
    const { items, read } = news.since({
      project: w.project, lane: w.lane, after: w.upto, upto: w.head, scope: w.scope, scene: w.scene, short: !!w.helper, heard: (event) => told.knows(w.lane, w.agent, event),
    });
    if (w.helper) return { items, read };
    const said = items.map((x) => ({ x, to: x.about.length ? hands.answered(w.project, w.lane, x) : null }));
    return { read, items: [...said.filter((s) => s.to).map(({ x, to }) => ({ ...x, text: `${to}\n- ${x.text}` })), ...said.filter((s) => !s.to).map((s) => s.x)] };
  }
  // Where an agent goes on from: what was read, but nothing that is still to be told.
  const placeAfter = (read, untold) => untold.reduce((n, x) => Math.min(n, x.from - 1), read);

  // gave: what another step of the same moment was handed. It is left to that one, and not yet told.
  function newsOf(w, { items: all, read }, how, gave = NONE) {
    const items = all.filter((x) => !gave.has(itemName(x)));
    if (!items.length) return { text: '', upto: placeAfter(read, all), gave: [], said: () => {} };
    const { lines, left } = fitting(items.map((x) => `- ${x.text}`), MOST_NEWS);
    const more = read < w.head;
    const rest = left || more ? [`${more ? 'More' : `${left} more`} ${left === 1 && !more ? 'is' : 'are'} in board_inbox and at cut0://precedents/${w.project}.`] : [];
    const head = `From cut0, on the film ${w.project}. Decided since ${w.helper ? 'this helper started' : 'this chat last heard'}:`;
    const given = items.slice(0, lines.length);
    return {
      text: [head, ...lines, ...rest].join('\n'), upto: placeAfter(read, all.filter((x) => !given.includes(x))), gave: given.map(itemName),
      said: () => told.said(w.lane, w.agent, given.flatMap(({ ref, event, also }) => [{ ref, event }, ...also]), how),
    };
  }
  function decided(w, how, { settled = false, gave } = {}) {
    if (!news.any(w.project, w.upto)) return null;
    if (settled && now() - Date.parse(newest.get()?.time ?? 0) < stepMs) return null;
    return newsOf(w, look(w), how, gave);
  }

  function briefOf(w) {
    const { items: fresh, read } = w.helper || !news.any(w.project, w.upto) ? { items: [], read: w.head } : look(w);
    const b = brief.of({ project: w.project, lane: w.lane, scene: w.scene, scope: w.scope, helper: !!w.helper, fresh });
    return { text: b.text, heard: () => { move(w, { upto: placeAfter(read, b.left), briefed: true }); told.said(w.lane, w.agent, b.told, 'start'); } };
  }
  const briefFor = (w) => { const b = briefOf(w); return answer(w, b.text, b.heard); };

  // The versions whose reason a session was asked for as its turn ended: once in a turn, and again at the end of the next.
  const askedAtEnd = new Map();
  function keepAsked(w, name) {
    const k = keyOf(w);
    const had = askedAtEnd.get(k) ?? new Set();
    askedAtEnd.delete(k);
    askedAtEnd.set(k, had.add(name));
    if (askedAtEnd.size > MOST_HELD) askedAtEnd.delete(askedAtEnd.keys().next().value);
  }
  // The versions looked at, as lines, and what has then been heard. end: the turn is ending.
  const before = new Map(); // an agent and a version: what it was last told of it
  // gave: what another step of the same moment was handed. taken: what stands in front of it in the answer.
  function checked(w, branches, { end = false, asked = false, gave = NONE, taken = '' } = {}) {
    const blocks = [];
    const heard = [];
    const given = [];
    const counts = [];
    const looks = branches.map((id) => [id, faults.of(w.project, id, { end: end || asked, all: asked, lane: w.lane })]).filter(([id, r]) => r && !gave.has(stateName(id, r.state)));
    // One limit for the whole answer, however many versions it is about: what each says at the least (its
    // name, its first line and how many more there are) is left for those still to come.
    let room = MOST_FAULTS;
    const named = (r) => r.head.length + 70;
    const whole = (n) => MOST_SAVE - [taken, ...blocks].reduce((sum, t) => sum + t.length + 1, 0) - looks.slice(n).reduce((sum, [, r]) => sum + (r.faults.length ? named(r) + r.faults[0].text.length : 0), 0);
    for (const [n, [id, r]] of looks.entries()) {
      given.push(stateName(id, r.state));
      const had = told.toldOf(w.lane, w.agent, id, r.state);
      // Filter out notices the agent acknowledged ("backup, ignore"), and fold structural notices already
      // told for this branch across saves so each notice is said once per version.
      const unignored = r.faults.filter((f) => !told.ignored(w.project, f.key) && !told.ignored(w.project, `${id}:${f.key}`));
      // Said once for a state of a version. A reason that is still missing as the turn ends is asked for once more.
      const again = (f) => end && f.key === 'why' && !askedAtEnd.get(keyOf(w))?.has(stateName(id, r.state));
      const list = asked ? unignored : unignored.filter((f) => (!had.mine || !had.mine.has(f.key) || again(f)) && (!['preview', 'missing', 'word'].includes(f.key) || !told.saidOnBranch(w.lane, id, f.key)));
      const key = `${w.lane}\0${w.agent}\0${id}`;
      const last = before.get(key);
      const wrong = r.faults.some((f) => !TO_KNOW.has(f.key));
      // It was told of something here before: that it is right now is worth a line, once.
      const right = !asked && ((last?.wrong && !wrong) || (last?.some && !r.faults.length));
      const put = `cut0 checked ${r.head}: what it found before is put right.`;
      // Who and what stands out in it is said once for a state, and not again while it stays as it was: after
      // what is wrong with every one of them, in the room that leaves, else at the next look.
      const counted = asked || !had.mine?.has(SEEN) ? faults.seen(w.project, id) : null;
      const says = counted && (asked || !last?.has(counted)) ? `Counted in ${r.head}: ${counted}` : null;
      let later = false;
      // A reason that was asked for past the limit was not asked for: the form has to be read to be used.
      let unasked = null;
      const count = () => {
        if (!says) return;
        if (!asked && says.length > Math.min(room, whole(looks.length))) { later = true; return; }
        room -= asked ? 0 : says.length;
        blocks.push(says);
      };
      counts.push(count);
      heard.push(() => {
        if (!asked || list.length || says) told.looked(w.lane, w.agent, id, r.state, [...list.filter((f) => f !== unasked).map((f) => f.key), ...(later || (asked && !says) ? [] : [SEEN])]);
        if (end && list.some((f) => f.key === 'why' && f !== unasked)) keepAsked(w, stateName(id, r.state));
        before.delete(key);
        before.set(key, Object.assign(new Set([...r.faults.filter((f) => f !== unasked).map((f) => f.text), ...(counted && !later ? [counted] : [])]), { wrong, some: r.faults.length > 0 }));
        if (before.size > MOST_HELD) before.delete(before.keys().next().value);
      });
      if (!list.length) {
        if (asked) blocks.push(`cut0 finds nothing wrong with ${r.head}${r.rules ? `, against ${plural(r.rules, 'rule')} of the owner's` : ''}.${r.in_part.length ? ` ${r.in_part.join('; ')}.` : ''}${r.unmeasured ? ` ${plural(r.unmeasured, 'rule')} of the owner's could not be measured on it.` : ''}`);
        else if (right) blocks.push(put);
        continue;
      }
      const same = asked || had.mine ? [] : list.filter((f) => last?.has(f.text));
      const fresh = list.filter((f) => !same.includes(f));
      const { lines, left } = fitting(fresh.map((f) => `- ${f.text}`), asked ? MOST_ASKED : Math.min(room, whole(n + 1) - named(r)));
      unasked = fresh.slice(lines.length).find((f) => f.key === 'why') ?? null;
      room = Math.max(0, room - lines.join('\n').length);
      blocks.push([
        right ? `${put}${fresh.length ? ' What it finds now:' : ''}` : `cut0 checked ${r.head}${fresh.length ? ':' : '.'}`, ...lines, ...(left ? [moreLine(left, id)] : []),
        ...(same.length ? [`${fresh.length ? '- ' : ''}Still as it was: ${listed(same.map((f) => SAME[f.key] ?? f.key))}.`] : []),
      ].join('\n'));
    }
    // In the room the limit leaves after what is wrong, else at the next save.
    const silent = end || asked || gave.has(SOUND) || told.everSaid(w.lane, SOUND) || whole(looks.length) < SOUND_WORDS.length + 120 ? null
      : branches.find((id) => given.some((x) => x.startsWith(`${id}@`)) && follows?.soundUnsaid?.(w.project, id) && follows.said?.(w.project, id)?.format === 'json');
    if (silent) {
      const { head, state } = faults.of(w.project, silent);
      const at = blocks.findIndex((b) => b.startsWith(`cut0 checked ${head}`) && b.includes('\n'));
      blocks.splice(at < 0 ? blocks.length : at, at < 0 ? 0 : 1, `${at < 0 ? `cut0 checked ${head}:` : blocks[at]}\n- ${SOUND_WORDS}`);
      given.push(SOUND);
      heard.push(() => told.looked(w.lane, w.agent, silent, state, [SOUND]));
    }
    for (const count of counts) count();
    return { text: blocks.join('\n'), gave: given, heard: () => { for (const f of heard) f(); } };
  }

  // What counts as made by this agent: since its session began, or since the chat was connected.
  const sinceOf = (w) => (w.session ? w.began : Math.min(w.began, keyMade.get(w.lane)?.event ?? 0));
  // The versions saved since then, by it or by a helper of its, or by nobody cut0 can name.
  const saved = (w, cwd) => mine(w, follows?.changedSince?.(w.project, sinceOf(w), cwd) ?? []).filter((v) => {
    const t = told.toldOf(w.lane, w.agent, v.branch, v.state);
    return !(w.helper ? t.anyone && !t.mine : t.anyone && !t.chat);
  });
  // Of these versions those they did not turn down: what is wrong with the others, and with what is older, is told to who asks alone.
  const standing = (w, branches) => { const down = downAmong(w.project, branches); return down.size ? branches.filter((id) => !down.has(id)) : branches; };
  // Those it has to answer for as its turn ends: the newest of each part.
  function newestOf(list) {
    const parts = new Map();
    for (const v of list) parts.set(store.getBranch(v.branch)?.scene ?? v.branch, v);
    return [...parts.values()].slice(-MOST_VERSIONS).map((v) => v.branch);
  }

  // What the chat has to give the person as its turn ends, in one line with one address (hand-over.mjs):
  // { text, heard }. said: the ids of the addresses that stand in its answer already, which it gave by itself.
  const LEAD = { alone: 'New for the person to look at. Say only this line to them now', after: 'Then end your answer to the person with this line, and say before it what you left as it is' };
  // film: the address of the film stands in it, which gives them the newest cut.
  function handOver(w, { files = [], said = [], film = false, after = false } = {}) {
    if (w.helper || /^run-/.test(w.lane)) return null;
    const things = [...hands.fresh({ project: w.project, lane: w.lane, since: sinceOf(w), files }), ...elsewhere(w)];
    const cut = film ? hands.cutWith(w.project, things) : null;
    const has = (x) => said.includes(x.ref) || !!cut?.has(x);
    const given = things.filter(has);
    const rest = things.filter((x) => !has(x));
    if (given.length) store.atomic(() => told.show(w.lane, randomUUID(), hands.inOrder(given)));
    if (!rest.length) return null;
    return {
      text: `${LEAD[after ? 'after' : 'alone']}, in their language, the address as it stands:\n${hands.give(w.project, rest).line}`,
      heard: () => told.show(w.lane, randomUUID(), hands.inOrder(rest)),
    };
  }
  // The versions a chat's steps named in a folder cut0 does not follow: by their names alone, since nothing
  // there is read before the person says so. Asked about once for a folder (setup/offers.mjs).
  const foldersApart = new Map(); // a session: the folders, each with the names seen
  const VERSION_NAME = /-v\d+[a-z]?\.(?:json|tsv|csv)$/i;
  function saveApart(w, files, looked, cwd) {
    if (!offers || !cwd) return;
    files.forEach((f, i) => {
      const at = path.relative(cwd, f);
      if (looked[i] || !VERSION_NAME.test(f) || at.startsWith('..') || path.isAbsolute(at)) return;
      const of = foldersApart.get(keyOf(w)) ?? new Map();
      const dir = path.dirname(f);
      of.set(dir, (of.get(dir) ?? new Set()).add(path.basename(f)));
      foldersApart.delete(keyOf(w));
      foldersApart.set(keyOf(w), of);
      if (foldersApart.size > MOST_HELD) foldersApart.delete(foldersApart.keys().next().value);
    });
  }
  function elsewhere(w) {
    const of = foldersApart.get(keyOf(w));
    if (!of || w.scope?.scene || w.scope?.thread) return [];
    foldersApart.delete(keyOf(w));
    for (const [folder, names] of of) {
      const o = outside(() => offers.unfollowed({ project: w.project, folder, versions: names.size }));
      if (o) return [{ ref: o.id, kind: 'setup', scene: null, state: 0, event: 0, name: path.basename(folder) }];
    }
    return [];
  }
  // The same for a chat whose program runs no hooks: in the answer that took what it made, all of its turn
  // so far in one line, so that it has one address to give. Its turn is over once it asks what it left
  // behind or what was decided since, or has made nothing for a while.
  const turns = new Map(); // a chat: { hand, at, things }
  const SIGN_IN = `Add this: ${SIGN_IN_LINE} Never do that for them: it signs in as the person.`;
  const SAY = 'End your turn with this line to the person, in their language, the address as it stands. It stands for every such line of this turn.';
  function offer(lane, project) {
    if (/^run-/.test(lane) || hears(lane)) return null;
    const fresh = hands.fresh({ project, lane, since: keyMade.get(lane)?.event ?? 0 });
    if (!fresh.length) return null;
    const open = turns.get(lane);
    const turn = open?.project === project && now() - open.at < TURN_MS ? open : { hand: randomUUID(), project, things: [] };
    turns.delete(lane);
    turns.set(lane, turn);
    if (turns.size > MOST_HELD) turns.delete(turns.keys().next().value);
    turn.at = now();
    turn.things = hands.standing(project, [...turn.things.filter((x) => !fresh.some((y) => y.ref === x.ref)), ...fresh]);
    store.atomic(() => told.show(lane, turn.hand, hands.inOrder(turn.things)));
    return { for_person: { ...hands.give(project, turn.things), say: SAY, ...(offers?.signedIn() === false ? { sign_in: SIGN_IN } : {}) } };
  }
  // That versions stand in a part made for them: said to an agent once for each such part.
  const toldApart = new Map(); // an agent: those parts
  function apart(w, branches, asked = false) {
    const key = `${keyOf(w)}\0${w.agent}`;
    const had = toldApart.get(key) ?? new Set();
    const r = faults.apart(w.project, branches.filter((b) => asked || !had.has(store.getBranch(b)?.scene)));
    return {
      text: r?.text ?? '',
      heard() {
        if (!r) return;
        toldApart.delete(key);
        toldApart.set(key, new Set([...had, ...r.parts].slice(-MOST_HELD)));
        if (toldApart.size > MOST_HELD) toldApart.delete(toldApart.keys().next().value);
      },
    };
  }
  // Two chats may work in one folder, and cut0 cannot see which of them a script's file came from. The
  // one whose step names the file is its writer. A version nobody named is told to a chat that is alone
  // there at once, and to one that is not only when no other has named it for a minute.
  const writers = new Map(); // a version: the session whose step named its file
  const seen = new Map(); // a session: where it works, and when it was last heard from
  const keyOf = (w) => `${w.lane}\0${w.session ?? ''}`;
  function works(w, cwd, branches) {
    if (!w.session) return;
    seen.delete(keyOf(w));
    seen.set(keyOf(w), { project: w.project, cwd: cwd ?? null, time: now() });
    if (seen.size > MOST_HELD) seen.delete(seen.keys().next().value);
    for (const b of branches) { writers.delete(b); writers.set(b, keyOf(w)); }
    while (writers.size > MOST_HELD) writers.delete(writers.keys().next().value);
  }
  // How many messages came into a session since its chat last passed anything of theirs on: counted, and never read. The chat is told
  // once, and again only after it did.
  const typed = new Map(); // a session: { lane, n, told }
  function oneMore(w) {
    if (!w.session || w.helper) return;
    const k = keyOf(w);
    const at = typed.get(k) ?? { lane: w.lane, n: 0, told: false };
    at.n++;
    typed.delete(k);
    typed.set(k, at);
    if (typed.size > MOST_HELD) typed.delete(typed.keys().next().value);
  }
  function unpassed(w) {
    const at = typed.get(keyOf(w));
    if (!at || w.helper || at.told || at.n < MANY_TYPED) return null;
    return {
      text: `${at.n} messages came in and nothing was passed on. If they said what they want, like or do not want, pass it on with relay, letter for letter: the next chat knows only that.`,
      heard() { at.told = true; },
    };
  }
  const passedOn = (lane) => { for (const [k, x] of typed) if (x.lane === lane) typed.delete(k); };
  const beside = (w, cwd) => [...seen].some(([k, x]) => k !== keyOf(w) && x.project === w.project && now() - x.time < BESIDE_MS && (!cwd || !x.cwd || x.cwd === cwd));
  // Without those another session saved.
  const mine = (w, list) => (w.session ? list.filter((v) => (writers.get(v.branch) ?? keyOf(w)) === keyOf(w)
    && (!/^claude-code:/.test(v.by ?? '') || v.by.startsWith(`claude-code:${w.session.slice(0, 8)}`))) : list);

  // ---------- the tools ----------

  // The chats whose program was seen to run cut0's lines: until it was, what such a chat has to know comes
  // with the answers of the tools it calls (beside, mcp-stdio.mjs and setup/call.mjs), and after that no more.
  const hooked = new Set();
  const hears = (lane) => hearsByItself(keyDir, lane, () => hooked.has(lane));
  const besides = new Map(); // a chat: the session whose answers they come with
  const ran = (ctx, a) => { if (a.session && a.beside !== true) hooked.add(ctx.lane); };

  const tools = {
    // What was decided since this agent last heard. heard: the id of an answer that was printed. wait:
    // hold the line until the owner decides something, for a chat that has finished its turn. typed: a message was sent to it,
    // which its program says, as some ask at every step they take.
    turn_news(ctx, a = {}) {
      const bad = unknownFields(a, ['session', 'helper', 'heard', 'wait', 'typed'], { what: 'turn_news' });
      if (bad.length) throw new Refusal(bad);
      if (a.typed !== undefined && typeof a.typed !== 'boolean') throw new Refusal({ field: 'typed', fix: 'typed is true where a message was sent to the chat, or left out.' });
      need(ctx, 'read');
      if (a.heard !== undefined) return settle(ctx.lane, a.heard);
      ran(ctx, a);
      turns.delete(ctx.lane);
      if (a.wait === true) return waitFor(ctx, a);
      const w = who(ctx, a);
      if (!w) return QUIET;
      wakes.began(w.lane, w.session);
      askedAtEnd.delete(keyOf(w));
      if (a.typed) oneMore(w);
      if (w.session && !w.briefed) return briefFor(w);
      const n = decided(w, w.session ? 'turn' : 'asked');
      if (n?.text) return answer(w, n.text, () => { move(w, { upto: n.upto }); n.said(); }, n.gave);
      if (n) move(w, { upto: n.upto });
      const left = a.typed ? unpassed(w) : null;
      return left ? answer(w, left.text, left.heard) : QUIET;
    },

    // What is wrong with a version. With files (and at left out), each as it stands now; at "step",
    // after a tool that may have written one: what changed since this agent last heard, and what the
    // owner decided meanwhile; at "end", what it leaves behind, and what it has for the person to look at;
    // at "helper", what a helper of its that has ended left behind. said: the ids of an address of cut0's
    // that stands in its answer already. beside: it goes with the answer of another tool, for a chat that does
    // not hear by itself: for one that does there is nothing.
    version_faults(ctx, a = {}) {
      const bad = unknownFields(a, ['session', 'helper', 'files', 'version', 'cut', 'cwd', 'at', 'said', 'beside'], { what: 'version_faults' });
      if (bad.length) throw new Refusal(bad);
      if (a.beside !== undefined && typeof a.beside !== 'boolean') throw new Refusal({ field: 'beside', fix: 'beside is true or left out.' });
      ran(ctx, a);
      if (a.beside === true) {
        if (hears(ctx.lane)) return QUIET;
        besides.delete(ctx.lane);
        besides.set(ctx.lane, agentOf(a));
        if (besides.size > MOST_HELD) besides.delete(besides.keys().next().value);
      }
      const text = (s) => typeof s === 'string' && s.length > 0 && s.length <= 4096;
      if (a.files !== undefined && !(Array.isArray(a.files) && a.files.length <= MOST_FILES && a.files.every(text))) throw new Refusal({ field: 'files', fix: `files is a list of up to ${MOST_FILES} file paths.` });
      if (a.cwd !== undefined && !text(a.cwd)) throw new Refusal({ field: 'cwd', fix: 'cwd is the folder the agent works in.' });
      if (a.version !== undefined && !/^b\d+$/.test(a.version)) throw new Refusal({ field: 'version', fix: 'version is the id of a version, such as b12.' });
      if (a.cut !== undefined && !(text(a.cut) && a.cut.length <= 200 && a.at === undefined)) throw new Refusal({ field: 'cut', fix: 'cut is the name of a whole cut that was sent, and goes without at.' });
      if (a.at !== undefined && !['step', 'helper', 'end'].includes(a.at)) throw new Refusal({ field: 'at', fix: 'at is "step", "helper" or "end", or left out.' });
      if (a.said !== undefined && !(typeof a.said === 'string' && a.said.length <= 200)) throw new Refusal({ field: 'said', fix: 'said is the ids of the cut0 address in your answer to the person, such as b3-b4, and film for the address of the film.' });
      const w = who(ctx, a);
      if (!w) return a.at ? QUIET : { text: 'cut0 does not know which film this is about: no film is given to this key yet.' };
      if (a.session) wakes.began(w.lane, w.session);
      if (a.cut) return Promise.resolve(graph.read(problemsAt(encodeURIComponent(w.project), encodeURIComponent(a.cut)), null, true)).then((r) => ({ text: clean(cutSays(w.project, r)) }));
      const looked = (a.files ?? []).map((f) => outside(() => follows?.look?.(w.project, f) ?? null));
      if (a.at) saveApart(w, a.files ?? [], looked, a.cwd);
      const wrong = looked.filter((x) => x?.problem).map((x) => `cut0 cannot use the version in that file: ${plain(x.problem)}.`);
      if (looked.some((x) => x && !x.problem && !x.version && !x.unread)) wrong.push(faults.unplaced(w.project));
      // An edit list cut0 is not sure of is said once: at its save, else as the turn ends.
      const unread = looked.map((x) => x?.unread).filter((x) => x && !(a.at && x.theirs) && !told.ignored(w.project, x.id) && !told.ignored(w.project, x.name) && (!a.at || !told.toldOf(w.lane, w.agent, x.id, 1).anyone));
      if (unread.length) wrong.push(faults.unread(w.project, unread));
      const named = [...new Set(looked.map((x) => x?.version).filter(Boolean))];
      // A file that names no part of the film is said once: at its save, else as the turn ends.
      const toldOfThem = (list) => { for (const x of list) told.looked(w.lane, w.agent, x.id, x.state, []); };
      const partless = [...looked.map((x) => x?.waits).filter(Boolean), ...unread.map((x) => ({ id: x.id, state: 1 }))];
      const join = (...texts) => texts.filter(Boolean).join('\n');

      if (!a.at) {
        if (a.version) named.push(a.version);
        const c = checked(w, named, { asked: true });
        wrong.push(...[...downAmong(w.project, named)].map(([id, x]) => stands.downLine(id, x)));
        wrong.push(apart(w, named, true).text);
        // Of a film made outside cut0 what its songs do, and what is found in the whole of it, stands at its cut.
        const cuts = [...new Set(named.map((id) => cutUsed(follows?.fileOf?.(w.project, id)?.file ?? '')).filter(Boolean))].map((name) => ({ name, at: problemsAt(encodeURIComponent(w.project), encodeURIComponent(name)) }));
        const none = !c.text && !wrong.some(Boolean);
        if (none) return answer(w, a.version ? `The film ${w.project} has no version ${a.version} that this key may read.` : 'cut0 has no version from that file: it holds none, or it is in no folder cut0 follows for this film. The owner turns a folder on in cut0.', c.heard);
        const whole = cuts.map(({ at }) => `The whole of it, with each place where one song gives way to another: ${at}`);
        const said = (first) => answer(w, join(...first, ...wrong, c.text, ...whole), c.heard);
        // What is to be put right first there is said here too, and before the small things: a link alone is passed over.
        const first = async ({ name, at }) => {
          try { return clean(firstSays(await graph.read(at, null, true))); } catch (e) {
            if (!(e instanceof Refusal)) throw e;
            return clean(`What is to be put right first in ${plain(name)} could not be read: ${e.problems?.[0]?.fix ?? e.message}`);
          }
        };
        return cuts.length ? Promise.all(cuts.map(first)).then(said) : said([]);
      }
      // A chat cut0 was joined to while it ran, and a helper nobody briefed: what it starts with, now.
      const gave = handed(w);
      const briefed = w.briefed || gave.has(BRIEF);
      if (w.session && !briefed) {
        const b = briefOf(w);
        const own = apart(w, named);
        const c = checked(w, standing(w, named), { gave, taken: own.text });
        return answer(w, join(b.text, ...wrong, own.text, c.text), () => { b.heard(); toldOfThem(partless); c.heard(); own.heard(); }, [BRIEF, ...c.gave]);
      }
      if (a.at !== 'step') {
        works(w, a.cwd, named);
        outside(() => follows?.lookAgain?.());
        if (a.at === 'end') turns.delete(w.lane);
        const made = saved(w, a.cwd); const stand = standing(w, made.map((v) => v.branch));
        const files = made.filter((v) => stand.includes(v.branch));
        const own = apart(w, files.map((v) => v.branch));
        const lost = (follows?.waitingSince?.(w.project, w.began, a.cwd) ?? []).filter((x) => !told.toldOf(w.lane, w.agent, x.id, x.state).anyone);
        const lists = w.helper ? [] : (follows?.unreadLists?.(w.project, a.cwd) ?? []).filter((x) => !told.ignored(w.project, x.id) && !told.ignored(w.project, x.name) && !told.toldOf(w.lane, w.agent, x.id, 1).anyone);
        // Once for each chat: one that comes back hears of it, and no film is told of again each time it is made anew.
        const unsent = a.at === 'end' ? (aside(w.project, 'What was never sent', () => follows?.unsentFilms?.(w.project, a.cwd, readSentLedger(store, w.project).films.map((x) => x.name))) ?? []).map((x) => ({ ...x, id: `unsent:${x.name}`, state: 1 })).filter((x) => !told.toldOf(w.lane, w.agent, x.id, 1).chat) : [];
        const waits = join(lost.length ? faults.unplaced(w.project, lost.length) : '', lists.length ? faults.unread(w.project, lists) : '', faults.unsent(unsent));
        const c = checked(w, newestOf(files), { end: true, taken: join(own.text, waits) });
        // Its own turn is over, not only a helper's: what it made is the person's to look at.
        const given = a.at === 'end' ? handOver(w, { files, said: idsOf(a.said), film: /(?:^|-)film$/.test(a.said ?? ''), after: !!(c.text || waits) }) : null;
        const text = join(own.text, c.text, waits, given?.text);
        // Nobody is signed in: the one thing to do is added on the chat's side (ask.mjs), where cut0 is known.
        const out = text ? answer(w, text, () => { own.heard(); c.heard(); toldOfThem([...lost, ...lists.map((x) => ({ id: x.id, state: 1 })), ...unsent]); given?.heard(); }) : QUIET;
        return given && offers?.signedIn() === false ? { ...out, sign_in: true } : out;
      }
      works(w, a.cwd, named);
      const since = mine(w, follows?.changedSince?.(w.project, w.saves, a.cwd) ?? []);
      const alone = !beside(w, a.cwd);
      const waits = since.find((v) => gave.has(stateName(v.branch, v.state)) || (!alone && !writers.has(v.branch) && now() - Date.parse(v.time) < UNNAMED_MS));
      const changed = waits ? since.filter((v) => v.state < waits.state) : since;
      const others = changed.filter((v) => !named.includes(v.branch) && !told.toldOf(w.lane, w.agent, v.branch, v.state).chat).map((v) => v.branch);
      // The files this step wrote come first, then the newest of what else was saved.
      const own = named.slice(-MOST_VERSIONS);
      const looks = standing(w, [...own, ...others.slice(Math.max(0, others.length - MOST_VERSIONS + own.length))]);
      const saves = changed.reduce((n, v) => Math.max(n, v.state), w.saves);
      const placed = apart(w, [...named, ...others]);
      const c = checked(w, looks, { gave, taken: placed.text });
      // The brief says it all: the step that was handed it tells it.
      // With the answer of a tool it is told at once: such a chat may ask nothing more in this turn.
      const n = gave.has(BRIEF) ? null : decided(w, 'step', { settled: a.beside !== true, gave });
      const out = join(...wrong, placed.text, c.text, n?.text);
      const heard = () => { if (n || saves > w.saves) move(w, { upto: n ? n.upto : w.upto, saves }); n?.said(); toldOfThem(partless); c.heard(); placed.heard(); };
      if (out) return answer(w, out, heard, [...c.gave, ...(n?.gave ?? [])]);
      if (n || saves > w.saves) store.atomic(heard);
      return QUIET;
    },

    // What an agent starts with. again: what a session that goes on hears: only what is new to it.
    session_brief(ctx, a = {}) {
      const bad = unknownFields(a, ['session', 'helper', 'again'], { what: 'session_brief' });
      if (bad.length) throw new Refusal(bad);
      ran(ctx, a);
      const w = who(ctx, a);
      if (!w) return { text: a.session ? '' : 'cut0 does not know which film this is about: no film is given to this key yet.' };
      if (a.session) wakes.began(w.lane, w.session);
      if (a.again === true && w.briefed) return tools.turn_news(ctx, { session: a.session, ...(a.helper ? { helper: a.helper } : {}) });
      return briefFor(w);
    },
  };

  async function waitFor(ctx, a) {
    if (!a.session) throw new Refusal({ field: 'session', fix: 'say which session waits.' });
    const { lane } = ctx;
    const alive = () => ctx.key === undefined || store.keyHolds(ctx.key);
    const r = await wakes.wait(lane, a.session, {
      alive,
      look() {
        const w = who(ctx, { session: a.session });
        return { w, after: w ? told.newestOf(lane, w.agent) : 0, ...(w && news.any(w.project, w.upto) ? look(w) : { items: [] }) };
      },
      spent: () => told.wakesSince(lane, wakes.day()),
      take: (most) => told.wake(lane, wakes.day(), most),
    });
    if (!r.news) return { text: '', ...r };
    if (!alive()) return { text: '', off: true };
    const { w } = r.news;
    const n = newsOf(w, r.news, 'woken');
    return answer(w, n.text, () => { move(w, { upto: n.upto }); n.said(); }, n.gave);
  }

  // ---------- for the owner: who heard what ----------

  const decisions = store.db.prepare(`SELECT id, time, kind, ref, payload FROM events WHERE actor_type = 'owner' AND project = ?
    AND kind IN ('precedent', 'check', 'agent_ask', 'verdict', 'version_hold', 'answer', 'comment') ORDER BY id DESC LIMIT ?`);
  // The owner's newest decisions on a film, and for each the chats that were told it in words, when and
  // how, and those that have not heard it yet.
  function view(project, { limit = 50 } = {}) {
    store.needProject(project);
    const lanes = [...new Set(store.tokens().filter((t) => !t.revoked && !(t.expires && Date.parse(t.expires) <= now()) && t.lane !== 'lead' && !/^run-/.test(t.lane)).map((t) => t.lane))]
      .filter((l) => writeScopeOf(store, l)?.project === project)
      .map((lane) => {
        const s = wakes.switchOf(lane);
        const upto = told.chatPlace(lane);
        // Its hooks are on, or its program asked as they do within a day. Otherwise it hears only what it
        // asks for, as a chat does whose hooks were taken out.
        const own = hears(lane);
        // Only Claude Code has a hook that can wait for a decision and start a turn with it.
        const hooks = own && toldBeside(keyDir, lane) === null;
        const asks = own || now() - Date.parse(told.lastPlace(lane) ?? 0) < DAY_MS;
        return { lane, upto, hooks, by_itself: asks, last_told: told.lastSaid(lane), wakes: s.on, most_a_day: s.most, woken_today: told.wakesSince(lane, wakes.day()), waiting: wakes.waits(lane) };
      });
    const list = decisions.all(project, Math.min(Math.max(1, limit), 200)).map((e) => {
      const heard = [];
      for (const h of told.heardBy(e.id)) {
        const was = heard.find((x) => x.lane === h.lane);
        if (was) { if (h.helper) was.helpers++; else was.how ??= h.how; } else heard.push({ lane: h.lane, time: h.time, how: h.helper ? null : h.how, helpers: h.helper ? 1 : 0 });
      }
      const p = JSON.parse(e.payload);
      const to = e.kind === 'agent_ask' ? p.lane ?? null : null;
      return {
        event: e.id, id: e.ref, kind: e.kind, time: e.time, heard,
        not_yet: lanes.filter((l) => (!to || l.lane === to) && !heard.some((h) => h.lane === l.lane) && (l.upto ?? 0) < e.id)
          .map((l) => ({ lane: l.lane, hears: !l.by_itself ? 'when it asks cut0' : l.wakes && l.waiting && l.woken_today < l.most_a_day ? 'cut0 wakes it' : 'at its next turn' })),
      };
    });
    return { project, chats: lanes.map(({ upto, ...l }) => l), decisions: list };
  }

  const eventOf = store.db.prepare("SELECT max(id) AS id FROM events WHERE project = ? AND kind = 'precedent' AND ref = ?");
  return {
    // Which of these things the owner said a chat has been told, by their ids.
    heard: (project, ids) => ids.filter((id) => { const e = eventOf.get(project, id)?.id; return !!e && told.heardBy(e).length > 0; }),
    tools, view, offer, moved: wakes.moved,
    // A chat passed on something they said (door.mjs, relay).
    passedOn,
    // What they answered already to a question a chat puts to them now.
    saidBefore: (project, question) => stands.saidBefore(project, question),
    // What comes next for the chat that passes on a no to a cut, where it is not the first in a row, or null.
    afterNoes: (project) => aside(project, 'What comes after their noes', () => stands.noesSaid(project, graph.reader())),
    // What a yes may be to where nobody said to what: the newest cut, versions and films in the renders folder, the newest first.
    newestPieces: (project) => aside(project, 'Its newest pieces', () => stands.newestPieces(project, follows?.unsentFilms?.(project, null, readSentLedger(store, project).films.map((x) => x.name)) ?? [])) ?? [],
    // Where a film stands, for a chat that asks: the page a chat starts with, or all of one kind of it (stands.mjs).
    soFar(project, topic, query, lane) {
      if (topic !== null || query.size) return stands.topic(project, topic, query);
      store.needProject(project);
      return { text: clean(brief.of({ project, lane: lane ?? 'a reader' }).text) };
    },
    // Where a folder is asked about (setup/offers.mjs), made after the loop.
    asks(o) { offers = o; }, stop: wakes.stop,
    // What an agent read for itself, through board_inbox or lane_resume, is heard as well.
    read(lane, items) {
      const fresh = items.filter((x) => x.author === 'owner' && !x.withheld && Number.isInteger(x.event) && !told.heardBy(x.event).some((h) => h.lane === lane));
      const list = fresh.map((x) => ({ ref: String(x.precedent ?? x.ask ?? x.branch ?? x.post ?? x.claim ?? x.type), event: x.event }));
      for (const agent of new Set(['', besides.get(lane) ?? ''])) told.said(lane, agent, list, 'asked');
    },
  };
}
