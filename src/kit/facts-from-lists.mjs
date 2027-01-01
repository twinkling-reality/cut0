// What a chat hands over as a list and keeps as facts of its own: what agents saw who watched the clips (watched.mjs), and what of the footage
// is to stay out of the film (keep-out.mjs).
//
// The list is what counts. Handed over again, what stands in it word for word is left as it is, a line on the same seconds in other words takes
// the place of the one before, and one that is gone from it is taken back, also where another chat handed it over. All of it is read before any of
// it is written: with a line that cannot be right nothing is, and each such line is named.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { copyIndexOf } from '../copies.mjs';
import { looksLikeFile } from '../door-filter.mjs';
import { safeJson } from '../footage/common.mjs';
import { goproTwins } from '../media.mjs';
import { chatOf } from '../setup/call.mjs';
import { asChat, hasChat } from './as-chat.mjs';

const SAME_S = 0.25; const AT_ONCE = 250; const FAULTS = 25; const NAMES = 12;
export const num = (n) => n.toLocaleString('en-US'); export const count = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
export const some = (l, most = NAMES) => `${l.slice(0, most).join(', ')}${l.length > most ? ` and ${num(l.length - most)} more` : ''}`;

// ---------- the lists ----------

// One of them keeps its place by the folder it was handed over in and its own name there.
const keyOf = (what, root, file) => { const rel = path.relative(root, file); return `${what} ${path.basename(file).replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} _-]+/gu, ' ').slice(0, 50).trim()} ${crypto.hash('sha256', rel, 'hex').slice(0, 6)}`; };
// read: of the text of one, { rows, faults: [{ line, why }], left } or null where it is no such list. is: how one looks.
export function listsIn(dir, files, { what, of, read, is }) {
  const root = fs.realpathSync(path.resolve(dir));
  return files.map((f) => {
    let text; const file = path.resolve(f); try { text = fs.readFileSync(file, 'utf8'); } catch { throw new Said(`There is no list at ${f}. Nothing was written.`); }
    const found = read(text); if (!found) throw new Said(`${f} is no list of ${of}. ${is} Nothing was written.`); return { name: path.basename(file), key: keyOf(what, root, fs.realpathSync(file)), ...found };
  });
}
export function refuseFaults(faults) {
  if (faults.length) throw new Said(`Nothing was written. ${count(faults.length, 'line')} cannot be right:\n${faults.slice(0, FAULTS).map((x) => `  ${x.list}, line ${x.line}: ${x.why}.`).join('\n')}${faults.length > FAULTS ? `\n  and ${num(faults.length - FAULTS)} more` : ''}`);
}

// ---------- the clips they name ----------

// By id, by the beginning of one that only one clip has, or by the name of its file, with its ending or without. find: the one clip a line is of, or
// null. having: Map(each clip of a name -> the name of its file).
const nameOf = (s) => path.basename(s).toLowerCase().normalize('NFC'); const stemOf = (b) => b.replace(/\.[^.]+$/, '');
export function clipsOf(store, project) {
  const { canonicalOf } = copyIndexOf(store, project); const one = (id) => canonicalOf.get(id) ?? id; const all = new Map(store.listAssets(project).map((a) => [a.id, a])); const begins = Map.groupBy([...all.keys()], (id) => id.slice(0, 6)); const names = new Map(); const stems = new Map();
  for (const { asset, path: p } of store.db.prepare('SELECT asset, path FROM asset_paths WHERE project = ?').all(project)) { const b = nameOf(p); for (const [map, k] of [[names, b], [stems, stemOf(b)]]) map.set(k, (map.get(k) ?? new Set()).add(asset)); }
  const only = (set) => { const ids = new Set([...set ?? []].map(one)); return ids.size === 1 ? [...ids][0] : null; };
  const byId = (s) => { if (all.has(s)) return s; if (s.length < 6) return null; const l = (begins.get(s.slice(0, 6)) ?? []).filter((id) => id.startsWith(s)); return new Set(l.map(one)).size === 1 ? one(l[0]) : null; };
  const byName = (s) => { const b = nameOf(s); return only(names.get(b)) ?? only(stems.get(stemOf(b))); };
  // Words with the clips in them by their whole id, and no name of a file: { text, ids }.
  const linked = (text) => {
    const ids = new Set(); const put = (id) => { ids.add(id); return id; };
    const t = text.replace(/\ba[0-9a-f]{5,16}\b/g, (m) => { const id = byId(m); return id ? put(id) : m; }).replace(/[\p{L}\p{N}_-]*\d{3,}[\p{L}\p{N}_-]*(?:\.[a-z0-9]{2,4}\b)?/giu, (m) => { if (all.has(m)) return m; const id = byName(m); return id ? put(id) : looksLikeFile(m) ? m.replace(/\.[^.]+$/, '') : m; });
    return { text: t.replace(/\b(a[0-9a-f]{16}) \(\1\)/g, '$1'), ids: [...ids] };
  };
  return {
    all, one, linked, holdOf: (id) => store.heldOf(id) ?? null, find: (row) => (row.id && byId(row.id)) ?? (row.file ? byName(row.file) : null),
    // Every file with this name, or, where it is given without an ending, with it in its own: a whole word of it, also under the other name a GoPro gives.
    having: (s) => {
      const b = nameOf(s); const ending = /\.[a-z0-9]{2,4}$/.test(b); const as = [stemOf(b), ...goproTwins(stemOf(b))]; const hits = new Map(); const put = (k, ids) => { for (const id of ids ?? []) if (all.has(id)) hits.set(id, k); };
      if (ending) { put(b, names.get(b)); if (!hits.size) for (const x of as) put(x, stems.get(x)); return hits; }
      const word = new RegExp(`(?<![a-z0-9])(?:${[b, ...goproTwins(b)].map((x) => x.replace(/[$()*+./?[\\\]^{|}]/g, '\\$&')).join('|')})(?!\\d)`, 'u'); for (const [k, ids] of names) if (word.test(stemOf(k))) put(k, ids); return hits;
    },
  };
}

// ---------- what is written ----------

// What of the facts is to be written, held against what these lists said before: { put: [{ l, line, fact }], gone: [id], old: [id], same, changed }.
// What stands there word for word goes first, then what lies at the same seconds in other words. The seconds of a fact are those of a picture of the
// clip, so they can lie a little beside the ones in the list. old: what other words take the place of and another chat wrote.
function against(store, project, { lists, facts, whole, name, lane }) {
  const put = []; const gone = []; const older = []; let same = 0; let changed = 0; const said = (label, value) => JSON.stringify([label ?? null, value ?? null]); const off = (r, f) => Math.max(Math.abs(r.from_s - f.from_s), Math.abs(r.to_s - f.to_s));
  for (const l of lists) {
    const there = store.db.prepare("SELECT id, asset, lower(kind) AS kind, from_s, to_s, label, value, author FROM range_facts WHERE project = ? AND run_id = ? AND actor_type = 'agent' AND superseded_by IS NULL AND checked != 'rejected'").all(project, l.key); const left = new Set(there.map((r) => r.id)); const by = Map.groupBy(there, (r) => `${r.asset} ${r.kind}`); const rest = [];
    const old = (f, test = () => true) => { const r = (by.get(`${f.asset} ${f.kind}`) ?? []).filter((x) => left.has(x.id) && (whole(f) || off(x, f) <= SAME_S) && test(x)).sort((x, y) => off(x, f) - off(y, f))[0]; if (r) left.delete(r.id); return r; };
    for (const x of facts) if (x.l === l) { if (old(x.fact, (r) => said(r.label, safeJson(r.value)) === said(x.fact.label, x.fact.value))) same += 1; else rest.push(x); }
    for (const x of rest) { const was = old(x.fact); const mine = was && (!lane || was.author === lane); put.push({ ...x, fact: { ...x.fact, analyzer: { name, run: l.key }, ...(mine ? { supersedes: was.id } : {}) } }); if (was) changed += 1; if (was && !mine) older.push(was.id); }
    gone.push(...left);
  }
  return { put, gone, old: older, same, changed };
}

// Whether the chat that works in this folder can write at all: said before anything is read.
export const needChat = (at, write) => { if (!write && !hasChat(at)) throw new Said('No chat of cut0 works in this folder, so nothing can be written down. cut0 use begins one.'); };

// facts: [{ l: the list it is from, line, fact }]. whole: whether a fact is of its clip and not of some seconds of it. name: what keeps them. write:
// what hands it to cut0, (tool, args) => { status, out } or null, else the chat of the folder. { written, same, changed, taken_back }.
export async function keepFacts(store, project, { at, write = null, lists, facts, whole, name }) {
  const lane = write ? null : chatOf(at.keyDir, path.resolve(at.dir)); const send = write ?? ((tool, args) => asChat(at, tool, args)); const { put, gone, old, same, changed } = against(store, project, { lists, facts, whole, name, lane }); let written = 0;
  const sent = async (args, lines) => {
    const r = await send('propose', { project, ...args }); const so = written ? ` ${num(written)} of ${num(put.length)} are written. Run the same line again: what is there is left as it is.` : ' Nothing was written.'; if (!r) throw new Said(`cut0 did not answer.${so}`);
    if (r.status >= 300) throw new Said(`cut0 did not take it.${so}\n${(r.out?.problems ?? [{ fix: r.out?.error ?? 'It gave no reason.' }]).slice(0, FAULTS).map((p) => { const x = lines[Number(/\[(\d+)\]/.exec(p.field ?? '')?.[1])]; return `  ${x ? `${x.l.name}, line ${x.line}: ` : ''}${p.fix}`; }).join('\n')}`);
  };
  for (let i = 0; i < put.length; i += AT_ONCE) { const now = put.slice(i, i + AT_ONCE); await sent({ range_facts: now.map((x) => x.fact) }, now); written += now.length; }
  for (const [ids, note] of [[old, 'in other words in its list now'], [gone, 'no longer in the list it came from']]) for (let i = 0; i < ids.length; i += AT_ONCE) await sent({ fact_checks: ids.slice(i, i + AT_ONCE).map((fact) => ({ fact, checked: 'rejected', note })) }, []);
  return { written: put.length, same, changed, taken_back: gone.length };
}
// 'Of what these lists said before, 8 stand as they were.', or null where they said nothing before.
export const beforeLine = ({ same, changed, taken_back: back }, lists) => (same || changed || back ? `Of what ${lists === 1 ? 'this list' : 'these lists'} said before, ${[same && `${num(same)} ${same === 1 ? 'stands as it was' : 'stand as they were'}`, changed && `${num(changed)} ${changed === 1 ? 'has' : 'have'} new words`, back && `${num(back)} ${back === 1 ? `is no longer in ${lists === 1 ? 'it' : 'them'} and is` : `are no longer in ${lists === 1 ? 'it' : 'them'} and are`} taken back`].filter(Boolean).join(', ')}.` : null);
