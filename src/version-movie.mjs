// The movie of a version of a part, for the Film page: the cut it was in, else the one its agent made beside it. A version
// that is only a list of shots is made into one on this Mac when it is asked for: small, from the clips it names (cut0's
// lighter copies where it has them), with its song, its levels and its ready-made pieces as its list gives them. It is
// kept, so it plays at once the next time. A clip that is not there is black and is said by its name; where none of them
// is there, or it cannot be made, that is said in place of a movie.
//
// One is made at a time, and of those that wait only the last that was asked for: the person looks at one.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EDIT_TABLE_COLUMNS, parseEditTableTsv } from './edit-table-parse.mjs';
import { openGate } from './heavy/gate.mjs';
import { plainly } from './heavy/job.mjs';
import { parsePiecesTsv, partSound, renderPartFromTsv, resolveMediaFile } from './kit/render-part.mjs';
import { isMadeAgain, withQos } from './media.mjs';
import { clipOfRow } from './sent-films.mjs';

const LONG_SIDE = 960;
const KEPT_BYTES = 2 * 1024 ** 3;
const MOST_KEPT = 400;
const MOST_NAMED = 3;
const ID = /^[0-9a-f]{24}$/;
const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const listed = (names) => { const said = names.slice(0, MOST_NAMED); const more = names.length - said.length; const all = more ? [...said, `${more} more`] : said; return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]; };

// at(project, { name, part, version }): the version as film-cut.mjs lays it out: { play, made, list, fps, shots, root, size,
// partsDir }. previews: previews.mjs. followed: the followed folders.
export function createVersionMovies({ store, dataDir, at, previews, followed = null, heavy = openGate, log = () => {}, render = renderPartFromTsv }) {
  const dir = path.join(dataDir, 'version-movies');
  const file = (id) => path.join(dir, `${id}.mp4`);
  const failed = new Map(); // id -> why it could not be made
  let now = null; // the one being made: { id, wait }
  let next = null;

  // The rows it is made from: its list's own, else its shots one after another, each with its own sound.
  function rowsOf(project, v) {
    const text = v.list ? (() => { try { return fs.readFileSync(v.list, 'utf8'); } catch { return null; } })() : null;
    if (text !== null && parseEditTableTsv(text).rows.some((r) => r.kind === 'pic')) return { text, dir: path.dirname(v.list), pieces: piecesOf(v) };
    const f = (s) => Math.max(0, Math.round(s * v.fps));
    const first = v.shots[0]?.in_s ?? 0;
    const lines = v.shots.map((s, i) => { const row = { kind: 'pic', row: `V${i + 1}`, media: s.clip ?? s.asset, file: nameOf(s.clip ?? s.asset), src_in: s.in, src_out: s.out, rec_in: f(s.in_s - first), rec_out: f(s.out_s - first), lane: 0, framing: 'fill', trans_out: 'cut' }; return EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '').join('\t'); });
    return { text: `${[EDIT_TABLE_COLUMNS.join('\t'), ...lines].join('\n')}\n`, dir: null, pieces: [] };
  }
  const nameOf = (asset) => { const p = store.assetPaths(asset)[0]?.path; return p ? path.basename(p) : asset; };
  // The ready-made pieces that stand in for its shots: as they were when its cut was sent, else those of the film's lists.
  function piecesOf(v) {
    const of = [path.basename(v.list), path.parse(v.list).name].map((x) => x.toLowerCase());
    for (const d of new Set([path.dirname(v.list), v.partsDir].filter(Boolean))) {
      let all = [];
      try { all = parsePiecesTsv(fs.readFileSync(path.join(d, 'PIECES.tsv'), 'utf8')).filter((p) => of.includes(p.table.toLowerCase())); } catch { /* none there */ }
      if (all.length) return all;
    }
    return [];
  }

  // What it takes to make one: its files, each found or not, and the name it is kept under, which is another as soon as
  // its list, one of its files or what is kept back changes.
  function planOf(project, v) {
    const { text, dir: from, pieces } = rowsOf(project, v);
    const clip = clipOfRow(store, project, v.root);
    const found = new Map();
    const held = new Set();
    const fileOf = (row, own) => {
      const key = `${row.file ?? ''}\n${row.media ?? ''}`;
      if (!found.has(key)) {
        const asset = (row.media && store.getAsset(row.media) ? row.media : null) ?? clip(row.file, row.media);
        const back = asset && previews.silent(asset) === 'on hold';
        if (back) held.add(key);
        // A tape is taken as it is, so that what is done to its picture is done once.
        found.set(key, back ? null : (String(row.framing ?? '').toLowerCase() === 'camcorder' ? own : null) ?? (asset && previews.fileFor(asset)?.path) ?? own ?? null);
      }
      return found.get(key);
    };
    const rows = parseEditTableTsv(text).rows.filter((r) => ['pic', 'snd'].includes(r.kind) && r.rec_out > r.rec_in);
    const inPiece = (r) => pieces.some((p) => r.rec_in >= p.from && r.rec_out <= p.to && resolveMediaFile(p.file, v.root, from ?? v.root, [from].filter(Boolean)));
    const files = rows.map((r) => ({ r, f: fileOf(r, resolveMediaFile(r.file, v.root ?? from ?? dataDir, from ?? v.root ?? dataDir)) }));
    const pics = files.filter((x) => x.r.kind === 'pic' && !inPiece(x.r));
    const gone = [...new Set(files.filter((x) => !x.f && !(x.r.kind === 'pic' && inPiece(x.r)) && x.r.level_db !== 'mute').map((x) => (held.has(`${x.r.file ?? ''}\n${x.r.media ?? ''}`) ? `${path.basename(x.r.file || x.r.media || 'a clip')}, which you keep back,` : path.basename(x.r.file || x.r.media || 'a clip'))))];
    const stat = (f) => { if (isMadeAgain(f)) return f; try { const s = fs.statSync(f); return `${f} ${s.size} ${Math.floor(s.mtimeMs)}`; } catch { return f; } };
    const { width, height } = v.size ?? { width: 16, height: 9 };
    const by = LONG_SIDE / Math.max(width, height);
    const size = { width: even(width * by), height: even(height * by) };
    const id = crypto.createHash('sha256').update(JSON.stringify([1, text, v.fps, size, files.map((x) => x.f && stat(x.f)), pieces.map((p) => [p.from, p.to, p.file])])).digest('hex').slice(0, 24);
    return { id, text, from, pieces, fileOf, size, gone, empty: pics.length > 0 && pics.every((x) => !x.f), none: !rows.some((r) => r.kind === 'pic') };
  }
  const isAre = (names) => (names.length === 1 ? 'is' : 'are');
  const missingLine = (gone) => (gone.length ? `${listed(gone)} ${isAre(gone)} not on this Mac, so it is ${gone.some((n) => !/\.(wav|m4a|mp3|aif|aiff|flac|aac)$/i.test(n)) ? 'black' : 'silent'} there` : null);

  async function make(job) {
    const { plan, v } = job;
    fs.mkdirSync(dir, { recursive: true });
    const list = path.join(dir, `${plan.id}.tsv`);
    const part = path.join(dir, `${plan.id}.part.mp4`);
    fs.writeFileSync(list, plan.text);
    try {
      await heavy.run({ kind: 'a version to play', first: true, onWait: (why) => { job.wait = why; } }, async () => {
        job.wait = null;
        // The person pressed play and waits: at the level for that, not at the one of work nobody waits for.
        await withQos('nice', () => render(list, part, { rootDir: v.root ?? plan.from ?? dir, fps: String(v.rate ?? v.fps), ...plan.size, crf: 26, preset: 'veryfast', audioBitrate: '128k', pieces: plan.pieces.map((p) => ({ ...p, table: path.basename(list) })), dirs: [plan.from].filter(Boolean), fileOf: plan.fileOf }));
      });
      fs.renameSync(part, file(plan.id));
    } finally { for (const f of [list, part, partSound(part)]) fs.rmSync(f, { force: true }); }
    prune(plan.id);
  }
  // Only films cut0 made here, the ones longest not looked at first.
  function prune(keep) {
    const all = fs.readdirSync(dir).filter((f) => f.endsWith('.mp4') && ID.test(f.slice(0, -4))).map((f) => { const s = fs.statSync(path.join(dir, f)); return { f, bytes: s.size, at: s.mtimeMs }; }).sort((a, b) => b.at - a.at);
    let bytes = 0;
    all.forEach((x, i) => { bytes += x.bytes; if ((bytes > KEPT_BYTES || i >= MOST_KEPT) && x.f !== `${keep}.mp4`) fs.rmSync(path.join(dir, x.f), { force: true }); });
  }
  function start(job) {
    now = job;
    make(job).catch((e) => { failed.set(job.id, plainly(e) || 'it could not be made'); log(`a version to play: ${String(e?.message ?? e).split('\n')[0]}`); })
      .finally(() => { now = null; const j = next; next = null; if (j) start(j); });
  }

  // { status: 'ready', url, from_s, to_s } | 'making' | 'waiting' (this Mac is short of memory) | 'cannot', with `line` where
  // there is something to say of it: a clip that is missing, or why it cannot be made.
  function ask(project, what) {
    const v = at(project, what);
    if (v.play?.url) return { status: 'ready', url: v.play.url, small_url: v.play.small_url, from_s: v.play.from_s, to_s: v.play.to_s };
    for (const b of v.made) {
      const its = followed?.option(project, b)?.preview;
      if (its?.status === 'ready') return { status: 'ready', url: its.url, from_s: 0, to_s: its.duration_s };
      if (its?.status === 'pending') return { status: 'making' };
    }
    const plan = planOf(project, v);
    if (plan.none) return { status: 'cannot', line: 'Its list has no shots' };
    if (plan.empty) return { status: 'cannot', line: `${listed(plan.gone)} ${isAre(plan.gone)} not on this Mac` };
    const line = missingLine(plan.gone);
    const { id } = plan;
    if (fs.existsSync(file(id))) { const t = new Date(); try { fs.utimesSync(file(id), t, t); } catch { /* read only */ } return { status: 'ready', url: `/api/board/film-cut/movie?id=${id}`, from_s: 0, to_s: null, ...(line ? { line } : {}) }; }
    if (failed.has(id)) { const why = failed.get(id); failed.delete(id); return { status: 'cannot', line: `It could not be made: ${why}` }; }
    if (now?.id !== id) { const job = { id, plan, v, wait: null }; if (now) next = job; else start(job); }
    return { status: now?.id === id && now.wait === 'memory' ? 'waiting' : 'making' };
  }
  return { ask, fileOf: (id) => (ID.test(String(id)) && fs.existsSync(file(id)) ? file(id) : null), busy: () => !!now };
}
