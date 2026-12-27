// Why a part is another after a change, out of what was said of it: "V5: half as long. V13a: more of her." A cut is not sent while a part that changed
// says no reason (reasons.mjs), and whoever said the change in words has said it. It is written over the list, where that rule looks for it, so
// that it is there too when the cut is looked at first and sent by a command of its own.
import path from 'node:path';
import { noReason } from '../says-why.mjs';
import { reasonInCut } from './reasons.mjs';
import { reasonIn, withReason } from './versions.mjs';

const s1 = (x) => String(Math.round(x * 10) / 10); const plain = (t) => String(t ?? '').trim().toLowerCase(); const MOST = 5;
const film = (s) => `${Math.floor(s / 60)}:${String(Math.round((s % 60) * 10) / 10).padStart(s % 60 < 9.95 ? 2 : 1, '0')}`;

const nameOf = (s) => { const f = s?.clip?.file ?? s?.row?.file ?? s?.clip?.media ?? s?.row?.media ?? s?.clip; return typeof f === 'string' ? path.parse(path.basename(f)).name : 'the picture'; };

// lines: what was said of single shots (lay-read.mjs, lay-wishes.mjs), wishes: of the whole film; made: what came of it; last: the cut it is held against.
// What a part said while only the song under it had changed is not true any more once something of its own is another.
const ONLY_THE_SONG = /Its pictures are as they were(?: in \S+)?, and (?:the song goes on under them from another second of it|the song is louder or softer under some of them)\.\s*/g;
// Where in its song a part stands, whatever is written of it.
const inSong = (rows, fps) => rows.filter((r) => r.role === 'music').map((r) => Math.round((r.src_in - r.rec_in / fps) * 20)).join(' ');
// { part: reason }, none of which is one that says nothing (noReason in says-why.mjs), else the cut would wait for another.
export function whysSaid({ lines, wishes = [], made, fps, last = null }) {
  const by = new Map(); const add = (part, t) => { if (part && t) by.set(part, [...by.get(part) ?? [], t]); }; const shots = made.laid[0].shots; const changed = shots.filter((s) => s.changed);
  for (const l of lines) {
    if (l.id === undefined || l.retime?.wide) continue; const s = changed.find((x) => x.line?.n === l.n && (l.to !== 'it' || plain(x.id) === plain(l.id))) ?? null; const part = l.part ?? s?.part ?? shots.find((x) => plain(x.id) === plain(l.id))?.part; const id = s?.id ?? l.id; const clip = l.clip ? path.parse(path.basename(l.clip)).name : null;
    const does = l.kind === 'drop' ? `without ${l.id}` : l.kind === 'move' ? `${l.id} ${l.where} ${l.by}` : l.as ? `${nameOf(l.as)} as ${id}, the way it was in ${l.as_of?.name ?? 'an earlier cut'}` : l.retime ? `${id} ${s1(l.retime.want / fps)} s long` : l.quiet && !clip ? `no music under ${id}` : clip ? `${clip} ${l.to === 'it' ? `as ${id}` : 'is new'}` : `${id}: ${String(l.text ?? '').split('|')[0].replace(/^[^:]*:\s*/, '').trim()}`;
    add(l.kind === 'move' ? l.by_part ?? part : part, l.why ? (l.kind === 'drop' || noReason(l.why) ? `${does}: ${l.why}` : `${id}: ${l.why}`) : does); if (l.kind === 'move' && l.by_part && l.by_part !== part) add(part, `without ${l.id}`);
  }
  for (const w of wishes) {
    if (w.kind === 'beat') for (const p of new Set(w.shots.map((s) => s.part))) add(p, 'its cuts are on the beat');
    if (w.kind === 'last') { const s = shots.findLast((x) => made.parts.some((p) => p.name === x.part && p.text !== null) && x.voices?.length); add(s?.part, `"${w.words.replace(/"/g, "'")}" is said last`); }
    if (w.kind === 'most') for (const p of new Set([...made.long_only ?? []].map((k) => k.split('\n')[0]))) if (!w.part || w.part === p) add(p, `some shots are shorter, so that ${w.part ? 'it' : 'the film'} is at most ${film(w.s)}`);
  }
  // The song goes on under all parts, so it lies elsewhere under those after one that is longer or shorter now; beside one without music it only comes back.
  const only = (p) => { const old = made.film?.parts?.find((x) => x.name === p.name)?.list.rows; return `its pictures are as they were${last ? ` in ${last.name}` : ''}, and ${old && inSong(old, fps) === inSong(p.rows, fps) ? 'the song is louder or softer under some of them' : 'the song goes on under them from another second of it'}`; };
  for (const p of made.parts) if (p.text !== null && !by.has(p.name)) add(p.name, changed.some((s) => s.part === p.name) ? 'what the change needs beside it' : only(p));
  return Object.fromEntries([...by].map(([part, all]) => { const list = [...new Set(all)]; const t = `${list.slice(0, MOST).join('; ')}${list.length > MOST ? `; and ${list.length - MOST} more` : ''}`; const said = `${t[0].toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}`;
    if (!noReason(said, { names: [part], before: last ? { name: last.name, reason: reasonInCut(last, part) } : null })) return [part, said]; const its = changed.filter((s) => s.part === part);
    return [part, `${said} Seen or heard otherwise${last ? ` than in ${last.name}` : ''}: ${its.slice(0, MOST).map((s) => `${s.id}${s.clip ? `, ${nameOf(s)}` : ''}`).join('; ') || 'the song under its pictures'}.`]; }));
}

// The lists with it over them. What was laid since the last cut that was sent is not forgotten: one reason after the other. Where no cut was sent
// yet nobody asks what a part does otherwise.
export function withWhys(parts, whys, { was, last }) {
  if (!last) return parts;
  return parts.map((p) => {
    if (p.text === null || !whys[p.name]) return p; const old = reasonIn(was.find((x) => x.name === p.name)?.text ?? '')?.replace(ONLY_THE_SONG, '').trim(); const sent = reasonInCut(last, p.name); const more = old && old !== sent && !old.includes(whys[p.name]) ? `${old} ` : '';
    return { ...p, text: withReason(p.text, `${more}${whys[p.name]}`) };
  });
}
