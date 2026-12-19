// Who is who in a film while a folder of it is taken out: a name, and what else the owner said of
// somebody, stays with them in the clips that are left, whoever is only seen in clips that are out is not
// told of, and all of it is whole again with the folder. The faces are made-up numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { createOwnerIngest } from '../src/ingest/owner.mjs';
import { peopleOf } from '../src/people.mjs';
import { facesOfProject } from '../src/faces.mjs';
import { presenceOfProject } from '../src/presence.mjs';
import { madeFilm } from './people-made.mjs';

const A = '/Volumes/Work/first';
const B = '/Volumes/Work/second';
const face = (...v) => { const x = [...v, 0, 0, 0, 0, 0, 0, 0, 0].slice(0, 8); const n = Math.hypot(...x); return x.map((y) => y / n); };
const [ANN, BEN, CAS, DEE] = [face(1), face(0, 1), face(0, 0, 1), face(0, 0, 0, 1)];
const near = (v, by = 0.1) => face(...v.map((x, i) => (i === 7 ? x + by : x)));
// An agent who may read what is private to the owner, and one who may not.
const told = { owner: false, seen: () => true, shown: () => true };
const other = { owner: false, seen: (_p, cls) => cls === 'D', shown: () => true };

function film(name) {
  const file = path.join(tempDir(`folder-out-people-${name}`), 'cut0.db');
  const f = madeFilm(openStore, { DAEMON, agentActor, extractorActor }, file);
  createOwnerIngest({ store: f.store, ingest: { stopHidden() {}, folder: () => ({ id: 1 }), needs: null }, dataDir: path.dirname(file) });
  for (const folder of [A, B]) f.store.addFolder(DAEMON, 'film', { path: folder });
  return Object.assign(f, {
    out: () => f.do('take_out', { folder: A }),
    back: () => f.store.addFolder(DAEMON, 'film', { path: A }),
    who: () => peopleOf(f.store, 'film').people.map((p) => [p.id, p.name?.name ?? null, p.assets, p.total_seconds]),
    of: (clip) => peopleOf(f.store, 'film').people.find((p) => p.assets.includes(clip)),
  });
}
// The same people by every read of them.
function everywhere(f) {
  const faces = facesOfProject(f.store, 'film').clusters.map((c) => [c.id, c.name ?? null, c.assets, c.total_seconds]);
  assert.deepEqual(faces, f.who(), 'the faces of the film');
  const said = (reader) => presenceOfProject(f.store, 'film', reader ? { reader } : {}).unused.people.map((p) => [p.id, p.name]).sort();
  const want = f.who().map(([id, name]) => [id, name]).sort();
  assert.deepEqual(said(), want, 'who is in the footage');
  assert.deepEqual(said(told), want, 'the same for an agent');
  assert.deepEqual(said(other), want.map(([id]) => [id, null]), 'and no name for one who may not read it');
}

test('a name given on a clip that is taken out stays on the person in the other clips, and is whole with the folder', () => {
  const f = film('name');
  const a = f.clip([[ANN], [ANN], [ANN]], { folder: A });
  f.do('name_person', { person: f.of(a).id, name: 'Ann' });
  const c = f.clip([[CAS], [CAS]], { folder: A });
  f.do('name_person', { person: f.of(c).id, name: 'Cas' });
  // The clips that are left came in after the names were given, so no name was said of a face in them.
  const b = f.clip([[near(ANN)], [ANN]], { folder: B });
  const d = f.clip([[BEN], [BEN], [BEN], [BEN]], { folder: B });
  const whole = f.who();
  assert.deepEqual(whole.map(([, name]) => name).sort(), ['Ann', 'Cas', null].sort());
  everywhere(f);

  f.out();
  assert.deepEqual([f.of(b)?.name?.name, f.of(b)?.assets, f.of(b)?.total_seconds], ['Ann', [b], 2], 'she has her name where she is left, and the seconds of that clip alone');
  assert.deepEqual(f.who().map(([, name]) => name).includes('Cas'), false, 'nobody is told of who is only in a clip that is out');
  assert.deepEqual(f.who().map(([id]) => id), whole.filter((p) => p[1] !== 'Cas').map(([id]) => id), 'who is left keeps their number');
  assert.equal(JSON.stringify([f.who(), presenceOfProject(f.store, 'film'), facesOfProject(f.store, 'film')]).includes(a), false, 'and no clip that is out is named');
  assert.deepEqual(presenceOfProject(f.store, 'film').names_open ?? [], [], 'a name that is out is not offered for somebody else');
  everywhere(f);

  // Somebody named meanwhile keeps that too.
  f.do('name_person', { person: f.of(d).id, name: 'Ben' });
  f.back();
  assert.deepEqual(f.who(), whole.map((p) => (p[2].includes(d) ? [p[0], 'Ben', p[2], p[3]] : p)));
  everywhere(f);
  f.store.close();
});

test('two he said are one stay one, and somebody he set apart stays apart, while the clip it was said on is out', () => {
  const f = film('links');
  const a = f.clip([[ANN], [ANN]], { folder: A });
  const hat = f.clip([[CAS], [CAS], [CAS]], { folder: A }); // the same person with a hat
  f.do('join_people', { person: f.of(hat).id, with: f.of(a).id });
  const [b, c] = [f.clip([[near(ANN)]], { folder: B }), f.clip([[near(CAS)]], { folder: B })];
  const like = f.clip([[DEE], [DEE]], { folder: A });
  const twin = f.clip([[near(DEE)], [DEE]], { folder: B });
  f.do('part_person', { person: f.of(like).id, asset: like });
  const whole = f.who();
  assert.equal(f.of(b), f.of(c));
  assert.notEqual(f.of(like), f.of(twin));

  f.out();
  assert.equal(f.of(b)?.id, f.of(c)?.id, 'she is one person still');
  assert.deepEqual([f.of(b).assets.sort(), f.of(twin).assets], [[b, c].sort(), [twin]]);
  everywhere(f);
  f.back();
  assert.deepEqual(f.who(), whole);
  f.store.close();
});

test('what an agent said of a numbered person is of the same person while a folder is out', () => {
  const f = film('numbers');
  f.clip([[ANN], [ANN], [ANN]], { folder: A });
  f.clip([[ANN], [ANN]], { folder: A });
  const b = f.clip([[BEN], [BEN]], { folder: B });
  const none = f.clip([[], [], []], { folder: B });
  const ben = f.of(b).id;
  f.store.addRangeFact(agentActor('lane-a'), 'film', { asset: none, from_s: 0, to_s: 2, kind: 'person', label: ben, note: 'his back, the same coat' });
  const of = () => presenceOfProject(f.store, 'film').unused.people.find((p) => p.id === ben)?.seconds;
  const was = of();
  assert.equal(was, 4);
  f.out();
  assert.equal(of(), was);
  f.store.close();
});
