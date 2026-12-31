// What the person answered about a clip where cut0 could not know it, kept in the log: their words, which clips they are of and
// when. A clip's id is made from what is in its file, so an answer is there in every film that has the same file. What is
// open is never kept: it is worked out from what is not known (open.mjs), and goes away by itself once it is.
//
//   answer      their words for a question, over the clips and seconds it was about; the newest of a question holds
//   skip        not to be asked again, with what was known then (known): something new lets it come again
//   take_back   what was answered or skipped is not said any more (events: which of them, in whichever film)
// In a module of its own with nothing under it, since the store itself reads it; what is made of it is in answers.mjs.

export const CLIP_ANSWER = 'clip_answer';
export const CLIP_ANSWER_KINDS = Object.freeze({ owner: [CLIP_ANSWER] });
export const CLIP_ANSWER_VIEWS = `
CREATE TABLE IF NOT EXISTS clip_answers (
  event INTEGER PRIMARY KEY,
  project TEXT NOT NULL,
  time TEXT NOT NULL,
  act TEXT NOT NULL,
  key TEXT NOT NULL,
  data TEXT NOT NULL,
  class TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS clip_answers_key ON clip_answers (key, event);
`;
export const CLIP_ANSWER_TABLES = ['clip_answers'];

export function applyClipAnswer(db, ev, p) {
  const { act, key, request, ...data } = p; void request;
  db.prepare('INSERT INTO main.clip_answers (event, project, time, act, key, data, class) VALUES (?, ?, ?, ?, ?, ?, ?)').run(ev.id, ev.project, ev.time, act, key, JSON.stringify(data), ev.class);
}
