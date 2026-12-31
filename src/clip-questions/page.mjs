// The questions about clips for the person's page, and what they do with one.
//
//   GET /api/board/clip-questions?project=<id>[&more=1]
//       { questions: [{ key, kind, question, quote, about, answers, asked_by, clips: [{ asset, in_s, out_s, play, size, photo }] }], waiting }
//       Those that are offered now, the most important first, and how many stand behind them (open.mjs).
//
//   {"op": "clip_answer", "project", "question": key, "text": their words}     also to change what they said
//   {"op": "clip_answer", "project", "question": key, "skip": true}            not asked again unless something new is known
//   {"op": "clip_answer", "project", "question": key, "take_back": true}       what they said or skipped is not said any more
//
// A yes to a clock moves the clips of that camera (clock-hand.mjs), and any other answer leaves them.
// Who somebody is is also their name in the film from then on (happenings/theirs.mjs), as if they had written it there.
import { Refusal, checkProjectId, isStr, requestMeta, singleLine, unknownFields } from '../refusal.mjs';
import { LONG } from '../happenings/write.mjs';
import { personOf, saidOf } from '../happenings/store.mjs';
import { standing } from './answers.mjs';
import { clockSaid } from '../clock-hand.mjs';
import { YES, offered, openQuestions, shownOf } from './open.mjs';
import { CLIP_ANSWER } from './store.mjs';

const MOST = 400;

export function createClipQuestions({ store }) {
  store.ownerOp(CLIP_ANSWER, (input, request) => {
    const bad = unknownFields(input ?? {}, ['op', 'project', 'question', 'text', 'skip', 'take_back', 'class'], { what: 'an answer about a clip' }); if (bad.length) throw new Refusal(bad);
    const project = checkProjectId(input.project, 'project'); store.needProject(project);
    if ([input.text !== undefined, input.skip === true, input.take_back === true].filter(Boolean).length !== 1) throw new Refusal({ field: 'text', fix: 'give one of text, skip: true and take_back: true.' });
    if (input.class !== undefined && !['P', 'D'].includes(input.class)) throw new Refusal({ field: 'class', fix: 'class is "P" (agents are not told while share.private is off) or "D".' });
    const key = isStr(input.question) ? input.question : ''; const had = standing(store).acts.filter((a) => a.key === key).sort((a, b) => b.event - a.event); const open = openQuestions(store, project).find((q) => q.key === key) ?? null; const was = had.find((a) => a.project === project) ?? had[0] ?? null;
    if (!open && !was) throw new Refusal({ field: 'question', fix: 'this question is not open any more, and was not answered.' }, 404);
    const drafts = []; const draft = (payload, cls = 'D', of = project) => drafts.push({ kind: CLIP_ANSWER, project: of, ref: key, about: null, class: cls, payload: { ...payload, key, request: requestMeta(request) } });
    const name = (person, text) => { const p = person && personOf(saidOf(store, project), person); if (p) drafts.push({ kind: 'happening', project, ref: p.key, about: null, class: 'P', payload: { act: 'person', key: p.key, name: text, request: requestMeta(request) } }); };
    if (input.take_back) {
      if (!was) throw new Refusal({ field: 'question', fix: 'there is nothing of yours to take back here.' }, 409);
      draft({ act: 'take_back', events: had.filter((a) => a.event === was.event || a.clips?.some((c) => was.clips.some((x) => x.asset === c.asset))).map((a) => a.event) });
      if (was.act === 'answer' && was.person && was.project === project && personOf(saidOf(store, project), was.person)?.name === was.text) name(was.person, null);
      if (was.clock) drafts.push(...clockSaid(store, project, key, null, request));
      return drafts;
    }
    const q = open ?? was; const clips = (open ? open.clips : was.clips).map(({ asset, in_s, out_s }) => ({ asset, in_s, out_s }));
    // An answer that is given anew stays over the clips it was given for.
    if (open && was?.act === 'answer') for (const c of was.clips) if (!clips.some((x) => x.asset === c.asset)) clips.push(c);
    const about = { question: q.question, kind: q.kind, clips, known: q.known, ...(q.asked_by ? { asked_by: q.asked_by } : {}), ...(q.person ? { person: q.person } : {}), ...(q.clock ? { clock: q.clock } : {}) };
    if (input.skip) { draft({ act: 'skip', ...about }); if (q.clock) drafts.push(...clockSaid(store, project, key, null, request)); return drafts; }
    const text = isStr(input.text) ? singleLine(input.text) : ''; if (!text || text.length > MOST) throw new Refusal({ field: 'text', fix: `text is your answer, up to ${MOST} letters.` });
    // What was made of spoken words is as private as they are: the words themselves, and a guess that was made with them, taken as it stands.
    const heard = q.kind === 'words' || (!!q.heard && (q.answers ?? []).some((a) => a.guess && a.text === text)); const mine = q.kind === 'person' || input.class === 'P';
    draft({ act: 'answer', ...about, text, ...(q.quote ? { quote: q.quote } : {}), ...(heard || q.quote ? { heard } : {}), ...(input.class === 'P' ? { private: true } : {}) }, heard || mine || q.quote ? 'P' : 'D');
    if (q.clock) drafts.push(...clockSaid(store, project, key, text === YES ? q.clock : null, request));
    if (q.kind === 'person' && text.length <= LONG.name) name(q.person, text);
    return drafts;
  });
  return {
    route(p, q) {
      if (p !== '/api/board/clip-questions') return undefined;
      const project = checkProjectId(q.get('project'), 'project'); store.needProject(project); const { questions, waiting } = offered(store, project, { more: q.get('more') === '1' });
      return { project, questions: questions.map((q) => ({ ...q, clips: shownOf(q) })).map(({ key, kind, question, quote = null, about = null, answers, asked_by = null, clips }) => ({ key, kind, question, quote, about, answers, asked_by, clips: clips.map(({ asset, in_s, out_s, play, photo }) => { const { width, height } = store.getAsset(asset) ?? {}; return { asset, in_s, out_s, play, ...(width > 0 && height > 0 ? { size: [width, height] } : {}), ...(photo ? { photo } : {}) }; }) })), waiting };
    },
  };
}
