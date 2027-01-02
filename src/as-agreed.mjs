// Whether a cut is made of what the person agreed to: its song, its parts, its story. An agent that took a song by itself makes one cut
// after another with it, and they turn each of them down without knowing that the song was a guess. So the lists of a cut are held against
// what they agreed to where an agent reads of it, as it is made and sent (kit/preview.mjs) and in its list of problems (problems-cut.mjs):
// one sentence for each that is another, with what to do about it. It holds nothing up: the person decides.
//
// They agreed to what is in the story plan they confirmed (story-plan.mjs), to the story they chose (stories.mjs), and to a song also by
// what they said, the newest word first: they named it and no word against it stands beside the name, they said yes where they were asked
// about it, or they said yes to a whole cut that has it. No more than that is read out of their words, and a no is told in them.
//
// Here too: the rules they gave in words that nothing in cut0 measures, so that a list of what was checked does not say that they were.
import fs from 'node:fs';
import path from 'node:path';
import { answersOn } from './agent-loop/stands.mjs';
import { listed, plain, quoted } from './agent-loop/words.mjs';
import { copyIndexOf } from './copies.mjs';
import { isMusicRow, parseEditTableTsv } from './edit-table.mjs';
import { toldIn } from './kit/lay-story.mjs';
import { parseNoteOrigin } from './note-origin.mjs';
import { ownerRulesOf } from './owner-rules.mjs';
import { partsKept, readSentFilmTimeline } from './sent-films.mjs';
import { chosenOf, happenings, idsNow, sameOrder, standsAs, storyRows } from './stories.mjs';
import { filmSong, filmSongs, namedSongs } from './film-songs.mjs';
import { plannedStory, songNames } from './story-plan.mjs';
import { listKey } from './work-folders/version-file.mjs';
import { saidSo, wording } from './whose-words.mjs';

const MOST = 4; // so many songs or parts are named, and how many more there are
const few = (names) => listed(names.length > MOST ? [...names.slice(0, MOST), `${names.length - MOST} more`] : names);
const ITS_ORDER = 0.8; // a cut that keeps so much of the order of a story follows it
const NO_PART = /^(?:end)?credits$|^outtakes$/; // what stands at the end of a film and is in no plan

// ---------- what is said of a song ----------

// A text as its words, with a bar where a clause ends: a no stands beside the name in the same clause.
const inClauses = (t) => ` ${(String(t ?? '').normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+|[.!?;:,\n]+|\s[-\u2013\u2014]\s/gu) ?? []).map((w) => (/[\p{L}\p{N}]/u.test(w) && w !== 'but' ? w : '|')).join(' ')} `;
const wordsOf = (t) => inClauses(t).replace(/ \|(?= )/g, '').trim();
// What cut0 kit song writes behind the name of a song that it made shorter (kit/song-cut.mjs).
const bare = (name) => String(name ?? '').replace(/-\d+_\d+s(?:-big-\d+_\d+)?(?:-\d+)?$/, '');
// What somebody may call a song: by its whole name, and of "Band - Song (Official Video)" by either side of the dash.
const called = (name) => [...new Set([bare(name), ...bare(name).replace(/[([{][^)\]}]*[)\]}]/g, ' ').split(/\s+[-\u2013\u2014]\s+/)].map(wordsOf).filter((w) => /\p{L}/u.test(w)))];
const ANY_SONG = ['song', 'music', 'track', 'tune'];

const NOT_BEFORE = / (?:(?:no|not|never|nor|neither|without|instead of|rather than|(?:do|does|did|is|was|wo|ca|would|should|could) ?n ?t|cannot|hate|get rid of|tired of|sick of) (?:\S+ ){0,4}|(?:drop|remove|skip|lose|change|replace|swap|another|different|other) (?:\S+ )?)$/;
const NOT_AFTER = /^ (?:(?:is|was|are|does|do|did|will|would|should|can|could|feels|sounds) (?:not|never|wrong|bad)|(?:is|was|does|do|did|wo|would|should|ca|could) ?n ?t|cannot|has to go|must go) /;
const WISHED = / (?:use|want|with|take|put|try|prefer|like|love|keep|instead|rather|better|should|please) |^ *\| *$/;
// What a text says of a song that it names by one of these names: 'against' where a no stands beside the name, 'for' where they want it, or
// where the name is all there is; 'named' where it only comes up. null where it is not named. yes, no: the text says that to something. A no
// that names the song is one to the song too, unless it is what they want in the place of another.
function saidOf(names, text, { yes = false, no = false } = {}) {
  const t = inClauses(text);
  for (const name of names) {
    const m = new RegExp(` ${name.split(' ').join('(?: \\|)* ')}(?= )`, 'u').exec(t); if (!m) continue;
    const before = `${t.slice(0, m.index).split('|').at(-1)} `; const after = `${t.slice(m.index + m[0].length).split('|')[0].trimEnd()} `;
    if (NOT_BEFORE.test(before) || NOT_AFTER.test(after)) return 'against';
    return yes || WISHED.test(`${before}|${after}`) ? 'for' : no ? 'against' : 'named';
  }
  return null;
}
// The song they named in what they wrote, and not one they do not want: the first of them where they named more.
export function songNamed(songs, said) {
  const text = wordsOf(said); const at = (s) => Math.min(...called(s.name).map((n) => ` ${text} `.indexOf(` ${n} `)).filter((i) => i >= 0));
  return songs.filter((s) => !s.held_back && ['for', 'named'].includes(saidOf(called(s.name), said))).sort((a, b) => at(a) - at(b))[0] ?? null;
}

// All they said and answered that still stands, the newest first: { id, event, text, asked, picked, turned, yes, no, cut, whole, kept }.
function saidIn(store, project) {
  const rows = store.db.prepare(`SELECT p.id, p.event, p.time, p.kind, p.class, p.data, d.data AS decided FROM precedents p LEFT JOIN decisions d ON d.id = p.decision
    WHERE p.project = ? AND p.author IN ('owner', 'relayed') AND p.status IN ('standing', 'open') AND p.superseded_by IS NULL`).all(project).map((r) => {
    const x = JSON.parse(r.data); const d = r.decided ? JSON.parse(r.decided) : null; const label = (id) => d?.options?.find((o) => o.id === id)?.label ?? null; const cut = /^cut:(.+)$/.exec(x.origin ?? '')?.[1] ?? null;
    return { id: r.id, event: r.event, time: r.time, text: x.text ?? '', ...wording(x), asked: [d?.question ?? x.question, x.context].filter(Boolean).join(' '), picked: label(x.pick), turned: (x.rejected ?? []).map((o) => label(o.option)).filter(Boolean), yes: r.kind === 'pick', no: r.kind === 'rejection', cut: cut ?? parseNoteOrigin(x.origin)?.film ?? null, whole: cut !== null, kept: r.class === 'P' };
  });
  return [...rows, ...answersOn(store.db, project).map((a) => ({ id: a.id, event: a.event, time: a.time, text: a.text ?? '', asked: a.question ?? '', picked: a.option, turned: [], yes: a.yes === true, no: a.yes === false, cut: null, whole: false, kept: false }))].sort((a, b) => b.event - a.event);
}

// ---------- its songs ----------

// The songs of a cut, each once, where it comes in first: { asset, name, names, at_s }. name: its file's, without the end.
export function songsInCut(store, project, tl, labelOf = songNames(store, project)) {
  const out = new Map();
  for (const p of tl.parts.filter((x) => x.list && fs.existsSync(x.list))) for (const r of parseEditTableTsv(fs.readFileSync(p.list, 'utf8')).rows.filter(isMusicRow)) {
    const asset = tl.clip_of(r.file, r.media) ?? (store.inProject(project, r.media) || filmSong(store, project, r.media) ? r.media : null) ?? (r.file ? namedSongs(store, project, filmSongs(store, project), r.file)[0]?.media : null) ?? null; const file = path.parse(path.basename(r.file || '')).name; const label = asset ? labelOf(asset) : null; const name = bare(file || label || r.media);
    const at_s = p.start_s + (r.rec_in || 0) / tl.fps; const had = out.get(wordsOf(name));
    if (had) had.at_s = Math.min(had.at_s, at_s); else out.set(wordsOf(name), { asset, name, names: [...new Set([name, label].flatMap(called))], at_s });
  }
  return [...out.values()];
}

// The songs of the plan they agreed to; and whether two songs are one: the same file, or a copy of it, or a name of the one within one of the other.
const planSongs = (plan, labelOf) => (plan?.agreed ? plan.songs.map((s) => ({ ...s, names: [s.title, s.asset ? labelOf(s.asset) : null].flatMap(called) })) : []);
const sameSong = (canon) => (a, b) => !!(a.asset && b.asset && (canon.get(a.asset) ?? a.asset) === (canon.get(b.asset) ?? b.asset)) || a.names.some((n) => b.names.some((m) => ` ${m} `.includes(` ${n} `) || ` ${n} `.includes(` ${m} `)));

// What stands of what they said of a song { asset, names }, as a function that gives { is, by }. is: 'for', 'against', 'other' where the
// plan they agreed to has other songs, or null where they said nothing; by: the word it is from, null where it is from the plan.
// doubts: where a doubt of theirs is an answer of its own, 'unsure'. said: what they said, the newest first (saidIn); plan: the plan that counts; songs: those that a word may be on instead.
function wordsOn(store, project, { said, plan, songs, root, labelOf, doubts = false }) {
  const theirs = planSongs(plan, labelOf); const one = sameSong(copyIndexOf(store, project).canonicalOf);
  const all = [...store.listAssets(project).filter((a) => a.type === 'audio').map((a) => called(labelOf(a.id))), ...songs.map((s) => s.names), ...theirs.map((s) => s.names)];
  const cuts = new Map(); const ofCut = (name) => { if (!cuts.has(name)) { const was = readSentFilmTimeline(store, project, { name, root, lists: true }); cuts.set(name, was.sent ? songsInCut(store, project, was, labelOf) : []); } return cuts.get(name); };
  // What one thing they said says of a song, as saidOf. Said of a cut with one song, "the song" is that one.
  const wordOn = (s, x) => {
    const own = saidOf(s.names, x.text, x); if (own) return own;
    if (x.picked && saidOf(s.names, x.picked)) return 'for'; if (x.turned.some((o) => saidOf(s.names, o))) return 'against';
    if (!x.yes && !x.no) return null; if (all.some((names) => saidOf(names, x.text))) return null;
    if (saidOf(s.names, x.asked)) return x.yes ? 'for' : 'against'; const its = x.cut && ofCut(x.cut); if (!its?.some((y) => y.names[0] === s.names[0])) return null;
    return (its.length === 1 && saidOf(ANY_SONG, x.text, x)) || (x.whole && x.yes ? 'for' : null);
  };
  return (s) => {
    // Where it only came up in what they said, an older word on it holds; and where there is none, it is no guess that they never heard of.
    let named = null; const planned = theirs.length ? plan.event : 0;
    for (const x of said) { if (x.event < planned) break; const is = wordOn(s, x); if (is && doubts && !x.picked && doubted(s.names, x.text)) return { is: 'unsure', by: x }; if (is === 'named') named ??= x; else if (is) return { is, by: x }; }
    return planned ? { is: theirs.some((x) => one(x, s)) ? 'for' : 'other', by: null } : { is: named ? 'for' : null, by: named, came_up: !!named };
  };
}

// Words that say they are not sure, and "maybe". Read in the clause that names the song, or in all of it where the song is not named.
const DOUBTS = / (?:(?:not|isn t|m not|am not) (?:\S+ )?(?:sure|certain|convinced)|unsure|undecided|maybe|perhaps|(?:don|do) ?n? ?t know|do not know|(?:have|with) (?:my )?doubts?) /;
function doubted(names, text) {
  const t = inClauses(text); const at = names.map((n) => new RegExp(` ${n.split(' ').join('(?: \\|)* ')}(?= )`, 'u').exec(t)).find(Boolean);
  return DOUBTS.test(at ? `${t.slice(0, at.index).split('|').at(-1)} ${at[0]} ${t.slice(at.index + at[0].length).split('|')[0]} `.replace(/\s+/g, ' ') : t);
}
// What they said of single songs, whether a cut has them or not: [{ index, asset, name, says: 'yes' | 'no' | 'unsure', text, asked, id, time }], those they
// said nothing of left out. songs: [{ asset, name }], asset null for one that is no file here and goes by its name alone; index: which of them it is.
// text: their words, '' where they only pressed; id: the word it is from, null where it is the plan they agreed to. One whose newest word they keep to themselves is left out.
export function saidOfSongs(store, project, songs, { reader, root = null }) {
  const labelOf = songNames(store, project); const list = songs.map((s) => ({ asset: s.asset ?? null, name: s.name ?? null, names: [...new Set([s.name, s.asset ? labelOf(s.asset) : null].filter(Boolean).flatMap(called))] }));
  const word = wordsOn(store, project, { said: saidIn(store, project), plan: plannedStory(store, project, { reader }), songs: list, root, labelOf, doubts: true });
  return list.flatMap((s, index) => {
    if (!s.names.length || (s.asset && !reader.shown({ asset: s.asset, in_s: null, out_s: null }))) return [];
    const { is, by, came_up } = word(s); if (!is || is === 'other' || came_up || (by?.kept && !reader.seen(project, 'P'))) return [];
    return [{ index, asset: s.asset, name: s.name ?? labelOf(s.asset), says: { for: 'yes', against: 'no', unsure: 'unsure' }[is], text: by?.text ?? '', ...(by?.by ? { by: by.by } : {}), asked: by?.asked ?? '', id: by?.id ?? null, time: by?.time ?? null }];
  });
}

function songSays(store, project, tl, { reader, root, files }) {
  const labelOf = songNames(store, project); const songs = songsInCut(store, project, tl, labelOf).filter((s) => !s.asset || reader.shown({ asset: s.asset, in_s: null, out_s: null })); if (!songs.length) return [];
  // A plan they keep to themselves holds, and nobody hears of it. Through the door a song goes by the title the plan has for it, or by its id.
  const plan = plannedStory(store, project); const open = !!plannedStory(store, project, { reader }); const title = (s) => (open && s.asset && plan.songs.find((x) => x.asset === s.asset && x.title)?.title) || null; const naming = (s) => plain(files ? s.name : title(s) ?? s.asset ?? 'one that cut0 does not know');
  const word = wordsOn(store, project, { said: saidIn(store, project), plan, songs, root, labelOf }); const none = []; const other = []; const out = [];
  for (const s of songs) {
    const { is, by } = word(s); if (is === 'for') continue;
    if (is === 'against' && !by.kept) out.push({ check: 'song_turned_down', ...at(s), says: `Of its song, ${naming(s)}, ${by.text ? saidSo(by) : 'they said'} ${quoted(by.text || by.asked, 160)} (${by.id}). Take another one, or ask them again.` });
    else (is === 'other' && open ? other : none).push(s);
  }
  const agreed = (plan?.agreed ? plan.songs : []).filter((s) => !s.asset || reader.shown({ asset: s.asset, in_s: null, out_s: null })).map((s) => (s.title ? plain(s.title) : naming({ asset: s.asset, name: labelOf(s.asset) ?? s.asset })));
  if (other.length) out.push({ check: 'song_not_agreed', ...at(...other), says: `${few(other.map(naming))} ${other.length === 1 ? 'is' : 'are'} in it, and they agreed to ${few(agreed) || 'another one'}. Put theirs in, or say so when you show it and pass on what they say with relay, with the song's name in it.` });
  if (none.length) out.push({ check: 'song_not_agreed', ...at(...none), says: `They have not said yes to its song${none.length === 1 ? '' : 's'}, ${few(none.map(naming))}. Ask them when you show it, and pass on what they say with relay, with the song's name in it.` });
  return out;
}
const at = (...songs) => ({ at_s: Math.min(...songs.map((s) => s.at_s)), clips: songs.map((s) => s.asset).filter(Boolean) });

// The song that is theirs among those of a folder, for whoever lays the first cut (kit/begin.mjs): { song, missing }. song: the one of the
// newest word, or null; missing: what their plan calls one that is none of these. songs: [{ media, name, held_back? }]; message: what they
// wrote just now. Nothing that they keep to themselves leads to it.
export function theirSong(store, project, songs, { reader, root = null, message = null }) {
  const labelOf = songNames(store, project); const plan = plannedStory(store, project, { reader }); const all = songs.map((s) => ({ of: s, name: s.name, asset: s.media, names: called(s.name) })); const list = all.filter((s) => !s.of.held_back);
  const said = [...(message ? [{ event: Infinity, text: message, asked: '', turned: [] }] : []), ...saidIn(store, project).filter((x) => !x.kept)]; const word = wordsOn(store, project, { said, plan, songs: list, root, labelOf });
  const mine = list.map((s) => ({ s, ...word(s) })).filter((x) => x.is === 'for').sort((a, b) => (b.by?.event ?? 0) - (a.by?.event ?? 0)); const same = mine.filter((x) => x.by === mine[0].by).map((x) => x.s);
  const one = sameSong(copyIndexOf(store, project).canonicalOf); const missing = planSongs(plan, labelOf).find((x) => x.title && !all.some((s) => one(x, s)));
  return { song: (songNamed(same, mine[0]?.by?.text) ?? same[0])?.of ?? null, missing: missing?.title ?? null };
}

// ---------- its story, and its parts ----------

// How much of what a cut plays, happening by happening, comes in the order of a story: 1 where it follows it as far as it goes.
const follows = (cut, story) => (sameOrder(cut, story) * Math.max(cut.length, story.length)) / cut.length;

function storySays(store, project, tl, reader) {
  const rows = storyRows(store, project, reader); if (!rows.length) return { story: false, found: [] };
  const told = tl.parts.map((p) => (p.list && fs.existsSync(p.list) ? toldIn(fs.readFileSync(p.list, 'utf8')) : null)).filter(Boolean); const chosen = chosenOf(store, project, reader, rows); const named = (id) => { const r = rows.find((x) => x.id === id); return r ? `${quoted(standsAs(r).name, 60)} (${id})` : id; };
  const from = [...new Set(told.map((x) => x.story))]; const others = from.filter((id) => id !== chosen?.story); const is = (says) => ({ story: true, found: [{ check: 'story_not_chosen', says }] }); const theirs = 'Say so when you show it, or lay theirs: cut0 kit lay . --story.';
  if (others.length) return is(`${from.length > 1 ? 'Some of it' : 'It'} was laid from the story ${few(others.map(named))}, ${chosen ? `and they chose ${named(chosen.story)}. ${theirs}` : 'which they have not chosen. Ask them which story is theirs when you show it.'}`);
  if (!chosen) return { story: false, found: [] };
  const now = idsNow(store, project); const order = standsAs(rows.find((r) => r.id === chosen.story)).moments.map((m) => now(m.happening));
  if (from.length) return follows(told.map((x) => now(x.happening)), order) < 1 ? is(`It was laid from their story ${named(chosen.story)} before they changed it. ${theirs}`) : { story: true, found: [] };
  // Laid by hand: which happenings it plays is known by its clips.
  const home = new Map(happenings(store, project, reader).flatMap((h) => (h.clips ?? []).map((c) => [c.asset, h.id]))); const cut = tl.shots.map((s) => home.get(s.asset)).filter((h, i, l) => h && h !== l[i - 1]);
  const n = Math.round(follows(cut, order) * cut.length); if (cut.length < 2 || n / cut.length >= ITS_ORDER) return { story: true, found: [] };
  return is(`They chose the story ${named(chosen.story)}, and ${n} of the ${cut.length} happenings in this cut follow${n === 1 ? 's' : ''} its order. ${theirs}`);
}

function partSays(store, project, tl, reader) {
  const plan = plannedStory(store, project, { reader }); if (!plan?.agreed || !plan.parts.length || partsKept(store, project)) return [];
  const [mine, theirs] = [tl.parts, plan.parts].map((l) => l.map((p) => ({ name: plain(p.name), key: listKey(p.name) })).filter((p) => !NO_PART.test(p.key))); const order = mine.map((p) => theirs.findIndex((x) => x.key === p.key));
  if (!mine.length || (!order.includes(-1) && order.every((n, i) => !i || n > order[i - 1]))) return [];
  return [{ check: 'parts_not_agreed', says: `Its part${mine.length === 1 ? ' is' : 's are'} ${few(mine.map((p) => p.name))}, and they agreed to ${few(theirs.map((p) => p.name))}. Say so when you show it, or make them as agreed.` }];
}

// Each thing in a cut that is another than they agreed to: [{ check, says, at_s?, clips? }], empty where all of it is theirs or there is
// nothing they could have agreed to. tl: the cut with its lists (sent-films.mjs readSentFilmTimeline, lists: true). files: whether its
// songs may be named by their files, as in the folder they lie in; through the door they go by their ids.
export function asAgreed(store, project, tl, { reader, root = null, files = false }) {
  // Of the first minute alone nothing says yet which parts and places come after it.
  if (tl.first_minute) return songSays(store, project, tl, { reader, root, files });
  const { story, found } = storySays(store, project, tl, reader);
  return [...songSays(store, project, tl, { reader, root, files }), ...(story ? found : partSays(store, project, tl, reader))];
}

// ---------- their rules in words ----------

const MOST_RULES = 2;
// The rules of theirs that hold for this film and that nothing measures, as what follows "in part:" in a list of what was checked, the
// newest first; null where there is none. An agent is told of each of them (agent-loop/brief.mjs), and no answer may say they were checked.
export function unmeasured(store, project, reader) {
  const rules = ownerRulesOf(store); const seen = reader.ruleSeen ?? reader.seen;
  const list = rules.standing(project).filter((r) => !r.qs.length && seen(rules.rowOf(r).project, rules.rowOf(r).class ?? 'D')); if (!list.length) return null;
  const more = list.length - MOST_RULES; const named = list.slice(0, MOST_RULES).map((r) => `${quoted(rules.textOf(r), 120)} (${r.id})`);
  return `cut0 cannot measure ${more > 0 ? `${named.join(', ')} and ${more} more of their rules (cut0://precedents/${project})` : listed(named)}`;
}
