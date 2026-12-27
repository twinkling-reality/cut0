// cut0 kit in the folder of one film asks nobody which film it is: cut0's own records say it. It still has to be said where
// the folder is no film's, or that of two, and where cut0 keeps no such records.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { harbourFilm } from './footage-told-made.mjs';
import { runKit } from './kit-film.mjs';
import { filmHere } from '../src/kit/film-here.mjs';
import { DAEMON, openStore } from '../src/store.mjs';

const film = harbourFilm(); const data = path.join(film.root, 'data'); const footage = path.join(film.root, 'Footage');
const kit = (...args) => runKit([...args, '--data', data]);
const write = (fn) => { const store = openStore(path.join(data, 'cut0.db')); try { return fn(store); } finally { store.close(); } };
const read = (dir, on = []) => { const store = openStore(path.join(data, 'cut0.db'), { readOnly: true }); try { return filmHere(store, dir, { folders: new Map(on.map(([folder, project, is = true]) => [folder, { on: is, project }])) }); } finally { store.close(); } };

test('in the folder of one film, above it and inside it, no command asks which film it is', () => {
  for (const dir of [footage, film.root, path.join(footage, 'pocket')]) {
    const r = kit('clips', dir); assert.equal(r.code, 0, r.err); assert.match(r.out, /far\.mp4/, dir);
  }
  const page = kit('footage', film.root); assert.equal(page.code, 0, page.err); assert.match(page.out, /^Harbour: 9 clips/);
  assert.match(kit('voices', film.root).err, /^(?!Say which film)/, 'what it says then is about the cut');
  const none = path.join(film.root, 'elsewhere'); fs.mkdirSync(none);
  assert.equal(kit('clips', none).err.trim(), 'Say which film it is: cut0 kit clips --project <id>.'.replace('cut0 kit clips ', ''));
});

test('with two films in it, or none that cut0 knows, it has to be said, and the films are named', () => {
  write((store) => { store.createProject(DAEMON, { id: 'other', title: 'Other' }); store.addFolder(DAEMON, 'other', { path: footage }); store.addFolder(DAEMON, 'harbour', { path: footage }); });
  const r = kit('footage', footage); assert.notEqual(r.code, 0); assert.match(r.err, /^Say which film it is: .*This folder is one of 2 films: harbour, other\./);
  assert.equal(kit('footage', footage, '--project', 'harbour').code, 0);
  // The folder whose versions are followed for one of them is that film's.
  const [root, inner] = [fs.realpathSync(film.root), fs.realpathSync(footage)];
  assert.equal(read(footage, [[root, 'other']]).project, 'other');
  assert.equal(read(footage, [[root, 'other'], [inner, 'harbour']]).project, 'harbour', 'the nearest one counts');
  assert.equal(read(film.root, [[root, 'other'], [inner, 'harbour']]).project, 'other');
  assert.equal(read(footage, [[root, 'other'], [inner, 'harbour', false]]).project, 'other', 'one that was turned off is none');
  const bare = path.join(film.root, 'bare'); fs.mkdirSync(bare); assert.match(runKit(['footage', footage, '--data', bare]).err, /^Say which film it is: --project <id>\./);
});
