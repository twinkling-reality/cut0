// Whether they have watched a cut (src/cut-opened.mjs): what cut0 did not keep at the time is not known, and is not said to be no.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCutOpened, touchedCut } from '../src/cut-opened.mjs';
import { whyNot } from '../src/kit/instead.mjs';
import { listFilm } from './list-film.mjs';

test('a cut that was sent before cut0 kept what they watch counts as one they may have watched', (t) => {
  const f = listFilm(t, { name: 'cut-opened' });
  const at = (ms) => new Date(Date.now() + ms).toISOString();
  const films = [{ name: 'cut-1', note: { date: at(-60000) } }, { name: 'cut-2', note: { date: at(60000) } }];
  const why = (name) => whyNot(name, { sent: { last_sent: name, films }, store: f.store, project: f.project });
  assert.match(why('cut-1'), /^Whether they have watched cut-1 is not known: cut0 did not keep it when that was sent\.$/, 'records of an older cut0');
  const opened = createCutOpened({ store: f.store, cuts: () => ['cut-1', 'cut-2'] });
  assert.match(why('cut-1'), /is not known/);
  assert.equal(why('cut-2'), null);
  opened.mark({ project: f.project, name: 'cut-2' });
  assert.equal(why('cut-2'), 'They have watched cut-2 on their Film page.');
  opened.mark({ project: f.project, name: 'cut-1' });
  assert.equal(touchedCut(f.store, f.project, 'cut-1'), 'They have watched cut-1 on their Film page.');
  // Begun once, and not again each time cut0 starts.
  createCutOpened({ store: f.store, cuts: () => [] });
  assert.equal(f.store.db.prepare("SELECT count(*) AS n FROM cut_opened WHERE project = ''").get().n, 1);
});
