// `cut0 kit places <dir> [<list>...]`: takes in, once, which clips were filmed at which place, by the names the places have: a house, a beach, a room. From
// then on such a name is one thing to every search and not its words (src/places-named.mjs). It also says how many clips were filmed in one go with them that nobody
// named yet, and without a list which places have a name.
//
// How such a list looks says src/work-folders/places-list.mjs. The list is what counts, also when it is handed over again (src/kit/facts-from-lists.mjs).
import { Said } from '../cli-said.mjs';
import { createGraphDoor } from '../door-graph.mjs';
import { looksLikeFile } from '../door-filter.mjs';
import { PLACE, placesNamed, plainName } from '../places-named.mjs';
import { PLACES_IS, readPlaces } from '../work-folders/places-list.mjs';
import { beforeLine, clipsOf, count, keepFacts, listsIn, needChat, num, refuseFaults, some } from './facts-from-lists.mjs';

const LATE_S = 0.1; const ROWS = 60;

// The facts of the lists: { facts, faults, unknown: [name], held }. A place is called as it is where it is named first, and has every other name one of its lines gives it. Of what the
// person holds back whole nothing is written: no agent is told of it in any case.
function factsOf(lists, clips) {
  const faults = []; const unknown = new Set(); const by = new Map(); const named = new Map(); let held = 0; const bad = (l, row, why) => faults.push({ list: l.name, line: row.line, why });
  for (const l of lists) for (const row of l.rows) {
    const key = plainName(row.place); if (!named.has(key)) named.set(key, { name: row.place, also: new Map() }); for (const x of row.also) if (plainName(x) !== key) named.get(key).also.set(plainName(x), x);
  }
  const taken = new Map([...named.keys()].map((k) => [k, k])); for (const [k, p] of named) for (const [x, as] of p.also) { const of = taken.get(x); if (of !== undefined && of !== k) { const row = lists.flatMap((l) => l.rows.map((r) => [l, r])).find(([, r]) => plainName(r.place) === k && r.also.some((y) => plainName(y) === x)); bad(...row, `"${as}" is a name of ${named.get(of).name} already, and a name is one place's`); } taken.set(x, of ?? k); }
  for (const l of lists) for (const row of l.rows) {
    const id = clips.find({ id: /^a[0-9a-f]{5,16}$/i.test(row.clip) ? row.clip.toLowerCase() : null, file: row.clip }); if (!id) { unknown.add(row.clip); continue; } if (clips.holdOf(id) === true) { held += 1; continue; }
    const p = named.get(plainName(row.place)); const file = [p.name, ...p.also.values()].find((x) => looksLikeFile(x)); if (file) { bad(l, row, `${file} is the name of a file or a folder and not of a place`); continue; }
    const a = clips.all.get(id); const long = a.type === 'image' ? 0 : Number(a.duration) || 0; if (long && row.from !== null && row.from >= long - 1e-6) { bad(l, row, `it begins at ${row.from} s, and the clip is ${Math.round(long * 100) / 100} s long`); continue; }
    const whole = !long || row.from === null || (row.from <= 0 && (row.to === null || row.to >= long - LATE_S)); const from = whole ? 0 : row.from; const to = whole ? long : Math.min(row.to ?? long, long);
    by.set(`${id} ${plainName(row.place)} ${from} ${to}`, { l, line: row.line, fact: { asset: id, from_s: from, to_s: to, kind: PLACE, label: p.name, value: { ...(p.also.size ? { also: [...p.also.values()] } : {}) } } });
  }
  return { facts: [...by.values()], faults, unknown: [...unknown], held };
}
// 'Salt House (SH, the white house): 3 clips named, 2 more by what was written of them, 14 more filmed in one go with them'
const placeSaid = (p) => `${p.name}${p.also.length ? ` (also ${some(p.also, 4)})` : ''}: ${[`${count(p.clips, 'clip')} named`, p.said && `${num(p.said)} more by what was written of ${p.said === 1 ? 'it' : 'them'}`, p.in_go && `${num(p.in_go)} more filmed in one go with ${p.clips + p.said === 1 ? 'it' : 'them'} and not named`].filter(Boolean).join(', ')}`;
const told = (names) => [`${count(names.length, 'place')} of the film ${names.length === 1 ? 'has' : 'have'} a name.`, ...names.slice(0, ROWS).map((p) => `  ${placeSaid(p)}`), ...(names.length > ROWS ? [`  and ${num(names.length - ROWS)} more: --json has all of them`] : [])].join('\n');

// lists: [the file of each]. write: what hands it to cut0, (tool, args) => { status, out } or null.
export async function placesIn(store, project, dir, { lists: files = [], keyDir = null, write = null } = {}) {
  const at = { keyDir, dir }; const agent = createGraphDoor({ store }).reader();
  if (!files.length) { const { names } = placesNamed(store, project, agent); return { project, places: names, line: names.length ? told(names) : `No place of ${project} has a name yet. They are taken in with: cut0 kit places ${dir} <list>\n${PLACES_IS}` }; }
  needChat(at, write); const lists = listsIn(dir, files, { what: 'places', of: 'places', read: readPlaces, is: PLACES_IS }); const { facts, faults, unknown, held } = factsOf(lists, clipsOf(store, project));
  refuseFaults([...lists.flatMap((l) => l.faults.map((x) => ({ list: l.name, ...x }))), ...faults]); if (!facts.length) throw new Said(`${unknown.length ? `cut0 has none of these clips in ${project}: ${some(unknown)}.` : held ? 'The person holds back all of these clips, and no agent is told of them.' : 'There is no line in it.'} Nothing was written.`);
  const kept = await keepFacts(store, project, { at, write, lists, facts, whole: () => false, name: 'places' }); const { names } = placesNamed(store, project, agent); const left = [...new Set(lists.flatMap((l) => l.left))]; const one = names[0];
  return {
    project, lists: lists.length, places: names, written: kept.written, changed: kept.changed, taken_back: kept.taken_back, there_before: kept.same, ...(unknown.length ? { unknown } : {}), ...(held ? { held_back: held } : {}), ...(left.length ? { columns_left_out: left } : {}),
    line: [told(names), beforeLine(kept, lists.length), unknown.length ? `cut0 has no clip of ${unknown.length === 1 ? 'this name' : 'these names'} in ${project}, or more than one: ${some(unknown)}.` : null, held ? `${count(held, 'line')} of it ${held === 1 ? 'is' : 'are'} of what the person holds back, and nothing was written of ${held === 1 ? 'that one' : 'those'}.` : null, left.length ? `Not read: the columns ${left.join(', ')}.` : null,
      one ? `A search takes such a name as one place from now on, by any of its names: cut0 find "a door at ${one.name}". A clip that was filmed in one go with them comes after those, and says so.` : null].filter(Boolean).join('\n'),
  };
}
