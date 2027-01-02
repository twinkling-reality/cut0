// A made-up film of edit lists alone (src/edit-table.mjs), as cut0 kit keeps one: lists that are worked on and the cuts
// that were sent of them. No clip is opened and nothing is made to play.
import fs from 'node:fs';
import path from 'node:path';
import { asTyped, tmpDir } from './helpers.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { checkShape } from '../src/door-filter.mjs';
import { relayBatchVerdicts } from '../src/door-tools/relay-verdicts.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { keepsOf } from '../src/keeps.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

const VOICE = { actor: 'relayed', type: 'agent', relayed_by: 'lead' };
export const FPS = 24;
export const clipId = (c) => `a${c.charCodeAt(0).toString(16).padStart(16, '0')}`;

// A film is parts, each { shots, sounds }. A shot is [clip, from, to, { ...cells }] in seconds; a sound
// [name, src_from, at, long, { ...cells }]. Rows are V1, V2 ... and A1, A2 ... of their part, or as `row` says.
// project and store: those of a running cut0, else the film has its own. long: how long a clip is, by its letter, else a minute.
// clips: a letter for each clip it has. title: what the film is called. made: the film is there already.
export function listFilm(t, { name = 'list-film', project = 'made', store = null, root = path.join(tmpDir(name), 'film'), long = {}, clips = 'abcdefgh', title = 'Made up', made = false } = {}) {
  for (const dir of ['film/v1/sent', 'renders']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  if (!store) { store = openStore(path.join(path.dirname(root), 'cut0.db')); t.after(() => store.close()); }
  if (!made) store.createProject(DAEMON, { id: project, title });
  for (const c of clips) store.recordAsset(extractorActor('probe', project, 'test'), project, { id: clipId(c), path: `/made/clip-${c}.mov`, type: 'video', probe: { duration: long[c] ?? 60, width: 320, height: 180, rate: '24' } });
  saveProjectFormat(store, DAEMON, project, { project_root: root, manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders', fps: '24', duration_basis: 'frames' });
  keepsOf(store);
  const line = (row) => EDIT_TABLE_COLUMNS.map((k) => row[k] ?? '').join('\t');
  const table = ({ shots, sounds = [] }) => {
    let at = 0;
    const pics = shots.map(([c, from, to, cells = {}], i) => {
      const n = Math.round((to - from) * FPS);
      at += n;
      return line({ kind: 'pic', row: `V${i + 1}`, media: `clip-${c}.mov`, file: `/made/clip-${c}.mov`, src_in: from, src_out: to, rec_in: at - n, rec_out: at, lane: 0, level_db: -96, ...cells });
    });
    return `${[EDIT_TABLE_COLUMNS.join('\t'), ...pics, ...sounds.map(([file, from, on, long, cells = {}], i) => line({ kind: 'snd', row: `A${i + 1}`, media: file, file: `/made/${file}`, src_in: from, src_out: from + long, rec_in: Math.round(on * FPS), rec_out: Math.round((on + long) * FPS), lane: -1, level_db: -6, ...cells }))].join('\n')}\n`;
  };
  let day = 0;
  const v1 = path.join(root, 'film/v1');
  // The lists being worked on. pieces: the rows of PIECES.tsv.
  const write = (cut, pieces) => {
    for (const f of fs.readdirSync(v1)) if (/\.tsv$/.test(f)) fs.rmSync(path.join(v1, f));
    let at = 0;
    const parts = Object.entries(cut).map(([part, x]) => {
      const frames = x.shots.reduce((n, [, a, b]) => n + Math.round((b - a) * FPS), 0);
      fs.writeFileSync(path.join(v1, `${part.toUpperCase()}.tsv`), table(x));
      at += frames;
      return { name: part, frames, starts: at - frames };
    });
    fs.writeFileSync(path.join(v1, 'FILM.tsv'), `part\tfile\tframes\tstarts\n${parts.map((p) => `${p.name}\trenders/${p.name}.mp4\t${p.frames}\t${p.starts}`).join('\n')}\n`);
    if (pieces) fs.writeFileSync(path.join(v1, 'PIECES.tsv'), `table\tfile\tfrom\tto\twhat\n${pieces.map((p) => p.join('\t')).join('\n')}\n`);
    return parts;
  };
  // They were sent as they are. replies: [{ note, text, at_s }], what the agent said of the owner's comments with it. told, date,
  // whys: what the person was told of it, when it was sent, and why each part is as it is; else a day after the one before.
  const send = (cut, film, pieces = null, { replies = null, told = `${cut}.`, date = null, whys = null } = {}) => {
    const parts = write(film, pieces);
    const own = path.join(v1, 'sent', cut);
    fs.mkdirSync(own, { recursive: true });
    for (const f of fs.readdirSync(v1)) if (/\.tsv$/.test(f) && f !== 'FILM.tsv') fs.copyFileSync(path.join(v1, f), path.join(own, f));
    fs.writeFileSync(path.join(own, 'SENT.json'), JSON.stringify({ name: cut, told, date: date ?? new Date(Date.UTC(2026, 0, ++day)).toISOString(), fps: FPS, parts, ...(replies ? { replies } : {}), ...(whys ? { whys } : {}) }));
    fs.writeFileSync(path.join(v1, 'LAST-SENT.txt'), `renders/${cut}-phone.mp4\n`);
  };
  return {
    root, store, project, write, send, list: (part) => path.join(v1, `${part.toUpperCase()}.tsv`),
    relay: (...verdicts) => relayBatchVerdicts({ store, voice: VOICE, project, ...asTyped({ verdicts }), checkShape }),
  };
}
