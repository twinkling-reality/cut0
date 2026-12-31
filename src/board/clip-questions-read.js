// The questions about clips as the board reads and answers them (src/clip-questions/page.mjs): for the run of them (clip-questions.js), for
// their count in the panel (one-place.js) and on Footage, and for what was said of the clip in hand there (library.js).
export const countWords = (n) => `${n} ${n === 1 ? 'Question' : 'Questions'}`;
export const askQuestions = (api, project, more = false) => api.read(`/api/board/clip-questions?${new URLSearchParams({ project, ...(more ? { more: '1' } : {}) })}`);
export const sayAnswer = (api, project, question, what) => api.act([{ op: 'clip_answer', project, question, ...what }]);
