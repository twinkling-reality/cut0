// A song as an agent asks for it before it cuts (cut0://song/<film>/<song>?at=41.2,80) and reads it: where somebody sings, where the
// full band comes in, where it can stop, and what comes after each second asked for. The map is song-cutter.mjs, what was heard song-ears.mjs.
// And which song for a scene (cut0://song/<film>?for=<part>): song-for-scene.mjs.
import { atSecond, clearNear, levelIn } from '../song-cutter.mjs';
import fs from 'node:fs';
import { saidOfSongs } from '../as-agreed.mjs';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { Refusal } from '../refusal.mjs';
import { countsOf, nearLength, passagesOf, readScene, rankSongs, sceneOfLength } from '../song-for-scene.mjs';
import { clipOfRow } from '../sent-films.mjs';
import { andSo } from '../whose-words.mjs';

const FORM = 'the address is cut0://song/<project> for its songs, or cut0://song/<project>/<song>?at=<seconds>, where <song> is its id, its file name or its path in the work folder, with several seconds as at=12,40.5.';
const FOR = 'for is a part of the newest cut that was sent, by its name, a part of another one as <cut>/<part>, or a version of a part ("b12").';
export function songAsked(uri) {
  const [address, asked = ''] = uri.split(/\?(.*)/s); let [project, song] = [];
  // A song may be named by its path in the work folder, with the strokes of it written as they are.
  try { let rest; [project, ...rest] = address.slice('cut0://song/'.length).split('/').map(decodeURIComponent); song = rest.length ? rest.join('/') : null; } catch { throw new Refusal({ field: 'uri', fix: FORM }); }
  const query = new URLSearchParams(asked); const numbers = (k, of) => { const l = (query.get(k) ?? '').split(',').map((x) => x.trim()).filter(Boolean).map(Number); if (l.some((x) => !Number.isFinite(x) || x < 0) || l.length > 40) throw new Refusal({ field: k, fix: `${k} is up to 40 seconds of the ${of}, as ${k}=12,40.5.` }); return l; };
  const scene = query.get('for')?.trim() || null; if (query.has('for') && !scene) throw new Refusal({ field: 'for', fix: FOR }); const one = (k) => { const l = numbers(k, 'song'); if (l.length > 1) throw new Refusal({ field: k, fix: `${k} is one number of seconds.` }); return l[0] ?? null; };
  const long = one('long'); const then = query.get('then')?.trim() || null; if (long !== null && (long < 3 || long > 900)) throw new Refusal({ field: 'long', fix: 'long is how many seconds of the song are wanted, 3 to 900.' });
  if (then && !song) throw new Refusal({ field: 'then', fix: 'then is the song that comes after one: cut0://song/<project>/<song>?then=<another song>&at=<second the first is left at>&in=<second the other comes in at>.' });
  return { project, song, at: numbers('at', 'song'), scene, on: numbers('on', 'scene'), long, then, into: one('in') };
}

const span = (x) => `${x.from_s}-${x.to_s}`; const mark = { sure: '', likely: ' likely', estimated: ' estimated', unsure: ' perhaps' }; const how = (x) => mark[x.sure] ?? ` ${x.sure}`;
const next = (x, none) => (x ? `in ${x.in_s} s, at ${x.at_s}${how(x)}` : none);
// The first beat of the next bar after a second, where the beats of the song are known. Which beat is the first is a guess.
const barAfter = (bars, t) => (bars ?? []).find((b) => b > t + 0.02) ?? null;
export function secondTold(map, t, bars = null) {
  const a = atSecond(map, t); const { known } = map.singing; const none = known ? 'none after it' : 'not known'; const clear = a.line ? clearNear(map, t) : null;
  return {
    at_s: a.at_s, singing: a.line ? `inside a line${how(a.line)}, ${span(a.line)}: a cut here is heard${clear?.by_s ? `, the nearest second between words is ${clear.at_s}` : ''}` : a.singing,
    next_voice: next(a.next_voice, none), next_line_end: next(a.next_line_end, none), next_full_hit: next(a.next_full_hit, 'none after it'), can_stop: next(a.next_stop, 'nowhere after it'), ...(a.in_hole ? { in_a_hole: true } : {}),
    ...(bars?.length ? { next_bar: barAfter(bars, t) === null ? 'none after it' : `in ${Math.round((barAfter(bars, t) - t) * 100) / 100} s, at ${Math.round(barAfter(bars, t) * 100) / 100} perhaps` } : {}),
  };
}
// The same in one sentence: who asks at a second reads this first, and some programs show nothing else.
function secondLine(map, t, bars) {
  const a = atSecond(map, t); const at = (x) => `${x.at_s} s${how(x)}`; const bar = barAfter(bars, t);
  const sung = a.line ? `At ${a.at_s} s a line is being sung${how(a.line)}, from ${a.line.from_s} to ${a.line.to_s} s` : `At ${a.at_s} s ${map.singing.known ? 'nobody sings' : 'it is not known whether somebody sings'}`;
  const then = [a.next_voice ? `the next voice is at ${at(a.next_voice)}` : null, bar === null ? null : `the next bar begins at ${Math.round(bar * 100) / 100} s perhaps`, a.next_full_hit ? `the full band comes in at ${at(a.next_full_hit)}` : null, a.next_stop ? `it can stop at ${at(a.next_stop)}` : null].filter(Boolean);
  return `${sung}${then.length ? `; ${then.join(', ')}` : ''}.`;
}
// What an answer rests on, said in every one: no agent hears a song, so it has to know what was measured and what was only guessed.
const KNOWN = {
  song: { measured: 'loudness, the full hits, the holes, where it can stop and the beats, all from the sound itself', estimated: 'where somebody sings: a program took the voice out of the mix, and each line says how sure it is', guessed: 'which beat is the first of a bar, and whether a cut anywhere is heard: nobody listened to it' },
  scene: { measured: 'the seconds, the loudness, the full hits, the stops, the length of the scene and how much moves in it', estimated: 'where somebody sings and where somebody speaks', guessed: 'that a passage which measures well also suits the scene. Which moments count is a guess too where moments_from says so' },
  two: { measured: 'loudness and tempo of each, and where each is left and comes in', estimated: 'whether somebody sings there', guessed: 'what the change sounds like: worked out from those numbers, heard by nobody' },
};
const kindOf = (s) => (s.page ? { listened_to: s.page.host, heard_from_s: s.page.from_s, heard_s: s.page.heard_s } : {});
// What a song is called in an answer: its id, or the label of a page. Never the name of its file.
const named = (s) => ({ song: s.ref, ...(s.page ? { label: s.name } : {}) });
const soon = (s) => (s.about_s ? `in about ${s.about_s} s, or later while this Mac does other heavy work` : null);
const waitsFor = (s) => ({ ...(s.still_to_hear ? { still_to_hear: true, about_s: s.about_s } : {}) }); const whyNot = (s) => `${s.why}${s.about_s ? `: read this again ${soon(s)}` : ''}`;
// The address as it is told back: with the ids of the songs, also where a file's name was asked for. No answer names a file (docs/explanation/security.md).
export function addressOf(uri, project, ref, then = null) {
  const [, asked] = uri.split(/\?(.*)/s); let q = asked ? `?${asked}` : ''; if (then) { const p = new URLSearchParams(asked); p.set('then', then); q = `?${p}`; } return `${uri.slice(0, uri.indexOf('://') + 3)}${uri.slice(uri.indexOf('://') + 3).split('/')[0]}/${encodeURIComponent(project)}/${encodeURIComponent(ref)}${q}`;
}
const PUT = 'Put the audio files, each at least 30 s long, into a folder called songs in the work folder of the film.';
const LIST = 'cut0 kit song . --names, in the folder of the film, says which file is which';
const apart = (s) => (s.counts ? { beats_a_minute: s.counts.beats_a_minute ?? 'not known', sung: s.counts.sung_percent === null ? 'not known' : s.counts.sung_percent ? `${s.counts.sung_percent}% of it` : 'nobody was heard singing' } : {});
export function songsTold(uri, { songs, short, unread, followed }) {
  const n = songs.filter((s) => !s.measured && s.about_s).length; const last = Math.max(...songs.map((s) => s.about_s ?? 0)); const why = new Map(); for (const u of unread) why.set(u.why, (why.get(u.why) ?? 0) + 1);
  return {
    uri, songs: songs.map((s) => ({ ...named(s), ...(s.page ? kindOf(s) : { seconds: Math.round(s.seconds * 100) / 100, measured: s.measured ? 'yes' : s.about_s ? soon(s) : `no: ${s.why}`, ...apart(s) }), ...(s.also?.length ? { files: s.also.length + 1 } : {}), ...(s.same_sound_as ? { same_sound_as: s.same_sound_as.ref } : {}) })),
    ...(why.size ? { not_read: [...why].map(([w, files]) => ({ files, why: w })) } : {}), ...(short ? { left_out: `${short} sound${short === 1 ? '' : 's'} shorter than 30 s` } : {}),
    line: songs.length ? `${songs.length} song${songs.length === 1 ? '' : 's'}.${n ? ` cut0 is still measuring ${n}, all of them within about ${last} s.` : ''} ${LIST}. Read cut0://song/<project>/<song>?at=<seconds> before you cut one, with its id, its file name or its path. ${followed ? 'To add one, put it beside them in the folder songs.' : ''}`.trim()
      : followed ? `This film has no songs yet. ${PUT} cut0 finds them there within seconds, reads them where they lie and changes nothing.` : `This film has no songs, and cut0 follows no work folder of it. ${PUT} The owner turns the folder on in cut0, under Settings.`,
  };
}
// The phrases of what is played, where the music itself comes to an end of one; near seconds that are held back nothing is told.
function playedPhrases(s) {
  const all = (s.map?.phrase_ends ?? []).filter((p) => !(s.held_back ?? []).some(([a, b]) => p.at_s > a - 6 && (p.from_s ?? p.at_s) < b + 6)).sort((a, b) => a.at_s - b.at_s).slice(0, 40);
  return all.length ? all.map((p) => `${p.from_s !== null && p.at_s - p.from_s > 0.5 ? `${p.from_s}-` : 'ends at '}${p.at_s}${p.confidence !== null && p.confidence !== undefined && p.confidence < 0.6 ? ' perhaps' : ''}`) : s.page ? 'not measured of a page' : 'none found, which does not say that there are none';
}
export function songTold(uri, s, at = []) {
  const head = { uri, ...named(s), ...kindOf(s) }; if (!s.cutter) return { ...head, ...waitsFor(s), line: `Where somebody sings in it is not known: ${whyNot(s)}.` };
  const m = s.cutter; const { lines, pauses } = m.singing; const first = lines[0];
  const line = [m.singing.known || lines.length ? first ? `The first voice is at ${first.from_s} s${how(first)}` : 'Nobody was heard singing' : 'Whether somebody sings is not known', m.full_hits.length ? `the full band comes in at ${m.full_hits.slice(0, 6).map((h) => h.at_s).join(', ')} s` : 'no second stands out as the full band coming in', `${m.can_stop.length} place${m.can_stop.length === 1 ? '' : 's'} to stop at`].join('; ');
  return {
    ...head, seconds: m.seconds, line: at.length ? at.slice(0, 3).map((t) => secondLine(m, t, s.bars)).join(' ') : `${line}.`, ...(s.held_back ? { held_back: s.held_back.map(([a, b]) => `${a}-${b}`), } : {}),
    ...(at.length ? { at: at.map((t) => secondTold(m, t, s.bars)) } : {}),
    singing: { known_by: m.singing.how, lines: lines.map((l) => `${span(l)}${how(l)}${l.end ? ` (end ${l.end})` : ''}`), ...(lines.some((l) => l.end) ? { ends: 'Where an end is likely or perhaps one, the singer hardly pauses: a short breath or dip was measured there, and it may be between two words of one line, seldom inside a word. Let a person hear a cut that is made there.' } : {}), pauses: pauses.map(span) },
    full_hits: m.full_hits.map((h) => `${h.at_s}${how(h)}${h.after_hole ? ', after a hole' : h.rise_db ? `, ${h.rise_db} dB up` : ''}`),
    holes: m.holes.map((h) => `${span(h)}${how(h)}${h.full_after ? ', then the full band' : ', then what was before'}`),
    can_stop: m.can_stop.map((x) => `${x.at_s}${how(x)}: ${x.why}${x.last_struck_s ? `, last struck at ${x.last_struck_s}` : ''}${x.let_ring ? ' (what is played goes on, so let it fade behind the cut)' : ''}`),
    phrases: { sung: 'each line of singing is one', played: playedPhrases(s) },
    unheard: s.page ? 'A page can not be joined: only where it can be left is known.' : `To leave seconds out, or take a passage at another length, so that the join is likely not heard: cut0 kit song . --song ${s.ref} --length <s> with --without <from-to>, or --start <s> --ends any, or --keep <from-to>. It says for each join how likely it is heard, and --use makes the file.`,
    known_by: KNOWN.song, good_to_a_s: m.within_s, not_known: 'What is sung, and what the song feels like. A backing voice or an instrument like a voice may stand among the lines, and right where the full band comes in a line can seem to begin up to half a second early.', more: 'What comes after a second you mean to cut at: ?at=<seconds>, several with commas. Which passage of it fits a scene: ?for=<part>, or ?long=<seconds>, with the nearest better length beside it. How another song follows it: ?then=<song>&at=<second left>&in=<second of the other>.',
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
const partsTold = (x, scene) => Object.fromEntries(Object.entries(x.parts).map(([k, v]) => [k, v === null ? (k === 'words' && !scene.talk.length ? 'no spoken words known in it' : k === 'hits' && !scene.marks.length ? 'no moment named' : 'not known') : Math.round(v * 100)]));
const sceneTold = (name, cut, scene) => ({ ...(name ? { name } : {}), ...(cut ? { cut } : {}), seconds: scene.seconds, ...(scene.shots === null ? {} : { shots: scene.shots, spoken: scene.talk.map(([a, b]) => `${a}-${b}`) }), moments: scene.marks, ...(scene.marks_from ? { moments_from: scene.marks_from } : {}) });
// Which passage of one song fits a scene, or a length: from which second to which, and why.
export async function passagesFor(uri, { store, project, filmCut, song, scene: asked, long, on, reader }) {
  store.needProject(project); const s = asked === null ? null : rowsOf(store, project, filmCut, asked, reader); const scene = s ? await readScene({ store, project, ...s, reader, on }) : sceneOfLength(long, on); const of = await filmCut.songs.of(project, song, reader);
  const head = { uri: addressOf(uri, project, of.ref), ...named(of), scene: sceneTold(s?.name, s?.cut, scene) }; if (!of.cutter) return { ...head, ...waitsFor(of), line: `Which passage fits is not known: ${whyNot(of)}.` };
  const plain = (l) => (s ? l : l.map((x) => x.replaceAll('the scene', 'the passage'))); const list = passagesOf(scene, { ...of, off: of.page?.from_s ?? 0 }).map((x) => ({ ...x, for: plain(x.for), against: plain(x.against) })); const [a] = list; const near = nearLength(scene, { ...of, off: of.page?.from_s ?? 0 }, a ?? null); const says = near && `${near.seconds} s, ${Math.abs(near.by_s)} s ${near.by_s < 0 ? 'shorter' : 'longer'}: it begins ${near.begins} and ends ${near.ends}`; const where = s ? `under ${s.name}` : `for ${scene.seconds} s`;
  return {
    ...head, line: a ? `Best ${where} as far as it is measured: ${a.song_s} to ${a.to_s} s of the song${a.enters_s ? `, coming in at ${a.enters_s} s of the scene` : ''}. ${a.for.length ? `For it: ${a.for.join('; ')}.` : 'Nothing measured speaks for it.'}${a.against.length ? ` Against it: ${a.against.join('; ')}.` : ''}${near ? ` Better where the length may change: ${near.song_s} to ${near.to_s} s, ${says}.` : ''}` : `No passage of it can be laid ${where}.`,
    ...(near ? { nearest_better: { seconds: near.seconds, from_s: near.song_s, to_s: near.to_s, says, for: plain(near.for), against: plain(near.against) } } : {}),
    passages: list.map((x) => ({ from_s: x.song_s, to_s: x.to_s, comes_in_at_s: x.enters_s, for: x.for, against: x.against, measured: partsTold(x, scene) })), known_by: KNOWN.scene,
    more: `Where a passage is too long or too short, or its end is bad: ${of.page ? 'take another one' : `cut0 kit song . --song ${of.ref} --length ${scene.seconds} --start <s> joins it to that length and says how likely the join is heard`}. To hear it under the scene: cut0 kit audition.`,
  };
}

// How a song follows another: how loud each is there, their tempo, and whether somebody sings, with what that likely sounds like.
export async function twoFor(uri, { store, project, filmCut, song, then, at, into, reader }) {
  store.needProject(project); const [a, b] = await Promise.all([song, then].map((x) => filmCut.songs.of(project, x, reader))); uri = addressOf(uri, project, a.ref, b.ref); const waits = [a, b].filter((s) => !s.cutter); if (waits.length) return { uri, first: named(a), then: named(b), ...(waits.some((s) => s.still_to_hear) ? { still_to_hear: true, about_s: Math.max(...waits.map((s) => s.about_s ?? 0)) } : {}), line: `How they follow each other is not known: ${waits.map((s) => `${s.ref}, ${whyNot(s)}`).join('; ')}.` };
  const last = a.cutter.can_stop.at(-1); const out = at[0] ?? last?.last_struck_s ?? last?.at_s ?? a.cutter.from_s + a.cutter.seconds; const come = into ?? b.cutter.from_s; for (const [s, t, k] of [[a, out, 'at'], [b, come, 'in']]) if (t < s.cutter.from_s || t > s.cutter.from_s + s.cutter.seconds) throw new Refusal({ field: k, fix: `${k} is a second of ${s.ref}, ${s.cutter.from_s} to ${s.cutter.from_s + s.cutter.seconds}.` });
  const level = (s, x, y) => levelIn(s.heard, x - (s.page?.from_s ?? 0), y - (s.page?.from_s ?? 0)); const [was, is] = [level(a, Math.max(a.cutter.from_s, out - 3), out), level(b, come, come + 4)]; const step = was === null || is === null ? null : Math.round((is - was) * 10) / 10; const [ca, cb] = [countsOf(a), countsOf(b)]; const [ta, tb] = [ca.beats_a_minute, cb.beats_a_minute];
  // Twice or half the beats is the same pulse, counted otherwise.
  const ratio = ta && tb ? [tb / ta, (2 * tb) / ta, tb / (2 * ta)].sort((x, y) => Math.abs(Math.log(x)) - Math.abs(Math.log(y)))[0] : null; const off = ratio === null ? null : Math.round((ratio - 1) * 100); const [sa, sb] = [atSecond(a.cutter, out), atSecond(b.cutter, come)]; const hit = b.cutter.full_hits.some((h) => Math.abs(h.at_s - come) <= 0.15); const stops = a.cutter.can_stop.some((x) => Math.min(Math.abs(x.at_s - out), Math.abs((x.last_struck_s ?? x.at_s) - out)) <= 0.4);
  const like = [step === null ? null : Math.abs(step) < 2 ? 'about as loud, so no step is heard' : step < 0 ? `${-step} dB quieter: ${step <= -4.5 ? 'heard as a drop, as if it lost its strength' : 'a small step down'}` : `${step} dB louder: ${step >= 4.5 ? 'heard as a jump' : 'a small step up'}`,
    off === null ? null : Math.abs(off) <= 3 ? 'nearly the same pulse, so it can go on over the change where beat falls on beat' : `the pulse gets ${Math.abs(off)}% ${off > 0 ? 'faster' : 'slower'}, so laid over each other they stumble: let the first one end, or leave a breath`, sa.line ? 'the first is cut in the middle of a sung line' : stops ? 'the first comes to an end of its own' : 'the first is left where nothing of it ends', sb.line ? 'the second begins in the middle of a sung line' : hit ? 'the second is in at full force at once' : null].filter(Boolean);
  const voice = (x) => (x.line ? 'inside a sung line' : x.singing);
  return {
    uri, first: { ...named(a), left_at_s: out, ...(at.length ? {} : { chosen: 'its last place to stop, as no at= was given' }), level_db: was, beats_a_minute: ta, voice: voice(sa) }, then: { ...named(b), comes_in_at_s: come, ...(into === null ? { chosen: 'its beginning, as no in= was given' } : {}), level_db: is, beats_a_minute: tb, voice: voice(sb), ...(sb.next_voice ? { next_voice_in_s: sb.next_voice.in_s } : {}), full_at_once: hit },
    louder_by_db: step ?? 'not known', faster_by_percent: off ?? 'not known', key: 'not measured: whether they clash in key is not known', line: `As far as the numbers tell: ${like.join('; ')}. ${step === null ? 'How loud they are there is not known. ' : ''}${off === null ? 'The tempo of one of them is not known. ' : ''}Nobody heard it.`,
    known_by: KNOWN.two, more: 'The levels are those of the files: what a list turns a song up or down comes on top. In a cut that was sent, cut0://problems says it with that counted in.',
  };
}
const MOST = 6; const PARTS = { hits: 'full hits on the moments that count', words: 'nobody sings over the words', ending: 'it ends with the scene', energy: 'it grows with the pictures' };
export async function songsFor(uri, { store, project, filmCut, scene: asked, on, reader }) {
  store.needProject(project); const s = rowsOf(store, project, filmCut, asked, reader); const scene = await readScene({ store, project, ...s, reader, on }); const { root } = filmCut.reader(project); const list = filmCut.songs.songs(project, reader).filter((x) => x.page || (x.seconds >= 30 && !x.no_song)); const songs = await Promise.all(list.map((x) => filmCut.songs.of(project, x, reader)));
  const said = new Map(saidOfSongs(store, project, list.map((x) => ({ asset: x.page ? null : x.ref, name: x.name })), { reader, root }).map((x) => [x.index, x])); const all = rankSongs(scene, songs, said); const word = (w) => ({ owner_said: `${w.says}${andSo(w, (t) => `"${t.slice(0, 200)}"`)}${w.id ? ` (${w.id})` : ''}` });
  const one = (x) => ({ ...named(x), ...(x.word ? word(x.word) : {}), ...(x.best ? { lay: `its second ${x.best.song_s} at ${x.best.enters_s} s of the scene, up to ${Math.round(Math.min(x.ends_s, x.best.song_s + scene.seconds - x.best.enters_s) * 100) / 100} s of it`, for: x.best.for, against: x.best.against, measured: partsTold(x.best, scene) } : { not_ranked: x.why, ...waitsFor(x) }), counts: x.counts });
  const took = all.filter((x) => x.word?.says === 'yes').length; const no = all.filter((x) => x.word?.says === 'no').length; const waits = all.filter((x) => x.still_to_hear).length;
  return {
    uri, scene: sceneTold(s.name, s.cut, scene),
    line: `${all.filter((x) => x.best).length} of ${all.length} songs laid under ${s.name}, each at its best place, the best first.${no ? ` The owner said no to ${no}: ${no === 1 ? 'it stands' : 'they stand'} last.` : ''}${took ? ` They said yes to ${took}.` : ''}${waits ? ` ${waits} ${waits === 1 ? 'is' : 'are'} still being listened to: read this again in about ${Math.max(...all.map((x) => x.about_s ?? 0))} s.` : ''} This is measured, and cut0 does not know what a song feels like: listen, and let the owner choose.`,
    songs: all.slice(0, MOST).map(one), ...(all.length > MOST ? { also: all.slice(MOST).map((x) => x.ref) } : {}),
    order: `${Object.entries(PARTS).map(([k, w]) => `${k}: ${w}`).join('. ')}. Each is 0 to 100 and counts the same, and what is not known counts as the middle.`,
    known_by: KNOWN.scene,
    not_known: `What a song feels like, and what is sung in it.${scene.marks.length ? '' : ' Which moments of the scene count: name them with on=<seconds of the scene>, several with commas.'}${scene.lively ? '' : ' How much moves in the pictures.'}`,
    more: 'Let them hear up to three of these under the scene: cut0 kit audition.',
  };
}
