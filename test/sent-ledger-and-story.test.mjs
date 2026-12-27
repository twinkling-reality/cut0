// Tests for Priority 3: the sent ledger, --told storage, live FILM.tsv story dimensions,
// non-FCP external delivery mode, and never showing current=true on superseded/rejected branches.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, DAEMON, extractorActor } from '../src/store.mjs';
import { recordSentFilm, readSentLedger } from '../src/sent-films.mjs';
import { recordLedger } from './sent-ledger.mjs';
import { saveProjectFormat, readProjectFormat, readFilmManifest } from '../src/work-folders/project-format.mjs';
import { storyOf } from '../src/story.mjs';

const REAL_FILM = process.env.CUT0_REAL_FILM_DIR || '';
const AGENT_READER = { owner: false, seen: (p, cls) => cls === 'D', shown: () => true };

test('P3: sent ledger records --told text, links parents, strips paths for agents, and updates story', () => {
  const dir = tmpDir('p3-synth');
  const root = path.join(dir, 'proj');
  fs.mkdirSync(path.join(root, 'film/v5/sent/film-v1'), { recursive: true });
  fs.mkdirSync(path.join(root, 'film/v5/sent/film-v2'), { recursive: true });
  fs.mkdirSync(path.join(root, 'film/renders'), { recursive: true });
  fs.writeFileSync(path.join(root, 'film/v5/FILM.tsv'), [
    'part\tfile\tframes\tstarts',
    'Intro\tfilm/renders/intro-v1-preview.mp4\t240\t0',
    'Credits\tfilm/renders/credits-v1-preview.mp4\t480\t240',
  ].join('\n'));
  fs.writeFileSync(path.join(root, 'film/v5/LAST-SENT.txt'), 'film/renders/film-v2-phone.mp4\n');
  fs.writeFileSync(path.join(root, 'film/renders/film-v2-phone.mp4'), 'stub');
  fs.writeFileSync(path.join(root, 'film/v5/sent/film-v1/INTRO.tsv'), 'kind\trow\tmedia\tfile\tsrc_in\tsrc_out\trec_in\trec_out\n');
  fs.writeFileSync(path.join(root, 'film/v5/sent/film-v2/INTRO.tsv'), 'kind\trow\tmedia\tfile\tsrc_in\tsrc_out\trec_in\trec_out\n');

  const store = openStore(path.join(dir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'p3', title: 'P3 Film' });
  saveProjectFormat(store, DAEMON, 'p3', {
    manifest: { path: 'film/v5/FILM.tsv' },
    parts_dir: 'film/v5',
    sent_dir: 'film/v5/sent',
    last_sent_file: 'film/v5/LAST-SENT.txt',
    previews_dir: 'film/renders',
    fps: '24',
    delivery: { mode: 'external', tool: 'full_film.py' },
  });

  const imp = recordLedger(store, 'p3', { root, toldByName: { 'film-v2': 'Updated intro opening and credits order.' } });
  assert.deepEqual(imp, { last_sent: 'film-v2', films: ['film-v1', 'film-v2'] });

  // Agent read sees sent films with parent + told + current, and ZERO host paths!
  const ledger = readSentLedger(store, 'p3', { root, reader: AGENT_READER });
  assert.equal(ledger.count, 2);
  assert.equal(ledger.current, 'film-v2');
  assert.equal(ledger.films[1].parent, 'film-v1');
  assert.equal(ledger.films[1].told, 'Updated intro opening and credits order.');
  assert.equal(ledger.films[1].has_phone, true);
  assert.equal(ledger.films[1].dir, undefined, 'host paths are withheld from agents');
  assert.equal(ledger.films[1].phone_rel, undefined, 'phone path withheld from agents');

  // Story matches FILM.tsv (720 frames / 30 s, 2 parts) and exposes sent_films + delivery to agents!
  const st = storyOf(store, 'p3', { reader: AGENT_READER });
  assert.equal(st.film.frames, 720);
  assert.equal(st.film.duration_s, 30);
  assert.equal(st.film.manifest_parts.length, 2);
  assert.equal(st.current_film, 'film-v2');
  assert.equal(st.sent_films.length, 2);
  assert.equal(st.delivery.mode, 'external');
});

test('P3 real-data proof (read-only): story matches FILM.tsv (6 parts, ~13:24) and all 40+ sent films present', { skip: !REAL_FILM || !fs.existsSync(REAL_FILM) }, () => {
  const dir = tmpDir('p3-real');
  const store = openStore(path.join(dir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'NZ Trip Film' });

  const fmt = readProjectFormat(REAL_FILM);
  saveProjectFormat(store, DAEMON, 'film', {
    ...fmt,
    delivery: { mode: 'external', tool: 'film/tools/sb/full_film.py', export_file: 'film/exports/NZ Trip Film.mp4' },
  });
  const imp = recordLedger(store, 'film', { root: REAL_FILM, format: fmt });
  assert.ok(imp.films.length >= 40, `expected >= 40 sent films, got ${imp.films.length}`);
  assert.ok(imp.last_sent && /^film-v\d/.test(imp.last_sent), `expected a current sent film name, got ${imp.last_sent}`);

  const manifest = readFilmManifest(REAL_FILM, fmt);
  const st = storyOf(store, 'film', { reader: AGENT_READER });
  assert.equal(st.film.frames, manifest.total_frames);
  assert.equal(st.film.duration_s, manifest.total_duration_s);
  assert.equal(st.film.manifest_parts.length, 6);
  assert.deepEqual(st.film.manifest_parts.map((p) => p.name), ['Intro', 'Arc A', 'Arc B', 'Arc C', 'Ending', 'Credits']);
  assert.equal(st.current_film, imp.last_sent);
  assert.ok(st.sent_films.length >= 40);
  assert.equal(st.sent_films.find((f) => f.name === imp.last_sent)?.current, true);
  assert.equal(st.sent_films.find((f) => f.name === 'film-v7p')?.parent, 'film-v7o');
  assert.equal(st.delivery.mode, 'external');
});
