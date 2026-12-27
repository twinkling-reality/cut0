// What the person puts right in the happenings themself: a title, what happens, the line of a clip, who somebody is, and which
// clips belong together. Their words lie over every agent's from then on and agents are told they are theirs; taken away
// again, what an agent wrote stands as before.
//
//   {"op": "happening_say", "project", "happening", "title"?: text | null, "what"?: text | null, "asset"?: the clip whose line "what" is}
//   {"op": "happening_who", "project", "person": "p2", "name": text | null}
//   {"op": "happening_join", "project", "happenings": [two or more]}
//   {"op": "happening_part", "project", "happening", "from": the clip that begins another}
//   {"op": "happening_move", "project", "clips": [...], "to": happening}
import { subtractSpanList } from '../footage/common.mjs';
import { groupsOf, happeningNow, keysIn, readHappenings, withPeople } from '../happenings.mjs';
import { asTyped } from '../own-film.mjs';
import { Refusal, checkProjectId, isStr, requestMeta, unknownFields } from '../refusal.mjs';
import { OWNER } from '../store.mjs';
import { LONG, cutAt, holdNow, joinOf, labelled, moveOf, partOf } from './write.mjs';
import { personOf, saidOf } from './store.mjs';

const MOST_CLIPS = 500;

// Their words as they are kept: whoever they name, or call by how they look, is P1 in them, so that a name that is theirs
// alone is told to nobody else, and a name given later stands in every line.
// Of names that are everyday words too only the one with its capital letter is somebody: "it will be" is not about Will.
const WORDS_TOO = new Set(`will hope may mark rose grace art bill dawn summer autumn winter june april august faith joy jack drew pat rob sue frank grant miles chase hunter mason sky star rain river ivy lily daisy olive violet ruby pearl amber crystal jade
  angel holly heather iris jasmine ginger basil sage rosemary robin jay wren dale glen cliff heath forest brook wade lane dean earl duke king prince baron page penny victor gene christian sunny sandy rusty rocky woody buddy major nick peg ray dot van guy josh chuck pierce lance skip chip buck bud
  bunny kitty ash reed stone rich noble justice honor charity patience mercy melody harmony hazel archer baker carter cooper cook miller turner walker porter potter fisher ranger rider bishop candy cherry coral fern clover poppy misty stormy gale opal belle bell blossom tiger wolf fox bear hawk drake
  finch lark dove kit sonny red gray brook case cash ace story journey destiny trinity eve carol`.trim().split(/\s+/));
export function keyed(text, people) {
  const all = people.flatMap((p) => [p.name, p.looks].filter(Boolean).map((w) => [w, p.key.toUpperCase()])).sort((a, b) => b[0].length - a[0].length); const plainly = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return all.reduce((t, [w, key]) => { const too = WORDS_TOO.has(w.toLowerCase()); return t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${plainly(too ? w[0].toUpperCase() + w.slice(1) : w)}(?![\\p{L}\\p{N}])`, too ? 'gu' : 'giu'), key); }, text);
}

export function registerTheirs(store) {
  const open = (input, fields, what) => {
    const bad = unknownFields(input ?? {}, ['op', 'project', ...fields], { what }); if (bad.length) throw new Refusal(bad);
    checkProjectId(input?.project, 'project'); store.needProject(input.project); return input.project;
  };
  const draft = (project, ref, payload, request, cls = 'D') => ({ kind: 'happening', project, ref, about: null, class: cls, payload: { ...payload, request: requestMeta(request) } });
  const group = (project, id, field = 'happening') => { const g = isStr(id) ? happeningNow(store, project, id) : null; if (!g) throw new Refusal({ field, fix: `there is no happening ${JSON.stringify(String(asTyped(id ?? '')).slice(0, 40))} in this film.` }, 404); return g; };
  const words = (v, field) => { if (v === null) return null; if (!isStr(v)) throw new Refusal({ field, fix: `${field} is words, or null for none of yours.` }); const t = v.trim().replace(/\s+/g, ' '); if (t.length > LONG[field]) throw new Refusal({ field, fix: `${field} is at most ${LONG[field]} letters.` }); return t; };

  store.ownerOp('happening_say', (input, request) => {
    const project = open(input, ['happening', 'title', 'what', 'asset'], 'what you say of a happening'); const g = group(project, input.happening); const state = saidOf(store, project); const people = [...state.people.values()].filter((p) => !p.same_as);
    if (input.title === undefined && input.what === undefined) throw new Refusal({ field: 'title', fix: 'title, what, or both.' });
    if (input.asset !== undefined) {
      if (input.title !== undefined || input.what === undefined) throw new Refusal({ field: 'what', fix: 'the line of a clip is what: a title is of the whole happening.' });
      const x = g.clips.find((c) => c.files.includes(input.asset)); if (!x) throw new Refusal({ field: 'asset', fix: 'that clip is not in this happening.' }, 404);
      const what = input.what === null ? null : words(input.what, 'line'); const mine = store.db.prepare("SELECT id FROM range_facts WHERE project = ? AND asset = ? AND actor_type = 'owner' AND kind = 'shot_description' AND superseded_by IS NULL AND checked != 'rejected' AND json_extract(value, '$.happening') IS NOT NULL ORDER BY event DESC LIMIT 1").get(project, x.id);
      if (what === null) { if (!mine) throw new Refusal({ field: 'what', fix: 'there is no line of yours at this clip.' }, 404); return { ...store.rangeFactCheckDraft(OWNER, project, { fact: mine.id, checked: 'rejected', note: 'taken back' }) }; }
      // The rest of the line stays as whoever looked wrote it: the second it happens at, the things to be seen.
      const was = readHappenings(store, project).happenings.find((h) => h.id === g.id)?.clips.find((c) => c.asset === x.id) ?? {}; const raw = keyed(what, people); const who = keysIn(raw); const hold = holdNow(store, x);
      const free = Array.isArray(hold) ? subtractSpanList([[0, x.dur]], hold) : [[0, x.dur]]; const [from, to] = free.find(([a, b]) => was.at_s !== null && was.at_s >= a && was.at_s <= b) ?? [...free].sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0] ?? [0, 0];
      return store.rangeFactDraft(OWNER, project, { asset: x.id, from_s: from, to_s: to, kind: 'shot_description', label: cutAt(withPeople(raw, labelled(state)), 200), value: { happening: g.id, raw, ...(Number.isFinite(was.at_s) ? { at_s: was.at_s } : {}), ...(was.how ? { how: was.how } : {}), ...(was.words?.length ? { words: was.words } : {}), ...(was.wrong ? { wrong: was.wrong } : {}), ...(who.length ? { who } : {}) }, ...(mine ? { supersedes: mine.id } : {}) });
    }
    const said = {}; const gone = []; for (const k of ['title', 'what']) if (input[k] !== undefined) { const t = words(input[k], k); if (t === null) gone.push(k); else said[k] = keyed(t, people); }
    return draft(project, g.id, { act: 'words', happening: g.id, clips: g.clips.map((c) => c.id), ...said, ...(gone.length ? { gone } : {}) }, request);
  });

  store.ownerOp('happening_who', (input, request) => {
    const project = open(input, ['person', 'name'], 'who somebody is'); const p = isStr(input.person) ? personOf(saidOf(store, project), input.person.toLowerCase()) : null; if (!p) throw new Refusal({ field: 'person', fix: 'nobody in this film goes by that key.' }, 404);
    return draft(project, p.key, { act: 'person', key: p.key, name: words(input.name ?? null, 'name') }, request, 'P');
  });

  store.ownerOp('happening_join', (input, request) => {
    const project = open(input, ['happenings'], 'joining happenings'); if (!Array.isArray(input.happenings) || input.happenings.length < 2 || input.happenings.length > 40) throw new Refusal({ field: 'happenings', fix: 'happenings lists the two or more that are one.' });
    const groups = [...new Set(input.happenings.map((id) => group(project, id, 'happenings')))]; if (groups.length < 2) throw new Refusal({ field: 'happenings', fix: 'these are one already.' }, 409); const p = joinOf(groups); return draft(project, p.happening, p, request);
  });
  store.ownerOp('happening_part', (input, request) => {
    const project = open(input, ['happening', 'from'], 'parting a happening'); const g = group(project, input.happening); const at = g.clips.findIndex((c) => c.files.includes(input.from)); if (at < 1) throw new Refusal({ field: 'from', fix: at ? 'that clip is not in this happening.' : 'that is its first clip already.' }, at ? 404 : 409);
    return draft(project, g.id, partOf(project, g, g.clips.slice(0, at), g.clips.slice(at), groupsOf(store, project)), request);
  });
  store.ownerOp('happening_move', (input, request) => {
    const project = open(input, ['clips', 'to'], 'moving a clip'); if (!Array.isArray(input.clips) || !input.clips.length || input.clips.length > MOST_CLIPS) throw new Refusal({ field: 'clips', fix: 'clips lists the clips that go.' });
    const to = group(project, input.to, 'to'); const all = groupsOf(store, project).groups; const from = [...new Set(input.clips.map((id) => all.find((g) => g.clips.some((c) => c.files.includes(id)))))]; if (from.some((g) => !g)) throw new Refusal({ field: 'clips', fix: 'one of these clips is not in this film.' }, 404); if (from.includes(to)) throw new Refusal({ field: 'clips', fix: 'one of these clips is there already.' }, 409);
    return from.map((g) => { const p = moveOf(g, g.clips.filter((c) => input.clips.some((id) => c.files.includes(id))), to); return draft(project, g.id, p, request); });
  });
}

// The happenings an act of theirs changed, as the page reads them: of one person's name all in which they are.
export function changedBy(store, events) {
  const row = store.db.prepare("SELECT project, kind, payload FROM events WHERE id = ? AND (kind = 'happening' OR (kind IN ('range_fact', 'range_fact_check') AND actor_type = 'owner'))"); const rows = (events ?? []).map((e) => row.get(e.id)).filter(Boolean); if (!rows.length) return {};
  const project = rows[0].project; const { happenings } = readHappenings(store, project); const out = new Set();
  for (const r of rows) {
    const p = JSON.parse(r.payload); const fact = r.kind === 'happening' ? null : store.db.prepare('SELECT asset, value FROM range_facts WHERE id = ?').get(p.fact ?? '') ?? { asset: p.asset, value: JSON.stringify(p.value ?? null) }; if (fact && !/"happening"/.test(fact.value ?? '')) continue;
    for (const h of happenings) if (fact ? h.clips.some((c) => c.asset === fact.asset) : p.act === 'person' ? h.who.some((w) => w.key === personOf(saidOf(store, project), p.key)?.key) : [p.happening, p.to, ...(p.from ?? [])].filter(Boolean).some((id) => happeningNow(store, project, id)?.id === h.id)) out.add(h);
  }
  return out.size ? { happenings: [...out] } : {};
}
