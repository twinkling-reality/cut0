// "This clip shows them: who is it, and where else are they?" Which of somebody's clips are surely theirs and
// which only likely, so that a group of faces that took in somebody else does not read as one person.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, DAEMON, extractorActor, agentActor } from '../src/store.mjs';
import { centroidOf, clusterFaceDetections, faceRules } from '../src/face-groups.mjs';
import { facesOfProject } from '../src/faces.mjs';
import { loadProjectLabelContext } from '../src/clip-labels.mjs';
import { peopleOf, sureTracks } from '../src/people.mjs';
import { filmSaid, presenceOfProject } from '../src/presence.mjs';
import { queryFootage } from '../src/footage/query.mjs';
import { createWhereElseViews, whereElse } from '../src/where-else.mjs';
import { madeFilm, madeShoot } from './people-made.mjs';

const film = (name) => madeFilm(openStore, { DAEMON, extractorActor, agentActor }, path.join(tmpDir(`sure-${name}`), 'cut0.db'));
const face = (...v) => { const x = [...v, 0, 0, 0, 0, 0, 0, 0, 0].slice(0, 8); const n = Math.hypot(...x); return x.map((y) => y / n); };
const ANN = face(1);
const BEN = face(0, 1);
const TWIN = face(1, 0.55); // near enough to Ann to be taken for her
const again = (v, by = 0.1) => face(...v.map((x, i) => (i === 7 ? x + by : x)));
const owner = { owner: true, seen: () => true, shown: () => true };
const agent = { owner: false, seen: (_p, cls) => cls === 'D', shown: () => true };
const clipsOf = (list) => list.map((c) => c.clip);

test('in groups that hold two people, half and half or a few, no clip said to be sure is of the other, and most of theirs are found', () => {
  const tally = { sure: 0, wrong: 0, theirs: 0, found: 0 };
  const rules = faceRules(true).how;
  const most = (items) => { const n = new Map(); for (const x of items) n.set(x.who, (n.get(x.who) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0][0]; };
  for (const seed of [1, 2, 3]) {
    const list = madeShoot(seed, { look: 0.8, noise: 0.9, missed: 0.12 }).clips.flatMap((c) => c.frames.flatMap((f) => f.faces.map((x, i) => ({ asset: c.id, t: f.t, face_index: i, box: x.box, capture_quality: x.capture_quality, vec: Float32Array.from(x.print), who: x.who }))));
    const groups = clusterFaceDetections(list, { ...rules, arrange: (gs) => gs.map((tracks) => ({ tracks, own: tracks })) }).map((g) => g.own);
    for (let i = 0; i + 1 < groups.length; i++) {
      const [a, b] = [groups[i], groups[i + 1]];
      if (a.length < 4 || b.length < 2) continue;
      const others = groups.filter((g) => g !== a && g !== b && g.length > 1).map(centroidOf);
      for (const few of [a.length, Math.ceil(a.length / 5)]) {
        const mixed = [...a, ...b.slice(0, few)];
        for (const known of mixed.filter((t) => t.items.length >= 3).slice(0, 4)) {
          const sure = sureTracks(mixed, others, rules.sure, [known]);
          for (const t of mixed) {
            if (t === known) continue;
            const same = most(t.items) === most(known.items);
            if (same) tally.theirs++;
            if (!sure.has(t)) continue;
            tally.sure++;
            if (same) tally.found++; else tally.wrong++;
          }
        }
      }
    }
  }
  assert.ok(tally.sure > 500, JSON.stringify(tally));
  assert.equal(tally.wrong, 0, JSON.stringify(tally));
  assert.ok(tally.found / tally.theirs > 0.75, JSON.stringify(tally));
});

test('asked by a clip: who it is, the clips that are surely theirs and those only likely, the unused first', () => {
  const f = film('clip');
  const [a, b, c, d] = [f.clip([[ANN], [ANN], [ANN]]), f.clip([[again(ANN)], [ANN]]), f.clip([[TWIN], [TWIN]]), f.clip([[], [again(ANN, -0.1)], [ANN], [ANN], [ANN]])];
  const both = f.clip([[ANN, BEN], [ANN, BEN]]);
  f.clip([[BEN], [BEN], [BEN]]);
  const one = f.version('one', [[d, 1, 4]]);
  f.do('precedent', { kind: 'pick', branches: [one, f.version('two', [[b, 0, 1]])], pick: one });
  assert.equal(facesOfProject(f.store, 'film').clusters.find((p) => p.assets.includes(a)).assets.length, 5, 'the twin is in the group');

  const r = whereElse(f.store, 'film', { clips: [a], reader: agent });
  assert.equal(r.people.length, 1);
  const [ann] = r.people;
  assert.equal(ann.person, 'person-1');
  assert.deepEqual([clipsOf(ann.sure), clipsOf(ann.likely)], [[b, both, d], [c]]);
  assert.deepEqual(ann.sure.map((x) => x.in_film), [false, false, true]);
  assert.equal(r.line, 'Person 1: surely in 3 other clips (2 of them not in the film); only likely in 1 more clip (not in the film), to be looked at first.');

  // Two are in that clip, and nobody can tell which of them is meant until a second one says it.
  const two = whereElse(f.store, 'film', { clips: [both], reader: agent });
  assert.equal(two.people.length, 2);
  assert.match(two.line, /^2 people are in that clip: add at_s=<second>, or a second clip of the one you mean\./);
  assert.deepEqual(whereElse(f.store, 'film', { clips: [both, a], reader: agent }).people.map((p) => p.person), ['person-1']);

  // Told without being asked, it is said too.
  const three = f.version('three', [[a, 0, 3], [c, 0, 2]]);
  f.do('precedent', { kind: 'pick', branches: [three, one], pick: three });
  f.do('setting', { name: 'presence.say', value: true });
  assert.match(filmSaid(f.store, 'film', agent)[0], /\(5 s\): Person 1 in 5 s \(2 s of it only likely\)/);
  f.do('precedent', { kind: 'pick', branches: [three, one], pick: one });

  // The same of somebody known, by number or by name; a name is told to nobody who may not read it.
  f.do('name_person', { person: 'person-1', name: 'Ann' });
  assert.deepEqual(clipsOf(whereElse(f.store, 'film', { person: 'Ann', reader: owner }).people[0].likely), [c]);
  assert.equal(whereElse(f.store, 'film', { person: 'person-1', reader: agent }).people[0].name, undefined);
  assert.throws(() => whereElse(f.store, 'film', { person: 'Ann', reader: agent }), /nobody "Ann" is known/);

  // Every other answer about a person says it of the same clip.
  assert.deepEqual(facesOfProject(f.store, 'film').clusters[0].clips.filter((x) => x.likely).map((x) => x.asset), [c]);
  assert.equal(presenceOfProject(f.store, 'film').unused.people.find((p) => p.id === 'person-1').only_likely_s, 2);
  assert.deepEqual(peopleOf(f.store, 'film').inClip(c).map((x) => [x.id, x.name, x.likely]), [['person-1', 'Ann', true]]);
  // And no clip is called by somebody who is only likely in it.
  const names = loadProjectLabelContext(f.store, 'film', { isOwner: true });
  assert.deepEqual([b, c].map((id) => names.forAsset(id).label_parts.who ?? null), ['Ann', null]);
  const hits = queryFootage(f.store, 'film', { person: 'person-1' }, agent).matches;
  assert.deepEqual(hits.filter((h) => h.people?.some((p) => p.likely)).map((h) => h.asset), [c]);
  f.store.close();
});

test('what the owner said is sure: two he joined stay sure of both, and somebody he parted is in neither list', () => {
  const f = film('said');
  const HAT = face(0, 0, 1);
  const [a, b, c] = [f.clip([[ANN], [ANN]]), f.clip([[HAT], [HAT]]), f.clip([[TWIN], [TWIN]])];
  const [d, e] = [f.clip([[again(ANN)]]), f.clip([[again(HAT)]])];
  const who = (clip) => peopleOf(f.store, 'film').people.find((p) => p.assets.includes(clip)).id;
  f.do('join_people', { person: who(a), with: who(b) });
  f.do('part_person', { person: who(a), asset: c });
  const [ann] = whereElse(f.store, 'film', { clips: [a], reader: agent }).people;
  assert.deepEqual([clipsOf(ann.sure).sort(), ann.likely], [[b, d, e].sort(), []]);
  f.store.close();
});

test('a clip that is not there, is held, or shows no face is said to be so, and nothing held is named', () => {
  const f = film('none');
  const [a, b, empty] = [f.clip([[ANN], [ANN]]), f.clip([[ANN], [ANN]]), f.clip([[], []])];
  assert.throws(() => whereElse(f.store, 'film', { reader: agent }), /by clip .* or by person, one of the two/);
  assert.throws(() => whereElse(f.store, 'film', { clips: ['nowhere.mov'], reader: agent }), /no clip "nowhere.mov" in this film/);
  assert.equal(whereElse(f.store, 'film', { clips: [`${empty}`], reader: agent }).line, 'No face was found in that clip: cut0 cannot say who is there.');
  assert.deepEqual(whereElse(f.store, 'film', { clips: [`${a}.mov`], reader: agent }).people[0].sure.map((c) => c.clip), [b]);
  f.do('hold', { project: undefined, asset: b, hold: true });
  assert.equal(whereElse(f.store, 'film', { clips: [a], reader: agent }).line, 'Person 1: in no other clip.');
  assert.throws(() => whereElse(f.store, 'film', { clips: [b], reader: agent }), /no clip/);
  // The address the screen asks, and what it does not take.
  const route = createWhereElseViews({ store: f.store });
  assert.equal(route.route('/api/board/faces', new URLSearchParams(`project=film&clip=${a}`)).people[0].person, 'person-1');
  assert.throws(() => route.route('/api/board/faces', new URLSearchParams(`project=film&clip=${a}&end_s=3`)), /clip, at_s and person alone/);
  f.do('setting', { name: 'vision.faces', value: false });
  assert.match(whereElse(f.store, 'film', { clips: [a], reader: agent }).line, /finding faces is off for this film/);
  f.store.close();
});
