// A folder moved from one film to another (setup/film-changes.mjs) takes along what was found in its clips. What is
// found is kept film by film, so each step on such a clip first asks whether the film it came from has its work, and
// writes that down here instead of doing it again: the same records at the same moments of the same file. Only the
// steps this film asks for are asked, so its own settings hold. What the other film had not measured yet is measured.
//
//   moved   wraps each step, for a job whose data names that film (from). The run says which run it was read off
//           (carried_from), without the film: a chat hears of its own film alone. What a step cost is not written twice.
//
// The rows of the other film are out of its sight by then (clips-out.mjs), so the tables themselves are read. A clip
// that is held, in whole or in part, is never read off anywhere: it is measured here.
import fs from 'node:fs';
import { extractorActor, VERSION } from '../../store.mjs';
import { printsFile } from '../../frame-lookup.mjs';
import { SHOTS } from '../../clip-cuts.mjs';
import { MARKS } from '../../clip-marks-told.mjs';

// Each step and whose newest run it is: of an extractor, or the one that found a thing of this name, where two may have.
const RUNS = {
  meta: ['meta'], loudness: ['loudness'], sound: ['sound'], speech: ['speech'], music: ['music'], motion: ['motion'], vision: ['vision', 'vlm'],
  faces: ['faces', 'speech-face'], 'faces-reid': ['faces-reid'], prints: ['prints'], shots: [{ name: SHOTS }], marks: [{ name: MARKS }], follow: ['follow'], segment: ['segment', 'reference'],
};
export const MOVED = Object.freeze([...Object.keys(RUNS), 'twin', 'visual-embed']);

export function createMoved(ctx) {
  const { store, dataDir, log } = ctx;
  const { db } = store;
  const q = {
    of: db.prepare('SELECT id, tool, version, extractor, params FROM main.runs WHERE project = ? AND asset = ? AND extractor = ? ORDER BY event DESC'),
    named: db.prepare('SELECT r.id, r.tool, r.version, r.extractor, r.params FROM main.observations o JOIN main.runs r ON r.id = o.run WHERE o.project = ? AND o.asset = ? AND o.name = ? ORDER BY o.event DESC LIMIT 1'),
    text: db.prepare("SELECT json_extract(payload, '$.text') AS text FROM events WHERE id = ?"),
    copy: db.prepare("SELECT value FROM main.observations WHERE project = ? AND asset = ? AND name = 'copy.of' ORDER BY event DESC LIMIT 1"),
    has: db.prepare("SELECT 1 FROM main.runs WHERE project = ? AND asset = ? AND json_extract(params, '$.carried_from.run') = ? LIMIT 1"),
    rows: db.prepare('SELECT * FROM main.observations WHERE run = ? AND asset = ? ORDER BY in_s, event'),
    pictures: db.prepare('INSERT OR IGNORE INTO main.visual_embeddings (project, asset, t, model, dim, vec, created) SELECT ?, asset, t, model, dim, vec, ? FROM main.visual_embeddings WHERE project = ? AND asset = ?'),
  };
  const NOTE = 'moved here with what was found in the film it came from';

  // The runs a step takes: the newest, and of the descriptions one for each way they were asked for.
  function runsOf(from, asset, kind) {
    return RUNS[kind].flatMap((of) => {
      const all = (typeof of === 'string' ? q.of.all(from, asset, `cut0.${of}`) : [q.named.get(from, asset, of.name)].filter(Boolean)).map((r) => ({ ...r, kind: r.extractor.replace(/^cut0\./, ''), params: JSON.parse(r.params || '{}') }));
      if (of !== 'vlm') return all.slice(0, 1);
      const way = ({ params: p }) => JSON.stringify([p.backend ?? 'local', p.pass ?? 'clip', p.moment_range ?? null]);
      return [...new Map(all.reverse().map((r) => [way(r), r])).values()];
    });
  }
  function take(project, asset, run) {
    if (q.has.get(project, asset, run.id)) return 0;
    const { cost_usd: _cost, most_usd: _most, sent: _sent, input_tokens: _in, output_tokens: _out, wall_ms: _wall, ...params } = run.params;
    const mine = store.startRun(extractorActor(run.kind, run.tool, run.version), project, { asset, params: { ...params, carried_from: { asset, run: run.id } } });
    const items = q.rows.all(run.id, asset).map((o) => {
      const { text } = q.text.get(o.event) ?? {};
      const value = JSON.parse(o.value);
      return { name: o.name, class: o.class, derived: [o.id], about: o.t_in === null ? { asset } : { asset, in: o.t_in, out: o.t_out }, value: value?.cost_usd ? { ...value, cost_usd: 0 } : value, ...(text ? { text } : {}) };
    });
    if (items.length) store.observe(mine, items);
    return items.length;
  }
  function carry(kind, project, ref, from) {
    if (store.heldOf(ref)) return null;
    // Whether it is another file of a clip here: known, where each it could be one of was looked at there.
    if (kind === 'twin') {
      const said = JSON.parse(q.copy.get(from, ref)?.value ?? 'null');
      const others = ctx.candidates(project, store.getAsset(ref)).map((a) => a.id);
      if (!said || !(said.of ? others.includes(said.of) : others.every((id) => said.looked?.some((x) => x.asset === id && x.same === false)))) return null;
      store.atomic(() => store.observe(store.startRun(extractorActor('copy', 'cut0 copy look', VERSION), project, { asset: ref, params: { clips: said.looked?.length ?? 0 } }), [{ name: 'copy.of', value: said }]));
      return { note: NOTE };
    }
    if (kind === 'visual-embed') {
      const { changes } = q.pictures.run(project, new Date().toISOString(), from, ref);
      // Some of its pictures may be left: the step itself does those.
      return ['done', 'skipped'].includes(store.jobFor(kind, ref, from)?.status) && changes ? { note: `${NOTE} (${changes} pictures)` } : null;
    }
    if (kind === 'prints' && !fs.existsSync(printsFile(dataDir, ref))) return null;
    const runs = runsOf(from, ref, kind);
    const [first] = RUNS[kind];
    if (!runs.length || (typeof first === 'string' && runs[0].kind !== first) || runs.some((r) => r.params.held?.length || r.params.muted?.length)) return null;
    const n = store.atomic(() => runs.reduce((s, r) => s + take(project, ref, r), 0));
    return { note: `${NOTE} (${n} records)` };
  }

  const moved = (kind, step) => async (job) => {
    const from = job.data?.from;
    if (!from || job.data.force === true) return step(job);
    let done = null;
    try { done = carry(kind, job.project, job.ref, from); } catch (e) { log(`what ${kind} found could not be taken along to ${job.ref}: ${e.message}. It is measured again.`); }
    if (done && kind === 'speech') await ctx.extractor.dropWav?.(`${job.ref}-${job.project}-16k`); // made by a sound step that ran here
    return done ?? step(job);
  };
  return { moved };
}
