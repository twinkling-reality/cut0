// `look_at_happenings`: what `cut0 kit look` does, for an agent that has cut0's tools. Without a form it gives the next few
// happenings nobody looked at, with their clips and the lines to fill in; with one it writes them down. The
// kit sends its forms here as well, so there is one way in, with the rights of whoever writes.
import { neverTaken } from '../footage-here.mjs';
import { looksLikeFile } from '../door-filter.mjs';
import { ALSO, HOW } from '../happenings/form.mjs';
import { saidOf } from '../happenings/store.mjs';
import { leftToLook, lineOf, readHappenings } from '../happenings.mjs';
import { sheetsOf, writeForm } from '../happenings/write.mjs';
import { Refusal, checkProjectId, unknownFields } from '../refusal.mjs';
import { nowLooking } from '../happenings/working.mjs';
import { waysLine } from '../stories-next.mjs';
import { whenOf } from './happenings.mjs';

export const LOOK_TOOL = {
  name: 'look_at_happenings', title: 'Look at the footage once and write down what happens',
  description: `For a new film: look once, write a line for each clip, and every later search finds by what happens. Without form: the next happenings nobody looked at (most, 4), their clips with the seconds to look at (look_at_frames), the people known so far, and how to fill in the form. With form: writes it down, but for a happening with a wrong line, and says which. A happening is what was filmed in one go. The form:\n${HOW}\nAlso, by itself or in a form: ${ALSO}\nWhat you write stays yours, never the person's. With a shell use cut0 kit look: it makes sheets.`,
  inputSchema: {
    type: 'object', required: ['project'], additionalProperties: false,
    properties: {
      project: { type: 'string' }, form: { type: 'string', description: 'the lines, each happening under the letter and name it was given with' },
      most: { type: 'integer', minimum: 1, maximum: 20 }, from: { type: 'string', description: 'a happening: from it on, where several of you look at once' }, to: { type: 'string', description: 'up to this one' },
      looking: { type: 'array', items: { type: 'string' }, description: 'which you look at now, said to the person; cut0 kit look says it by itself' },
      again: { type: 'array', items: { type: 'string' }, description: 'happenings to look at again, by their names' },
    },
  },
};

export const letterOf = (i) => (i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(64 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);
// The part of what is left from one happening to another, in the order of the film: a share of the work that stays the same
// while others write down theirs.
export function spanOf(sheets, { from = null, to = null }, happenings) {
  if (!from && !to) return sheets; const at = (id, field) => { const i = happenings.findIndex((h) => h.id === id); if (i < 0) throw new Refusal({ field, fix: `there is no happening ${id} in this film.` }, 404); return i; };
  const [a, b] = [from ? at(from, 'from') : 0, to ? at(to, 'to') : Infinity]; const order = new Map(happenings.map((h, i) => [h.id, i])); return sheets.filter((s) => order.get(s.h.id) >= a && order.get(s.h.id) <= b);
}
// The people this reader may know of, for the head of a form: those in clips it can see.
export function peopleKnown(store, project, reader, { happenings: given = null } = {}) {
  const hs = given ?? readHappenings(store, project, reader).happenings;
  const seen = new Map(); for (const h of hs) for (const p of h.who) seen.set(p.key, { ...p, times: (seen.get(p.key)?.times ?? 0) + h.clips.filter((c) => c.who?.includes(p.key)).length });
  const { people } = saidOf(store, project); return [...seen.values()].filter((p) => p.looks || p.name).sort((a, b) => Number(a.key.slice(1)) - Number(b.key.slice(1))).map((p) => ({ ...p, looks: people.get(p.key)?.looks ?? p.looks }));
}
export const peopleLines = (list) => list.map((p) => `${p.key.toUpperCase()} = ${p.looks ?? 'somebody'}${p.name ? ` (${p.name})` : ''}`);
const NO_FILES = 'has a file name or a path in it: say what is to be seen, in words.';
const STILLS = [0.12, 0.38, 0.64, 0.9];

export function lookAtHappenings(a, { store, env, reader }) {
  checkProjectId(a.project, 'project'); const bad = unknownFields(a, Object.keys(LOOK_TOOL.inputSchema.properties), { what: 'look_at_happenings' }); if (bad.length) throw new Refusal(bad); store.needProject(a.project);
  if (a.form !== undefined) {
    const out = writeForm(store, env, a.project, a.form, reader, { badLine: (t) => (looksLikeFile(t) ? NO_FILES : null) }); const { happenings } = readHappenings(store, a.project, reader); const left = leftToLook(happenings);
    return { ...out, left: left.length, ...(left.length ? {} : { all_looked_at: [`cut0://happenings/${a.project} is the film as what happened in it now.`, waysLine(store, a.project, reader, happenings), neverTaken(store, a.project)].filter(Boolean).join(' ') }) };
  }
  const { happenings } = readHappenings(store, a.project, reader);
  if (a.looking !== undefined) {
    if (!Array.isArray(a.looking) || a.looking.length > 80 || a.looking.some((x) => typeof x !== 'string')) throw new Refusal({ field: 'looking', fix: 'looking is a list of happenings, by their names.' });
    const there = new Set(happenings.map((h) => h.id)); nowLooking(store, a.project, a.looking.filter((id) => there.has(id)), env.actor); return { line: 'The person can see that you look at them.' };
  }
  const most = a.most ?? 4; if (!Number.isInteger(most) || most < 1 || most > 20) throw new Refusal({ field: 'most', fix: 'most is 1 to 20.' });
  if (a.again !== undefined && (!Array.isArray(a.again) || !a.again.length || a.again.length > 20 || a.again.some((x) => typeof x !== 'string'))) throw new Refusal({ field: 'again', fix: 'again is a list of happenings, such as ["hp0123456789"].' });
  const all = sheetsOf(store, a.project, reader, a.again ? { ids: a.again, happenings } : { happenings }); const gone = a.again?.filter((_, i) => !all[i]) ?? []; if (gone.length) throw new Refusal({ field: 'again', fix: `there is no happening ${gone.join(', ')} in this film.` }, 404);
  const mine = a.again ? all : spanOf(all, a, happenings); const now = mine.slice(0, most); const known = peopleLines(peopleKnown(store, a.project, reader, { happenings }));
  if (env && now.length) nowLooking(store, a.project, now.map((x) => x.h.id), env.actor);
  if (!now.length) return { line: `${lineOf(happenings)} Nothing is left to look at${all.length ? ' between these two' : ''}.${all.length ? '' : [neverTaken(store, a.project)].filter(Boolean).map((l) => ` ${l}`).join('')}`, left: all.length };
  return {
    line: `${now.length} of ${mine.length} sheets that are left, one for each happening or, of a very large one, for each 48 clips. Look at each clip at the seconds given, then send the form.`, left: mine.length - now.length,
    how: HOW, ...(known.length ? { people: known } : {}),
    happenings: now.map((x, i) => ({
      begins: `${letterOf(i)} ${x.h.id}.${x.code} | `, when: whenOf(x.h), ...(x.fresh ? { new_clips_only: true, title: x.h.title } : {}),
      rows: Object.fromEntries(x.rows.map((r) => [`${letterOf(i)}${r.n}`, r.clips.map((c) => `${c.asset}${c.s ? ` ${(r.clips.length > 1 ? [0.5] : STILLS).map((f) => Math.round(c.s * f * 10) / 10).join(' ')}` : ' photo'}`).join('; ')])),
    })),
  };
}
