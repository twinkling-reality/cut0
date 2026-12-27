// A log grows for years, nearly all of it measurements. Whoever asks it for the few events of a kind, a switch,
// a rule, a chat that connected, is answered without all of it being read: some of these are asked every few
// seconds for as long as cut0 runs.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { boardGet, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { DAEMON, openStore } from '../src/store.mjs';
import { countersOf } from '../src/learning.mjs';

// A value for each place of a question: one for each ?, or as many as the highest number where they are ?1, ?2.
const given = (sql) => { const at = sql.replace(/'[^']*'/g, '').match(/\?\d*/g) ?? []; return Array(Math.max(at.filter((x) => x === '?').length, ...at.map((x) => Number(x.slice(1))))).fill(1); };
const dir = tmpDir('long-log');
const asked = new Set();
const was = DatabaseSync.prototype.prepare;
let d;
before(async () => {
  DatabaseSync.prototype.prepare = function prepare(sql, ...r) { if (/\b(?:FROM|JOIN) (?:main\.)?(?:events|observations)\b/.test(sql)) asked.add(sql); return was.call(this, sql, ...r); };
  d = await startTestDaemon('long-log', { dataDir: dir });
  d.store.createProject(DAEMON, { id: 'film', title: 'Made up' });
  await tool(d, d.leadToken, 'brief', { project: 'film' });
  for (const uri of ['story/film', 'explain/film', 'precedents/film', 'learning/film', 'coverage/film', 'moments/film', 'checks/film']) await tool(d, d.leadToken, 'read', { uri: `cut0://${uri}` });
  for (const p of ['state', 'film-cut', 'story', 'explain', 'rules', 'learned', 'folders', 'work-folders', 'chats', 'media', 'films']) await boardGet(d, `/api/board/${p}?project=film`);
});
after(async () => { DatabaseSync.prototype.prepare = was; await d?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

test('the events of a few kinds are found by their kind, not by reading the whole log', () => {
  // Told apart by what the events say themselves, or counted, they go on from where they were.
  const goesOn = /\bOR \(kind = 'observation'|CASE WHEN kind|count\(\*\)/;
  const few = [...asked].filter((q) => /\bFROM events\b/.test(q) && /\bkind (?:=|IN)/.test(q) && !goesOn.test(q));
  assert.ok(few.length > 20, `${few.length} questions were heard`);
  const slow = [];
  for (const sql of few) {
    const plan = was.call(d.store.db, `EXPLAIN QUERY PLAN ${sql}`).all(...given(sql)).map((r) => r.detail);
    if (plan.some((p) => /^SCAN (?:events|e)$|^SEARCH (?:events|e) USING INTEGER PRIMARY KEY \(rowid>\?\)/.test(p))) slow.push(`${plan.join('; ')}: ${sql.replace(/\s+/g, ' ').slice(0, 200)}`);
  }
  assert.deepEqual(slow, []);
});

test('no measurement is found by reading all measurements', () => {
  const slow = [];
  // The table as a whole is read once, by the start that compares it with the log.
  for (const sql of [...asked].filter((q) => /\bobservations\b/.test(q) && !/^SELECT \* FROM main\.observations\s*$/.test(q))) {
    const plan = was.call(d.store.db, `EXPLAIN QUERY PLAN ${sql}`).all(...given(sql)).map((r) => r.detail);
    if (plan.some((p) => /^SCAN (?:main\.)?(?:observations|o)$/.test(p))) slow.push(sql.replace(/\s+/g, ' ').slice(0, 200));
  }
  assert.deepEqual(slow, []);
});

test('what was made of a record is found from the record, however long the log is', () => {
  const s = openStore(`${dir}/made.db`);
  try {
    s.createProject(DAEMON, { id: 'film', title: 'Made up' });
    let q = null;
    const real = s.db.prepare.bind(s.db);
    s.db.prepare = (sql) => { if (/FROM events WHERE ref = \?/.test(sql)) q = sql; return real(sql); };
    countersOf(s.db, 'film');
    assert.match(real(`EXPLAIN QUERY PLAN ${q}`).all(...Array(q.split('?').length - 1).fill(1)).map((r) => r.detail).join(), /rowid>/);
  } finally { s.close(); }
});
