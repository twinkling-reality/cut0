// What the owner said about the film in words, gathered from where each thing he says is kept, so that
// it can be read where it belongs: at a part, at a shot, or with the film. Nothing is kept here and
// nothing is guessed: what names no part and no shot is about the film.
//
//   GET /api/board/said?project=    the owner's own read
//
// Each once, newest first: { id, how, text, time, part, version?, shot?, question?, post? }
//   how       ask (to the agents), note, answer (to a question), comment (on a post), words (kept as words),
//             pick (what he said as he picked the version)
//   part      the part's id, "film" for the whole film; a post says its own place (`post`), so null there, and so it is where the
//             words are of a clip that no part plays
//   version   the version he said it of
//   shot      { clip, in_s, out_s }: the shot that played where the version stood as he said it, or the
//             one the note or the words name
//   question  what he answered; text is then his words, else the answer he chose
//
// Left out, as each stands somewhere else: his verdict on a version and the words he gave with it (with the
// version), a pick of a version he said nothing with, words a standing rule of his was made from (with the rule), an
// ask for a shot back (at the shot), and what he took back, replaced or reversed. Words an agent passed on are
// in it only as he said them, never retold.
import { checkProjectId, Refusal } from './refusal.mjs';
import { FILM } from './scenes.mjs';
import { notesOfProject } from './notes.mjs';
import { parseMoment } from './note-origin.mjs';
import { ownerRulesOf } from './owner-rules.mjs';
import { shotsOfVersion } from './shots.mjs';
import { movieAhead } from './version-techniques.mjs';
import { saidWhen, versionShotsOf } from './version-shots.mjs';
import { forgettable } from './newest.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });
const MOST_SHOTS = 2000;
// The kinds of a ruling that can be words alone; a pick is a choice, and is here only as an answer.
const WORDS = new Set(['rejection', 'rule', 'ask', 'correction', 'question', 'delegation', 'pick']);
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const words = (t) => (typeof t === 'string' && t.trim() ? t.trim() : null);
const same = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const BRANCH = /^b\d+$/;

const memo = forgettable();

function gather(store, project) {
  const { db } = store;
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const plays = versionShotsOf(store);
  const out = [];
  const put = (x) => { const text = words(x.text); if (text) out.push({ ...x, text }); };

  // ---------- the shot a place in a version names ----------

  const reads = new Map();
  const shotsOf = (ref) => {
    if (!reads.has(ref)) reads.set(ref, (() => { try { return shotsOfVersion(store, project, ref, { limit: MOST_SHOTS }, OWNER_READER).shots; } catch (e) { if (e instanceof Refusal) return []; throw e; } })());
    return reads.get(ref);
  };
  function shotAt(ref, s, event, preview = null) {
    const t = s - (BRANCH.test(ref) ? movieAhead(store, ref, preview) ?? NaN : 0);
    if (!Number.isFinite(t)) return null;
    const was = BRANCH.test(ref) ? plays.shownBy(ref, saidWhen(event)) : null;
    const on = was ? was.shots.find((x) => x.at <= t && x.end > t) : shotsOf(ref).find((x) => x.clip && x.film_in_s <= t && x.film_out_s > t);
    return !on ? null : was ? { clip: on.asset, in_s: on.in, out_s: on.out } : { clip: on.clip, in_s: on.source_in_s, out_s: on.source_out_s };
  }
  // The part that plays a shot in the film as it stands, for words that name a clip and no part.
  const partWith = (shot) => shotsOf(FILM).find((x) => (x.clip === shot.clip || x.canonical_asset === shot.clip) && (shot.out_s === null || (x.source_in_s < shot.out_s && x.source_out_s > shot.in_s)))?.scene ?? null;
  const branch = new Map(all('SELECT id, scene, author, data FROM branches WHERE project = ?', project).map((b) => [b.id, b]));
  const sceneOf = (id) => branch.get(id)?.scene ?? null;

  // ---------- what he asked of the agents ----------

  // The words a new version of his was planned with are sent to its agent too: they stand with the version.
  const planned = new Set([...branch.values()].filter((b) => b.author === 'owner').map((b) => `${b.scene}\0${same(parse(b.data)?.direction ?? '')}`));
  for (const a of all("SELECT a.id, a.event, a.time, a.scene, a.branch, a.text, e.payload FROM agent_asks a JOIN events e ON e.id = a.event WHERE a.project = ? AND a.status <> 'taken_back' AND a.shot_back IS NULL", project)) {
    if (planned.has(`${a.scene}\0${same(a.text)}`)) continue;
    const at = parse(a.payload)?.at ?? null;
    const version = at?.version ?? a.branch ?? null;
    const shot = at ? shotAt(version ?? a.scene ?? FILM, at.s, a.event, at.preview ?? null) : null;
    put({ id: a.id, how: 'ask', text: a.text, time: a.time, part: a.scene ?? sceneOf(version) ?? FILM, version, shot });
  }

  // ---------- his notes ----------

  const said = (r, p) => r.author === 'owner' || (r.author === 'relayed' && p?.words_kind === 'verbatim');
  // A standing rule of his, and the words one was made from, stand with his rules.
  const ruled = ownerRulesOf(store).rulingsOf(project);
  const rulings = new Map(all("SELECT id, event, time, author, kind, scene, decision, data FROM precedents WHERE project = ? AND author IN ('owner', 'relayed') AND status IN ('standing', 'open')", project).map((r) => [r.id, { ...r, data: parse(r.data) }]));
  for (const n of notesOfProject(store, project, { status: 'all', reader: OWNER_READER }).notes) {
    const r = rulings.get(n.id);
    if (!r || !said(r, r.data) || ruled.has(n.id)) continue;
    const version = BRANCH.test(n.sequence ?? '') ? n.sequence : null;
    const clip = n.pin?.clip;
    const shot = clip ? { clip: clip.asset, in_s: clip.in_s, out_s: clip.out_s } : version && n.t !== null ? shotAt(version, n.t, r.event) : null;
    put({ id: n.id, how: 'note', text: n.text, time: n.at, part: parseMoment(r.data?.origin) ? partWith(shot) : n.scene ?? sceneOf(version) ?? FILM, version, shot });
  }

  // ---------- what he ruled, in words ----------

  const decision = db.prepare('SELECT scene, data FROM decisions WHERE id = ?');
  for (const r of rulings.values()) {
    const p = r.data;
    const on = parseMoment(p?.origin); // the moment of a clip they answered (moments-said.mjs)
    if (!(WORDS.has(r.kind) || on?.unsure) || ruled.has(r.id) || !said(r, p)) continue;
    const d = r.decision ? decision.get(r.decision) : null;
    const of = d ? parse(d.data) : null;
    const option = of?.options?.find((o) => o.id === p.pick) ?? null;
    // A pick among versions is told by the version; what he said with it stands with that one, and what he
    // said of several of them, picking none, with their part.
    if (p?.branches?.length || option?.branch || option?.version) {
      const picked = [option?.branch, option?.version, p.pick].find((x) => BRANCH.test(x ?? '')) ?? null;
      put({ id: r.id, how: picked ? 'pick' : 'note', text: p.text, time: r.time, part: sceneOf(picked ?? p.branches?.[0]) ?? r.scene ?? d?.scene ?? FILM, version: picked });
      continue;
    }
    const question = of?.question ?? p.question ?? null;
    const shot = on && { clip: on.clip, in_s: on.in_s, out_s: on.out_s };
    put({ id: r.id, how: question ? 'answer' : 'note', text: p.text ?? (question ? option?.label ?? p.pick : null), time: r.time, part: shot ? partWith(shot) : r.scene ?? d?.scene ?? FILM, question, shot });
  }

  // ---------- his answers and comments on what an agent put on the board ----------

  for (const r of all(`SELECT a.event, a.post, a.time, a.author, a.data, 'answer' AS how FROM answers a JOIN posts p ON p.id = a.post WHERE p.project = ?
    UNION ALL SELECT c.event, c.post, c.time, c.author, c.data, 'comment' FROM post_comments c JOIN posts p ON p.id = c.post WHERE p.project = ?`, project, project)) {
    if (!['owner', 'relayed'].includes(r.author)) continue;
    const p = parse(r.data);
    const post = store.getPost(r.post);
    if (!post || p?.step !== undefined) continue;
    const label = p.option !== undefined ? post.detail?.options?.find((o) => o.id === p.option)?.label : typeof p.yes === 'boolean' ? (p.yes ? 'Yes' : 'No') : null;
    const question = r.how === 'answer' ? words(post.detail?.question) ?? words(post.title) : words(post.title);
    put({ id: `e${r.event}`, how: r.how, text: p.text ?? label, time: r.time, part: null, post: r.post, ...(question ? { question } : {}) });
  }
  // What a version was held for, and his answer to it.
  for (const r of all("SELECT id, ref, time, payload FROM events WHERE project = ? AND kind = 'version_hold' AND actor_type = 'owner'", project)) {
    const p = parse(r.payload);
    if (p?.action !== 'answer') continue;
    put({ id: `e${r.id}`, how: 'answer', text: p.text ?? p.option_label, time: r.time, part: sceneOf(p.branch) ?? FILM, version: p.branch, question: p.held_was ?? null });
  }

  // ---------- his words about a clip, a part or a version ----------

  for (const w of store.listOwnerWords({ project })) {
    const shot = w.about ? { clip: w.about.asset, in_s: w.about.in_s ?? 0, out_s: w.about.out_s ?? null } : null;
    const named = shot ? null : /^cut0:\/\/(?:project\/[^/]+|scene\/[^/]+\/(\w+)|branch\/(b\d+))$/.exec(w.subject ?? '');
    if (w.subject && !shot && !named) continue;
    const version = named?.[2] ?? null;
    put({ id: w.id, how: 'words', text: w.text, time: w.time, part: shot ? partWith(shot) : named?.[1] ?? sceneOf(version) ?? FILM, version, shot });
  }

  // Newest first; the same words about the same place are one, the newest of them. An answer changed is the
  // one that counts now.
  const seen = new Set();
  return out.sort((a, b) => String(b.time).localeCompare(String(a.time)) || Number(b.id.slice(1)) - Number(a.id.slice(1))).filter((x) => {
    const key = x.how === 'answer' && x.post ? `answer ${x.post}` : `${x.post ?? x.part ?? x.shot?.clip}\0${same(x.text) || x.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map((x) => Object.fromEntries(Object.entries(x).filter(([k, v]) => v !== null && v !== undefined || k === 'part')));
}

export function saidIn(store, project) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const plays = versionShotsOf(store);
  plays.sync();
  const key = `${store.head().hash}\0${plays.revision()}`;
  let held = memo.get(store);
  if (held?.key !== key) { held = { key, projects: new Map() }; memo.set(store, held); }
  if (!held.projects.has(project)) held.projects.set(project, gather(store, project));
  return held.projects.get(project);
}

export function createSaidViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/said') return undefined;
      const project = q.get('project');
      return { project, said: saidIn(store, project) };
    },
  };
}
