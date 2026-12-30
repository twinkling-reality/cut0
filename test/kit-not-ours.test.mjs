// A preview never writes over a movie that cut0 did not make, or one that the lists of the cut play.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { change, kitFilmFolder, runKit } from './kit-film.mjs';

const kept = (file) => { const s = fs.statSync(file); return `${s.ino} ${s.size} ${s.mtimeMs}`; };

test('a preview named like a movie of theirs is not made, whether its lists play it or not', () => {
  const at = kitFilmFolder({ Opening: ['white', 'gray'] });
  const theirs = path.join(at, 'renders/film-10.mp4');
  fs.mkdirSync(path.dirname(theirs), { recursive: true });
  fs.copyFileSync(path.join(at, 'Footage/red.mp4'), theirs);
  const was = kept(theirs);
  const beside = runKit(['preview', at, '--name', 'film-10']);
  assert.notEqual(beside.code, 0);
  assert.match(beside.err, /renders\/film-10\.mp4 is there already, and cut0 has no note that it made it as it is now, so it is not written over\. Nothing was made\. Give this cut another name with --name/);

  change(path.join(at, 'film/v1/OPENING.tsv'), (rows) => rows.map((r) => (r.file === 'Footage/white.mp4' ? { ...r, file: 'renders/film-10.mp4' } : r)));
  for (const more of [[], ['--force']]) {
    const played = runKit(['preview', at, '--name', 'film-10', ...more]);
    assert.notEqual(played.code, 0);
    assert.match(played.err, /renders\/film-10\.mp4 is a file that the lists of this cut play, so it is not written over/);
  }
  assert.equal(kept(theirs), was);
  assert.deepEqual(fs.readdirSync(path.join(at, 'renders')).filter((f) => f.endsWith('.mp4')), ['film-10.mp4']);

  // Under another name it is made, and made again under that one, as cut0 has a note of it.
  assert.equal(runKit(['preview', at, '--name', 'film-11']).code, 0);
  change(path.join(at, 'film/v1/OPENING.tsv'), (rows) => rows.map((r) => (r.file === 'Footage/gray.mp4' ? { ...r, file: 'Footage/green.mp4' } : r)));
  const again = runKit(['preview', at, '--name', 'film-11']);
  assert.equal(again.code, 0, again.err);
  assert.equal(kept(theirs), was);

  // The movie of a part, or one cut0 made itself, is left too once a list plays it.
  for (const own of ['renders/opening-preview.mp4', 'renders/film-11.mp4']) {
    const before = kept(path.join(at, own));
    change(path.join(at, 'film/v1/OPENING.tsv'), (rows) => rows.map((r, i) => (i === 0 ? { ...r, file: own } : r)));
    const no = runKit(['preview', at, '--name', 'film-11']);
    assert.notEqual(no.code, 0);
    assert.match(no.err, new RegExp(`${own.replace(/\./g, '\\.')} is a file that the lists of this cut play`));
    assert.equal(kept(path.join(at, own)), before);
  }
});
