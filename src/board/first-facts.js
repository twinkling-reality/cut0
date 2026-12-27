// What the film holds while nothing is cut in it, from the reads the board has: which state it is in,
// the one act that comes next, and the film a first folder makes. first.js draws it, app.js sends.
import { calledBy } from './chat-words.js';
const arr = (x) => (Array.isArray(x) ? x : []);
const str = (x) => (typeof x === 'string' && x.trim() ? x.trim() : null);
// A folder being read in: waiting for its turn, its clips being looked for, the clips read.
const LIVE = new Set(['waiting', 'finding', 'reading']);
// The tools without which cut0 can look at nothing, so that nothing else comes before them. Any other
// step that failed leaves footage to cut from, and is Settings' to say and to try again.
const FIRST_TOOLS = new Set(['ffprobe', 'ffmpeg']);
// Trying a folder again is worth a press: what stopped it is put right, or is such a tool.
const worthAgain = (p) => p?.fault === true && (p.ready === true || FIRST_TOOLS.has(p.why));

// What the film holds, from the reads: how many clips, stills and sounds, the folders with how far
// each is, the chats connected and when each was last heard from (the last one heard from first), the film's premise, and its clips
// in the order they were shot (the media read's).
export function factsOf({ project = null, state = null, folders = null, media = null, connected = null, lanes = null, premise = null, asks = null } = {}) {
  const own = arr(state?.projects).find((p) => p.id === project) ?? null;
  const count = Object.values(own?.assets ?? {}).reduce((n, k) => n + (Number(k) || 0), 0);
  const heard = new Map(arr(lanes?.lanes).map((l) => [l.lane, l.last_call ?? null]));
  // A chat's name by its lane, never the lane itself: only the number cut0 gave it reads as a name.
  const nameOf = (lane) => {
    if (!lane) return null;
    const name = str(arr(connected).find((c) => c?.lane === lane)?.by?.name) ?? lane;
    return calledBy(name === lane && !/^chat-\d+$/.test(lane) ? null : name, lane);
  };
  const asked = (a) => ({ text: str(a.text) ?? '', answer: str(a.answer_text), open: a.status !== 'answered', to: nameOf(a.lane), by: nameOf(a.answered_by), time: a.answered_time ?? a.time ?? null });
  return {
    project: own ? project : null, count,
    folders: arr(folders?.folders).filter((f) => f?.ingest).map((f) => ({ path: str(f.path), live: LIVE.has(f.ingest.state), line: str(f.ingest.line), waiting: str(f.ingest.waiting), wrong: str(f.ingest.wrong), got: (f.ingest.steps?.total ?? 0) > 0, again: arr(f.ingest.problems).some(worthAgain) })),
    chats: arr(connected).filter((c) => typeof c?.lane === 'string').map((c) => ({ lane: c.lane, name: nameOf(c.lane) ?? 'A chat', heard: heard.get(c.lane) ?? null }))
      .sort((a, b) => String(b.heard ?? '').localeCompare(String(a.heard ?? ''))),
    // His newest ask about the whole film, and his newest of all.
    ask: arr(asks).filter((a) => !a.scene && !a.branch).map(asked)[0] ?? null,
    newest: arr(asks).map(asked)[0] ?? null,
    premise: str(typeof premise === 'object' ? premise?.text : premise),
    clips: arr(media?.assets).map((a) => ({ id: a.id, poster: str(a.poster), url: str(a.url), name: str(a.label), day: str(a.day), length: Number(a.duration) || 0, shape: a.width > 0 && a.height > 0 ? a.width / a.height : null })),
    total: Number(media?.matching ?? media?.total) || 0,
  };
}

// Where the film is, and the one act that comes next: `add` a folder, try it `again`, `connect` a chat, say the
// `premise`, `ask` that chat for a first cut, or none. `line` is how far a folder is, under the place's name; `note` why nothing
// moves, or what went wrong (`fault`); `path` a folder to add again.
//   nothing   no film, or a film with no footage and no folder
//   finding   a folder is being looked through and no clip is there yet
//   wrong     a folder gave nothing, and cut0 says why
//   reading   clips are there and more are being read in
//   ready     the footage is in and nothing is cut
export function firstOf(f) {
  const live = f.folders.find((x) => x.live) ?? null;
  // With footage there, a folder that gave none is Settings' to say; one that gave some says what failed.
  const wrong = f.folders.filter((x) => x.wrong && (x.got || !f.count));
  const bad = wrong.find((x) => x.again) ?? wrong[0] ?? null;
  const again = !live && bad?.again ? 'again' : null;
  const said = { line: live?.line ?? null, note: bad?.wrong ?? live?.waiting ?? null, fault: !!bad, path: bad?.path ?? null };
  if (!f.project) return { state: 'nothing', line: null, note: null, fault: false, path: null, act: 'add' };
  if (!f.count) return live ? { state: 'finding', ...said, act: null } : bad ? { state: 'wrong', ...said, act: again ?? 'add' } : { state: 'nothing', ...said, act: 'add' };
  return { state: live ? 'reading' : 'ready', ...said, act: again ? again : !f.chats.length ? 'connect' : !f.premise ? 'premise' : !f.ask ? 'ask' : null };
}
export const ACTS = { add: 'Add footage', again: 'Try again', connect: 'Connect a chat', premise: 'Say what the film is', ask: 'Ask for a first cut' };
// What is typed for each act in the one panel: its field's words, and Return's. A first cut is asked
// of one chat, named there: the one last heard from (an ask that names nobody reaches no inbox).
export const FIELDS = { add: ["The folder's full path", 'Add'], premise: ['What the film is, in one sentence', 'Save'], ask: ['What NAME should cut first', 'Send'] };
export const fieldOf = (mode, f) => FIELDS[mode]?.[0].replace('NAME', () => f?.chats[0]?.name ?? 'the chat') ?? null;

// A path as he may paste it: Finder and a shell put quotes round one that holds spaces.
export function pathOf(text) {
  const t = String(text ?? '').trim();
  return /^'.+'$|^".+"$/s.test(t) ? t.slice(1, -1) : t;
}
// A film made from a folder takes the folder's name, and an id made from that name which no film has:
// small letters, digits and dashes, as the engine asks of one (refusal.mjs checkProjectId).
export const PLAIN_TITLE = 'New film';
export function filmFrom(folder, taken = []) {
  const name = String(folder ?? '').split('/').filter(Boolean).at(-1)?.replace(/\s+/g, ' ').trim() ?? '';
  const title = name.slice(0, 200) || PLAIN_TITLE;
  const base = title.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '') || 'film';
  const has = new Set(taken);
  let id = base;
  for (let n = 2; has.has(id); n++) id = `${base}-${n}`;
  return { title, id };
}
