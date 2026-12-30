// What the steps found in a clip for one film: the run a step's answer stands in, and its records with their words. For a film
// that takes over what is there already, moved with its folder (moved.mjs) or found in the very same file (copy.mjs). A clip
// that is out of a film since was measured all the same, and its rows are out of sight then (clips-out.mjs): so the tables
// themselves are read.
import { SHOTS } from '../../clip-cuts.mjs';
import { MARKS } from '../../clip-marks-told.mjs';

// Each step and whose newest run it is: of an extractor, or the one that found a thing of this name, where two may have.
export const RUNS = {
  meta: ['meta'], loudness: ['loudness'], sound: ['sound'], speech: ['speech'], music: ['music'], motion: ['motion'], vision: ['vision', 'vlm'],
  faces: ['faces', 'speech-face'], 'faces-reid': ['faces-reid'], prints: ['prints'], shots: [{ name: SHOTS }], marks: [{ name: MARKS }], follow: ['follow'], segment: ['segment', 'reference'],
};
// What a step cost was paid once, and what it sent was sent once: neither is written a second time.
const PAID = ['cost_usd', 'most_usd', 'sent', 'input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'wall_ms'];
export const unpaid = (params) => Object.fromEntries(Object.entries(params).filter(([k]) => !PAID.includes(k)));
export const once = (value) => (value?.cost_usd ? { ...value, cost_usd: 0 } : value);

export function createFound({ db }) {
  // +event: found by the clip (runs_proj_ext_asset), of which there are a few, and not by going through every run of the film.
  const q = {
    of: db.prepare('SELECT id, event, time, tool, version, extractor, params FROM main.runs WHERE project = ? AND asset = ? AND extractor = ? ORDER BY +event DESC'),
    named: db.prepare('SELECT r.id, r.event, r.time, r.tool, r.version, r.extractor, r.params FROM main.observations o JOIN main.runs r ON r.id = o.run WHERE o.project = ? AND o.asset = ? AND o.name = ? ORDER BY o.event DESC LIMIT 1'),
    text: db.prepare("SELECT json_extract(payload, '$.text') AS text FROM events WHERE id = ?"),
    rows: db.prepare('SELECT * FROM main.observations WHERE run = ? AND asset = ? ORDER BY in_s, event'),
    last: db.prepare('SELECT run, event FROM main.observations WHERE project = ? AND asset = ? AND name = ? ORDER BY event DESC LIMIT 1'),
    films: db.prepare('SELECT DISTINCT project FROM main.asset_paths WHERE asset = ? AND project <> ? ORDER BY project'),
  };
  // The runs of one extractor, or of the newest record of a name ({ name }), the newest first.
  const runsBy = (film, asset, of) => (typeof of === 'string' ? q.of.all(film, asset, `cut0.${of}`) : [q.named.get(film, asset, of.name)].filter(Boolean))
    .map((r) => ({ ...r, kind: r.extractor.replace(/^cut0\./, ''), params: JSON.parse(r.params || '{}') }));
  return {
    runsBy,
    // The words a record is searched by, which stand in the log alone.
    textOf: (event) => q.text.get(event)?.text ?? null,
    rowsOf: (run, asset) => q.rows.all(run, asset),
    // The newest records of a name on a clip in one film, each with the run it is of.
    newest(film, asset, name) {
      const at = q.last.get(film, asset, name);
      return at ? q.rows.all(at.run, asset).filter((o) => o.name === name) : [];
    },
    // The other films of this Mac that have, or had, the very same file.
    films: (asset, but) => q.films.all(asset, but).map((r) => r.project),
  };
}

// A record of a run, as it is written for another film: at the same moments, as private as it was. derived: what it rests on there.
export function itemOf(found, asset, row, derived) {
  const text = found.textOf(row.event);
  return { name: row.name, class: row.class, derived, about: row.t_in === null ? { asset } : { asset, in: row.t_in, out: row.t_out }, value: once(JSON.parse(row.value)), ...(text ? { text } : {}) };
}
