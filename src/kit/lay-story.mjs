// A story of the film (../stories.mjs) as the lines `cut0 kit lay` reads: a part for each of its places, in its order, called by what
// happened there, with the best seconds of it and why it stands there. `cut0 kit lay . --story` lays the one the person chose as it
// is; `cut0 kit stories . <story>` gives the lines, so that whoever cuts can put more shots into each part and lay those.
//
// What a part is for goes with it, in a line under its heading that stays in the list of the part:
//
//   # The net comes up empty
//   // story sw12 hp3 sets up hp9 | It goes wrong | -0.6 | They pull for an hour and nothing is in it
//   boat_07.mov, 4-9 | They pull for an hour and nothing is in it
//
// So the Film page and the story of a cut (../film-story.mjs, ../stories-cut.mjs) say of every cut what the story it was laid from
// said, also when another story is chosen later; and the one that sends the cut is not asked again for what the story said: why each
// part is as it is (reasons.mjs), and what is set up in it and where that comes back (setUpsOfStory).
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { listKey } from '../work-folders/version-file.mjs';
import { MOST_HOW, MOST_LETTERS, shotsInLists } from '../set-ups.mjs';
import { chosenOf, happenings, standsAs, storyRows, whoIn } from '../stories.mjs';
import { filesIn } from './files-in.mjs';

const WHOLE = /^\/\/ the whole film, as the story (sw\d+)\b/m;
const TOLD = /^\s*(?:\/\/|#)\s*story\s+(sw\d+)\s+(\S+?)(?:\s+(sets up|answers)\s+(\S+?))?\s*\|([^|]*)\|([^|]*)\|?(.*)$/;
const RESERVED = /^(?:film|pieces|liked|rejected|inside)$/i;
const MOST_NAME = 60;
const plain = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
const r1 = (x) => Math.round(x * 100) / 100;

// What a part is for, as a line of its text or its list says it: { story, happening, sets_up? | answers?, job, feel, why }, or null.
export function toldIn(text) {
  for (const l of String(text ?? '').split(/\r?\n/)) {
    const m = TOLD.exec(l); if (!m) continue;
    const feel = m[6].trim() === '' ? null : Number(m[6]);
    return { story: m[1], happening: m[2], ...(m[3] ? { [m[3] === 'answers' ? 'answers' : 'sets_up']: m[4] } : {}), job: m[5].trim() || null, feel: Number.isFinite(feel) ? feel : null, why: m[7].trim() || null };
  }
  return null;
}
// The story a text is the whole film of, or null; and that line of each of its parts, by the key of the part's name.
export const wholeStoryOf = (text) => WHOLE.exec(String(text ?? ''))?.[1] ?? null;
export function linesUnder(text) {
  const out = new Map(); let part = null;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const l = raw.trim(); const head = /^#+\s*(.+?)\s*:?$/.exec(l);
    if (head && !TOLD.test(l)) part = head[1];
    else if (part && TOLD.test(l) && !out.has(listKey(part))) out.set(listKey(part), `# ${l.replace(/^(?:\/\/|#)\s*/, '')}`);
  }
  return out;
}
// The lists of the parts with those lines at their end. parts: [{ name, text }], text null for a part that stays as it is.
export function withTheirStory(parts, text) {
  const by = linesUnder(text); if (!by.size) return parts;
  return parts.map((p) => { const l = by.get(listKey(p.name)); return !l || p.text === null || toldIn(p.text) ? p : { ...p, text: `${p.text.trimEnd()}\n${l}\n` }; });
}

// Which places of a story the lists of a cut say set each other up, as one text: '' where none does.
export const pairsSaid = (texts) => texts.map(toldIn).filter((x) => x?.sets_up || x?.answers).map((x) => `${x.story} ${x.happening} > ${x.sets_up ?? ''} < ${x.answers ?? ''}`).sort().join('\n');
// What a cut sets up and where that comes back, as the story it was laid from says it: [{ at_s, back_s, text, how }], the form of
// what is given with a cut (../set-ups.mjs), or null where its lists say none. texts: the lists of its parts, in the order they play.
// The one place is told by its job and so is the other: "The hat, A hat is given at 0:41".
export function setUpsOfStory(texts, fps) {
  const parts = texts.map((text, i) => { const told = toldIn(text); const pic = told && shotsInLists([{ text }], fps).shots.find((s) => s.kind !== 'gap'); return { told, at_s: pic ? shotsInLists(texts.slice(0, i).map((t) => ({ text: t })), fps).duration_s + pic.in_s : null }; });
  const named = (p, most) => { const t = plain(p.told.job).replace(/[.\s]+$/, ''); return t && t.length <= most ? t : null; }; const place = (id) => parts.findIndex((p) => p.told?.happening === id && p.at_s !== null); const out = new Map();
  parts.forEach(({ told }, i) => {
    if (!told?.sets_up && !told?.answers) return;
    const [a, b] = told.sets_up ? [i, place(told.sets_up)] : [place(told.answers), i]; const text = a < 0 ? null : named(parts[a], MOST_LETTERS);
    // An answer that the story puts first on purpose is no set-up that comes back.
    if (b <= a || a < 0 || !text || out.has(`${a} ${b}`)) return;
    const how = named(parts[b], MOST_HOW); out.set(`${a} ${b}`, { at_s: parts[a].at_s, back_s: parts[b].at_s, text, ...(how ? { how } : {}) });
  });
  return out.size ? [...out.values()].sort((x, y) => x.at_s - y.at_s) : null;
}

// The names of its parts, one for each place, no two alike.
function namesFor(moments, titleOf) {
  const had = new Map();
  return moments.map((m, i) => {
    // What happened there, unless that takes a whole line: then what the place is for.
    const title = plain(titleOf(m.happening)); const said = (title.length > MOST_NAME && m.job ? plain(m.job) : title || plain(m.job)).replace(/^[#\s]+|[\s:]+$/g, '') || `Place ${i + 1}`; const name = RESERVED.test(said) ? `The ${said.toLowerCase()}` : said;
    const n = (had.get(listKey(name)) ?? 0) + 1; had.set(listKey(name), n); return n > 1 ? `${name} (${n})` : name;
  });
}

// { story, name, chosen, text, places: [{ part, happening, asset, in_s, out_s }], without: [what has no seconds that can be played] }.
// chosen: whether it is the one they chose.
export function linesOfStory(store, project, dir, { story = null, reader }) {
  const rows = storyRows(store, project, reader); const theirs = chosenOf(store, project, reader, rows)?.story ?? null; const id = story ?? theirs;
  if (!id) throw new Said(rows.length ? `They have chosen none of the ${rows.length} stories yet. Ask which is theirs, or name one: cut0 kit lay . --story ${rows[0].id}. Nothing was laid.` : 'No story was offered yet. cut0 kit stories . says how one is found. Nothing was laid.');
  const row = rows.find((r) => r.id === id); if (!row) throw new Said(`${id} is no story of this film. There ${rows.length === 1 ? 'is' : 'are'} ${rows.map((r) => r.id).join(', ') || 'none'}. Nothing was laid.`);
  const now = whoIn(store, project, reader)(standsAs(row)); const known = new Map(happenings(store, project, reader).filter((h) => h.held !== 'held').map((h) => [h.id, h]));
  const { files } = filesIn(store, project, dir); const fileOf = new Map(files.map((f) => [f.asset.id, f.clip.file])); const bases = new Map(); for (const f of files) { const b = path.basename(f.clip.file).toLowerCase(); bases.set(b, (bases.get(b) ?? 0) + 1); }
  const clip = (asset) => { const file = fileOf.get(asset); if (!file) return null; const b = path.basename(file); const name = bases.get(b.toLowerCase()) > 1 ? file : b; return /[,;]/.test(name) ? `"${name}"` : name; };
  const has = new Set(now.moments.map((m) => m.happening).filter((h) => known.has(h))); const pairOf = (m) => (has.has(m.sets_up) && m.sets_up !== m.happening ? ` sets up ${m.sets_up}` : has.has(m.answers) && m.answers !== m.happening ? ` answers ${m.answers}` : '');
  const names = namesFor(now.moments, (h) => known.get(h)?.title ?? null); const without = []; const places = []; const out = [`// the whole film, as the story ${id} ${plain(JSON.stringify(now.name))} tells it. A song goes above the first part: song <file>, 90 s, big at 52 s`];
  now.moments.forEach((m, i) => {
    const h = known.get(m.happening); const take = m.take ?? h?.best ?? null; const name = clip(take?.asset); const title = h?.title ?? m.happening;
    if (!h || !take || !name) { without.push(`${title} (${!h ? 'held back, or no longer a happening' : !take ? 'no best seconds of it are known: look at it first' : 'its clip lies in another folder'})`); return; }
    // Two of its places can be one happening since the two were joined: the same seconds are laid once.
    const twice = places.find((p) => p.asset === take.asset && p.in_s === take.in_s && p.out_s === take.out_s); if (twice) { without.push(`${title} (place ${i + 1}: its seconds are in ${twice.part} already)`); return; }
    const why = plain(m.why ?? h.what ?? ''); places.push({ part: names[i], happening: h.id, asset: take.asset, in_s: take.in_s, out_s: take.out_s });
    out.push('', `# ${names[i]}`, `// story ${id} ${h.id}${pairOf(m)} | ${plain(m.job)} | ${m.feel ?? ''} | ${why}`, `${name}, ${r1(take.in_s)}-${r1(take.out_s)}${why ? ` | ${why}` : ''}`);
  });
  if (!places.length) throw new Said(`Nothing of ${id} can be laid: ${without.join('; ')}. Nothing was laid.`);
  return { story: id, name: now.name, chosen: id === theirs, text: `${out.join('\n')}\n`, places, without };
}
