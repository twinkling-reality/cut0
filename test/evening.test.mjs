// The evening around a clip: every clip a search hands to an agent says which happening it is of, how many clips and minutes that is, and
// where all of it is, in order.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { DAEMON } from '../src/store.mjs';
import { clipId, madeClip } from './moments-made.mjs';
import { mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';

const clock = (min) => `2024-06-01T${String(19 + Math.floor((30 + min) / 60)).padStart(2, '0')}:${String((30 + min) % 60).padStart(2, '0')}:00+02:00`;
let d; let token; let night;
before(async () => {
  d = await startTestDaemon('evening', { workFolders: false, claudeCode: false, fcpWatch: false }); const { store } = d;
  store.createProject(DAEMON, { id: 'lake', title: 'Made up' });
  night = Array.from({ length: 27 }, (_, i) => madeClip(store, 'lake', { n: i + 1, at: clock(Math.round((i * 44) / 26)), long: 20, ...(i === 13 ? { said: [[2, 'speaker-1', 'I bet you cannot reach the raft.']], heard: [[5, 7, 'laughter', 0.9]], seen: ['he falls off the jetty into the lake', 6] } : {}) }));
  madeClip(store, 'lake', { n: 90, at: '2024-06-03T09:00:00+02:00', long: 20, seen: ['a bus stands at the kerb', 3] });
  token = await mint(d, 'cutter', ['read']); await ownerPost(d, 'setting', { project: 'lake', name: 'share.speech', value: true });
});
after(() => d?.stop());
const ask = async (name, args) => { const r = await tool(d, token, name, args); assert.equal(r.status, 200, r.text.slice(0, 600)); return r.json; };
const read = (uri) => ask('read', { uri });
const ofNight = (x) => { assert.equal(x.asset, night[13]); const { id, ...h } = x.happening; assert.match(id, /^hp[0-9a-f]{10}$/); assert.deepEqual(h, { clips: 27, minutes: 44 }); return id; };

test('a hit brings its evening, whichever search gave it', async () => {
  const found = await ask('find', { project: 'lake', phrasings: ['somebody falls into the lake'] }); const id = ofNight(found.items[0]); assert.match(found.how, /cut0:\/\/happenings\/lake\/<id of its happening>/);
  const funny = await ask('find', { project: 'lake', phrasings: ['funny moments'] }); ofNight(funny.items[0]); ofNight(funny.laughs.best[0]);
  for (const [uri, key] of [['cut0://footage/lake?q=falls into the lake', 'matches'], ['cut0://footage/lake?q=falls into the lake&limit=3', 'matches'], ['cut0://footage/lake?view=laughs', 'laughs'], ['cut0://speech/lake?q=raft', 'hits']]) {
    const r = await read(uri); assert.equal(ofNight(r[key][0]), id, uri); assert.match(r.all_of_a_happening, /^cut0:\/\/happenings\/lake\/<id>/);
  }
  const all = await read(`cut0://happenings/lake/${id}`); assert.equal(all.clips_in_it, 27); assert.equal(all.minutes, 44);
  assert.deepEqual(all.clips.map((c) => c.asset), night, 'in the order they were filmed'); assert.equal(all.clips[13].what, 'he falls off the jetty into the lake'); assert.equal(all.clips[13].filmed, `${clock(22).slice(11, 19)}`);
});

test('a clip that is held back is in no count of its evening', async () => {
  await ownerPost(d, 'hold', { asset: night[2], hold: true });
  const { items: [one] } = await ask('find', { project: 'lake', phrasings: ['somebody falls into the lake'] }); assert.equal(one.happening.clips, 26);
  const all = await read(`cut0://happenings/lake/${one.happening.id}`); assert.ok(!JSON.stringify(all).includes(clipId(3)));
});
