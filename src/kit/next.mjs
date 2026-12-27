// The next cut from what is there (`cut0 kit next`): every part as a cut has it, but for those the person chose another
// version of, or those the command names. A list is copied to the letter, so that a part nobody spoke of is the same
// shot for shot and sound for sound. Going back to a version or to a whole earlier cut is the same command.
//
// Nothing is lost by it: a list that was being worked on and is in no cut and no try is kept first as a try of its own.
import fs from 'node:fs';
import path from 'node:path';
import { choicesOf } from '../choices.mjs';
import { listKey } from '../work-folders/version-file.mjs';
import { partFileName, partSlug } from './init.mjs';
import { calledIn, kitFilm, listIn, partNamed, sameRows, tryStem, versionNamed, versionsOf } from './versions.mjs';
import { arg, declaredArg, partAndRest, saying } from './command-words.mjs';
import { asDeclared, enough } from './declared-words.mjs';
import { compareSentFilms } from '../sent-compare.mjs';
import { clock, differsIn, piecesFor, seams, writePieces } from './try.mjs';

const read = (file) => fs.readFileSync(file, 'utf8');

// The cut that comes after one, by its name: cut-2 after cut-1.
function nameAfter(film, last) {
  const taken = new Set(film.sent.films.map((f) => f.name));
  const m = /^(.*?)(\d+)(\D*)$/.exec(last ?? '');
  for (let n = m ? Number(m[2]) + 1 : film.sent.films.length + 1; ; n++) { const name = m ? `${m[1]}${n}` : `film-v${n}`; if (!taken.has(name)) return name; }
}
// What the person chose that no later cut had yet, and is not in this one: [{ part, note, version, text }].
export function openChoices(film, cut = film.lastSent) {
  if (!film.store || !film.project) return [];
  return choicesOf(film.store, film.project, film.manifest.parts.map((p) => p.name)).flatMap((c) => {
    let version;
    try { version = versionNamed(film, c.part, c.version ?? c.cut); } catch { return [{ ...c, gone: true }]; }
    const text = version.text();
    const has = (f) => { const x = listIn(f.full_dir, c.part); return !!x && sameRows(read(x), text); };
    const later = film.sent.films.filter((f) => c.time && f.date > c.time);
    return (cut && has(cut)) || later.some(has) ? [] : [{ ...c, version }];
  });
}

// What these parts change, as --declared takes it: the stretches of them, or the parts where those are many or none.
function changedArg(film, parts) {
  const all = enough(compareSentFilms({ prevDir: film.lastSent.full_dir, curDir: film.partsDir, manifest: film.manifest, fps: film.fps, declared: [] }), [], { fps: film.fps });
  const plain = declaredArg(parts);
  return plain && all.length && all.length <= 12 ? ` --declared ${arg(asDeclared(all))}` : plain;
}

// uses: ["Ending=quieter"], each a part and which of its versions; from: the cut the others are taken from, the newest
// where none is named.
export function layNext(rootDir, { from = null, uses = [], name = null, store = null, project = null } = {}) {
  const film = Object.assign(kitFilm(rootDir, { store, project }), { dir: rootDir });
  const cuts = film.sent.films;
  if (!cuts.length) throw new Error('No cut was sent yet, so there is none to go on from. Send the first with cut0 kit send.');
  const base = from ? cuts.find((f) => f.name === from) ?? cuts.find((f) => listKey(f.name) === listKey(from)) : film.lastSent;
  if (!base) throw new Error(`No cut was sent as ${saying(from)}. There is ${cuts.map((f) => f.name).slice(-12).join(', ')}.`);
  const back = base.name !== film.lastSent.name;
  if (name && cuts.some((f) => f.name === name)) throw new Error(`${name} was sent already. Give the next cut another name.`);

  // Its parts in its order, and what each is to be.
  const names = film.manifest.parts.map((p) => p.name);
  const order = (base.note.parts ?? []).map((p) => names.find((n) => listKey(n) === listKey(p.name)) ?? p.name);
  const parts = order.length && order.every((p) => listIn(base.full_dir, p)) ? order : names.filter((n) => listIn(base.full_dir, n));
  if (!parts.length) throw new Error(`cut0 finds no list of a part in ${film.rel(base.full_dir)}.`);
  const chosen = new Map();
  for (const u of uses) {
    const [p, v] = partAndRest(u, names) ?? /^([^=]+)=(.+)$/.exec(u)?.slice(1) ?? [];
    if (!p || !v?.trim()) throw new Error(`--use names a part and which of its versions, like --use ${arg(`${parts.at(-1)}=quieter`)}.`);
    const part = partNamed(film, p);
    if (!parts.includes(part)) throw new Error(`${base.name} has no part ${saying(part)}.`);
    chosen.set(part, { version: versionNamed(film, part, v.trim()), by: 'you' });
  }
  const open = openChoices(film, base);
  // Of a whole earlier cut nothing is changed but what is named here.
  const left = open.filter((c) => c.gone || chosen.has(c.part) || back);
  for (const c of open) if (!left.includes(c)) chosen.set(c.part, { version: c.version, by: 'person', note: c.note });
  if (!chosen.size && !back) {
    // What they chose is in cut0's records: without them nothing is known of it, and nothing is said of it.
    if (!store) throw new Error(`What they chose is not known here: this command finds no records of the film. Say where cut0 keeps them, with --data or --keys as cut0 gave it to you, or which version it is: --use ${arg(`${parts.at(-1)}=<version>`)}.`);
    const as = parts.every((p) => { const w = listIn(film.partsDir, p); return w && sameRows(read(w), read(listIn(base.full_dir, p))); });
    const say = left.filter((c) => c.gone).map((c) => `They chose ${saying(c.text)} (${c.note}), which is not there any more.`);
    throw new Error(`${say.length ? say.join(' ') : `${base.name} has everything they chose, so there is no other cut to make from it.`}${as ? '' : ' The lists in the folder are ahead of it: send those with cut0 kit send.'} To put a version in or go back to one: --use ${arg(`${parts.at(-1)}=<version>`)}; to a whole cut: --from <cut>.`);
  }

  const next = name ?? nameAfter(film, film.lastSent.name);
  const kept = [];
  const changed = [];
  const lines = [];
  const pieces = new Map();
  const knew = fs.existsSync(path.join(base.full_dir, 'PIECES.tsv'));
  const plan = parts.map((part) => {
    const its = versionsOf(film, part);
    const was = its.find((x) => x.kind === 'cut' && x.name === base.name);
    const to = chosen.get(part)?.version ?? was;
    const file = listIn(film.partsDir, part) ?? path.join(film.partsDir, partFileName(part));
    return { part, its, was, to, file, table: path.basename(file), text: to.text() };
  });
  for (const { part, its, was, to, file, table, text } of plan) {
    const now = fs.existsSync(file) ? read(file) : null;
    // What was worked on here and is nowhere else: kept beside the others before its place is taken.
    if (now !== null && !sameRows(now, text) && !its.some((x) => x.kind !== 'working' && x.file && x.file !== file && fs.existsSync(x.file) && sameRows(read(x.file), now))) {
      const before = `before ${next}`;
      let as = before;
      for (let n = 2; fs.existsSync(path.join(film.triesDir, `${tryStem(part, as)}.tsv`)); n++) as = `${before} ${n}`;
      const at = path.join(film.triesDir, `${tryStem(part, as)}.tsv`);
      fs.mkdirSync(film.triesDir, { recursive: true });
      fs.writeFileSync(at, now);
      writePieces(path.join(film.triesDir, 'PIECES.tsv'), path.basename(at), piecesFor(its.find((x) => x.kind === 'working')?.pieces ?? [], now, now, path.basename(at)).kept);
      kept.push({ part, name: partSlug(as), file: film.rel(at) });
    }
    const working = its.find((x) => x.kind === 'working');
    // Where the cut kept no list of its ready-made pieces, those that stand for the same rows now are the ones.
    pieces.set(table, to.kind === 'cut' && !knew && working && sameRows(working.text(), text) ? working.pieces : to.pieces);
    if (now === null || !sameRows(now, text) || now !== text) fs.writeFileSync(file, text);
    const last = listIn(film.lastSent.full_dir, part);
    if (!last || !sameRows(read(last), text)) {
      const before = last ? read(last) : null;
      const d = before === null ? null : differsIn(text, before, film.fps);
      const was_ = before === null ? null : seams(film, part, before);
      const is = seams(film, part, text, plan);
      const off = was_ ? [was_.into && !is.into ? `the song no longer goes on into ${was_.into} where it did` : null, was_.from && !is.from ? `the song no longer goes on from ${was_.from} where it did` : null].filter(Boolean) : [];
      changed.push({ part, version: to.name, kind: to.kind, by: chosen.get(part)?.by ?? 'cut', note: chosen.get(part)?.note ?? null, differs: d?.words ?? null, off });
      lines.push(`${calledIn(part, to)}${chosen.get(part)?.by === 'person' ? ', as they chose' : ''}${d?.words ? `: ${d.words[0].toLowerCase()}${d.words.slice(1)}` : ''}.${to.shots_only ? ' cut0 knew only its shots and its song, so look at its sound.' : ''}${off.length ? ` Mind that ${off.join(', and ')}.` : ''}`);
    }
  }
  for (const [table, rows] of pieces) writePieces(film.piecesFile, table, rows);
  if (parts.join('\n') !== names.join('\n')) {
    const of = new Map(film.manifest.parts.map((p) => [p.name, p]));
    let at = 0;
    const rows = plan.map(({ part }) => { const f = of.get(part)?.frames ?? base.note.parts?.find((p) => listKey(p.name) === listKey(part))?.frames ?? 0; const row = [part, of.get(part)?.preview_rel ?? '', f, at].join('\t'); at += f; return row; });
    fs.writeFileSync(path.join(film.root, film.manifest.path), `part\tfile\tframes\tstarts\n${rows.join('\n')}\n`);
  }
  const same = parts.filter((p) => !changed.some((c) => c.part === p));
  const said = left.filter((c) => !chosen.has(c.part));
  return {
    name: next, from: base.name, changed, unchanged: same, kept, left: said.map((c) => ({ part: c.part, note: c.note, text: c.text })), declared: changed.map((c) => c.part),
    line: [
      back ? `The lists are those of ${base.name} again${chosen.size ? `, but for ${[...chosen.keys()].join(', ')}` : ''}.` : null,
      ...lines,
      !changed.length ? `Nothing in it differs from ${film.lastSent.name}.` : same.length ? `As in ${film.lastSent.name}, to the letter: ${same.join(', ')}.` : null,
      ...kept.map((k) => `${k.part} was being worked on and is in no cut: that is kept as ${k.file}, and ${`--use ${arg(`${k.part}=${k.name}`)}`} puts it in.`),
      ...said.map((c) => `${c.gone ? 'They chose a version that is not there any more' : 'They chose something this cut has not'}: ${saying(c.text)} (${c.note}).`),
    ].filter(Boolean).join('\n'),
    send: changed.length ? `cut0 run cut0 kit send ${arg(rootDir)} --name ${arg(next)}${changedArg(film, changed.map((c) => c.part))} --told "<what they will see and hear that is new in it>"` : null,
  };
}
