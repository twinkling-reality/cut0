// `cut0 kit begin`: the one command between "use cut0" and a first cut. Its page of a small made-up film, with nothing on it
// that the agent may not have; the picture pages, which show no second that is held back; a film of four hundred clips, whose
// page is no longer than that of thirty; the person's message, kept wish by wish; and the way there: no question yet, a
// question that waits, a no, and the yes that lets it go on by itself.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CLIPS, P, harbourFilm, idOf } from './footage-told-made.mjs';
import { ROOT, boardGet, makeMedia, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { runKit } from './kit-film.mjs';
import { cut0, freePort, ok } from './loop-made.mjs';
import { beginIn, enough } from '../src/kit/begin.mjs';
import { songNamed } from '../src/as-agreed.mjs';
import { layStory } from '../src/kit/lay.mjs';
import { memoryShort } from '../src/kit/pace.mjs';
import { wishesIn, MOST_WISH, MOST_WISHES } from '../src/kit/asked.mjs';
import { MOST, pageOf } from '../src/kit/begin-page.mjs';
import { choose, layPages, secondsOf } from '../src/kit/pages.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { OWNER } from '../src/refusal.mjs';

const begin = (f, ...args) => { const r = runKit(['begin', f.dir, '--data', f.data, '--keys', path.join(f.root, 'keys'), ...args]); assert.equal(r.code, 0, r.err); return r.out; };
const SAID = Object.values(CLIPS).flatMap((c) => (c.says ?? []).map(([, , text]) => text));
const pagesIn = (f) => fs.readdirSync(path.join(f.dir, 'frames')).filter((n) => n.endsWith('.jpg')).sort();
// How many points of a page, looked at from afar, are as white as what is held back in the made-up film.
const white = (file) => [...execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', file, '-vf', 'scale=iw/40:ih/40:flags=area,format=gray', '-f', 'rawvideo', '-'])].filter((v) => v > 235).length;

test('a clip whose file is damaged is named on it, and the page is no longer than it may be', () => {
  const f = harbourFilm(); const store = openStore(path.join(f.data, 'cut0.db')); const env = extractorActor('motion', 'made', 'test');
  for (const name of ['jetty', 'talk', 'far']) { const asset = idOf(CLIPS[name].n); store.observe(store.startRun(env, P, { asset }), [{ name: 'picture.damage', about: { asset }, value: { spans: [[2, 4], [5, 6]], lost_s: 3, of_s: 6 } }]); } store.close();
  const page = begin(f); assert.match(page, /^- Damaged, fetch again: (?:(?:jetty|talk|far)(?:, )?){3}\.$/m);
  const letters = page.replaceAll(f.dir, '.').replaceAll(ROOT, '.').length; assert.ok(letters < 4900, `${letters} letters`);
});

test('one page says all that a first cut needs, and nothing the agent may not have', () => {
  const f = harbourFilm(); const page = begin(f);
  assert.match(page, /^Harbour: 9 clips and 1 song, filmed on 2 days\. The film is harbour in cut0\./);
  // The paths of the folder and of cut0 are as long as this Mac makes them.
  const letters = page.replaceAll(f.dir, '.').replaceAll(ROOT, '.').length; if (process.env.TELL) fs.writeFileSync(process.env.TELL, page); assert.ok(letters < 4900, `${letters} letters`);
  assert.match(page, /^Put cut0 run before ffmpeg and other heavy commands: the chats here take turns\.$/m);
  assert.match(page, /^What could come next, and why: cut0:\/\/links\/harbour\?asset=#<number>&t=<second>\. /m); assert.doesNotMatch(page, /waits_for_person/);
  // What only the person can allow is asked for at once, and nothing waits for it.
  assert.match(page, /^- "May I read what people say in your footage\? The words leave this Mac\." It is off, also where they wrote that you may: only they can turn it on, in cut0: Settings, Permissions/m);
  assert.match(page, /all at once, and go on: nothing below waits for it\./);
  // How a stretch that is heard is said, with the longest talk of this film.
  assert.match(page, /such a stretch is heard whole in the film with "talk, 1\.2-4, hear" as its line\./);
  assert.match(page, /^- In a0000000000000009 somebody asks, at 3 to 4\.5 s, that it stays out of the video\./m);
  for (const text of SAID) assert.ok(!page.includes(text), text);
  assert.doesNotMatch(page, /held\.mp4|^held |secret|vault|Behind the shutter/m, 'a clip that is held back is told to nobody, nor what is in the held part of another');
  // Each clip on a line, with what is known of it.
  assert.match(page, /^jetty #\d+ 07:12 6s \| 2 people, A boat leaves the jetty\. \| laughs 0\.5 \| words unread \| same moment: far 0-4 \| best 3-6$/m);
  assert.match(page, /^small #\d+ 07:12 6s \| the same footage as jetty$/m);
  assert.match(page, /^talk #\d+ 10:05 6s \| upright, 1 person, kitchen \| they talk 1\.2-4 \| best /m);
  assert.match(page, /^asks #\d+ 11:20 6s \| ASKS TO STAY OUT \| /m);
  assert.match(page, /^partly #\d+ 6s \| HELD BACK 2-4: no shot may show it \| /m);
  assert.match(page, /^song 48s \| 96 bpm, a bar is 2\.5 s from 0 \| BIG 10-30 \| parts at 0 \(-28 dB\), 10 \(-14 dB\), 30 \(-20 dB\) \| stops 29-30 \| drops 10 \| lifts 20\? \| fades from 40, over at 44\.9$/m);
  // What the film is, is theirs to say: it is asked for in one line, and a song that nobody named is in no command.
  assert.match(page, /^- "What is the film about, in a sentence\? Which parts, in which order\? Which song\?", unless they said it\. For their yes on the Film page: cut0 call propose '\{"project":"harbour","story_plan":\{/m);
  assert.match(page, /^cut0 knows of no song they want, so none is in it\. With one, begin: song <its name>, <length> s, big at <when> s$/m);
  // The next command as it is typed, with this film's clips in it, and no clip that asks to stay out.
  const story = /run cut0 kit lay \. - --make --name cut-1 <<'STORY'\n([^]*?)\nSTORY$/m.exec(page)[1].split('\n');
  assert.deepEqual(story.slice(0, 3), ['film <how long it is> s', '# <the name of the first part>', 'jetty, 3-6 | <why it is here>']);
  assert.ok(!story.some((l) => /^(asks|partly|held)/.test(l)), story.join());
  // With the words turned on, they are on it, and nothing is asked for but the clip that asks to stay out.
  const shared = begin(harbourFilm({ share: ['share.speech', 'share.frames'] }));
  assert.match(shared, /says 1\.2-2\.4 "Look at that bird\." 2\.8-4 "It took my bread\."/);
  assert.doesNotMatch(shared, /May I|Nobody may hear this/);
  assert.doesNotMatch(shared, /Look only when they allow it/);
});

test('a file that could not be read is in no list, and the page says that one is missing until it was read', () => {
  const f = harbourFilm(); const store = openStore(path.join(f.data, 'cut0.db'));
  const gone = (failed) => { const { id } = store.enqueueJob({ project: P, ref: `${f.dir}/Footage`, kind: 'scan' }); store.startJob(id); store.finishJob(id, 'done', { data: { files: 11, failed, left: failed ? [{ name: 'quokka77.mov', why: 'other' }] : [] } }); };
  gone(2); gone(1); const page = begin(f); assert.match(page, /^1 file in the folder could not be read and is in none of these lists: see which of the folder's files is not here, and tell the person\.$/m); assert.doesNotMatch(page, /quokka77/);
  gone(0); store.close(); assert.doesNotMatch(begin(f), /could not be read/);
});

test('the pictures: each second that may be seen on one page, one that is held back since is gone with its page', () => {
  const f = harbourFilm(); const page = begin(f);
  assert.deepEqual(pagesIn(f), ['all-1.jpg']); assert.match(page, /frames\/all-1\.jpg: one page with every clip in a few stills/);
  const file = path.join(f.dir, 'frames', 'all-1.jpg'); assert.equal(white(file), 0, 'the held part is white, and nothing else is');
  const made = fs.statSync(file).mtimeMs; begin(f); assert.equal(fs.statSync(file).mtimeMs, made, 'one that stands is not made again');
  const kept = JSON.parse(fs.readFileSync(path.join(f.dir, 'frames', '.pages.json'), 'utf8'))['all-1.jpg'].shows;
  assert.deepEqual(kept.map(([m]) => m).includes(idOf(CLIPS.held.n)), false);
  assert.ok(kept.find(([m]) => m === idOf(CLIPS.partly.n))[1].every((t) => t < 2 || t >= 4));
  // One day has a page of its own, with a line for each clip.
  const day = begin(f, '--day', '2026-07-05'); assert.match(day, /^cut #\d+ 08:00/m); assert.doesNotMatch(day, /^jetty #\d+ 07:12/m); assert.ok(pagesIn(f).includes('2026-07-05-1.jpg'));
  // The person holds back one more: no page shows it from the next time on.
  const store = openStore(path.join(f.data, 'cut0.db')); store.hold(DAEMON, { asset: idOf(CLIPS.cut.n), hold: true, project: P }); store.close();
  const next = begin(f); assert.doesNotMatch(next, /^cut #\d+ 08:00/m); assert.deepEqual(pagesIn(f), ['all-1.jpg'], 'the page of the day showed it');
  assert.ok(!fs.readFileSync(path.join(f.dir, 'frames', '.pages.json'), 'utf8').includes(idOf(CLIPS.cut.n)));
});

test('what is measured for the owner alone is not on the page an agent gets, not even as something that happens', () => {
  const f = harbourFilm(); const store = openStore(path.join(f.data, 'cut0.db')); const asset = idOf(CLIPS.jetty.n);
  const heard = (cls, at) => store.observe(store.startRun(extractorActor('sound', 'made', cls), P, { asset }), [{ about: { asset }, name: 'sound.windows', class: cls, value: { windows: Array.from({ length: 6 }, (_, t) => ({ t, d: 1, speech: 0, top: t === at ? [['laughter', 0.9]] : [['water', 0.8]] })) } }]);
  heard('D', 4); assert.match(begin(f), /^jetty .*laughs 4/m, 'what they may know is there');
  heard('N', 4); assert.doesNotMatch(begin(f), /^jetty .*laughs/m);
  store.close();
});

test('no second of a still falls into what is held back, also where it is rounded', () => {
  for (const hold of [[[2, 4]], [[0, 5.04]], [[5.96, 6]], [[0.02, 5.98]], [[1, 2], [3, 4.44]]]) for (const n of [1, 2, 5, 8]) for (const t of secondsOf({ seconds: 6, hold }, n)) assert.ok(t >= 0 && t <= 6 && !hold.some(([a, b]) => t >= a && t < b), `${t} of ${JSON.stringify(hold)}`);
  assert.deepEqual(secondsOf({ seconds: 6, hold: [[0, 6]] }, 3), []);
});

// The page as the command makes it, on a Mac whose memory is, or is not, short: how full this one is changes nothing here.
const pageOn = async (f, short = false) => { const store = openStore(path.join(f.data, 'cut0.db'), { readOnly: true }); return (await beginIn(f.dir, { open: () => ({ store, project: P, films: [P], close: () => store.close() }), keyDir: path.join(f.root, 'keys'), waitMs: 0, short: async () => short })).line; };

test('a folder of which nothing is there yet: where the memory is short, that is said, and not to ask again in seconds', async () => {
  const root = tmpDir('kit-begin-short'); const dir = path.join(root, 'film'); const data = path.join(root, 'data'); fs.mkdirSync(dir); fs.mkdirSync(data);
  const store = openStore(path.join(data, 'cut0.db')); store.createProject(DAEMON, { id: P, title: 'Harbour' }); store.enqueueJob({ project: P, ref: dir, kind: 'scan', data: { folder: dir } });
  try {
    const f = { dir, data, root }; const lay = (short) => layStory(store, P, dir, 'film 25 fps\nA\njetty, 1-2 | it begins', { short: async () => short }).then(() => null, (e) => e.message);
    assert.match(await pageOn(f), /has none of its clips yet: on a Mac that is new to it, or full, that takes some minutes\. Run this beside your work/);
    assert.match(await pageOn(f, true), /has none of its clips yet: this Mac is short of memory, so cut0 lists the clips and looks into none of them, and hears no song, until some is free\. .* Tell the person: closing an app they do not need now helps\. Run this beside your work/);
    assert.match(await lay(false), /none of its clips yet\. Ask again in a few seconds\.$/); assert.match(await lay(true), /none of its clips yet\. Now this Mac is short of memory, .* helps\.$/);
  } finally { store.close(); }
  // As the line for all heavy work asks it: the level the system gives, or less free than is kept free here.
  const mac = { cores: 8, memory_gb: 16 }; const keys = path.join(root, 'keys'); const short = (read) => memoryShort(keys, { mac, read: async () => read });
  assert.deepEqual([await short({ level: 60, pressure: 1 }), await short({ level: 60, pressure: 2 }), await short({ level: 1, pressure: 1 }), await short({ level: null, pressure: null })], [false, true, true, false]);
});

test('what they agreed to is on the page and in the command, and only the rest is asked for', async () => {
  const nice = (more) => harbourFilm({ share: ['share.speech', 'share.frames'], more: ({ store }) => more(store) }); const told = async (more) => { const page = await pageOn(nice(more)); return { page, asks: /^- "((?:What|Which)[^"]*)"/m.exec(page)?.[1] ?? null, story: /<<'STORY'\n([^]*?)\nSTORY$/m.exec(page)[1].split('\n').slice(0, 2) }; };
  const plan = (store, who, x) => store.setStoryPlan(who, P, { premise: 'A boat that comes home.', parts: [], songs: [], ...x }); const chat = { actor: 'chat-1', type: 'agent' }; const whole = { parts: [{ name: 'Out', order: 1 }, { name: 'Home', order: 2 }], songs: [{ title: 'Song' }] };
  // All of it is agreed to: nothing is asked, and the command begins with their song and their first part.
  const all = await told((store) => plan(store, OWNER, whole)); assert.equal(all.asks, null); assert.deepEqual(all.story, ['song song, <how long the film is> s, big at <when in the film> s', '# Out']);
  assert.match(all.page, /^WHAT THEY ASKED FOR\nStory & songs plan \(agreed by owner\): "A boat that comes home\."\. Parts \(2\): Out, Home\. Songs \(1\): Song\.$/m); assert.doesNotMatch(all.page, /so none is in it/);
  // Only what it is about: the rest is asked for. A song they named in the chat is theirs too, one they do not want is not.
  assert.equal((await told((store) => plan(store, OWNER, {}))).asks, 'Which parts, in which order? Which song?');
  const say = (text) => (store) => { store.addPrecedent({ actor: 'relayed', type: 'agent', relayed_by: 'chat-1' }, P, { kind: 'note', scope: 'item', text, words_kind: 'verbatim' }); };
  const named = await told(say('with the song "song", please')); assert.equal(named.asks, 'What is the film about, in a sentence? Which parts, in which order?'); assert.match(named.story[0], /^song song, /);
  const not = await told(say('do not use song')); assert.match(not.asks, /Which song\?$/); assert.equal(not.story[0], 'film <how long it is> s');
  // One that an agent wrote waits for them: they are asked to look at it, and it is no word of theirs.
  const waits = await told((store) => plan(store, chat, whole)); assert.equal(waits.asks, null); assert.deepEqual(waits.story, ['film <how long it is> s', '# <the name of the first part>']); assert.match(waits.page, /^- "A story is proposed on your Film page\. Is it yours\?" They agree to it there, with Use This Story\.$/m);
  assert.match(waits.page, /^Story & songs plan \(proposed, not yet confirmed\): /m);
  // What they said it is about stands beside a story that an agent proposed, and beside a plan of theirs that is older.
  const said = (store) => store.setProjectPremise(OWNER, P, { premise: 'Two days in the harbour.' });
  for (const more of [(store) => { said(store); plan(store, chat, whole); }, (store) => { plan(store, OWNER, whole); said(store); }]) assert.match((await told(more)).page, /^What it is about: "Two days in the harbour\."$/m);
  assert.doesNotMatch((await told((store) => { said(store); plan(store, OWNER, whole); })).page, /What it is about/);
  // One they agreed to that is not in the folder is asked for by its name, and no other one stands in for it.
  const away = await told((store) => plan(store, OWNER, { ...whole, songs: [{ title: 'Low Tide' }] })); assert.equal(away.asks, null); assert.equal(away.story[0], 'film <how long it is> s');
  assert.match(away.page, /^- "Where is the song Low Tide\?" They agreed to it, and it is not in this folder\.$/m); assert.match(away.page, /^Their song is not here yet, so none is in it\. With it, begin: song /m);
  // What they keep to themselves is told to no agent, and the song it names is not named by the page.
  const own = await told((store) => store.addPrecedent(OWNER, P, { kind: 'note', scope: 'item', text: 'with the song song', class: 'P' })); assert.match(own.asks, /Which song\?$/); assert.equal(own.story[0], 'film <how long it is> s');
});

test('what is still being read, and whether to wait for it', async () => {
  const at = (s) => new Date(Date.now() - s * 1000).toISOString(); const reading = (ago, done) => ({ more: ({ store }) => { for (const [i, kind] of ['vision', 'speech', 'loudness', 'music'].entries()) { const { id } = store.enqueueJob({ project: P, ref: idOf(1 + i), kind }); store.db.prepare('UPDATE main.jobs SET created = ?, status = ?, ended = ? WHERE id = ?').run(at(ago), i < done ? 'done' : 'queued', i < done ? at(20) : null, id); } } });
  const still = (page) => /^STILL BEING READ\n([^]*?)\n\n/m.exec(page)[1]; const says = async (...x) => still(await pageOn(harbourFilm(reading(...x))));
  assert.equal(await says(3, 0), 'Not known yet of the clips: what is seen in them (1), how loud they are (1), when somebody talks (1). A song is listened to for its beats.\nIt began just now. Look at the pictures first, then run this again before you lay the story: what is missing is on it then.');
  assert.match(await says(900, 0), /\nNothing of it was finished in the last minutes: this Mac is busy with other things\. Do not wait: go on with the pictures and what is here\.$/);
  // With no memory free nothing goes on, whatever the pace was: they are told the one thing that helps.
  assert.match(still(await pageOn(harbourFilm(reading(900, 2)), true)), /^Not known yet of the clips: how loud they are \(1\)\. .*\nNow this Mac is short of memory, so cut0 lists the clips and looks into none of them, and hears no song, until some is free\. Then it goes on by itself\. Tell the person: closing an app they do not need now helps\. Do not wait for it: go on with the pictures and what is here\.$/);
  assert.match(await says(900, 2), /^Not known yet of the clips: how loud they are \(1\)\. .*\nAbout 3 minutes to go\. Look at the pictures, then run this again before you lay the story: what is missing is on it then\.$/);
  // A song alone is no reason to look twice: `lay` waits for it.
  const song = harbourFilm({ more: ({ store, dir }) => { const id = idOf(90); store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id, path: path.join(dir, 'Tide.wav'), type: 'audio', probe: { duration: 50, audio: 'pcm_s16le' } }); store.enqueueJob({ project: P, ref: id, kind: 'music' }); } });
  assert.match(begin(song), /^STILL BEING READ\nNot known yet of the clips: nothing that a first cut needs\. Of the songs, their beats: Tide\. The command that lays the cuts waits for them by itself\.\n\n/m);
});

// A film as the page is given it: clips over some days.
const shoot = (n, days) => Array.from({ length: n }, (_, i) => { const day = `2026-07-${String(1 + Math.floor((i * days) / n)).padStart(2, '0')}`; const at = Math.floor(((i * days) / n % 1) * 840) + 480; const clock = `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`;
  return { name: `C${String(i + 1).padStart(4, '0')}`, day, clock, at_ms: Date.parse(`${day}T${clock}:00Z`), seconds: 14.2, type: 'video', fps: 25, people: { most_at_once: i % 4 }, seen: ['boat', 'water', 'dock', 'outdoor'], sound: {}, happens: [{ what: 'raises an arm', at_s: 3.1 }, { what: 'laughs', at_s: 5 }], best: [{ from_s: 3, to_s: 6 }, { from_s: 8, to_s: 11 }], says: [{ in_s: 1, out_s: 4.2, text: 'We should have left before the tide came in, I told you so.' }, { in_s: 6, out_s: 9, text: 'It was your turn to look at the clock this time.' }] }; });
const of = (clips, day = null) => { const count = new Map(); for (const c of clips) count.set(c.day, (count.get(c.day) ?? 0) + 1); return { title: 'Shoot', project: 'shoot', cut0: 'cut0', count: clips.length, days: [...count], day, clips: day ? clips.filter((c) => c.day === day) : clips, songs: [], asks: ['- one'], wishes: ['- two'], pictures: ['three'], reading: [], next: ['four'], working: ['five'], more: (d) => `cut0 kit begin . --day "${d}"` }; };

test('thirty clips and four hundred: the page stays under 10 KB, by clip and then by day and hour', () => {
  const thirty = pageOf(of(shoot(30, 3))); assert.equal(thirty.by, 'clip'); assert.ok(thirty.text.length <= MOST);
  assert.equal(thirty.text.match(/^C\d{4} /gm).length, 30); assert.match(thirty.text, /"We should have left before the tide came in, I told you so\."/);
  const all = shoot(400, 6); const big = pageOf(of(all)); assert.equal(big.by, 'group'); assert.ok(big.text.length <= MOST, `${big.text.length}`);
  assert.equal(big.text.match(/^\w{3} \d+ July 2026 \(2026-07-0\d\), \d+ clips$/gm).length, 6);
  const told = [...big.text.matchAll(/(\d+) clips?, [\d.]+ min: /g)].reduce((s, m) => s + Number(m[1]), 0); assert.equal(told, 400, 'each clip is in one group');
  assert.match(big.text, /^Each clip of one day on a line, .*--day "2026-07-01"$/m);
  // A day that is itself too much for a page says from where it goes on, and nothing is lost on the way.
  let from = '2026-07-01'; const names = []; const day = shoot(330, 1);
  for (let i = 0; from && i < 9; i++) { const [d, clock] = from.split(' '); const x = pageOf({ ...of(day, d), clips: day.filter((c) => c.day === d && (!clock || c.clock >= clock)) }); assert.ok(x.text.length <= MOST); names.push(...x.text.match(/^C\d{4} /gm)); from = /more clips? of that day: .*--day "([^"]+)"/.exec(x.text)?.[1] ?? null; }
  assert.equal(new Set(names).size, 330);
});

test('a page of pictures is no larger than an agent sees whole, and four of them hold any film', () => {
  const clip = (i) => ({ media: `m${i}`, label: `C${i}`, seconds: 14, width: 1920, height: 1080, n: i });
  for (const [n, size] of [[9, 'large'], [30, 'large'], [140, 'large'], [400, 'small'], [900, 'small']]) { const c = choose(Array.from({ length: n }, (_, i) => clip(i))); assert.equal(c.size, size, `${n}`); const pages = layPages(c.list, { size: c.size }); assert.ok(pages.length <= 4 && pages.every((p) => p.h <= 1880), `${n}: ${pages.length}`); assert.equal(c.one_in === 1, n <= 400); assert.equal(c.list.length, Math.ceil(n / c.one_in)); }
});

test('their message is kept wish by wish, in their words', () => {
  assert.deepEqual(wishesIn('A film of our week.\n\nWhat I want in it:\n\n- the boat\n* the dog\n  and his ball\n3) the pier at night\n\nAnd not the car.\nNo number plates.\nrule: nobody talks over the song\nThanks!'), [
    { text: 'A film of our week.', verdict: 'note' }, { text: 'What I want in it: the boat', verdict: 'note' }, { text: 'What I want in it: the dog and his ball', verdict: 'note' }, { text: 'What I want in it: the pier at night', verdict: 'note' },
    { text: 'And not the car. No number plates.', verdict: 'note' }, { text: 'nobody talks over the song', verdict: 'rule' }, { text: 'Thanks!', verdict: 'note' }]);
  assert.deepEqual(wishesIn(' \n\n'), []);
  // A dot that ends no sentence, and a number that is a day.
  const dots = 'Please let the walk stand for about 3.5 seconds and no longer, because the clip IMG_2101.MOV shakes at its end, e.g. where he stumbles, and put the film into cuts/cut-1.mp4 for us. Thank you!'; assert.equal(wishesIn(dots).map((w) => w.text).join(' '), dots);
  assert.deepEqual(wishesIn('12. June matters most.\n\n1. the sea\n2. the kite').map((w) => w.text), ['12. June matters most.', 'the sea', 'the kite']);
  const long = Array.from({ length: 9 }, (_, i) => `This is sentence number ${i} of one long letter, and it goes on for some time.`).join(' ');
  assert.equal(wishesIn(long).map((w) => w.text).join(' '), long, 'nothing is lost where a long paragraph is told by its sentences'); assert.ok(wishesIn(long).length > 3);
  // None is longer than what every chat after this one is told of it (agent-loop/stands.mjs), a point of a list neither.
  const LETTER = 'We were three at the lake, my aunt, the dog and me, and it was the first time since the winter that nobody had to work. On the first day the boat had a hole. On the second it swam. That is all of it: a hole, a plug, a boat.\n\nFor sure:\n- the plug, how my aunt cuts it out of an old cork and does not say a word the whole time. She is proud of it. Please show her hands, and then the boat on the water, both of them one after the other.';
  const told = wishesIn(LETTER).map((w) => w.text); assert.ok(told.every((x) => x.length <= MOST_WISH), told.join('\n')); assert.equal(told.join(' '), LETTER.replace(/\s+(?:- )?/g, ' '));
  const many = wishesIn(Array.from({ length: 130 }, (_, i) => `- wish ${i}`).join('\n')); assert.equal(many.length, MOST_WISHES); assert.equal(many.map((w) => w.text).join(' ').match(/wish \d+/g).length, 130);
});

test('the page is not told before there is a clip on it, for as long as it may wait', () => {
  const at = (now, more) => enough({ now, until: 55000, since: 1000, reading: true, clips: 0, ...more });
  assert.equal(at(54000), false, 'a page with nothing on it helps nobody'); assert.equal(at(55000), true, 'the shell of an agent is stopped after two minutes');
  assert.equal(at(40000, { clips: 3 }), false); assert.equal(at(41000, { clips: 3 }), true, 'with clips it says what is there, and that more may come'); assert.equal(at(2000, { reading: false }), true);
  assert.equal(at(3600000, { until: 12 * 3600000 }), false, 'with --wait it goes on until there is one'); assert.equal(at(3600000, { until: 12 * 3600000, clips: 1 }), true);
});

test('the next command is for the song they named', () => {
  const songs = ['Low Tide', 'Paper-Boat (final)', 'Tide'].map((name) => ({ name })); const named = (said, list = songs) => songNamed(list, said)?.name ?? null;
  assert.equal(named('With the song Low Tide, please.'), 'Low Tide'); assert.equal(named('to PAPER BOAT, final'), 'Paper-Boat (final)'); assert.equal(named('Tide first, and Low Tide at the end'), 'Tide');
  assert.equal(named('about the tides'), null); assert.equal(named(''), null); assert.equal(named('Low Tide', [{ name: 'Low Tide', held_back: [[0, 9]] }, { name: '...' }]), null);
});

// ---------- the way there ----------

const root = fs.realpathSync(tmpDir('kit-begin')); let d = null; after(async () => { await d?.stop(); });
test('from no question over the yes to the page: it waits by itself, and keeps their message', async () => {
  const [dataDir, keyDir, film] = ['data', 'keys', 'Harbour film'].map((n) => path.join(root, n)); fs.mkdirSync(path.join(film, 'Clips'), { recursive: true }); await makeMedia(path.join(film, 'Clips'), ['clip30.mp4', 'tone.wav']);
  d = await startTestDaemon('kit-begin', { workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir, keyDir, port: await freePort(), claudeProjects: tmpDir('kit-begin-claude') });
  const kit = (...args) => cut0(['--keys', keyDir, '--data', dataDir, 'kit', 'begin', '.', ...args], { cwd: film, env: { CLAUDECODE: '1' } }); const LETTER = 'A film of the harbour, 40 seconds.\n\nPlease:\n- the boat at the end\n- no clock in it\n'; const file = path.join(root, 'asked.txt'); fs.writeFileSync(file, LETTER);
  const none = await kit(); assert.equal(none.code, 0, none.err); assert.match(none.out, /^cut0 is not on in this folder yet\. Run this here, and hand the person the line it prints: .* use$/m);
  const use = await cut0(['use', '--data', dataDir, '--keys', keyDir], { cwd: film, env: { CLAUDECODE: '1' } }); const offer = /#\/see\/(s\d+)/.exec(use.out)[1];
  // It is there before their yes, and goes on when it comes.
  const waits = kit('--asked', file); await new Promise((r) => { setTimeout(r, 2500); });
  assert.equal(d.store.listProjects().length, 0, 'nothing is on before the press');
  const { seen } = ok(await boardGet(d, `/api/board/setup?id=${offer}`)); ok(await ownerPost(d, 'turn_on', { offer, seen, take: ['hear', 'follow', 'footage:0'] }), 201);
  const on = await waits; assert.equal(on.code, 0, on.err); assert.match(on.out, /^Harbour film: 2 clips\./, on.out); assert.match(on.out, /^Kept in their own words, 3 wishes: every chat after you reads them too\./m); assert.match(on.out, /^clip30 #\d+ 4s/m); assert.match(on.out, /^tone #\d+ 10s \| sound alone/m);
  assert.match(on.out, /It is off, also where they wrote that you may: only they can turn it on, here: http:\/\/localhost:\d+\/\?project=harbour-film&view=settings&at=permissions$/m);
  assert.match(on.out, /^You are chat-1 there\. As a turn begins, what they said or chose: cut0 inbox\./m);
  const kept = d.store.db.prepare("SELECT author, kind, json_extract(data, '$.text') AS text FROM precedents ORDER BY event").all().map((r) => ({ ...r })); assert.deepEqual(kept, ['A film of the harbour, 40 seconds.', 'Please: the boat at the end', 'Please: no clock in it'].map((text) => ({ author: 'relayed', kind: 'note', text })));
  // A longer message is read back whole too, not only as far as the short answer to a chat has room; while there is no cut that has room for four.
  const wishes = (n, from = 0) => Array.from({ length: n }, (_, i) => `- the ${['red', 'old', 'wet', 'last'][i % 4]} rope number ${i + from}, and whoever holds it at that moment, for as long as he does`); const more = path.join(root, 'more.txt'); const asked = (page) => page.split('WHAT THEY ASKED FOR\n')[1].split('\n\n')[0];
  fs.writeFileSync(more, wishes(9).join('\n')); await kit('--asked', more); const all = asked((await kit()).out); for (const x of [...wishes(9), '- Please: the boat at the end', '- A film of the harbour, 40 seconds.']) assert.ok(all.includes(`: "${x.slice(2)}"`), `${x}\n${all}`); assert.doesNotMatch(all, /\d+ more/);
  assert.deepEqual(all.match(/^- t\d+/gm).map((x) => Number(x.slice(3))), all.match(/^- t\d+/gm).map((x) => Number(x.slice(3))).toSorted((a, b) => b - a), 'the newest first, each once'); assert.equal(new Set(all.match(/^- t\d+/gm)).size, 12);
  // The next command is typed as it stands on the page: from it comes the first cut, with a page of how it looks.
  const typed = path.join(root, 'next.zsh'); fs.writeFileSync(typed, /^\S*node .* run cut0 kit lay [^]*?\nSTORY$/m.exec(on.out)[0].replace('<how long it is>', '6').replace('<how long the film is>', '6').replace('<the name of the first part>', 'The harbour').replaceAll('<why it is here>', 'the boat comes in'));
  const laid = execFileSync('zsh', [typed], { cwd: film, encoding: 'utf8', env: { ...process.env, CUT0_CHOOSER: '0' }, stdio: ['ignore', 'pipe', 'ignore'] });
  assert.match(laid, /^Laid: 0:0\d/m); assert.match(laid, /^Built cut-1 \(/m); assert.match(laid, /^How it looks, .*frames\/cut-1-1\.jpg\./m); assert.ok(fs.existsSync(path.join(film, 'frames', 'cut-1-1.jpg')));
  // Sent with what happens in it, nothing is asked for any more: the person reads it under the name of the part, and it is why the part is there.
  const send = (...more) => cut0(['--keys', keyDir, '--data', dataDir, 'kit', 'send', '.', '--name', 'cut-1', '--told', 'The boat comes in, and stays.', ...more], { cwd: film });
  const wrong = await send('--happens', 'The pier=It rains.'); assert.notEqual(wrong.code, 0); assert.match(wrong.err, /names no part of this film\. Say it as --happens "The harbour=<what happens in it, in a sentence>"\. Its parts: The harbour\. Nothing was sent\./);
  const sent = await send('--happens', 'The harbour=The boat comes in, slowly.'); assert.equal(sent.code, 0, sent.err); assert.match(sent.out, /^Built cut-1 \(.*marked as sent/m); assert.doesNotMatch(sent.out, /Nobody has said in a sentence|Nothing says why|NOT kept/);
  assert.deepEqual(d.store.db.prepare("SELECT json_extract(value, '$') AS value FROM claims WHERE predicate = 'scene.line'").all().map((r) => r.value), ['The boat comes in, slowly.']);
  assert.deepEqual(d.store.db.prepare("SELECT name, line FROM scenes WHERE project = 'harbour-film' AND id <> 'film' AND status = 'live'").all().map((r) => r.name), ['The harbour'], 'its part is called as the agent called it, not after its file THE_HARBOUR.tsv');
  const lists = path.join(film, 'film', 'v1', 'sent', 'cut-1'); assert.match(fs.readFileSync(path.join(lists, fs.readdirSync(lists).find((f) => /harbour.*\.tsv$/i.test(f))), 'utf8'), /^# why: The boat comes in, slowly\.$/m);
  // The chat of the next day is told the one command that changes a line of it, and where the story lies.
  const read = await cut0(['call', '--keys', keyDir, 'read', JSON.stringify({ uri: 'cut0://so-far/harbour-film' })], { cwd: film }); assert.equal(read.code, 0, `${read.err}${read.out}`); const next = JSON.parse(read.out).text;
  assert.match(next, /^Next: .*A shot is changed by its line alone, and the answer says what stayed: cut0 kit lay \. --say "V5: 4-7" --make --name <the next cut>\. The story lies in film\/v1, a line for each shot\.$/m);
  // The same message again keeps nothing twice, one more wish is one more, and without a message what is kept is read back.
  assert.match((await kit('--asked', file)).out, /^All of it was kept before, 3 wishes\.$/m);
  fs.appendFileSync(file, '- and the gulls\n'); assert.match((await kit('--asked', file)).out, /^Kept in their own words, 1 wish, and 3 were kept before/m);
  const back = (await kit()).out; assert.match(back, /WHAT THEY ASKED FOR\n(?:- .*\n)+/); for (const text of ['the boat at the end', 'and the gulls']) assert.ok(back.includes(text), back); assert.doesNotMatch(back, /Nobody answered it/); assert.match(back, /To show them a cut: cut0 kit send \. --name cut-2 /);
  assert.equal(d.store.db.prepare('SELECT count(*) AS n FROM precedents').get().n, 13);
  // Of a very long one it is said how many are not here.
  fs.writeFileSync(more, wishes(40, 9).join('\n')); await kit('--asked', more); const some = asked((await kit()).out); assert.ok(some.length < 3000, `${some.length} letters`); const shown = some.match(/^- t\d+/gm).length; assert.match(some, new RegExp(`\\n${53 - shown} more: cut0://so-far/harbour-film/decided$`));
  // A note they keep to themselves is told to nobody, also not by saying that the same words were kept before.
  ok(await ownerPost(d, 'precedent', { project: 'harbour-film', kind: 'note', scope: 'item', class: 'P', text: 'no pictures of Aunt Ida' }), 201);
  const once = path.join(root, 'once.txt'); fs.writeFileSync(once, 'no pictures of Aunt Ida\n'); assert.match((await kit('--asked', once)).out, /^Kept in their own words, 1 wish: /m);
  // The newest of all, and it is not on the page, nor in what is read for it where there are many.
  ok(await ownerPost(d, 'precedent', { project: 'harbour-film', kind: 'note', scope: 'item', class: 'P', text: 'the surprise for Uncle Bo' }), 201); const after = (await kit()).out; assert.match(asked(after), /no pictures of Aunt Ida/); assert.doesNotMatch(after, /Uncle Bo/);
  // A folder they said no to: nothing is asked again.
  const other = path.join(root, 'Another'); fs.mkdirSync(other); fs.copyFileSync(path.join(film, 'Clips', 'clip30.mp4'), path.join(other, 'a.mp4'));
  const second = /#\/see\/(s\d+)/.exec((await cut0(['use', '--data', dataDir, '--keys', keyDir], { cwd: other, env: { CLAUDECODE: '1' } })).out)[1]; ok(await ownerPost(d, 'turn_on', { offer: second, seen: ok(await boardGet(d, `/api/board/setup?id=${second}`)).seen, take: [] }), 201);
  assert.match((await cut0(['--keys', keyDir, '--data', dataDir, 'kit', 'begin', '.'], { cwd: other })).out, /^The person said no to cut0 in this folder\. Go on without it/);
});

test('a question that waits for the person is counted on the page, with where it stands', async () => {
  const f = harbourFilm({ more: ({ store }) => { store.addRangeFact({ actor: 'chat-1', type: 'agent' }, P, { asset: 'a0000000000000001', from_s: 1, to_s: 3, kind: 'question', label: 'Which of the two boats is yours?', value: { answers: ['The green one', 'The white one'] } }); } });
  assert.match(await pageOn(f), /^1 question waits for the person, in cut0:\/\/turns\/harbour \(waits_for_person\): do not guess at it\.$/m);
});
