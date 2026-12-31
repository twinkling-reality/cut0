// A song as an agent asks for it before it cuts (cut0://song/<film>/<song>?at=41.2,80) and reads it: where somebody sings, where the
// full band comes in, where it can stop, and what comes after each second asked for. The map is song-cutter.mjs, what was heard song-ears.mjs.
// And which song for a scene (cut0://song/<film>?for=<part>): song-for-scene.mjs.
import { atSecond, clearNear } from '../song-cutter.mjs';
import fs from 'node:fs';
import { saidOfSongs } from '../as-agreed.mjs';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { Refusal } from '../refusal.mjs';
import { readScene, rankSongs } from '../song-for-scene.mjs';
import { clipOfRow } from '../sent-films.mjs';

const FORM = 'the address is cut0://song/<project> for its songs, or cut0://song/<project>/<song>?at=<seconds>, with several seconds as at=12,40.5.';
const FOR = 'for is a part of the newest cut that was sent, by its name, a part of another one as <cut>/<part>, or a version of a part ("b12").';
export function songAsked(uri) {
  const [address, asked = ''] = uri.split(/\?(.*)/s); let [project, song] = [];
  try { [project, song = null] = address.slice('cut0://song/'.length).split('/').map(decodeURIComponent); } catch { throw new Refusal({ field: 'uri', fix: FORM }); }
  const query = new URLSearchParams(asked); const numbers = (k, of) => { const l = (query.get(k) ?? '').split(',').map((x) => x.trim()).filter(Boolean).map(Number); if (l.some((x) => !Number.isFinite(x) || x < 0) || l.length > 40) throw new Refusal({ field: k, fix: `${k} is up to 40 seconds of the ${of}, as ${k}=12,40.5.` }); return l; };
  const scene = query.get('for')?.trim() || null; if (query.has('for') && !scene) throw new Refusal({ field: 'for', fix: FOR }); return { project, song, at: numbers('at', 'song'), scene, on: numbers('on', 'scene') };
}

const span = (x) => `${x.from_s}-${x.to_s}`; const mark = { sure: '', likely: ' likely', estimated: ' estimated', unsure: ' perhaps' }; const how = (x) => mark[x.sure] ?? ` ${x.sure}`;
const next = (x, none) => (x ? `in ${x.in_s} s, at ${x.at_s}${how(x)}` : none);
export function secondTold(map, t) {
  const a = atSecond(map, t); const { known } = map.singing; const none = known ? 'none after it' : 'not known'; const clear = a.line ? clearNear(map, t) : null;
  return {
    at_s: a.at_s, singing: a.line ? `inside a line${how(a.line)}, ${span(a.line)}: a cut here is heard${clear?.by_s ? `, the nearest second between words is ${clear.at_s}` : ''}` : a.singing,
    next_voice: next(a.next_voice, none), next_line_end: next(a.next_line_end, none), next_full_hit: next(a.next_full_hit, 'none after it'), can_stop: next(a.next_stop, 'nowhere after it'), ...(a.in_hole ? { in_a_hole: true } : {}),
  };
}
const kindOf = (s) => (s.page ? { listened_to: s.page.host, heard_from_s: s.page.from_s, heard_s: s.page.heard_s } : {});
export function songsTold(uri, list) {
  return { uri, songs: list.map((s) => ({ song: s.ref, ...(s.page ? { label: s.name } : {}), ...(s.map ? { seconds: s.map.duration_s } : kindOf(s)) })), line: `${list.length} song${list.length === 1 ? '' : 's'}. Read cut0://song/<project>/<song>?at=<seconds> before you cut one.` };
}
export function songTold(uri, s, at = []) {
  const head = { uri, song: s.ref, ...(s.page ? { label: s.name } : {}), ...kindOf(s) }; if (!s.cutter) return { ...head, ...(s.still_to_hear ? { still_to_hear: true } : {}), line: `Where somebody sings in it is not known: ${s.why}.` };
  const m = s.cutter; const { lines, pauses } = m.singing; const first = lines[0];
  const line = [m.singing.known || lines.length ? first ? `The first voice is at ${first.from_s} s${how(first)}` : 'Nobody was heard singing' : 'Whether somebody sings is not known', m.full_hits.length ? `the full band comes in at ${m.full_hits.slice(0, 6).map((h) => h.at_s).join(', ')} s` : 'no second stands out as the full band coming in', `${m.can_stop.length} place${m.can_stop.length === 1 ? '' : 's'} to stop at`].join('; ');
  return {
    ...head, seconds: m.seconds, line: `${line}.`, ...(s.held_back ? { held_back: s.held_back.map(([a, b]) => `${a}-${b}`), } : {}),
    ...(at.length ? { at: at.map((t) => secondTold(m, t)) } : {}),
    singing: { known_by: m.singing.how, lines: lines.map((l) => `${span(l)}${how(l)}`), pauses: pauses.map(span) },
    full_hits: m.full_hits.map((h) => `${h.at_s}${how(h)}${h.after_hole ? ', after a hole' : h.rise_db ? `, ${h.rise_db} dB up` : ''}`),
    holes: m.holes.map((h) => `${span(h)}${how(h)}${h.full_after ? ', then the full band' : ', then what was before'}`),
    can_stop: m.can_stop.map((x) => `${x.at_s}${how(x)}: ${x.why}${x.last_struck_s ? `, last struck at ${x.last_struck_s}` : ''}${x.let_ring ? ' (what is played goes on, so let it fade behind the cut)' : ''}`),
    good_to_a_s: m.within_s, not_known: 'What is sung, and what the song feels like. A backing voice or an instrument like a voice may stand among the lines, and right where the full band comes in a line can seem to begin up to half a second early.', more: 'What comes after a second you mean to cut at: ?at=<seconds>, several with commas.',
  };
}

// The rows of a scene: of a part of a cut that was sent, or of a version that has a list.
function rowsOf(store, project, filmCut, scene, reader) {
  const read = (list, fps) => ({ rows: parseEditTableTsv(fs.readFileSync(list, 'utf8')).rows, fps }); const from = filmCut.reader(project); const branch = /^[bx]\d+$/.test(scene) ? store.getBranch(scene) : null;
  if (branch && reader.seen(project, branch.class)) { const f = filmCut.listOf(project, scene); if (f?.list && f.frame > 0 && fs.existsSync(f.list)) return { ...read(f.list, 1 / f.frame), name: scene, clipOf: clipOfRow(store, project, from.root) }; throw new Refusal({ field: 'for', fix: `cut0 has no list of ${scene}. ${FOR}` }, 404); }
  const slash = scene.indexOf('/'); const [cut, part] = slash > 0 && from.films.some((f) => f.name === scene.slice(0, slash)) ? [scene.slice(0, slash), scene.slice(slash + 1)] : [from.current, scene]; if (!cut) throw new Refusal({ field: 'for', fix: `no cut of ${project} was sent yet. ${FOR}` }, 404);
  const tl = from.cut(cut); const low = part.toLowerCase(); const p = tl.parts.find((x) => x.name.toLowerCase() === low); if (!p?.list || !fs.existsSync(p.list)) throw new Refusal({ field: 'for', fix: `${cut} has no part ${JSON.stringify(part.slice(0, 80))}. Its parts: ${tl.parts.slice(0, 20).map((x) => x.name).join(', ')}. ${FOR}` }, 404);
  return { ...read(p.list, tl.fps), name: p.name, cut, clipOf: (r) => tl.clip_of(r.file, r.media) };
}
const MOST = 6; const PARTS = { hits: 'full hits on the moments that count', words: 'nobody sings over the words', ending: 'it ends with the scene', energy: 'it grows with the pictures' };
export async function songsFor(uri, { store, project, filmCut, scene: asked, on, reader }) {
  store.needProject(project); const s = rowsOf(store, project, filmCut, asked, reader); const scene = await readScene({ store, project, ...s, reader, on }); const { root } = filmCut.reader(project); const list = filmCut.songs.songs(project, reader); const songs = await Promise.all(list.map((x) => filmCut.songs.of(project, x, reader)));
  const said = new Map(saidOfSongs(store, project, list.map((x) => ({ asset: x.page ? null : x.ref, name: x.name })), { reader, root }).map((x) => [x.index, x])); const all = rankSongs(scene, songs, said); const word = (w) => ({ owner_said: `${w.says}${w.text ? `: "${w.text.slice(0, 200)}"` : ''}${w.id ? ` (${w.id})` : ''}` });
  const one = (x) => ({ song: x.ref, ...(x.page ? { label: x.name } : {}), ...(x.word ? word(x.word) : {}), ...(x.best ? { lay: `its second ${x.best.song_s} at ${x.best.enters_s} s of the scene`, for: x.best.for, against: x.best.against, measured: Object.fromEntries(Object.entries(x.best.parts).map(([k, v]) => [k, v === null ? (k === 'words' && !scene.talk.length ? 'no spoken words known in it' : k === 'hits' && !scene.marks.length ? 'no moment named' : 'not known') : Math.round(v * 100)])) } : { not_ranked: x.why, ...(x.still_to_hear ? { still_to_hear: true } : {}) }), counts: x.counts });
  const took = all.filter((x) => x.word?.says === 'yes').length; const no = all.filter((x) => x.word?.says === 'no').length; const waits = all.filter((x) => x.still_to_hear).length;
  return {
    uri, scene: { name: s.name, ...(s.cut ? { cut: s.cut } : {}), seconds: scene.seconds, shots: scene.shots, spoken: scene.talk.map(([a, b]) => `${a}-${b}`), moments: scene.marks, ...(scene.marks_from ? { moments_from: scene.marks_from } : {}) },
    line: `${all.filter((x) => x.best).length} of ${all.length} songs laid under ${s.name}, each at its best place, the best first.${no ? ` The owner said no to ${no}: ${no === 1 ? 'it stands' : 'they stand'} last.` : ''}${took ? ` They said yes to ${took}.` : ''}${waits ? ` ${waits} ${waits === 1 ? 'is' : 'are'} still being listened to: read this again in half a minute.` : ''} This is measured, and cut0 does not know what a song feels like: listen, and let the owner choose.`,
    songs: all.slice(0, MOST).map(one), ...(all.length > MOST ? { also: all.slice(MOST).map((x) => x.ref) } : {}),
    order: `${Object.entries(PARTS).map(([k, w]) => `${k}: ${w}`).join('. ')}. Each is 0 to 100 and counts the same, and what is not known counts as the middle.`,
    not_known: `What a song feels like, and what is sung in it.${scene.marks.length ? '' : ' Which moments of the scene count: name them with on=<seconds of the scene>, several with commas.'}${scene.lively ? '' : ' How much moves in the pictures.'}`,
    more: 'Let them hear up to three of these under the scene: cut0 kit audition.',
  };
}
