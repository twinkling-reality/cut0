// A question its asker takes back: nobody is asked any more, and nothing is learned from it. Both kinds of
// question: one on record (d12) and one posted on the board (p7). The log keeps the question, and who took
// it back, when and why. Asked again, the same question waits again, in the same part.
//
//   {"question": "d12", "why": "..."}     an item of propose's withdraw; cut0 withdraw as the lead
//
// Only the one who asked takes it back, and only while the owner has said nothing to it: his answer stands.
//
// In the log it is a question under the same key with no answers to choose from, and a post in the place of
// the one it takes back. A cut0 from before this knows both kinds, so it reads such a log on, and shows
// neither question as one that waits. This one makes no record of its own out of either event: it marks the
// question (withdrawn), with the event that did it where the next version of the question would stand.
import { randomUUID } from 'node:crypto';
import { Refusal, unknownFields } from '../refusal.mjs';
import { leaveAsked } from '../scenes.mjs';
import { check } from './schema.mjs';

export const QUESTION_ID = /^[dp]\d{1,12}$/;
export const WHY_MAX = 500;

// What a question says of it: no newer one stands in its place unless it was asked again.
export const backOf = (row, data) => (data.withdrawn ? {
  superseded_by: row.superseded_by === data.withdrawn.ref ? null : row.superseded_by, withdrawn: { time: data.withdrawn.time, why: data.withdrawn.why },
} : { superseded_by: row.superseded_by });
// Whether a question is one that was taken back and has not been asked again since.
export const isBack = (x) => x?.status === 'withdrawn' && !x.superseded_by;
// Whether the tables were filled by a cut0 from before this, which kept a record of its own for each: they
// are filled again from the log.
export const keptAsRecords = (db) => !!db.prepare(`SELECT 1 FROM decisions WHERE json_extract(data, '$.withdraws') IS NOT NULL
  UNION ALL SELECT 1 FROM posts p JOIN events e ON e.id = p.event WHERE p.key LIKE 'withdraws:%' AND json_extract(e.payload, '$.withdraws') IS NOT NULL LIMIT 1`).get();

// The question an event in the log takes back, or null. Only withdrawQuestion writes the field: no tool
// takes it, so that no post and no question of a chat can be one of these.
export const takesBack = (p) => p?.withdraws ?? null;

// Marks the question an event takes back. What it was asked on goes with it when only questions made it.
export function applyWithdrawal(db, ev, p) {
  const id = takesBack(p);
  const [table, by] = ev.kind === 'post' ? ['posts', 'lane'] : ['decisions', 'author'];
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ? AND project = ? AND ${by} = ? AND superseded_by IS NULL`).get(id, ev.project, ev.actor);
  if (!row) return;
  const withdrawn = { ref: ev.ref, time: ev.time, why: (ev.kind === 'post' ? p.body : p.context) ?? null };
  db.prepare(`UPDATE ${table} SET superseded_by = ?, data = ? WHERE id = ?`).run(ev.ref, JSON.stringify({ ...JSON.parse(row.data), withdrawn }), id);
  if (ev.kind === 'decision') db.prepare('DELETE FROM precedent_search WHERE rowid = ?').run(row.event);
  leaveAsked(db, ev, ev.kind === 'post' ? JSON.parse(row.data).scene : row.scene);
}

export function createWithdrawals({ db, tx, append, needProject, getPost }, { getDecision }) {
  // What the event says, worked out inside the write, so that an answer given meanwhile is seen.
  function draft(env, project, input) {
    const c = check();
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Refusal({ field: 'question', fix: 'a question is taken back as {"question": its id ("d12" or "p7"), "why": "..."}.' });
    c.problems.push(...unknownFields(input, ['question', 'why'], { what: 'a question taken back' }));
    const id = input.question;
    if (!(typeof id === 'string' && QUESTION_ID.test(id))) c.fail('question', 'question is the id of a question you asked: "d12", or "p7" for one on the board.');
    const why = c.text(input.why, 'why', { required: true, max: WHY_MAX, fix: 'add why: in a few words, why nobody needs to answer it any more.' });
    if (why !== undefined && !why.trim()) c.fail('why', 'add why: in a few words, why nobody needs to answer it any more.');
    c.done();
    const no = (fix, status = 409) => { throw new Refusal({ field: 'question', fix }, status); };
    const post = id[0] === 'p' ? getPost(id) : null;
    const asked = post ?? getDecision(id);
    if (!asked || asked.project !== project || (post && post.kind !== 'decision')) no(`no question ${id} in project ${project}: find yours with find {"type": "${id[0] === 'p' ? 'post' : 'decision'}"}.`, 404);
    if ((post ? post.lane : asked.author) !== env.actor) no(`${id} is not your question: only the one who asked takes it back.`, 403);
    if (isBack(asked)) no(`${id} was taken back already.`);
    if (asked.superseded_by) no(`${id} was asked again as ${asked.superseded_by}: take that one back.`);
    const said = post ? asked.answers.length : asked.precedents.some((t) => ['standing', 'open'].includes(db.prepare('SELECT status FROM precedents WHERE id = ?').get(t)?.status));
    if (said || asked.status !== 'open') no(`the owner has answered ${id}: his answer stands, and the question with it.`);
    if (post) {
      const { class: cls } = db.prepare('SELECT class FROM events WHERE id = ?').get(post.event);
      return {
        kind: 'post', prefix: 'p', class: cls,
        payload: {
          lane: env.actor, kind: 'document', title: `Not asked any more: ${post.title}`, body: why, media: [], made: {}, detail: {}, withdraws: id, key: `withdraws:${id}:${randomUUID()}`, supersedes: id,
          ...(post.where ? { where: post.where } : {}), ...(post.scene ? { scene: post.scene } : {}),
        },
      };
    }
    return {
      kind: 'decision', prefix: 'd', class: asked.class,
      payload: { choice: asked.choice, question: `Not asked any more: ${asked.question}`, ...(asked.scene ? { scene: asked.scene } : {}), topics: [], options: [], context: why, withdraws: id },
    };
  }
  return {
    // Returns the question's own id.
    withdrawQuestion(env, project, input) {
      needProject(project);
      return tx(() => {
        const d = draft(env, project, input);
        append({ ...env, project, ref: (id) => `${d.prefix}${id}`, class: d.class }, d.kind, d.payload);
        return { id: input.question };
      });
    },
  };
}
