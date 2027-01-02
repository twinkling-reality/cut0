// What the owner decided since a place in the log, as facts for an agent of one film: picks, noes, rules
// made, changed and taken back, shots kept and let go, parts locked and unlocked, verdicts, answers,
// comments, holds answered, and what they ask, a shot asked back with them.
//
// Read as the agent's own reads are (the reader of door-graph.mjs): a record of a class its key may not
// have is not told, nor that there is one; a clip held back from agents is never named. What an agent
// reported the owner said is told apart from what the owner did on the board, and is named as that
// agent's report. Titles and names an agent or a file gave are in quotes, after who gave them.
//
// Only the owner's events are read, by the index the log has of them, so a million events of an analysis
// between two turns cost nothing.
import { FILM } from '../scenes.mjs';
import { LEVELS, placementOf, reaches } from '../levels.mjs';
import { MEASURES, KEPT, LOCKED, checkWordsClass } from '../learning.mjs';
import { eventClass } from '../private-source.mjs';
import { notJustNow } from '../sqlite-safe.mjs';
import { placeOfNote } from '../film-notes.mjs';
import { parseMoment } from '../note-origin.mjs';
import { isChoice, versionChosen } from '../choices.mjs';
import { pullsOf } from '../pulls.mjs';
import { faultAt } from './left-out.mjs';
import { askedAt, askedAtWords } from '../stories.mjs';
import { storyNews } from './story-news.mjs';
import { MOST_TITLE, clock, listed, plural, round2, safeWords } from './words.mjs';

// The most decisions one look gathers, and the most reports: the next look goes on from there.
const MOST_READ = 400;
const MOST_REPORTS = 50;
// The most kept shots told each by itself: more are one line, and the parts it names.
const MOST_KEEPS = 5;
const MOST_IN = 4;
// A rule's words and the check that measures it are written side by side in one press.
const BESIDE = 8;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const NO_LONGER = 'it no longer holds for this film';
const PUT_BACK = /^Put back shot \d+ of b\d+, which b\d+ (?:lost|cut short)\.$/;
// What makes the cut they chose a version for.
const TO_NEXT = ' `cut0 kit next .` in the film\'s folder makes that cut: this part as they chose it, every other one to the letter as it is.';
// What makes a part another way, said once a look, with the first comment that was left at a place of a cut or a version.
const TO_TRY = ' Where they want a part another way, `cut0 kit try . --part <its name> --asked "<their words>"` in the film\'s folder makes it beside the one there is.';
// What goes first when not everything fits.
const ORDER = ['ask', 'work', 'rule', 'no', 'pick', 'keep', 'verdict', 'answer', 'other', 'reported'];

export const reachOf = (level) => (level === 'person' ? ', for every film of theirs' : level === 'identity' ? ', for every film of this brand' : level === 'outlet' ? ', for every film of this outlet' : '');

// The version a pick or a no names, or null.
export const versionPicked = (x) => [x?.id, x?.label].find((v) => /^b\d+$/.test(v ?? '')) ?? null;

export function createNews({ store, graph, carries, log = () => {} }) {
  const { plain, quoted } = safeWords(carries);
  const db = store.db;
  const q = {
    // What is told of this film, and the rulings of other films that may reach it.
    owner: db.prepare(`SELECT id, time, kind, project, ref, class, payload FROM events WHERE actor_type = 'owner' AND id > ? AND id <= ?
      AND (kind IN ('precedent', 'check', 'lift') OR (project = ? AND kind IN ('override', 'verdict', 'version_state', 'version_hold', 'agent_ask', 'answer', 'comment', 'owner_words', 'scene_work', 'project_premise', 'story_plan', 'story_way', 'scene', 'reference')))
      ORDER BY id`),
    any: db.prepare("SELECT id FROM events WHERE actor_type = 'owner' AND id > ? LIMIT 1"),
    reported: db.prepare("SELECT id, event, time, project, class FROM precedents WHERE author = 'relayed' AND project = ? AND event > ? AND event <= ? ORDER BY event LIMIT ?"),
    reportedAny: db.prepare("SELECT 1 FROM precedents WHERE author = 'relayed' AND project = ? AND event > ? LIMIT 1"),
    passed: db.prepare("SELECT a.event, a.time, a.data, p.id AS post, p.title FROM answers a JOIN posts p ON p.id = a.post WHERE p.lane = ? AND p.project = ? AND a.author = 'relayed' AND a.event > ? AND a.event <= ? ORDER BY a.event LIMIT ?"),
    check: db.prepare('SELECT * FROM checks WHERE id = ?'),
    claim: db.prepare('SELECT author, class FROM claims WHERE id = ?'),
    note: db.prepare('SELECT * FROM owner_words WHERE id = ?'),
    post: db.prepare('SELECT id, lane, title, kind, data FROM posts WHERE id = ?'),
    record: db.prepare('SELECT * FROM level_records WHERE id = ?'),
    dropped: db.prepare("SELECT id FROM events WHERE actor_type = 'owner' AND kind = 'check' AND id < ? AND json_extract(payload, '$.retire') = ? ORDER BY id DESC LIMIT 1"),
    lifts: db.prepare('SELECT event, from_level FROM lifts WHERE precedent = ? AND event > ? ORDER BY event'),
  };

  // The names used in the lines, for one look by one reader.
  function names(project, reader) {
    const version = (id) => {
      const b = typeof id === 'string' ? store.getBranch(id) : null;
      if (!b) return String(id);
      const title = reader.seen(b.project, b.class) ? quoted(b.label, MOST_TITLE) : '';
      return `version ${b.id}${title ? `, titled ${b.author === 'owner' ? '' : 'by an agent '}${title}` : ''}`;
    };
    const part = (id) => {
      if (!id || id === FILM) return 'the whole film';
      const s = store.sceneRow(project, id);
      const name = s && reader.seen(project, s.class) ? quoted(s.name, MOST_TITLE) : '';
      return `part ${id}${name ? `, named ${name}` : ''}`;
    };
    const clip = (c) => (reader.shown({ asset: c.asset, in_s: c.in_s ?? null, out_s: c.out_s ?? null }) ? `${round2(c.in_s)} to ${round2(c.out_s)} s of ${c.asset}` : null);
    // Where they liked a kept shot, when that was while a version of a part played; '' else.
    const liked = ({ liked_in: l, ...c }) => (!l || !clip(c) ? '' : l.version ? `, liked in ${version(l.version)}, of ${part(store.getBranch(l.version)?.scene)}` : `, liked in ${plain(l.cut)}, in ${quoted(l.part, MOST_TITLE)}`);
    // Where a comment was written: a time of a cut and the shot there, or of a version; '' else.
    const placed = (origin) => {
      const p = placeOfNote(store, project, origin, { shown: reader.shown });
      if (!p) return '';
      if (p.version) return ` at ${p.at} of ${version(p.version)}`;
      return ` at ${p.at} of ${plain(p.cut)}${p.shot ? `, on shot ${p.shot} of ${quoted(p.part, MOST_TITLE)}${p.clip ? `, which plays ${clip(p.clip)}` : ''}` : ''}`;
    };
    // The moment of a clip that a no or a note is of, where it is of one.
    const moment = (origin) => { const m = parseMoment(origin); return m && (clip({ ...m, asset: m.clip }) ?? 'a moment of a clip they hold back from agents'); };
    // The way to tell the film, and the happening in it, they said it at; '' else.
    const told = (ask) => askedAtWords(askedAt(store, project, Number(String(ask.id).slice(1)), reader), (t) => quoted(t, MOST_TITLE));
    return { version, part, clip, liked, placed, moment, told };
  }

  // The owner's words, as they are quoted, or ''.
  const saying = (text) => { const t = quoted(text); return t ? ` In their words: ${t}` : ''; };

  // One ruling in a few words, without who or when: what was picked, refused or set.
  function ruling(p, say) {
    // A version, an option of a question an agent asked, or what the owner named themself.
    const own = (x) => (versionPicked(x) ? say.version(versionPicked(x)) : x?.id ? `option ${plain(x.id)}${x.label ? `, titled by an agent ${quoted(x.label, MOST_TITLE)}` : ''}` : quoted(x?.label, MOST_TITLE) || 'one item');
    const on = p.decision ? ` on ${p.decision}` : '';
    const where = p.scene && p.scene !== FILM ? `, for ${say.part(p.scene)}` : '';
    const wide = reachOf(p.level);
    switch (p.kind) {
      case 'pick': if (p.as_is) return ['keep', `said not to touch ${own(p.pick)}, which stays whole as it is`]; return ['pick', p.pick ? `picked ${own(p.pick)}${on}${where}` : 'made a pick that holds for this film'];
      case 'rejection': return ['no', p.scope === 'item' ? `said no to ${say.moment(p.origin) ?? (p.rejected.length ? listed(p.rejected.slice(0, 3).map(own)) : 'one item')}${on}${where}` : p.scope === 'kind' ? `said no to a kind of thing, ${quoted(p.kind_of, MOST_TITLE)}${where}${wide}` : `said no, as a standing rule${where}${wide}`];
      case 'rule': return ['rule', `set a rule${where}${wide}`];
      case 'correction': return ['rule', `corrected something${on}${where}${wide}`];
      case 'delegation': return ['pick', `left a choice to the agents${on}${where}`];
      case 'reversal': return ['rule', `took back ${listed(p.supersedes) || 'an earlier ruling'}`];
      case 'question': return ['ask', `asked a question${on}${where}`];
      case 'ask': return ['ask', `asked for something${on}${where}`];
      default: if (parseMoment(p.origin)?.unsure) return ['no', `is not sure about ${say.moment(p.origin)}`]; return isChoice(p) ? ['pick', versionChosen(p) ? `chose ${say.version(versionChosen(p))} for the next cut` : 'chose which version of a part goes in the next cut'] : ['other', `left a note${say.moment(p.origin) ? ` on ${say.moment(p.origin)}` : ''}${on}${where}${say.placed(p.origin)}`];
    }
  }
  const wordsOf = (p) => (p.words ? (p.words.kind === 'verbatim' ? saying(p.words.text) : ` An agent put it so: ${quoted(p.words.text)}`) : '');

  // One act, or one report, that cannot be told never keeps the rest from a chat: it is left out, the place
  // moves on past it, and the log says which it was, once, by its number, its kind and where it went wrong.
  // The words of the fault are not there, as they may repeat his. A database that cannot be read just now is
  // no fault of the act: that goes up, and all of it is asked for again.
  const leftOut = new Set();
  function apart(event, kind, lane, tell) {
    try { tell(); } catch (e) {
      if (notJustNow(e)) throw e;
      if (leftOut.has(event)) return;
      leftOut.add(event);
      log(`${lane} was not told of event ${event} (${kind}): it could not be read (${faultAt(e)}). The rest is told.`);
    }
  }

  // Everything decided in (after, upto] that concerns the lane on this film: { items, read }, each item
  // { ref, event, from, also, group, text }, the ones that matter most first. from: the first event it is
  // about; also: others told with it; about: the versions, questions and posts it names, what it is most
  // about first. read: how far was looked, upto unless there was more than one look
  // holds. heard: whether this agent was told of an event after its place, which is then left out. short:
  // for a helper, only what holds for whatever it makes (rules, noes, shots to keep, locked parts). An item
  // with many: true stands for many kept shots, all named in also.
  function since({ project, lane, after, upto, scope = null, scene = null, short = false, heard = () => false }) {
    const reader = graph.reader();
    const say = names(project, reader);
    const items = [];
    const counts = { confirmed: 0, rejected: 0, parts: 0, claimsAt: null, partsAt: null, claimsFrom: null, partsFrom: null };
    const knew = (event) => event <= after || heard(event);
    // Whether a part is one this lane works on, or one around it.
    const near = scope?.scenes ? new Set([...scope.scenes, ...(scope.scene ? store.scenesAround?.(project, scope.scene) ?? [] : [])]) : null;
    const mine = (id) => !near || !id || id === FILM || near.has(id);
    let fresh = 0;
    const add = (group, ref, event, text, { from = event, about = [] } = {}) => { const known = heard(event); if (!known) fresh++; items.push({ group, ref, event, from, also: [], about: about.filter((x) => typeof x === 'string'), known, text }); };
    // What of theirs from before it goes against (pulls.mjs), or ''. The rules are read once, and only where there is a note.
    let rules = null;
    const pulled = (t) => pullsOf(store).against(project, t.id, { reader, rulings: rules ??= graph.rulingsFor(project, null).list, plain, quoted, log }).map((x) => ` ${x.line}`).join('');
    const placed = (id) => (id ? `in ${say.part(id)}` : 'anywhere in the film');
    const shots = { kept: [], gone: [] }; // the kept shots to tell, and those let go
    let toTry = TO_TRY;
    const rulesTold = new Map(); // a rule's words: the event that wrote them
    let openAsks = null;
    let plan = null; // the line that tells of the plan
    let ways = null; // what they did to the ways to tell the film

    let read = upto;
    let last = after;
    const tell = (e) => {
      const p = parse(e.payload) ?? {};
      const cls = eventClass(db, e.id, e.class);
      const at = `${clock(e.time)}: the owner`;
      const here = e.project === project;
      switch (e.kind) {
        case 'precedent': {
          const of = store.getPrecedent(e.ref);
          if (!of || !reader.ruleSeen(of.project, of.class) || !['standing', 'open'].includes(of.status)) break;
          if (!here && !((of.level ?? 'work') !== 'work' && reaches(db, project, { ...of, project: of.project }))) break;
          const t = graph.asHeard(of);
          // One that takes back only what was never told says nothing.
          if (t.kind === 'reversal' && t.supersedes.every((id) => !knew(Number(id.slice(1))))) break;
          // The taking back of a drop is told as what holds again, by the ruling's own number and words.
          if (p.gives_back?.length) {
            for (const r of p.gives_back.map((id) => store.getPrecedent(id))) {
              if (r?.status !== 'standing' || !graph.ruleSeen(r) || !mine(graph.asHeard(r).scene)) continue;
              add('rule', r.id, e.id, `${r.id}, ${at} brought back an earlier ruling: it holds again${reachOf(r.level)}.${wordsOf(r)}`);
              if (r.words) rulesTold.set(plain(r.words.text).toLowerCase(), e.id);
            }
            break;
          }
          const [group, what] = ruling(t, say);
          if (!mine(t.scene) || (short && !['rule', 'no'].includes(group))) break;
          const onCut = group === 'other' && t.kind === 'note' && !!t.words && say.placed(t.origin) !== '';
          add(group, t.id, e.id, `${t.id}, ${at} ${what}.${wordsOf(t)}${here ? pulled(t) : ''}${isChoice(t) ? TO_NEXT : onCut ? toTry : ''}`, { about: [versionPicked(t.pick), ...(t.rejected ?? []).map(versionPicked), t.decision] });
          if (onCut) toTry = '';
          if (t.words) rulesTold.set(plain(t.words.text).toLowerCase(), e.id);
          break;
        }
        case 'check': {
          const c = q.check.get(p.retire ?? p.take_back ?? e.ref);
          const far = (x) => reaches(db, project, { level: x.level, project: x.project, identity: x.identity, outlet: x.outlet });
          if (!c) break;
          if (!here && !far(c)) {
            // A rule known by its measure alone that reached this film until now: with words, the ruling says it.
            const was = p.supersedes ? q.check.get(p.supersedes) : null;
            if (!was || !far(was) || !knew(was.event) || items.some((x) => x.ref === c.precedent)) break;
            const from = was.precedent ? store.getPrecedent(was.precedent) : null;
            if (!from || reader.ruleSeen(from.project, from.class)) add('rule', was.id, e.id, `${was.id}, ${at} narrowed a rule: ${NO_LONGER}: ${plain(MEASURES[was.measure]?.says(parse(was.data)?.condition ?? {}) ?? was.measure)}.`);
            break;
          }
          const d = { ...(parse(c.data) ?? {}), ...((parse(c.data) ?? {}).condition ?? {}) };
          const kept = c.measure === KEPT;
          const locked = c.measure === LOCKED;
          const gone = p.retire !== undefined;
          // Dropped and brought back before this chat heard of either: nothing changed for it.
          if (gone ? !knew(c.event) || c.status === 'standing' : c.status !== 'standing') break;
          if (p.take_back && !knew(q.dropped.get(e.id, c.id)?.id ?? Infinity)) break;
          const text = d.text && reader.ruleSeen(c.project, checkWordsClass(db, c)) ? saying(d.text) : '';
          if (kept || locked) {
            if (!here || !mine(d.scene)) break;
            const span = kept ? say.clip({ asset: d.asset, in_s: d.in_s, out_s: d.out_s }) ?? 'a shot of a clip they hold back from agents' : null;
            // A shot kept never fills the look: however many there are, what comes after them is read.
            if (kept) {
              const known = heard(e.id);
              const one = { group: 'keep', ref: c.id, event: e.id, from: e.id, also: [], about: [], known, text: gone ? `${c.id}, ${at} let go of a kept shot: ${span}.` : `${c.id}, ${at} keeps a ${d.least_s ? 'moment' : 'shot'}: ${span}, ${d.least_s ? `at least ${round2(d.least_s)} s of it` : 'whole'}, ${placed(d.scene)}${say.liked(d)}.${text}` };
              items.push(one);
              if (!known) (gone ? shots.gone : shots.kept).push({ one, time: e.time, scene: d.scene ?? null });
            } else add('keep', c.id, e.id, gone ? `${c.id}, ${at} unlocked ${say.part(d.scene)}.` : `${c.id}, ${at} locked ${say.part(d.scene)}, as it stands in ${say.version(d.version)}.${text}`, { about: gone ? [] : [d.version] });
            break;
          }
          const says = plain(MEASURES[c.measure]?.says(d.condition ?? {}) ?? c.measure);
          const from = c.precedent ? store.getPrecedent(c.precedent) : null;
          if ((from && !reader.ruleSeen(from.project, from.class)) || (!here && !store.hearsClip(d.asset))) break;
          const beside = items.find((x) => !x.known && x.group === 'rule' && Math.abs(e.id - x.event) <= BESIDE && (gone ? / took back /.test(x.text) : true)
            && (gone || (from && x.ref === from.id) || (d.text && rulesTold.get(plain(d.text).toLowerCase()) === x.event)));
          // A rule in words and what measures it are one decision: told once. Measured after the rule was told,
          // it is told by itself.
          if (beside) { beside.also.push({ ref: c.id, event: e.id }); if (!gone && !beside.text.toLowerCase().includes(`"${says.toLowerCase()}"`)) beside.text += ` cut0 measures it as: ${says}.`; break; }
          add('rule', c.id, e.id, gone ? `${c.id}, ${at} dropped a rule: ${says}.` : p.take_back ? `${c.id}, ${at} brought back a rule: it holds again${reachOf(c.level)}: ${says}.${text}` : `${c.id}, ${at} set a rule cut0 measures${reachOf(c.level)}: ${says}.${text}`);
          break;
        }
        case 'lift': {
          const t = p.declined ? null : store.getPrecedent(p.precedent);
          if (!t || !reader.ruleSeen(t.project, t.class) || t.status !== 'standing' || !knew(Number(t.id.slice(1)))) break;
          // Moved more than once since the chat last heard: told once, from where it knew it to where it is now.
          const moves = q.lifts.all(t.id, after).filter((x) => !heard(x.event));
          if (moves.length && moves.at(-1).event !== e.id) break;
          const [before, now] = [moves[0]?.from_level ?? p.from, t.level ?? 'work'];
          const held = reaches(db, project, { level: before, project: t.project, ...placementOf(db, t.project) });
          const holds = reaches(db, project, t);
          if (!(held || holds) || now === before) break;
          const did = !holds ? `narrowed an earlier ruling: ${NO_LONGER}`
            : held && LEVELS.indexOf(now) < LEVELS.indexOf(before) ? `narrowed an earlier ruling: it holds ${reachOf(now).slice(2) || 'for this film alone'} now`
              : `made an earlier ruling reach further${reachOf(now)}`;
          add('rule', t.id, e.id, `${t.id}, ${at} ${did}.${wordsOf(t)}`);
          break;
        }
        case 'override': {
          const r = here ? q.record.get(p.retire ?? e.ref) : null;
          const rule = r?.target;
          if (!rule) break;
          if (p.retire === undefined) {
            if (r.status === 'standing') add('rule', rule, e.id, `${rule}, ${at} set this rule aside in this film.${reader.seen(project, cls) ? saying(p.reason) : ''}`);
            break;
          }
          // Set aside no longer: the rule itself, as long as it still stands.
          if (!knew(r.event)) break;
          const t = rule.startsWith('t') ? store.getPrecedent(rule) : null;
          const c = t ? null : q.check.get(rule);
          if ((t ?? c)?.status !== 'standing') break;
          const words = t ? (reader.ruleSeen(t.project, t.class) ? wordsOf(t) : '') : reader.ruleSeen(c.project, checkWordsClass(db, c)) ? saying(parse(c.data)?.text) : '';
          add('rule', rule, e.id, `${rule}, ${at} no longer sets this rule aside in this film: it holds here again.${words}`);
          break;
        }
        // Something of this film they keep for all their films (loved.mjs), or do no longer.
        case 'reference': {
          const r = here && !short ? q.record.get(p.retire ?? e.ref) : null;
          const d = parse(r?.data);
          if (!d?.loved || (p.retire === undefined ? r.status !== 'standing' : !knew(r.event))) break;
          const what = say.clip({ asset: d.asset, in_s: d.range.in, out_s: d.range.out }) ?? 'a shot of a clip they hold back from agents';
          add('keep', r.id, e.id, p.retire !== undefined ? `${r.id}, ${at} no longer keeps this for all their films: ${what}.`
            : `${r.id}, ${at} keeps this for all their films: ${what}.${!d.loved.guide ? ' How it was made is not written down: if you made it, propose a guide with made, and they can add it.' : !d.loved.principle ? ' What makes it work is not in its guide: where their words show it, propose the guide again with made.principle, and they can add it.' : ''}`);
          break;
        }
        case 'verdict':
          if (!here || short) break;
          if (/^b\d+$/.test(e.ref ?? '')) {
            const b = store.getBranch(e.ref);
            if (b && reader.seen(b.project, cls) && mine(b.scene)) add('verdict', b.id, e.id, `${b.id}, ${at} marked ${say.version(b.id)}, as ${quoted(p.verdict, 40)}.${saying(p.note)}`, { about: [b.id] });
          } else {
            const c = q.claim.get(e.ref);
            if (c?.author === lane && reader.seen(project, cls)) { counts[p.verdict === 'rejected' || p.verdict === 'reject' ? 'rejected' : 'confirmed']++; counts.claimsAt = e; counts.claimsFrom ??= e.id; }
          }
          break;
        case 'version_state': {
          const b = p.verdict === undefined || short || !here ? null : store.getBranch(e.ref);
          if (!b || !reader.seen(b.project, cls) || !mine(b.scene)) break;
          add('verdict', b.id, e.id, p.verdict === null ? `${b.id}, ${at} took back their verdict on ${say.version(b.id)}.` : `${b.id}, ${at} marked ${say.version(b.id)}, as ${quoted(p.verdict.status ?? p.verdict, 40)}.${saying(p.verdict.text)}`, { about: p.verdict === null ? [] : [b.id] });
          break;
        }
        case 'version_hold': {
          const b = short || !here ? null : store.getBranch(e.ref);
          if (!b || !reader.seen(b.project, cls) || !mine(b.scene)) break;
          const did = { answer: 'answered what held', lift: 'lets go ahead', decline: 'turned down the held' }[p.action] ?? 'changed the hold of';
          add('answer', b.id, e.id, `${b.id}, ${at} ${did} ${say.version(b.id)}${p.option ? `, with option ${plain(p.option)}` : ''}.${saying(p.text)}`, { about: [b.id] });
          break;
        }
        case 'agent_ask': {
          if (!here || short) break;
          if (p.take_back) {
            if (knew(Number(String(p.take_back).slice(1))) && (!p.lane || p.lane === lane)) add('ask', p.take_back, e.id, `${p.take_back}, ${at} took this ask back.`);
            break;
          }
          openAsks ??= new Map(graph.openAsks(project, { lane, scene }).map((a) => [a.id, a]));
          const a = openAsks.get(e.ref);
          if (a) add('ask', a.id, e.id, asking(a, say, `${a.id}, ${at}`), { about: [a.branch] });
          break;
        }
        case 'answer':
        case 'comment': {
          if (!here || short) break;
          const post = q.post.get(e.ref);
          if (post?.lane !== lane) break;
          const opt = p.option !== undefined ? ` with option ${plain(p.option)}` : p.yes !== undefined ? ` with ${p.yes ? 'yes' : 'no'}` : p.state ? ` with step ${Number(p.step) + 1} ${plain(p.state)}` : '';
          add('answer', post.id, e.id, `${post.id}, ${at} ${e.kind === 'answer' ? `answered your post${opt}` : 'wrote on your post'} (your title: ${quoted(post.title, MOST_TITLE)}).${saying(p.text)}`, { about: [post.id] });
          break;
        }
        case 'owner_words': {
          const n = here && !short ? q.note.get(e.ref) : null;
          if (!n || !reader.seen(project, n.class) || (n.asset && !reader.shown({ asset: n.asset, in_s: n.in_s, out_s: n.out_s }))) break;
          add('other', n.id, e.id, `${n.id}, ${at} wrote a note${n.asset ? ` on ${n.in_s === null ? n.asset : say.clip(n)}` : ''}.${saying(n.text)}`);
          break;
        }
        case 'scene_work':
          if (here && e.ref === lane) add('work', e.ref, e.id, `${clock(e.time)}: the owner gave you ${p.scene ? say.part(p.scene) : p.thread ? `the thread ${p.thread}` : 'the whole film'} to work on.`);
          break;
        case 'project_premise':
          if (here && !short && reader.seen(project, cls) && p.premise) add('other', project, e.id, `${clock(e.time)}: the owner set what the film is about.${saying(p.premise)}`);
          break;
        case 'story_plan':
          if (!here || short || !reader.seen(project, cls)) break;
          // Written a line at a time on the Film page: told once, as it stands now.
          if (plan) { items.splice(items.indexOf(plan), 1); if (!plan.known) fresh--; }
          plan = null;
          if (!p.premise && !p.parts?.length && !p.songs?.length) break;
          add('other', project, e.id, `${clock(e.time)}: the owner confirmed the story and songs plan: cut0://story-plan/${project}.${p.premise ? saying(p.premise) : ''}`);
          plan = items.at(-1);
          break;
        case 'story_way':
          // Each thing they did to a way of telling the film (stories.mjs), as one line. What they take back again was never heard.
          if (here && !short) for (const x of ways ??= storyNews(store, project, { reader, quoted, after, upto, knew })) if (x.event === e.id) add('ask', x.ref, e.id, `${x.ref}, ${at} ${x.text}`);
          break;
        case 'scene':
          if (here && !short) { counts.parts++; counts.partsAt = e; counts.partsFrom ??= e.id; }
          break;
        default:
      }
    };
    for (const e of q.owner.iterate(after, upto, project)) {
      if (fresh >= MOST_READ) { read = last; break; }
      last = e.id;
      apart(e.id, e.kind, lane, () => tell(e));
    }
    if (counts.claimsAt) {
      const { confirmed, rejected, claimsAt: e } = counts;
      add('verdict', e.ref, e.id, `${clock(e.time)}: the owner looked at ${plural(confirmed + rejected, 'claim')} of yours${rejected ? ` and turned down ${rejected}` : ''}.`, { from: counts.claimsFrom });
    }
    if (counts.partsAt) add('other', project, counts.partsAt.id, `${clock(counts.partsAt.time)}: the owner changed the parts of the film${counts.parts > 1 ? ` ${counts.parts} times` : ''}: cut0://story/${project} has them as they are.`, { from: counts.partsFrom });

    // Many kept shots are one line: their number and where they stand. All of them are told with it.
    for (const [list, did] of [[shots.kept, 'keeps'], [shots.gone, 'let go of']]) {
      if (list.length <= MOST_KEEPS) continue;
      const { one: newest, time } = list.at(-1);
      const of = new Map();
      for (const x of list) of.set(x.scene, (of.get(x.scene) ?? 0) + 1);
      const parts = [...of].sort((a, b) => b[1] - a[1]);
      const more = parts.slice(MOST_IN);
      const where = listed([...parts.slice(0, MOST_IN).map(([id, n]) => `${n} ${placed(id)}`), ...(more.length ? [`${more.reduce((n, x) => n + x[1], 0)} in ${plural(more.length, 'other part')}`] : [])]);
      const told = new Set(list.map((x) => x.one));
      items.splice(0, items.length, ...items.filter((x) => !told.has(x)), {
        ...newest, many: true, from: list[0].one.event, also: list.slice(0, -1).map(({ one }) => ({ ref: one.ref, event: one.event })),
        text: `${newest.ref}, ${clock(time)}: the owner ${did} ${list.length} ${did === 'keeps' ? 'shots, whole' : 'kept shots'}: ${where}.${did === 'keeps' ? ` Each is at cut0://acts/${project}?kind=kept_shot.` : ''}`,
      });
    }

    // What agents reported the owner said, never as the owner's own act.
    const some = (rows) => { if (rows.length > MOST_REPORTS) { rows.pop(); read = rows.at(-1).event; } return rows; };
    const reported = (r) => {
      const t = reader.seen(r.project, r.class) ? store.getPrecedent(r.id) : null;
      if (!t || t.relayed_by === lane || !['standing', 'open'].includes(t.status) || !mine(t.scene)) return;
      const [group, what] = ruling(t, say);
      if (short && !['rule', 'no'].includes(group)) return;
      add('reported', t.id, r.event, `${t.id}, ${clock(t.time)}: the agent ${plain(t.relayed_by ?? 'of another chat')} reports that the owner ${what}. Its report${t.words ? ` reads ${quoted(t.words.text)}` : ' gives no words'}; the owner has not confirmed it on the board.${pulled(t)}`);
    };
    for (const r of some(q.reported.all(project, after, read, MOST_REPORTS + 1))) apart(r.event, 'report', lane, () => reported(r));
    if (!short) {
      const passed = (r) => {
        const p = parse(r.data) ?? {};
        if (p.relayed_by === lane) return;
        add('reported', r.post, r.event, `${r.post}, ${clock(r.time)}: the agent ${plain(p.relayed_by ?? 'of another chat')} reports an answer of the owner's to your post${p.option !== undefined ? `, option ${plain(p.option)}` : ''}${p.text ? `, as ${quoted(p.text)}` : ''}; the owner has not confirmed it on the board.`);
      };
      for (const r of some(q.passed.all(lane, project, after, read, MOST_REPORTS + 1))) apart(r.event, 'report', lane, () => passed(r));
    }
    items.sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group) || b.event - a.event);
    return { items: items.filter((x) => !x.known), read };
  }

  // An open ask of the owner's, with how it is answered.
  function asking(a, say, head) {
    const s = a.shot_back;
    const where = a.scene && a.scene !== FILM ? ` about ${say.part(a.scene)}` : a.branch && !s ? ` about ${say.version(a.branch)}` : say.told(a);
    if (!s) return `${head} asks${where}: ${quoted(a.text)}${a.means ? ` ${a.means}` : ''} An answer names it: answers_asks ["${a.id}"] in propose or board_post.`;
    const own = PUT_BACK.test(a.text) ? '' : saying(a.text);
    if (!s.clip) return `${head} asks for a shot back, of a clip they hold back from agents now.${own}`;
    const { version: lost, after_shot: at } = s.lost_in;
    return `${head} asks for a shot back, whole: ${round2(s.in_s)} to ${round2(s.out_s)} s of ${s.clip}, which was shot ${s.stood.shot} of ${s.stood.version}; ${lost} ${s.state === 'gone' ? 'lost it' : 'cut it short'}${at === null || at === undefined ? '' : at ? ` (it stood after what is now shot ${at})` : ' (it stood first)'}.${own} It is answered when a version plays the shot.`;
  }

  return {
    since, names, ruling, asking, wordsOf, saying,
    // Whether anything of the owner's, or reported of them, came after a place: two looks at an index.
    any: (project, after) => !!q.any.get(after) || !!q.reportedAny.get(project, after),
  };
}
