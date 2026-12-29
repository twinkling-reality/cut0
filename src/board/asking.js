// How a thing that waits for the owner (next.js) reads on the film, and what each of his answers
// sends. One shape for every kind, so every kind is read and answered alike:
//
//   who       who asks and when, on one line; what has stopped for him says so, and what an agent
//             passed on from his chat says that
//   pictures  the shots it is about, as what their stills are asked by
//   question  what is asked, whole
//   said      his own words, where an agent passed them on
//   lines     a plan's own lines
//   notes     what else is true of it, each a short line
//   answers   [{ label, note, send, done }]: the answers on 1, 2, 3; `send` an owner op ({ op, ... })
//             or several in one act, or a route of the owner's ({ route, body }); `done` how it
//             stands once sent
//   other     further sends by the film's own keys: reasons (R), and on a version held for him the two
//             ways to answer without choosing: go ahead all the same (G), or drop the version (X); on an
//             answer he gave to a question on the board, the key that gives the question back (C)
//   words     the key "/" sends his own words on it: 'answer' or 'comment'; `write(text)` is that send
//   more      the question's background, opened with W
//
// The names, words and times are the reads' own; nothing here draws: question.js does, for every view.
import { agoOf } from './chapters-agents.js';
import { lostWords, backWords } from './kept.js';
import { shortName } from './version-words.js';
import { clipAsk } from './picture.js';
import { ruleWords } from './rules.js';

// How many kept shots are named in one line.
const NAMED = 3;
const quoted = (t) => `“${String(t).replace(/^[“"]|[”"]$/g, '')}”`;
// Who, then when; what is true of each kind beside it.
function whoOf(x) {
  const ago = x.time ? agoOf(x.time) : null;
  if (x.act === 'confirm') return [`${x.who} passed on your answer`, ago].filter(Boolean).join(', ');
  if (x.kind === 'hold') return x.who === 'You' ? `You held it${ago ? ` ${ago}` : ''}` : `${x.who ?? 'An agent'}, stopped for this${ago ? ` ${ago}` : ''}`;
  if (x.kind === 'kept' || x.kind === 'lock') return [x.who ? `Made by ${x.who}` : 'Made', ago].filter(Boolean).join(x.who ? ', ' : ' ');
  if (x.stopped) return `${x.who}, stopped for this${ago ? `, started ${ago}` : ''}`;
  return [x.who, ago, x.stale ? 'before the version in the film' : null].filter(Boolean).join(', ');
}

// Whether an answer he gave to a question on the board can be given again: the engine takes another at
// any time and the newest counts (posts.mjs validateAnswer), but for a question that was asked anew.
export const canChange = (post) => !!(post?.asks && post.mine && !post.replaced);
export const CHANGE = 'Change your answer';

export function wordsOf(x, { project = null, film = null, plans = null, projects = null } = {}) {
  const of = x.of;
  const out = { who: whoOf(x), pictures: [], question: '', said: null, lines: [], notes: [], answers: [], other: {}, words: null, write: null, more: null, permission: null };
  // A version among the answers, named as it is in its part.
  const named = (v) => shortName(v, film?.byId?.get(x.scene)?.name);
  const answer = (label, send, note = null, on = false) => out.answers.push({ label, note, send, done: label, on });
  // The answer an agent passed on: pressing its number makes it his own.
  const passed = (at, send) => { if (at >= 0) Object.assign(out.answers[at], { label: `Confirm: ${out.answers[at].done}`, ...(send ? { send } : {}) }); };
  if (x.kind === 'question') {
    out.question = of.question;
    for (const v of of.versions) answer(named(v), { op: 'story_pick', project, choice: of.id, option: v.id });
    out.more = of.context;
    if (x.act === 'confirm') { passed(of.versions.findIndex((v) => v.status === 'picked')); if (of.relayed.text) out.said = quoted(of.relayed.text); }
  } else if (x.kind === 'hold') {
    out.question = of.waits;
    for (const o of of.waitsOptions) answer(o.label, { op: 'hold_answer', project, branch: x.version, option: o.id });
    out.other = { lift: { send: { op: 'hold_lift', project, branch: x.version }, done: 'Go ahead without an answer' }, decline: { send: { op: 'hold_decline', project, branch: x.version }, done: 'Drop this version' } };
    out.words = 'answer';
    out.write = (text) => ({ op: 'hold_answer', project, branch: x.version, text });
  } else if (x.kind === 'plan') {
    const plan = plans?.get(of.run) ?? null;
    out.question = of.title ?? of.request ?? 'A change, planned';
    out.lines = [...(plan?.lines ?? []), ...(plan?.estimate ? [plan.estimate] : []), ...(plan?.paid?.short ? [plan.paid.short] : [])];
    // A plan that used up its run's limit goes on only with a higher one, which the engine names.
    const most = plan?.paid?.go_usd ?? null;
    answer(most ? `Go ahead, at most $${most} in all` : 'Go ahead', { op: 'run_go', run: of.run, ...(most ? { cost_max_usd: most } : {}) });
    answer('No', { op: 'run_decline', run: of.run });
  } else if (x.kind === 'pick') {
    out.question = of.question ?? 'Versions to choose from';
    for (const v of of.versions) answer(named(v), { op: 'run_pick', run: of.run, version: v.id }, v.direction);
  } else if (x.kind === 'change') {
    out.question = changeWords(of, film);
    out.more = of.reason;
    answer('Accept', { op: 'scene_answer', project, proposal: of.id, answer: 'accept' });
    answer('Decline', { op: 'scene_answer', project, proposal: of.id, answer: 'decline' });
    if (of.hidden) out.other = { reasons: { send: { op: 'reveal', project, choice: of.id }, done: null } };
  } else if (x.kind === 'post') {
    out.question = of.question ?? of.title ?? '';
    out.more = [of.body, ...of.lines, of.unseen ? `Not seen: ${of.unseen}` : null].filter(Boolean).join('\n') || null;
    const mine = of.mine ?? null;
    if (of.permission === 'share.speech' && x.act !== 'read') {
      out.permission = 'share.speech';
      out.question = of.question ?? 'Allow Spoken Words?';
      const list = Array.isArray(projects) ? projects : [];
      const closed = list.filter((p) => p?.own_settings?.['share.speech'] === false).length;
      const open = list.length ? list.length - closed : 0;
      const countLine = !list.length ? 'All Films applies to every film without its own choice, including new films.'
        : closed === 0 ? `All Films opens ${plural(open, 'film')}.`
          : `All Films opens ${open} of ${plural(list.length, 'film')} (${closed === 1 ? '1 film keeps its own choice' : `${closed} films keep their own choice`}).`;
      out.notes = ['Agents can search what is said in your footage. The words leave this Mac.', countLine];
      answer('This Film', [{ op: 'setting', project, name: 'share.speech', value: true }, { op: 'answer', post: of.id, option: 'this_film', text: 'This Film' }]);
      answer('All Films', [{ op: 'setting', scope: 'all', name: 'share.speech', value: true }, { op: 'answer', post: of.id, option: 'all_films', text: 'All Films' }]);
      answer('Not Now', { op: 'answer', post: of.id, option: 'not_now', text: 'Not Now' });
      return out;
    }
    out.words = of.asks ? 'answer' : 'comment';
    out.write = (text) => ({ op: out.words, post: of.id, text });
    if (x.act === 'read') {
      out.said = mine ? mine.label ?? quoted(mine.text) : of.said ? quoted(of.said) : null;
      if (canChange(of)) { out.other = { change: { done: CHANGE } }; out.words = null; }
      return out;
    }
    // Given back to be answered again (act 'again'), the answer he gave is marked: the newest counts.
    const given = x.act === 'again' ? mine : null;
    if (given && !given.label) out.said = quoted(given.text);
    if (of.how === 'pick') for (const o of of.options) answer(o.label, { op: 'answer', post: of.id, option: o.id }, null, given?.option === o.id);
    if (of.how === 'yes-no') for (const yes of [true, false]) answer(yes ? 'Yes' : 'No', { op: 'answer', post: of.id, yes }, null, given?.yes === yes);
    if (x.act === 'confirm') {
      const r = of.relayed;
      const send = { op: 'confirm', post: of.id, event: r.event };
      const at = r.option != null ? of.options.findIndex((o) => o.id === r.option) : r.yes === true ? 0 : r.yes === false ? 1 : -1;
      if (at >= 0 && out.answers[at]) { passed(at, send); if (r.text && r.text !== r.label) out.said = quoted(r.text); }
      else if (r.text) out.answers.unshift({ label: `Confirm: ${quoted(r.text)}`, note: null, send, done: quoted(r.text) });
    }
  } else if (x.kind === 'listen') {
    out.question = `Let cut0 listen to ${of.label ?? of.host}${of.label && of.host ? ` on ${of.host}` : ''}?`;
    out.more = of.consent ?? null;
    answer('Yes', { op: 'listen_go', listen: of.id });
    answer('No', { route: '/api/owner/listen/stop', body: { listen: of.id } });
  } else if (x.kind === 'kept') {
    const many = of.items.length > 1;
    const name = (k) => [k.what, k.state === 'shortened' ? lostWords(k).map((x) => x.text ?? x).join('') : null].filter(Boolean).join(', ');
    const gone = of.items.filter((k) => k.state !== 'shortened').length;
    const head = many ? `${of.items.length} kept shots are ${gone === of.items.length ? 'gone' : gone ? 'gone or shorter' : 'shorter'}` : `A kept shot is ${gone ? 'gone' : 'shorter'}`;
    const names = of.items.map(name).filter(Boolean);
    out.question = [head, (many ? names.slice(0, NAMED).join('; ') + (names.length > NAMED ? '; and more' : '') : names[0]) || null].filter(Boolean).join(': ');
    out.pictures = of.items.filter((k) => typeof k.clip === 'string' && k.in_s < k.out_s).map((k) => clipAsk(project, k.clip, k.in_s, k.out_s));
    if (!many && of.items[0].text) out.said = quoted(of.items[0].text);
    answer(many ? 'Ask for them back' : 'Ask for it back', of.items.map((k) => ({ op: 'ask_agent', project, shot_back: { version: x.version, check: k.id }, ...backText(k, x.version, film) })));
    if (of.locks.length) out.more = `${labelOf(film, x.version) ?? 'This version'} also changes ${lockedAs(of.locks[0])}.`;
    answer(many ? 'Stop keeping them' : 'Stop keeping it', of.items.map((k) => ({ op: 'keep', project, let_go: k.id })));
  } else if (x.kind === 'lock') {
    const l = of.items[0];
    out.question = `This changes ${lockedAs(l)}${l.changes > 0 ? `: ${lockWords(l)}` : ''}`;
    if (l.text) out.said = quoted(l.text);
    // A lock on a larger part stays as it is when one part inside it is locked.
    if (of.items.length === 1 && l.scene === x.scene) answer('Lock this version instead', { op: 'lock', project, version: x.version });
    answer('Unlock the part', of.items.map((i) => ({ op: 'lock', project, unlock: i.id })));
    answer('Drop this version', { op: 'verdict', target: x.version, verdict: 'cut' });
  } else if (x.kind === 'rule') {
    // What it would change is shown in Techniques, which says it in the same words.
    Object.assign(out, ruleWords({ time: x.time, ...of }, { project }));
  }
  return out;
}

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
// "1 shot gone", "12 changed: 5 gone, 4 new, 2 moved, 1 trimmed": how many shots are not as he locked
// them, and how, each once. A moved shot that was trimmed too is counted as moved.
function lockWords(l) {
  const [gone, fresh, moved, adjusted] = [l.removed, l.added, l.moved, l.adjusted].map((n) => (Number.isFinite(n) ? n : 0));
  const other = Math.min(adjusted, Math.max(0, l.changes - gone - fresh - moved));
  const how = [[gone, 'gone'], [fresh, 'new'], [moved, 'moved'], [l.changes - gone - fresh - moved - other, 'trimmed'], [other, 'shown another way']].filter(([n]) => n > 0);
  return how.length === 1 ? `${plural(l.changes, 'shot')} ${how[0][1]}` : `${l.changes} changed: ${how.map(([n, w]) => `${n} ${w}`).join(', ')}`;
}
const lockedAs = (l) => `the part you locked${l.as ? ` as ${l.as}` : ''}`;
// A version's name, by its branch; null when the film has no such version.
function labelOf(film, branch) {
  for (const n of film?.byId?.values() ?? []) { const v = n.versions.find((x) => x.branch === branch); if (v) return v.label; }
  return null;
}
// What an agent is told of a kept shot asked back, as the version's own page words it: the number the
// shot had and the two versions by name. Left to the engine when the film names no such version.
function backText(k, branch, film) {
  const [from, lost, own] = [labelOf(film, k.stood?.version), labelOf(film, branch), k.stood?.changed === true];
  return Number.isFinite(k.stood?.shot) && lost && (own || from) ? { text: backWords({ shot: k.stood.shot, from, lost, own }) } : {};
}

// A change to the film's parts in plain words, the parts by their names.
const clock = (s) => (typeof s === 'number' && Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : null);
export function changeWords(p, film) {
  const n = (id) => film?.byId?.get(id)?.name ?? 'a part';
  const and = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
  const at = Array.isArray(p.at_s) ? p.at_s.map(clock).filter(Boolean) : [clock(p.at_s)].filter(Boolean);
  switch (p.action) {
    case 'add': return `Add a part${p.name ? ` named ${p.name}` : ''}${p.at ? ` inside ${n(p.at)}` : ''}`;
    case 'rename': return `Rename ${n(p.at)}${p.name ? ` to ${p.name}` : ''}`;
    case 'split': return `Split ${n(p.at)}${at.length ? ` at ${at[0]}` : ''}${p.names.length ? ` into ${and(p.names)}` : ''}`;
    case 'divide': return `Divide ${n(p.at)} into ${plural(at.length + 1, 'part')}${at.length ? ` at ${and(at)}` : ''}`;
    case 'merge': return `Merge ${and(p.scenes.map(n))}${p.name ? ` into ${p.name}` : ''}`;
    case 'boundary': return `Move the cut between ${and(p.scenes.map(n))}${at.length ? ` to ${at[0]}` : ''}`;
    case 'order': return `Put the parts of ${n(p.at)} in a new order: ${p.children.map(n).join(', ')}`;
    case 'nest': return `Put ${and(p.scenes.map(n))} inside one part${p.name ? ` named ${p.name}` : ''}`;
    case 'unnest': return `Take the parts out of ${n(p.at)}`;
    case 'remove': return `Remove ${n(p.at)}`;
    case 'role': return `Make ${n(p.at)} the ${p.role ?? 'part it plays'}`;
    case 'line': return `Give ${n(p.at)} the line ${p.line ?? ''}`.trim();
    case 'planned_after': return `Plan ${n(p.at)} after ${p.after ? n(p.after) : 'the start'}`;
    case 'film': return `Lay out the film${p.parts ? ` in ${plural(p.parts, 'part')}` : ''}`;
    default: return `Change ${n(p.at)}`;
  }
}
