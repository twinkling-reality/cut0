// What the owner decides on the version page (shots.js): this shot stays, this part stays as it
// stands here, put that one back. This module reads the engine's answers and says them in the page's
// words; it draws nothing and asks nothing. The engine decides what holds a kept shot and what
// breaks one (src/keeps.mjs), who gets an ask and when it is done (src/agent-asks.mjs,
// src/shot-back.mjs): nothing here compares clips to find a kept shot.
//
//   /api/board/shots   on a version cut0 keeps ("b12"): `keeps` (what it breaks: broken, locked) and
//                      `owner_kept` on each shot that holds a kept one (the ids of the keeps)
//   /api/board/keeps   what he keeps now: kept_shots and locked_parts, each with its id and when
//   /api/board/asks    the shots he asked back that are still open (shot_back)
//   /api/board/lanes   each chat's work, its live tokens and its last call: who can hear him now
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const list = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const words = (v) => (typeof v === 'string' && v.replace(/\s+/g, ' ').trim() ? v.replace(/\s+/g, ' ').trim() : null);

// A version cut0 keeps under an id of its own, which is what his acts name; none for what a part
// plays with no version made, and for a version that is not placed.
export const branchOf = (v) => [v?.branch, v?.id].find((x) => typeof x === 'string' && /^b\d+$/.test(x)) ?? null;

// ---------- when ----------

const two = (n) => String(n).padStart(2, '0');
// 22:58 today, "17 Dec 22:58" before it, in this Mac's own time.
export function clockOf(time, now = new Date()) {
  const d = typeof time === 'string' && time ? new Date(time) : null;
  if (!d || !Number.isFinite(d.getTime())) return null;
  const at = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === now.toDateString() ? at : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${at}`;
}
// When he said it; and, when the read says so (`changed_since`), that the version plays something else
// since, in the read's own line.
export const byYou = (time, since = null) => ['By you', clockOf(time), words(since?.line)].filter(Boolean).join(', ');
const tenths = (s) => `${Math.max(0.1, Math.round(s * 10) / 10)} s`;

// ---------- what a version breaks ----------

// The shots that are gone, in the order the page shows them: the kept ones first, then the ones he
// liked, then the others. `removed`: the engine's list against the version before; `broken`: the kept
// shots this version no longer plays whole. A kept one that is in both is one tile; one that went
// longer ago, or from a version cut0 has no version before for, is a tile of its own, as the engine's
// entry says it. Each kept one carries that entry as `kept`, and where it stood as `from` when that
// is not the version before; `own` when that was this version itself, before its file was saved again.
export function goneOf(removed, broken, before, liked) {
  const left = [...removed];
  const kept = list(broken).filter((b) => obj(b) && b.state === 'gone').map((b) => {
    const i = b.stood ? left.findIndex((x) => before.includes(b.stood.version) && x.shot === b.stood.shot) : -1;
    if (i >= 0) return { ...left.splice(i, 1)[0], kept: b };
    return { shot: num(b.stood?.shot), clip: b.clip ?? null, what: b.what ?? null, source_in_s: num(b.in_s), source_out_s: num(b.out_s), liked: null, kept: b, from: b.stood?.changed === true ? null : b.stood?.version ?? null, own: b.stood?.changed === true };
  });
  return [...kept, ...left.filter((x) => liked(x)), ...left.filter((x) => !liked(x))];
}
// The kept shots this version still plays but cuts short, by the number of the shot that plays them.
export const shorterOf = (broken) => new Map(list(broken).filter((b) => obj(b) && b.state === 'shortened' && num(b.shot) != null).map((b) => [b.shot, b]));
// How much of a kept shot is lost, and at which end: in pieces, as hisCount.
export function lostWords(b) {
  const [a, z] = [num(b.lost_start_s) ?? 0, num(b.lost_end_s) ?? 0];
  return [`${tenths(num(b.lost_s) ?? a + z)} `, { text: `at ${a && z ? 'both ends' : a ? 'its start' : 'its end'}`, fault: true }];
}
// What this version does to a locked part it is a version of: its entry when it changes something. The
// version the part is locked as (`own`) is not one that changes it: saved again, it says so beside the
// lock (byYou).
export const lockBroken = (keeps, own = null) => list(keeps?.locked).find((l) => num(l?.changes) > 0 && (own === null || l.version !== own)) ?? null;
// The worst of what a version did to what is his, in one line, and the same in fewer letters for a
// narrow place: a kept shot gone, the locked part changed, a kept shot cut short, a liked shot gone.
// The film says it of a version, and the version page in its top line. null when it did none of them.
export function worstWords({ gone = 0, locked = false, shorter = 0, liked = 0 }) {
  if (gone) return gone === 1 ? ['A kept shot is gone', 'Kept shot gone'] : [`${gone} kept shots are gone`, `${gone} kept gone`];
  if (locked) return ['Changes a locked part', 'Not as locked'];
  if (shorter) return shorter === 1 ? ['A kept shot is shorter', 'Kept, shorter'] : [`${shorter} kept shots are shorter`, `${shorter} kept shorter`];
  if (liked) return liked === 1 ? ['A liked shot is gone', 'Liked shot gone'] : [`${liked} liked shots are gone`, `${liked} liked gone`];
  return null;
}
export function brokeWords(keeps, own = null) {
  const broken = list(keeps?.broken);
  const gone = broken.filter((b) => b?.state === 'gone').length;
  return worstWords({ gone, locked: !!lockBroken(keeps, own), shorter: broken.length - gone });
}
// The count of the gone or of the changed shots, with how many of them are his: "5, 1 you kept, 1
// liked"; "1, you kept it" when every one is. In pieces, the numbers as they are and, marked `fault`,
// the words for the first of his only: the one to look at. `changed`: a kept one among them is cut
// short, and a liked one there is no fault. `all`: whether each of his is one of the `n`.
export function hisCount(n, { kept = 0, liked = 0, changed = false, all = true }) {
  const every = (k, verb) => `you ${verb} ${k === 1 ? 'it' : k === 2 ? 'both' : 'them all'}`;
  const out = n > 0 ? [String(n)] : [];
  const add = (number, text, fault) => out.push(`${out.length ? ', ' : ''}${number}`, fault ? { text, fault } : text);
  if (kept && all && kept === n) { add('', every(n, 'kept'), true); return out; }
  if (kept) add(`${kept} `, changed ? `you kept ${kept === 1 ? 'is' : 'are'} shorter` : 'you kept', true);
  if (liked && !kept && liked === n) add('', every(n, 'liked'), !changed);
  else if (liked) add(`${liked} `, 'liked', !kept && !changed);
  return out;
}

// ---------- asked back ----------

const near = (a, b) => num(a) != null && num(b) != null && Math.abs(a - b) < 0.005;
// The open ask for a gone shot: for that range of that clip, in that part (the engine's own rule for
// the same ask: shot-back.mjs `twin`).
export const askFor = (asks, g, scene) => list(asks).find((a) => a?.shot_back && a.status === 'open' && (a.scene ?? null) === scene && a.shot_back.clip === g.clip && near(a.shot_back.in_s, g.source_in_s) && near(a.shot_back.out_s, g.source_out_s)) ?? null;

// Who can hear him: a chat with a token that still works, seen in the last day (agent-asks.mjs
// lanesNow, its PRESENT_MS). A token nobody has called with yet is not a chat that can ask next.
const PRESENT_MS = 24 * 3600 * 1000;
const RUN = /^run-/;
function seen(l, now, called) {
  if (!(num(l?.tokens?.live) > 0)) return false;
  const last = [l.last_call, called ? null : l.tokens.minted].filter(Boolean).map(Date.parse).filter(Number.isFinite);
  return last.length > 0 && now - Math.max(...last) <= PRESENT_MS;
}
// Who gets a shot asked back, only as the reads say it, in the engine's own order (agent-asks.mjs
// openAsksFor): the chat that made the version, when it is connected; else the one on that part;
// else whichever asks cut0 about this film next (`lane`: the one it will be, while only one can, else `of` how many); else no
// one is connected now.
// `lane`: the chat the ask is for (null for a version read from a folder). `around`: that part and
// the ones around it. `nameOf`: a chat's name as the page says it, by its lane, or null.
export function receiverOf({ lane = null, around = [], lanes = [], project, nameOf = () => null, now = Date.now() }) {
  const all = list(lanes).filter((l) => l && typeof l.lane === 'string');
  if (lane && all.some((l) => l.lane === lane && seen(l, now))) return { kind: 'maker', name: nameOf(lane) ?? 'the agent that made it' };
  const free = all.filter((l) => !RUN.test(l.lane) && !(Array.isArray(l.scopes) && !l.scopes.includes('read')) && !(l.budget?.project && l.budget.project !== project));
  const on = free.find((l) => seen(l, now) && l.work?.project === project && around.includes(l.work.scene));
  if (on) return { kind: 'part', name: nameOf(on.lane) ?? 'the agent on this part' };
  const next = free.filter((l) => seen(l, now, true) && !(l.work?.project && l.work.project !== project));
  if (next.length) return { kind: 'next', name: 'the next chat that asks cut0', ...(next.length === 1 ? { lane: next[0].lane } : { of: next.length }) };
  return { kind: 'none', name: null };
}
// Who an open ask waits for, the same on the film and on the version page. One sent to a chat or a role
// by name waits for that one, there or not; only a shot asked back goes on to whoever is there.
export function hearerOf(ask, { root, ...who }) {
  if (ask.role || (ask.lane && !ask.shot_back)) return { kind: 'named', name: (ask.lane && who.nameOf(ask.lane)) || 'the agent it was sent to' };
  return receiverOf({ ...who, lane: ask.lane ?? null, around: ask.scene ? [ask.scene, root] : [] });
}
// cut0's own name keeps its small c.
export const upper = (s) => (s.startsWith('cut0') ? s : s[0].toUpperCase() + s.slice(1));
// What was answered to an ask: the agent's words, or, where it answered with a thing it made, that it did; null while it
// waits or was taken back.
export const answerWords = (a) => a.answers?.at(-1)?.text?.trim() || a.answer_text?.trim() || (a.status !== 'answered' ? null : /^b\d+$/.test(a.answered_ref ?? '') ? 'Made a version for it.' : 'Answered.');
// Who it waits for: the same in the facts, and in the empty field of the panel.
export const waitsWords = (r) => (r.name ? upper(r.name) : 'No chat is connected');
export const fieldWords = (r) => (r.name ? `Add words for ${r.name}` : 'No chat is connected to this film');
// What is sent, in one sentence: the number of the shot and the two versions' names. Never what the
// shot is or why it was there: those are the words of a followed file, which stay with him.
export const backWords = ({ shot, from, lost, own = false }) => (own ? `Put back shot ${shot} of ${lost}, which it lost since I kept it.` : `Put back shot ${shot} of ${from}, which ${lost} lost.`);

// ---------- a refusal ----------

// cut0's own line on why an act was refused, its ids as he knows them: a version by its name, a
// record's own number left out.
export function refusalLine(e, nameOf = () => null) {
  const fix = list(e?.problems).map((p) => words(p?.fix)).filter(Boolean).join(' ') || words(e?.line)?.replace(/^Refused: /, '');
  if (!fix) return 'cut0 could not be reached. Nothing was changed.';
  const said = fix.replace(/ ?\((?:q|k)\d+\)/g, '').replace(/\bb\d+\b/g, (id) => nameOf(id) ?? 'that version');
  return upper(said);
}
