// How an agent finds an order of its own for a film: one page it reads before it offers stories (cut0 kit stories, or
// cut0://stories/<project>/how). First what the person said and did, by the happening each is about; then what happened; then
// questions, and never a shape by its name: an agent that is given shapes hands them back. Its answers are its own.
import { byPerson, happenings, readStories, standsAs, stepLine, storyRows, whoIn } from './stories.mjs';
import { theirs } from './stories-theirs.mjs';

const MOST_BYTES = 22000; // what happened, before it is told by its titles alone: some 5500 tokens
const MOST_AGAIN = 14;
const cut = (s, most) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return [...t].length > most ? `${[...t].slice(0, most - 3).join('').trimEnd()}...` : t; };
const quoted = (s, most = 160) => `"${cut(s, most)}"`;
const sentences = (s) => String(s ?? '').split(/(?<=[^.])\.(?:\s+|$)/).map((x) => x.trim()).filter(Boolean);
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayOf = (h) => (h.day ? `${DAYS[new Date(`${h.day}T12:00:00Z`).getUTCDay()]} ${h.day}` : 'No day known');
const looked = (h) => !!h.title && h.by?.what !== 'local';

export const QUESTIONS = `FIND IT. Answer these first, each with the ids it rests on. No answer is an answer too: then the film is about something else, so say what.
1. What could somebody who watches hope for, or be afraid of, and in which happening is that seen?
2. What stands against it? Where does it go wrong, in the picture and not only in what you know?
3. Where does it turn? After it, what is not as it was?
4. What comes back, a thing, a place, a face, a sentence, and is changed the second time?
5. Which two happenings of opposite mood would say more side by side than each does alone?
6. If the film could not begin with the first day: which picture makes one ask something, which happening answers it, and how long can the answer wait?
7. What is the last picture, and what do we know at it that we did not know at the first?
8. What stays out although it is beautiful, and why?`;
export const THEN = `THEN TWO OR THREE of this film
- The order that came to your mind first is the one that every agent finds here. Write it down, then look for one beside it that starts from another answer: another hope, another turn, another end. The same order with another first picture is the same story.
- Between two happenings stands "but" or "so". Where only "and then" fits, one of the two can go.
- why: what is seen in it, and what it does beside its neighbours. Somebody will check it against the clips: say nothing the lines above and the clips do not show. Could the sentence be said of another film? Then it is not of this one yet.
- feel: how things go for the people in it, not how beautiful it is.
- costs: what is lost, as you would say it to somebody who likes the other story better.
- technique only where the order itself makes it: ids are in cut0://concepts.`;
const offerAs = (project) => `OFFER THEM in one call: propose {"project": ${JSON.stringify(project)}, "stories": [{"name": "...", "does": "what it does to who watches, at most 240 letters", "costs": "what is lost by it, at most 240", "moments": [{"happening": "hp...", "job": "at most 16 letters", "feel": -0.6, "why": "...", "technique": "callback", "sets_up": "hp...", "instead": ["hp..."]}, ...]}, ...]}. answers: the other end of sets_up. take: {asset, in_s, out_s}, for other seconds than the best. against: [{"happenings": ["hp..."], "why": "what it gains"}], where it goes against what they said.
They stand side by side on the person's Story page. Tell them in the chat in two or three sentences how the stories differ and what each costs, and ask which is theirs. Never say which is best. What they change or say there you hear by yourself.`;

export function howToFind(store, project, { reader, rules = [] }) {
  store.needProject(project);
  const all = happenings(store, project, reader).filter((h) => h.held !== 'held');
  // Who is in it, by a number that is told once, and in every line in place of how they look; a name stays a name.
  const people = new Map();
  for (const h of all) for (const p of h.who ?? []) { const k = p.key ?? p.name ?? p.looks; people.set(k, { p, n: (people.get(k)?.n ?? 0) + 1 }); }
  const numbers = new Map([...people].sort((a, b) => b[1].n - a[1].n).map(([k], i) => [k, /^p\d+$/i.test(k) ? k.toUpperCase() : `P${i + 1}`]));
  const byLooks = [...people].filter(([k, { p }]) => !p.name && p.looks?.length > 3 && /^p\d+$/i.test(k)).map(([k, { p }]) => [p.looks, numbers.get(k)]).sort((a, b) => b[0].length - a[0].length);
  const short = (t) => byLooks.reduce((s, [looks, k]) => s.replaceAll(looks, k).replaceAll(looks[0].toUpperCase() + looks.slice(1), k), String(t ?? ''));
  const titles = new Map(all.map((h) => [h.id, short(h.title) || h.id]));
  const name = (id) => `${id}${titles.get(id) && titles.get(id) !== id ? ` ${titles.get(id)}` : ''}`;
  const t = theirs(store, project, { reader, rules, all });
  const rows = storyRows(store, project, reader);
  const is = readStories(store, project, { reader });
  const by = (list) => { const m = new Map(); for (const x of list) { const was = m.get(x.happening) ?? []; if (!was.some((y) => y.words && y.words === x.words)) m.set(x.happening, [...was, x]); } return [...m].map(([id, xs]) => `- ${name(id)}: ${xs.map((x) => (x.words ? `${quoted(x.words)} (${x.ref})` : x.out ? `taken out of ${x.ref}` : x.ref)).join('; ')}`); };
  const said = [];
  if (t.kept.length) said.push('They keep a shot of, or said it is good as it is:', ...by(t.kept));
  if (t.down.length) said.push('They turned down:', ...by(t.down));
  if (t.rules.length) said.push('Their rules:', ...t.rules.map((r) => `- ${quoted(r.words)} (${r.id}${r.happening ? `, of ${name(r.happening)}` : ''}${r.everywhere ? ', in every film' : ''})`));
  if (t.wishes.length) said.push('What they asked for:', ...t.wishes.map((r) => `- ${quoted(r.words, 420)} (${r.id}${r.happening ? `, of ${name(r.happening)}` : ''})`));
  const seenStory = new Set(is.stories.map((s) => s.id));
  for (const r of rows.filter((x) => byPerson(x) && x.steps.length && seenStory.has(x.id)).slice(-3)) said.push(`Their own story ${r.id}, ${quoted(standsAs(r).name, 60)}: ${r.steps.slice(-8).map((s) => stepLine(s, (id) => titles.get(id) ?? 'something held back')).join('; ')}.`);
  const brandLines = [];
  if (t.brand) {
    const b = t.brand;
    if (b.identity) brandLines.push(`Identity: ${b.identity.title}${b.identity.about ? ` - ${cut(b.identity.about, 240)}` : ''} (${b.identity.id})`);
    if (b.outlet) {
      const factsText = b.outlet.facts?.length ? ` Facts: ${b.outlet.facts.map((f) => cut(f.text, 120)).join('; ')}.` : '';
      brandLines.push(`Outlet: ${b.outlet.title} on ${b.outlet.platform}.${factsText}`);
    }
    for (const a of b.arcs) brandLines.push(`Arc (${a.id}): ${cut(a.destination, 200)}${a.routes?.length ? ` (routes: ${a.routes.map((r) => cut(r, 60)).join(', ')})` : ''}`);
    for (const s of b.series) brandLines.push(`Series (${s.id}): ${s.title}${s.about ? ` - ${cut(s.about, 160)}` : ''}`);
    if (b.open_setups.length) {
      brandLines.push('Open setups waiting for a payoff:');
      for (const s of b.open_setups) brandLines.push(`- ${s.id}${s.project && s.project !== project ? ` (from ${s.project})` : ''}: ${cut(s.promise, 180)}`);
    }
    if (b.references.length) {
      brandLines.push('Lookbook references:');
      for (const r of b.references) brandLines.push(`- [${r.level}] ${cut(r.reason, 160)}${r.url ? ` (${r.url})` : r.uses ? ` (${r.uses})` : ''}`);
    }
  }
  if (t.patterns) {
    const parts = [`${t.patterns.films} prior films`];
    if (t.patterns.median_moments !== null) parts.push(`median ${t.patterns.median_moments} moments`);
    if (t.patterns.techniques.length) parts.push(`recurring techniques: ${t.patterns.techniques.map((x) => `${x.id} (${x.films})`).join(', ')}`);
    if (t.patterns.against.length) parts.push(`repeated trade-offs: ${t.patterns.against.map((x) => `${cut(x.why, 80)} (${x.n})`).join(', ')}`);
    brandLines.push(`Same-identity story patterns: ${parts.join('; ')}.`);
  }
  for (const e of t.elsewhere) {
    const s = whoIn(store, e.project, reader)(standsAs(e.story));
    const where = e.same_identity && t.brand?.identity ? `In another film of ${t.brand.identity.title}, ${quoted(e.film, 60)}` : `In another film, ${quoted(e.film, 60)}`;
    said.push(`${where}, they ${e.chosen ? 'chose' : 'made'} ${quoted(s.name, 60)}: ${s.moments.map((m) => m.job).filter(Boolean).slice(0, 10).join(' > ')}.${s.does ? ` ${cut(s.does, 160)}` : ''}${s.costs ? ` It cost: ${cut(s.costs, 120)}` : ''}`);
  }
  const already = is.stories.filter((s) => s.state !== 'in the film' && !s.older);

  const without = all.filter((h) => !looked(h));
  // What a happening could do in a story, as whoever looked at it wrote it (good_for), is not told here: an agent that reads "a strong
  // opening" opens with it, and so does the next one.
  // Two of one day that were written down in the same words, as two cameras were at it: the second is told by the first one's name.
  const first = new Map(); const nameOf = (h) => `${h.day} ${h.title}`; for (const h of all) if (h.title && !first.has(nameOf(h))) first.set(nameOf(h), h);
  const words = (h, full) => { const as = first.get(nameOf(h)); if (as && as !== h) return [`the same as ${as.id}`, cut(sentences(h.what).filter((x) => !as.what?.includes(x) && x !== as.title).map((x) => `${short(x)}.`).join(' '), full ? 260 : 80)]; const what = short(h.what); const title = short(h.title); return [title || (what ? '' : 'nobody has looked'), full && what.replace(/\.$/, '') !== title ? cut(what, 260) : '', short(h.feels)]; };
  const line = (h, full) => [h.id, ...words(h, full), (h.who ?? []).map((p) => numbers.get(p.key ?? p.name ?? p.looks)).join(' '), h.clips?.length ? `${h.clips.length} ${h.clips.length === 1 ? 'clip' : 'clips'}${h.best ? `, best ${Math.round((h.best.out_s - h.best.in_s) * 10) / 10} s` : ''}` : ''].filter(Boolean).join(' | ');
  const listed = (full) => { let day = null; return all.flatMap((h) => { const d = dayOf(h); const head = d === day ? [] : [`${d}:`]; day = d; return [...head, line(h, full)]; }); };
  let what = listed(true);
  const tooLong = Buffer.byteLength(what.join('\n')) > MOST_BYTES;
  if (tooLong) what = listed(false);
  // What is seen in more than one happening: as they were written down, so an agent finds what comes back without reading it all twice.
  const again = new Map();
  for (const h of all) for (const x of new Set((h.comes_back ?? []).map((y) => String(y).trim().toLowerCase()).filter(Boolean))) again.set(x, [...(again.get(x) ?? []), h.id]);
  const back = [...again].filter(([, ids]) => ids.length > 1).sort((a, b) => a[1].length - b[1].length).slice(0, MOST_AGAIN);

  const how = [
    ...(brandLines.length ? ['BRAND AND IDENTITY', ...brandLines, ''] : []),
    `WHAT THEY SAID AND DID, before anything of yours${said.length ? '. An order that goes against one of these says so in "against", with what it gains' : ''}`,
    ...(said.length ? said : ['Nothing yet that an order has to know of. If one answer of theirs would decide between your stories, ask it with the stories, not before them.']),
    ...(already.length ? ['', `THERE ALREADY: ${already.map((s) => `${s.id} ${quoted(s.name, 60)}${s.chosen ? ' (chosen)' : s.state === 'yours' ? ' (their own)' : ''}`).join(', ')}. cut0://stories/${project}/<id> has one. A change of one says from: its id.`] : []),
    '', `WHAT HAPPENED: ${all.length} ${all.length === 1 ? 'happening' : 'happenings'}, in the order they were filmed. cut0://happenings/${project}/<id> has the clips of one${tooLong ? ', and what is seen in it' : ''}`, ...(without.length === all.length ? [] : what),
    ...(people.size && without.length < all.length ? [`Who is who, and write them by their number in your stories too, the person reads who it is: ${[...people].sort((a, b) => b[1].n - a[1].n).slice(0, 16).map(([k, { p, n }]) => `${numbers.get(k)} ${p.name ?? cut(p.looks ?? 'somebody', 70)} (in ${n})`).join('; ')}.`] : []),
    ...(without.length ? [`${without.length === all.length ? 'Nobody has looked at any of them' : `${without.length} of them nobody has looked at`}, so nothing can be said of ${without.length === 1 ? 'it' : 'them'} yet. Look first and write down what happens, once for every search and every story after it: with a shell, cut0 kit look; else the tool look_at_happenings.${without.length === all.length ? ' Then read this again.' : ''}`] : []),
    ...(back.length ? [`Written down in more than one: ${back.map(([x, ids]) => `${cut(x, 40)} (${ids.slice(0, 5).join(' ')}${ids.length > 5 ? ` and ${ids.length - 5} more` : ''})`).join('; ')}.`] : []),
    '', QUESTIONS, '', THEN, '', offerAs(project),
  ].join('\n');
  return { project, stories: already.length, chosen: is.chosen, how };
}
