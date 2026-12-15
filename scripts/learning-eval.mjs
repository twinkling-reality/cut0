#!/usr/bin/env node
// Replay the owner's decisions in time order and ask, for each, whether the precedents there before
// it would have found it (recall in the top k of the search agents use) and agreed with it. Prints
// the curve over time as tab-separated lines, then a summary. Reads the database only.
//
//   node scripts/learning-eval.mjs --data <cut0 data folder> | --db <cut0.db> [--project <id>] [--k 3] [--window 10] [--kinds pick,rule,note] [--json]
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { replay } from '../src/learning.mjs';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const file = opt('db') ?? (opt('data') ? path.join(opt('data'), 'cut0.db') : null);
if (!file) {
  console.error('usage: node scripts/learning-eval.mjs --data <dir> | --db <cut0.db> [--project <id>] [--k 3] [--window 10] [--kinds pick,rule,note] [--json]');
  process.exit(2);
}
const db = new DatabaseSync(file, { readOnly: true });
const r = replay(db, { project: opt('project'), k: Number(opt('k') ?? 3), window: Number(opt('window') ?? 10), ...(opt('kinds') ? { kinds: opt('kinds').split(',') } : {}) });
db.close();
if (args.includes('--json')) {
  console.log(JSON.stringify(r, null, 2));
} else {
  const show = (v) => (v === null ? '-' : String(v));
  console.log(['n', 'time', 'decision', 'kind', 'available', 'relevant', 'found', 'hit', 'agree', 'recall', 'agreement', `recall_last_${r.window}`, `agreement_last_${r.window}`].join('\t'));
  r.rows.forEach((x, i) => {
    const c = r.curve[i];
    console.log([x.n, x.time, x.id, x.kind, x.available, x.relevant, x.found.join(',') || '-', show(x.hit), show(x.agree), show(c.recall), show(c.agreement), show(c.recall_window), show(c.agreement_window)].join('\t'));
  });
  const s = r.summary;
  console.log(`\n${s.decisions} decisions, ${s.with_relevant} with an earlier relevant precedent; recall in the top ${r.k} ${show(s.recall)}, agreement ${show(s.agreement)}.`);
}
