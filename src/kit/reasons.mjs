// Why each part of a cut is as it is in it. A cut is not sent while a part that changed says no reason: the person reads
// it beside that version, and choosing between versions means nothing without it. From where: what is given with the
// command, else the first line of its list (`# why: ...`), else the version it is (a try, an earlier cut), else the story it
// was laid from (lay-story.mjs), where that says of it what it did not say before, else what the person is told of the cut,
// where that is about this part, else that only the song moved under it.
import fs from 'node:fs';
import { noReason, unbracket } from '../says-why.mjs';
import { arg, partAndRest } from './command-words.mjs';
import { toldIn } from './lay-story.mjs';
import { listIn, reasonIn, sameRows, triesOf } from './versions.mjs';

const read = (file) => fs.readFileSync(file, 'utf8');
const wordsIn = (t) => String(t ?? '').toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? [];
const SMALL = new Set(['the', 'a', 'an', 'of', 'and', 'der', 'die', 'das', 'und', 'part']);
const names = (text, part) => { const said = new Set(wordsIn(text)); const of = wordsIn(part).filter((w) => !SMALL.has(w)); return of.length > 0 && of.every((w) => said.has(w)); };
const oneLine = (t) => String(t).replace(/\s+/g, ' ').trim();

// Rows of a list as columns by name, without its remarks.
function rowsIn(text) {
  const [head, ...rows] = String(text ?? '').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.split('\t'));
  return rows.map((r) => Object.fromEntries((head ?? []).map((k, i) => [k, r[i] ?? ''])));
}
const longIn = (rows) => Math.max(0, ...rows.map((r) => Number(r.rec_out) || 0));
const SONG_MOVES = new Set(['src_in', 'src_out', 'keys', 'fade_in', 'fade_out']); // of the row of a song that begins elsewhere in itself
// Whether nothing of a part is another but which seconds of the same song lie under it. By that no picture and no voice of it changed.
function onlySongMoved(was, now) {
  const [a, b] = [rowsIn(was), rowsIn(now)]; let moved = false;
  if (a.length !== b.length) return false;
  for (const [i, x] of a.entries()) for (const k of new Set([...Object.keys(x), ...Object.keys(b[i])])) if ((x[k] ?? '') !== (b[i][k] ?? '')) { if (x.role !== 'music' || b[i].role !== 'music' || !SONG_MOVES.has(k)) return false; moved ||= k === 'src_in'; }
  return moved;
}

export const reasonInCut = (cut, part) => { const f = cut && listIn(cut.full_dir, part); return (f && reasonIn(read(f))) ?? cut?.note?.whys?.[part] ?? null; };
// "Ending=The song steps back." as { Ending: ... }; without a part it is for the one that changed.
function givenIn(raw, parts, changed) {
  if (!raw) return {};
  if (!Array.isArray(raw) && typeof raw === 'object') return raw;
  return Object.fromEntries([raw].flat().filter((x) => typeof x === 'string').map((text) => {
    const [part, rest] = partAndRest(text, parts) ?? [];
    if (part) return [part, unbracket(rest)];
    if (changed.length === 1) return [changed[0], unbracket(text)];
    throw new Error(`--why ${JSON.stringify(text.slice(0, 80))} names no part. Say it as ${(changed.length ? changed : parts).slice(0, 2).map((p) => `--why ${arg(`${p}=...`)}`).join(' ')}. Nothing was sent.`);
  }));
}

// { changed, whys, need }: the parts whose lists are not those of the last cut; the reason each part has; and those that
// changed and have none, [{ part, no }], no: what is wrong with the one that was given.
export function reasonsOfCut(film, { told = null, given = null, happens = {}, last = film.lastSent, self = null } = {}) {
  const parts = film.manifest.parts.map((p) => p.name);
  const list = new Map(parts.map((p) => { const f = listIn(film.partsDir, p); return [p, f ? read(f) : null]; }));
  const was = (p) => { const f = last && listIn(last.full_dir, p); return f ? read(f) : null; };
  const changed = parts.filter((p) => list.get(p) !== null && (was(p) === null || !sameRows(list.get(p), was(p))));
  const said = givenIn(given, parts, changed);
  // The song goes on under all the parts, so where one gets longer or shorter it lies elsewhere under the others. That is known here, and nobody is asked why.
  const slid = changed.filter((p) => was(p) !== null && onlySongMoved(was(p), list.get(p)));
  const other = changed.filter((p) => !slid.includes(p) && (was(p) === null || longIn(rowsIn(was(p))) !== longIn(rowsIn(list.get(p)))));
  const whys = {};
  const need = [];
  for (const part of parts) {
    const text = list.get(part);
    if (text === null) continue;
    const before = last && was(part) !== null ? { name: last.name, reason: reasonInCut(last, part) } : null;
    const none = (why) => noReason(why, { names: [part], before });
    if (said[part] !== undefined) { const no = none(said[part]); if (no) need.push({ part, no: `the reason given for it ${no}` }); else whys[part] = oneLine(said[part]); continue; }
    if (!changed.includes(part)) { if (before?.reason) whys[part] = before.reason; continue; }
    const own = reasonIn(text);
    if (own && !none(own)) { whys[part] = own; continue; }
    // Another cut's list or a try as it is: the reason that one has, and none is asked for a second time.
    const same = triesOf(film, part).find((t) => sameRows(read(t.list), text));
    const cut = same ? null : film.sent.films.filter((f) => f.name !== self).reverse().find((f) => { const x = listIn(f.full_dir, part); return x && sameRows(read(x), text); });
    const its = same?.why ?? (cut ? reasonInCut(cut, part) : null);
    if (its || cut) { if (its) whys[part] = its; continue; }
    // A story they chose says why it stands there. Changed under the same word of it, a part is asked for its reason as any other.
    const told_ = toldIn(text)?.why; if (told_ && told_ !== toldIn(was(part))?.why && !none(told_)) { whys[part] = oneLine(told_); continue; }
    // Of a first cut there is nothing that the part does otherwise: what happens in it is why it is there.
    if (!last && happens[part] && !none(happens[part])) { whys[part] = oneLine(happens[part]); continue; }
    if (told && !none(told) && (changed.length === 1 || names(told, part))) { whys[part] = oneLine(told); continue; }
    if (other.length && slid.includes(part)) { whys[part] = `Its pictures and voices are as in ${last.name}. Only the song lies elsewhere under it, as ${other.join(' and ')} ${other.length === 1 ? 'is' : 'are'} not as long as before.`; continue; }
    need.push({ part, no: own ? `the line "# why:" of its list ${none(own)}` : null });
  }
  return { changed, whys, need };
}
const formFor = (part, does) => `--why ${arg(`${part}=<${does}>`)}`;
// The first cut is not held back for them: they are asked for in its answer. What comes after it is told apart from it.
export const askFirst = (need, name) => `Nothing says why ${need.length === 1 ? `${need[0].part} is` : `these parts are`} as ${need.length === 1 ? 'it is' : `they are: ${need.map((n) => n.part).join(', ')}`}. Whoever tries another way later stands it beside this one, so say it while you know it. The same command again, with ${need.length === 1 ? 'this' : 'these'} at its end, filled in, adds ${need.length === 1 ? 'it' : 'them'} to ${name} and changes nothing else: ${need.map((n) => formFor(n.part, `why this version: what ${n.part} is for, and why it goes this way`)).join(' ')}`;
export function needLine({ need }, last) {
  const [one] = need;
  const what = need.length === 1 ? `${one.part} is not as it was in ${last}, and nothing says why${one.no ? `: ${one.no}` : ''}.` : `These parts are not as they were in ${last}, and nothing says why: ${need.map((n) => `${n.part}${n.no ? ` (${n.no})` : ''}`).join(', ')}.`;
  return `${what} Nothing was sent. Give the same command again with ${need.length === 1 ? 'this' : 'these'} at its end, filled in: ${need.map((n) => formFor(n.part, `what ${n.part} does now that it did not in ${last}`)).join(' ')}`;
}
