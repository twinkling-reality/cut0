// The board's model, in Node: the story read made into the film the chapters draw, the owner's pick
// shown before the daemon answers and the owner op it sends, what in the live stream reads the story
// again, and the stream's own parser. Everything here is pure; the page only draws it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, rng } from './helpers.mjs';
import { normalize, pickRead, createLive, sseParser, refusalWords, CanvasRefusal, beatsOf, storyParts, currentOf, frameAsk } from '../src/board/model.js';

const fixture = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'canvas-story.json'), 'utf8'));
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const refused = (line) => (e) => e instanceof CanvasRefusal && (line instanceof RegExp ? line.test(e.line) : e.line === line);
// A scene as the story read gives one, its film times derived by `film()` from the leaves' lengths.
const node = (id, name, len, children = [], extra = {}) => ({ id, name, duration_s: len, plays: { from: children.length ? 'scenes' : 'cut' }, choices: [], notes: [], working: [], children, preview: null, ...extra });
function film(children, extra = {}) {
  let t = 0;
  const place = (n, parent, depth) => {
    Object.assign(n, { parent, depth, film_in_s: t });
    if (n.children.length) { for (const c of n.children) place(c, n.id, depth + 1); n.duration_s = t - n.film_in_s; } else t += n.duration_s;
    n.film_out_s = t;
  };
  const root = node('film', 'Film', 0, children);
  place(root, null, 0);
  return { project: 'p', film: root, threads: [], proposals: [], earlier: [], working: [], unplaced: [], ...extra };
}

test('the read becomes a tree of parts, scenes and moments in film order, each with its versions and previews', () => {
  const f = normalize(fixture());
  assert.equal(f.project, 'film');
  assert.deepEqual(f.root.children.map((n) => n.name), ['Opening', 'Middle', 'Ending']);
  const oven = f.byId.get('sc5');
  assert.deepEqual([oven.depth, oven.parent, oven.index, oven.children.length, oven.in, oven.out], [2, 'sc2', 0, 3, 0, 7.4]);
  assert.deepEqual(oven.children.map((m) => [m.depth, m.parent]), [[3, 'sc5'], [3, 'sc5'], [3, 'sc5']]);
  assert.equal(oven.playing, 'b-ov-1', 'with nothing picked, the owner\'s cut plays');
  assert.equal(f.byId.get('sc6').playing, 'b-sq-1', 'a pick plays');
  assert.equal(f.byId.get('sc7-2').versions.length, 0);
  assert.deepEqual([f.byId.get('sc7-2').plays, f.byId.get('sc7-2').preview], ['nothing', null], 'an empty scene plays nothing');
  const shown = (p) => ({ status: p.status, url: p.url });
  assert.deepEqual(shown(f.byId.get('sc14-2').preview), { status: 'pending', url: null });
  assert.deepEqual(shown(f.byId.get('sc12').preview), { status: 'ready', url: '/media/fixture/c4.mp4' });
  const between = f.byId.get('sc12-3').versions;
  assert.deepEqual(between.map((v) => [v.id, v.held, v.preview?.url ?? null, v.preview?.status ?? null]), [
    ['b-lull-1', false, '/media/fixture/c2.mp4', 'ready'], ['b-lull-2', false, null, 'not made'], ['b-lull-3', false, null, null],
  ], 'a preview not made has no URL; one with no preview has none');
  // The owner's read never withholds a side; an agent's does, and that version is held.
  const agents = structuredClone(fixture());
  const opt = agents.film.children[1].children[2].choices[0].options[2];
  opt.side = { withheld: 'about media the owner holds' };
  const held = normalize(agents).byId.get('sc12-3').versions.find((v) => v.id === opt.id);
  assert.deepEqual([held.held, held.preview], [true, null], 'a held version shows no picture');
  const arr = f.byId.get('sc12').versions;
  assert.deepEqual([arr.find((v) => v.id === 'b-set-1').owner, arr.find((v) => v.id === 'b-set-1').writer], [true, null]);
  assert.deepEqual([arr.find((v) => v.id === 'b-set-2').owner, arr.find((v) => v.id === 'b-set-2').writer], [false, 'Pacing']);
  assert.equal(currentOf(f.byId.get('sc6')).id, 'b-sq-1', 'the version in the film is the one picked');
});

test('a read with nothing usable, or broken entries, is kept to what it can show', () => {
  for (const bad of [null, undefined, 'x', [], {}, { film: 'no' }, { film: { id: 'film', children: [null, 4, { name: 'no id' }] } }]) {
    const f = normalize(bad);
    assert.equal(f.root.children.length, 0);
    assert.deepEqual(beatsOf(f), []);
    assert.deepEqual(storyParts(f, beatsOf(f)), []);
  }
  const f = normalize({
    project: 'p',
    film: { id: 'film', children: [
      { id: 'a', name: '', film_in_s: 5, film_out_s: 2, children: [], choices: [{ id: 'versions:a', kind: 'versions', status: 'open', options: [{ id: 'v1', parent: 'v1' }, { id: 'v1' }, { id: 'v2', parent: 'v3' }, { id: 'v3', parent: 'v2', by: { lane: 'l', role: 'x', mark: { shape: 99 } } }] }] },
      { id: 'a', name: 'duplicate id', film_in_s: 0, film_out_s: 1, children: [] },
      { id: 'b', name: 'B', film_in_s: Number.NaN, film_out_s: 'z', children: 'no' },
    ] },
  });
  assert.deepEqual(f.root.children.map((n) => [n.id, n.name, n.in, n.out]), [['a', 'Untitled', 5, 5], ['b', 'B', 0, 0]], 'an end before the start is the start; a time that is not a number is 0');
  assert.deepEqual(f.byId.get('a').versions.map((v) => v.id), ['v1', 'v2', 'v3'], 'a repeated version id is kept once');
});

test('media comes only from the daemon itself: a path on its origin, never another host however it is written', () => {
  const urls = ['/media/fixture/c1.mp4', '/\\evil.example/a.mp4', '/\\/evil.example/d.mp4', '//evil.example/x.mp4', '/\t/evil.example/t.mp4', '/\n/evil.example/n.mp4',
    'https://evil.example/x.mp4', 'media/c1.mp4', '', 42, null];
  const f = normalize(film(urls.map((url, i) => node(`s${i}`, `S${i}`, 1, [], { preview: { status: 'ready', url } }))));
  assert.deepEqual(urls.map((u, i) => f.byId.get(`s${i}`).preview.url), ['/media/fixture/c1.mp4', ...Array(urls.length - 1).fill(null)]);
});

test('a pick shows at once, before the daemon answers, with the owner op it sends', () => {
  const read = fixture();
  const pick = pickRead(read, 'versions:sc12', 'b-set-3');
  assert.deepEqual(pick.op, { op: 'story_pick', project: 'film', choice: 'versions:sc12', option: 'b-set-3' });
  const f = normalize(pick.read);
  const arr = f.byId.get('sc12');
  assert.deepEqual([arr.choices[0].status, arr.playing], ['picked', 'b-set-3']);
  assert.deepEqual(arr.versions.map((v) => v.status), ['not picked', 'not picked', 'picked', 'not picked']);
  assert.ok(near(arr.out, 28.6 + 20.4) && near(f.byId.get('sc12-2').in, arr.out), 'a shorter version moves what comes after');
  // Another one after a pick names the pick it is instead of; where the read names none, it is refused.
  const again = fixture();
  assert.equal(pickRead(again, 'versions:sc6', 'b-sq-2').op.instead, 'k40');
  const walk = (n) => [...(n.choices ?? []), ...(n.children ?? []).flatMap(walk)];
  walk(again.film).find((c) => c.id === 'versions:sc6').ruling = null;
  assert.throws(() => pickRead(again, 'versions:sc6', 'b-sq-2'), refused('The square has a chosen version already.'));
  assert.throws(() => pickRead(read, 'versions:sc12', 'gone'), refused('That version is gone. Read the story again.'));
  assert.throws(() => pickRead(read, 'versions:nowhere', 'b1'), refused('That question is gone. Read the story again.'));
});

test('the frame of the film at a time is asked of the smallest scene that plays there, and of nothing else', () => {
  const ask = (of) => ({ preview: { request: { project: 'film', recipe: 'range', of }, id: 'v', status: 'not made' } });
  const f = normalize(film([
    node('a', 'A', 10, [node('a1', 'A1', 4, [], ask({ asset: 's1', in: '7007/2000', out: '8' })), node('a2', 'A2', 6)], ask({ asset: 's1', in: '3', out: '13' })),
    node('b', 'B', 5, [], ask({ branch: 'b7' })),
    node('c', 'C', 5),
  ]));
  assert.deepEqual(frameAsk(f, 1.25), { project: 'film', recipe: 'range', of: { asset: 's1', in: 4.7535, out: 4.8535 } }, 'the scene in the part');
  assert.deepEqual(frameAsk(f, 6).of, { asset: 's1', in: 9, out: 9.1 }, 'the part, where its scene has no preview');
  assert.deepEqual(frameAsk(f, 12.5).of, { branch: 'b7', in: 2.5, out: 2.6 }, 'a version from its start');
  assert.deepEqual([frameAsk(f, 16), frameAsk(f, 20), frameAsk(f, -1), frameAsk(f, null), frameAsk(null, 1)], [null, null, null, null, null], 'no scene plays there, or none can be asked');
});

test('live: what changes the story reads it again; what only shows work does not', () => {
  const live = createLive();
  let id = 0;
  const rec = (kind, change = 'created') => ({ event: 'call', data: { id: ++id, lane: 'lane-pacing', role: { role: 'pacing' }, records: { count: 1, list: [{ record: 'b9', change, kind }] } } });
  assert.equal(live.apply(rec('branch')).reread, true, 'a new version');
  assert.equal(live.apply(rec('scene_proposal')).reread, true, 'a proposed change to the scenes');
  assert.equal(live.apply(rec('decision', 'changed')).reread, true);
  assert.equal(live.apply(rec('claim')).reread, false, 'a finding is work, not story');
  assert.equal(live.apply(rec('branch', 'read')).reread, false, 'reading a version changes nothing');
  assert.equal(live.apply(rec('precedent', 'pushed')).reread, false);
  assert.equal(live.apply({ event: 'call', data: { id: ++id, lane: 'lane-elsewhere', records: { count: 1, list: [{ record: 'b9', change: 'created', kind: 'branch' }] } } }).reread, true, 'a version made by a lane off the canvas still changes the story');
  assert.equal(live.apply({ event: 'event', data: { kind: 'role_join' } }).reread, false);
  for (const kind of ['scene', 'scene_proposal', 'thread', 'scene_work', 'answer']) assert.equal(live.apply({ event: 'event', data: { kind } }).reread, true, kind);
  // A version saved in a folder cut0 follows is no call and no event: the folders' state says that one came or changed.
  const folders = (mark) => live.apply({ event: 'work_folders', data: { on: 1, versions: 3, mark } }).reread;
  assert.deepEqual([folders('one'), folders('one'), folders('two'), folders('two')], [false, false, true, false]);
  assert.equal(live.apply({ event: 'resync', data: {} }).reread, true);
  assert.equal(live.apply({ event: 'hello', data: { resumed: false } }).reread, false, 'the first hello comes with the first read');
  assert.equal(live.apply({ event: 'hello', data: { resumed: true } }).reread, false);
  assert.equal(live.apply({ event: 'hello', data: { resumed: false } }).reread, true, 'a later hello that could not resume missed something');
});

test('the stream parser reads Server-Sent Events as the WHATWG parser does, at any chunk boundary', () => {
  const text = '﻿: hi\r\nretry: 2000\r\nid: a-1-2\r\nevent: hello\r\ndata: {"line":"x"}\r\n\r\n'
    + 'id: a-1-3\nevent: call\ndata: {"id":3,\ndata: "two":2}\n\n'
    + ': keep-alive\n\n'
    + 'event: running\rdata: {"running":[]}\r\r'
    + 'data\n\n'
    + 'retry: soon\nid: has\u0000null\n\n'
    + 'event: lost\n';
  const want = [
    { event: 'hello', data: '{"line":"x"}', id: 'a-1-2' },
    { event: 'call', data: '{"id":3,\n"two":2}', id: 'a-1-3' },
    { event: 'running', data: '{"running":[]}', id: 'a-1-3' },
    { event: 'message', data: '', id: 'a-1-3' },
  ];
  const whole = [];
  const p = sseParser((m) => whole.push(m));
  p.push(text);
  assert.deepEqual(whole, want);
  assert.equal(p.lastId(), 'a-1-3', 'an id with a null in it is ignored');
  assert.equal(p.retry(), 2000, 'a retry that is not digits is ignored');
  const r = rng(3);
  for (let round = 0; round < 200; round++) {
    const got = [];
    const q = sseParser((m) => got.push(m));
    let i = 0;
    while (i < text.length) { const n = 1 + r.int(7); q.push(text.slice(i, i + n)); i += n; }
    assert.deepEqual(got, want, `round ${round}`);
  }
});

test('the real read: the scene as it plays beside the agents\' versions, never chosen; previews asked for since the read; refusals in the owner\'s words', () => {
  const agent = { lane: 'lane-pace', role: 'pacing', name: 'pacing' };
  const option = (id, extra = {}) => ({ id, by: agent, duration_s: 2, preview: { request: { project: 'film', recipe: 'range', of: { branch: id } }, id: `v-${id}`, status: 'not made' }, ...extra });
  const read = film([
    node('m', 'Middle', 3, [], { preview: { request: { project: 'film', recipe: 'range', of: { asset: 'a1', in: '0', out: '3' } }, id: 'v-m', status: 'not made' },
      choices: [{ id: 'versions:m', kind: 'versions', status: 'open', options: [option('b1'), option('b2')] }] }),
    node('e', 'Ending', 2, [], { choices: [{ id: 'versions:e', kind: 'versions', status: 'open', options: [option('b3', { by: { owner: true } })] }] }),
  ], { working: [{ lane: 'lane-pace', by: agent, scene: 'm' }] });
  const f = normalize(read);
  const m = f.byId.get('m');
  assert.deepEqual(m.versions.map((v) => [v.id, v.owner, v.now === true]), [['m:now', true, true], ['b1', false, false], ['b2', false, false]]);
  assert.equal(m.playing, 'm:now', 'what plays now is heard first');
  assert.equal(m.choices[0].versions.length, 2, 'the choice itself holds only its options');
  assert.deepEqual(m.versions[1].preview.ask, { project: 'film', recipe: 'range', of: { branch: 'b1' } });
  assert.deepEqual(f.byId.get('e').versions.map((v) => v.id), ['b3'], 'an option of the owner\'s own is the owner\'s version');
  assert.throws(() => pickRead(read, 'versions:m', 'm:now'), refused('That version is gone. Read the story again.'));
  // Asked for since the read: pending, then ready with a URL signed until exp; of two ready URLs, the one that expires later.
  const exp = 1797378433;
  const made = new Map([['v-m', { status: 'ready', url: `/media/preview/v-m?exp=${exp}&sig=x` }], ['v-b1', { status: 'none', url: null }]]);
  const g = normalize(read, made);
  assert.deepEqual([g.byId.get('m').preview.status, g.byId.get('m').preview.exp, g.byId.get('m').versions[0].preview.url], ['ready', exp, `/media/preview/v-m?exp=${exp}&sig=x`]);
  assert.deepEqual([g.byId.get('m').versions[1].preview.status, g.byId.get('m').versions[1].preview.url], ['none', null]);
  const caught = structuredClone(read);
  caught.film.children[0].preview = { ...caught.film.children[0].preview, status: 'ready', url: '/media/preview/v-m?exp=1&sig=y' };
  assert.equal(normalize(caught, made).byId.get('m').preview.url, `/media/preview/v-m?exp=${exp}&sig=x`, 'the fresh URL wins over the read\'s older one');
  caught.film.children[0].preview.url = `/media/preview/v-m?exp=${exp + 60}&sig=z`;
  assert.equal(normalize(caught, made).byId.get('m').preview.url, `/media/preview/v-m?exp=${exp + 60}&sig=z`, 'a newer read wins in turn');
  const off = structuredClone(read);
  off.film.children[0].preview = { id: 'v-m', status: 'ready', url: 'https://elsewhere.example/v.mp4' };
  assert.equal(normalize(off).byId.get('m').preview.url, null, 'never from another origin');
});

test('a refusal is told in the page\'s own words, from what the owner did and why cut0 refused, never from the daemon\'s line rewritten', () => {
  // Lanes named after common words, inside each other, and markup: none of it reaches the line.
  const lanes = ['cut', 'scenes', 'a', 'e', 'music', 'mus', '<img src=x onerror=alert(1)>', 'merge'];
  const agents = lanes.map((lane, i) => ({ lane, role: lane, name: i % 2 ? `<b>${lane}</b>` : 'You' }));
  const f = normalize(film([node('sc1', 'The cut', 1), node('sc2', 'Scenes & music', 2)], {
    working: agents.map((by, i) => ({ lane: by.lane, by, scene: i % 2 ? 'sc1' : 'sc2' })),
    threads: [{ id: 'th1', name: 'Music', film: [], by: agents[4] }],
  }));
  const ops = [
    [{ op: 'scene', action: 'merge', scenes: ['sc1', 'sc2'] }, 'merge "The cut" and "Scenes & music"'],
    [{ op: 'scene', action: 'split', scene: 'sc2', at_s: 1 }, 'split "Scenes & music"'],
    [{ op: 'scene', action: 'order', scene: 'film', children: ['sc2', 'sc1'] }, 'move the scene'],
    [{ op: 'precedent', kind: 'note', text: 'x', scene: 'sc1' }, 'keep your note'],
    [{ op: 'story_pick', choice: 'versions:sc1', option: 'b1' }, 'play that version'],
    [{ op: 'scene_answer', proposal: 'sp1', answer: 'accept' }, 'take the change'],
    [{ op: 'scene_answer', proposal: 'sp1', answer: 'decline' }, 'decline the change'],
    [{ op: 'scene', action: 'merge', scenes: ['sc9', 'sc1'] }, 'merge a scene and "The cut"'],
  ];
  const why = [
    [{ status: 409 }, 'It does not fit the story as it is now.'],
    [{ status: 404 }, 'What it names is no longer there; the story is shown as it is now.'],
    [{ status: 410 }, 'What it names is no longer there; the story is shown as it is now.'],
    [{ status: 403 }, 'That is not open to change here.'],
    [{ status: 429 }, 'cut0 is busy. Try again in a moment.'],
    [{ status: 422 }, 'cut0 cannot do that as it stands.'],
    [{ status: 422, problems: [{ field: 'text', why: 'secret' }] }, 'A key cut0 keeps secret was in the text. Take it out and send it again.'],
    [{ status: 422, problems: [{ field: 'text', why: 'own_key' }] }, 'A chat\'s key was in the text. Take it out and send it again. If anyone saw it, disconnect that chat and connect it again.'],
    [{ status: 422, problems: [{ field: 'text', why: 'own_link' }] }, 'A link that opens cut0 as you was in the text. Take it out and send it again.'],
    [{ status: 422, problems: [{ field: 'text', why: '<script>' }] }, 'cut0 cannot do that as it stands.'],
    [{ status: 0 }, 'cut0 cannot do that as it stands.'],
  ];
  for (const [op, what] of ops) {
    for (const [refused, reason] of why) {
      const line = refusalWords(op, refused, f);
      assert.equal(line, `cut0 did not ${what}. ${reason}`);
    }
  }
  // A daemon line never reaches it, whatever it holds.
  const daemon = 'Refused: merge scenes that each play a cut, not both: {"op": "precedent"} by lane music <img src=x>';
  assert.equal(refusalWords(ops[0][0], { status: 422, line: daemon, problems: [{ field: 'scenes', fix: daemon }] }, f), 'cut0 did not merge "The cut" and "Scenes & music". cut0 cannot do that as it stands.');
  assert.equal(refusalWords(null, null, f), 'cut0 did not do that. cut0 cannot do that as it stands.');
});

test('a pick as the daemon sends it: the version picked, by its branch or by its option, is the one in the film', () => {
  const agent = { lane: 'lane-pace', role: 'pacing', name: 'pacing' };
  const options = [{ id: 'b1', branch: 'b1', by: agent, duration_s: 2 }, { id: 'b2', branch: 'b2', by: agent, duration_s: 3 }];
  const picked = (version) => normalize(film([node('m', 'Middle', 2, [], { plays: { from: 'pick', version, ruling: 't9' }, choices: [{ id: 'versions:m', kind: 'versions', status: 'picked', options }] })])).byId.get('m').playing;
  assert.equal(picked({ branch: 'b2' }), 'b2');
  assert.equal(picked({ decision: 'd1', option: 'b1' }), 'b1');
  assert.equal(picked('b1'), 'b1', 'a bare id as it is');
  assert.equal(picked({ branch: 'b9' }), null, 'a branch not among the versions is none of them');
  // The page's own pick writes the daemon's shape, so the read after it agrees.
  const read = film([node('m', 'Middle', 2, [], { plays: { from: 'cut' }, choices: [{ id: 'versions:m', kind: 'versions', status: 'open', options }] })]);
  const after = pickRead(read, 'versions:m', 'b2').read;
  assert.deepEqual(after.film.children[0].plays, { from: 'pick', version: { branch: 'b2' } });
  assert.equal(normalize(after).byId.get('m').playing, 'b2');
});

test('a preview URL with no expiry in it is never taken as expired', () => {
  const read = film([node('m', 'Middle', 2, [], { preview: { id: 'v-m', status: 'ready', url: '/media/fixture/c1.mp4' } })]);
  assert.equal(normalize(read).byId.get('m').preview.exp, null);
  read.film.children[0].preview.url = '/media/preview/v-m?exp=&sig=x';
  assert.equal(normalize(read).byId.get('m').preview.exp, null);
  read.film.children[0].preview.url = '/media/preview/v-m?exp=1797378433&sig=x';
  assert.equal(normalize(read).byId.get('m').preview.exp, 1797378433);
});

test('the parts in film order: each with its first picture to come, a part not built yet after the film', () => {
  const read = film([
    node('p1', 'One', 2, [node('s1', 'S1', 1, [], { preview: { id: 'v-s1', status: 'ready', url: '/media/fixture/c1.mp4' } }), node('s2', 'S2', 1)]),
    node('p2', 'Two', 3, [], { preview: { id: 'v-p2', status: 'not made' } }),
    node('p3', 'Planned', 0, [], { plays: { from: 'nothing' } }),
    node('p4', 'Four', 1),
  ]);
  const f = normalize(read);
  const beats = beatsOf(f);
  assert.deepEqual(beats.map((b) => b.key), ['scene:s1', 'scene:s2', 'scene:p2', 'scene:p3', 'scene:p4'], 'a scene playing nothing before one that plays keeps its place');
  const parts = storyParts(f, beats, (it) => !!it.node.preview?.id);
  assert.deepEqual(parts.map((p) => [p.id, p.built, p.pic?.key ?? null]), [['p1', true, 'scene:s1'], ['p2', true, 'scene:p2'], ['p4', true, null]], 'a part that plays nothing with no version and nothing waiting is not drawn');
  const waiting = storyParts(f, beats, (it) => !!it.node.preview?.id, new Set(['p3']));
  assert.deepEqual(waiting.map((p) => [p.id, p.built, p.pic?.key ?? null]), [['p1', true, 'scene:s1'], ['p2', true, 'scene:p2'], ['p3', false, null], ['p4', true, null]], 'with a plan or a change waiting at it, it is drawn in its place');
});
