// A place in the film as it is now where the thing he learned may be true or not, for him to say which: from what
// cut0 measured, never invented, and none where there is none. Today for one thing, a cut through a spoken word:
// the cuts beside a word in the versions the film plays, either one that goes through it or one that comes close
// and does not. A cut far from any word is no question.
//
//   GET /api/board/learned-find?project=<id>&entry=<id>&about=word.cut
//   { place: null | { version: { id, label }, shot, from_s, to_s, at_s, so, word, beside } }
//
// so: whether the cut goes through the word; beside: where it does not, the word nearest to it, { text, after }. No
// other cut plays with it: there is one he can be asked about. He is asked before he is told, so the page keeps it back.
// Where nothing says that the sound is cut with the picture (word-cuts.mjs `unsaid`) there is no question.
import { Refusal, checkProjectId } from './refusal.mjs';
import { round6 } from './records.mjs';
import { marksIn } from './sound-picture.mjs';
import { wordCutsOf } from './word-cuts.mjs';
import { OWNER_READER } from './continuity/context.mjs';

export const ABOUT = ['word.cut'];
// How near to a word's edge a clean cut has to be to be worth asking about, and what plays around it.
const CLOSE_S = 0.35;
const LEAD_S = 2;
const TAIL_S = 1.4;
const APART_S = 0.04;

// shots(project, version): the shots of a version or, with "film", of the film as it is, as the board reads them.
export function createLearnedFind({ store, shots, wordCuts = (project, version, rows) => wordCutsOf(store, project, version, rows, OWNER_READER) }) {
  function find(q) {
    for (const k of q.keys()) if (!['project', 'entry', 'about'].includes(k)) throw new Refusal({ field: k.slice(0, 40), fix: 'learned-find takes project, entry and about.' });
    const project = q.get('project');
    checkProjectId(project, 'project');
    store.needProject(project);
    const entry = q.get('entry');
    if (!/^[A-Za-z]{1,12}\d{1,12}$/.test(entry ?? '')) throw new Refusal({ field: 'entry', fix: 'entry is an id as /api/board/learned gives it.' });
    if (!ABOUT.includes(q.get('about'))) return { place: null };
    // Those he was asked already, in this version at this shot, are not asked again.
    const asked = new Set(store.db.prepare("SELECT version, shot FROM learned_did WHERE project = ? AND did = 'found'").all(project).map((r) => `${r.version} ${r.shot}`));
    const versions = [...new Set(shots(project, 'film').shots.map((s) => s.version).filter((v) => /^b\d+$/.test(v ?? '')))];
    const places = [];
    for (const id of versions) {
      const rows = shots(project, id).shots.filter((s) => typeof s.film_in_s === 'number');
      const end = rows.at(-1)?.film_out_s ?? 0;
      const heard = wordCuts(project, id, rows);
      const unsaid = new Set(heard.unsaid);
      const { cuts, words } = marksIn(store, project, rows, 0, end, { through: heard.cuts });
      // A cut just inside a word whose times are rough is neither: he is not asked.
      const rough = new Set(marksIn(store, project, rows, 0, end).cuts.filter((c) => c.word).map((c) => c.at_s));
      cuts.forEach((c, i) => {
        const shot = rows.find((s) => c.at_s <= s.film_out_s + 1e-6);
        const n = shot?.index ?? rows.indexOf(shot) + 1;
        if (!shot || asked.has(`${id} ${n}`) || (!c.word && rough.has(c.at_s))) return;
        if (rows.some((s) => unsaid.has(s.index) && (Math.abs(s.film_in_s - c.at_s) < 0.02 || Math.abs(s.film_out_s - c.at_s) < 0.02))) return;
        const [by] = words.filter((w) => !w.cut).map((w) => ({ text: w.text, after: w.in_s >= c.at_s - 1e-6, near: Math.min(Math.abs(w.in_s - c.at_s), Math.abs(w.out_s - c.at_s)) })).sort((a, b) => a.near - b.near);
        const near = by?.near ?? Infinity;
        if (!c.word && near > CLOSE_S) return;
        const from = Math.max(0, c.at_s - LEAD_S, i ? cuts[i - 1].at_s + APART_S : 0);
        const to = Math.min(end, c.at_s + TAIL_S, cuts[i + 1] ? cuts[i + 1].at_s - APART_S : Infinity);
        places.push({ version: { id, label: store.getBranch?.(id)?.label ?? null }, shot: n, from_s: round6(from), to_s: round6(to), at_s: c.at_s, so: !!c.word, word: c.word?.text ?? null, beside: c.word ? null : { text: by.text, after: by.after }, near });
      });
    }
    // One that goes through a word first: that is a fault in the film as it stands. Then the closest.
    const [first] = places.sort((a, b) => b.so - a.so || a.near - b.near);
    if (!first) return { place: null };
    const { near: _, ...place } = first;
    return { place };
  }
  return { route: (p, q) => (p === '/api/board/learned-find' ? find(q) : undefined) };
}
