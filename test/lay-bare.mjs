// A film whose lists another program wrote: laid out in words first, then without a word of them, and with V1 to V4 in both parts. For the tests of
// what is said of a cut that exists. Nothing here is a test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BEAT, FPS, P, boatFilm } from './lay-made.mjs';
import { layStory } from '../src/kit/lay.mjs';

export const STORY = `film 25 fps
song Blue Water, 40 s, from 0.012
# Out
boat, 1-6 | out we go
sail, 2-8 | the sail
talk, "Our mother" ... "alone" | who had it
sea, 1-9 | the sea
# Back
rope, 1-9 | the rope
deck, 1-9 | there
gull, 1-9 | the gull
tall, 1-9 | who it was`;
export const PARTS = ['Out', 'Back'];
export async function film(t, { story = STORY, days = null } = {}) {
  const f = boatFilm(t, { days }); const lay = (text) => layStory(f.store, P, f.dir, text); await lay(story);
  // As a program would have written them.
  const bare = () => { for (const p of PARTS) { const seen = { V: 0, A: 0, M: 0 }; fs.writeFileSync(f.fileOf(p), `${f.text(p).split('\n').filter((l) => l && !l.startsWith('#')).map((l) => { const c = l.split('\t'); if (c[1] === 'row') return l; const k = c[1][0]; c[1] = `${k}${++seen[k]}`; return c.join('\t'); }).join('\n')}\n`); } }; bare();
  let day = 0; const send = (name) => { const dir = path.join(f.dir, 'film/v1/sent', name); fs.mkdirSync(dir, { recursive: true }); let starts = 0; const parts = PARTS.map((p) => { fs.copyFileSync(f.fileOf(p), path.join(dir, path.basename(f.fileOf(p)))); const frames = Math.max(...f.rows(p).map((r) => r.rec_out)); starts += frames; return { name: p, frames, starts: starts - frames }; }); fs.writeFileSync(path.join(dir, 'SENT.json'), JSON.stringify({ date: `2026-06-0${++day}T10:00:00Z`, parts })); fs.writeFileSync(path.join(f.dir, 'film/v1/LAST-SENT.txt'), `renders/${name}.mp4\n`); };
  const all = () => { let at = 0; return PARTS.flatMap((p) => { const rows = f.rows(p); const own = rows.map((r) => ({ ...r, id: `${p} ${r.row}`, from: at + r.rec_in, to: at + r.rec_out })); at += Math.max(...rows.map((r) => r.rec_out)); return own; }); };
  const what = ({ from: _, to: __, rec_in: a, rec_out: b, id: ___, ...r }) => ({ ...r, frames: b - a });
  const same = (before, but) => { const now = new Map(all().map((r) => [r.id, r])); for (const r of before) if (r.role !== 'music' && !but.includes(r.id)) assert.deepEqual(what(now.get(r.id)), what(r), r.id); };
  const long = (id, rows = all()) => { const r = rows.find((x) => x.id === id); return (r.to - r.from) / FPS; }; const total = () => Math.max(...all().map((r) => r.to)) / FPS;
  const onBeat = () => { const rows = all(); const m = rows.find((r) => r.role === 'music'); return rows.filter((r) => r.kind === 'pic' && r.from > 0).filter((r) => { const s = (m.src_in + r.from / FPS - 0.012) / BEAT; return Math.abs(s - Math.round(s)) * BEAT <= 1.6 / FPS; }).length; };
  return { ...f, lay, all, same, send, long, total, onBeat, bare, one: (id) => all().find((r) => r.id === id) };
}
