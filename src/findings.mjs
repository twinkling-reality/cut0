// The checks' findings a check at a time, for Review: the whole read (/api/board/continuity) says every
// finding of every check, and the same ones again under other names, which a screen of one check must not
// wait for.
//
//   GET /api/board/findings?project=<id>                          the checks that ran, each with how many
//                                                                 it found, and how the cuts sit on the beat
//   GET /api/board/findings?project=<id>&check=<name>[&offset][&limit]   a page of one check's findings in
//                                                                 the order of the film, as the whole read
//                                                                 gives them; with the first page, where
//                                                                 each of them all stands: its time in
//                                                                 the film and its part
//
// Each finding has a mark, for what the owner says of it: that it is fine as it is (finding-fine.mjs). Those
// he said it of, that have not changed since, are the check "fine", each with the check it is of.
import { Refusal } from './refusal.mjs';
import { checksIn, partOf, placeOf } from './board/checks.js';
import { watchFindings } from './finding-fine.mjs';

const PAGE = 200;
// What was sorted of a read, while the checks keep that read.
const sorted = new WeakMap();

export function findingsOf(c, q) {
  if (!sorted.has(c)) sorted.set(c, checksIn(c));
  const { by, ran, measuredBy, measuredRan } = sorted.get(c);
  const check = q.get('check');
  const measuredKind = q.get('measured');
  if (check === null && measuredKind === null) {
    return {
      project: c.project,
      checks: ran.map((k) => [k, by.get(k)?.length ?? 0]),
      measured_notes: measuredRan.map((k) => [k, measuredBy.get(k)?.length ?? 0]),
      suggestions: c.suggestions ?? [],
      exempted_count: c.exempted?.length ?? 0,
      ...(c.exempted?.length ? { exempted: c.exempted } : {}),
      ...(c.standing_rules?.length ? { standing_rules: c.standing_rules } : {}),
      ...(c.beat_sync ? { beat_sync: { total: c.beat_sync.total, aligned: c.beat_sync.aligned } } : {}),
      fine: c.fine?.length ?? 0,
      // Whether the checks measured any cut or found anything at all.
      any: !!(c.findings?.length || c.measurements?.length || c.exempted?.length || c.beat_sync?.total || c.gaps?.length || c.flash_frames?.length || c.counts?.total_issues),
    };
  }
  const whole = (name, none, most) => {
    const v = q.get(name);
    if (v === null) return none;
    if (!/^\d{1,7}$/.test(v) || Number(v) > most) throw new Refusal({ field: name, fix: `${name} is a whole number up to ${most}.` });
    return Number(v);
  };
  const offset = whole('offset', 0, 1e6);
  const limit = whole('limit', PAGE, PAGE);
  const list = measuredKind !== null
    ? (measuredBy.get(measuredKind) ?? [])
    : check === 'fine'
      ? (c.fine ?? [])
      : check === 'exempted'
        ? (c.exempted ?? []).map((ex) => ({ ...(ex.item ?? {}), kind: ex.kind, check: ex.kind, measure: ex.measure, rule: ex.rule, intent: ex.intent }))
        : (by.get(check) ?? []);
  const parts = [];
  const places = [];
  if (!offset) {
    const at = new Map();
    for (const x of list) {
      const p = partOf(x);
      const key = p && `${p.id}\n${p.name}`;
      if (p && !at.has(key)) { at.set(key, parts.length); parts.push(p); }
      places.push([placeOf(x), p ? at.get(key) : -1]);
    }
  }
  return { project: c.project, ...(measuredKind !== null ? { measured: measuredKind } : { check }), total: list.length, ...(offset ? {} : { parts, places }), findings: list.slice(offset, offset + limit) };
}

// read(q): the whole read, as the checks keep it.
export function createFindingsViews({ store, read }) {
  watchFindings({ store, read: (project) => read(new URLSearchParams({ project })) });
  return { route: (p, q) => (p === '/api/board/findings' ? findingsOf(read(q), q) : undefined) };
}
