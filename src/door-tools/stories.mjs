// The stories a film could be told by, as an agent gives and reads them: propose with `stories`, relay with `story` (what the person
// said of them, passed on), and cut0://stories/<project>, with /how for how an order is found and /<story> for one of them.
// The rules are in ../stories.mjs.
import { asTyped } from '../own-film.mjs';
import { Refusal, unknownFields } from '../refusal.mjs';
import { doneFinding, nowFinding, readOffers, readStories, relayStory, writeOffers } from '../stories.mjs';
import { howToFind } from '../stories-how.mjs';

const string = { type: 'string' };
export const STORIES_SHAPE = {
  type: 'array', minItems: 1, maxItems: 4,
  items: {
    type: 'object',
    properties: {
      name: string, does: string, costs: string, from: string, on: string, says: string, withdraw: string,
      moments: {
        type: 'array', minItems: 3, maxItems: 40,
        items: {
          type: 'object',
          properties: {
            happening: string, job: { type: 'string', maxLength: 16 }, feel: { type: 'number', minimum: -1, maximum: 1 }, why: string, technique: string, sets_up: string, answers: string, backwards: string,
            instead: { type: 'array', maxItems: 6, items: string }, take: { type: 'object', properties: { asset: string, in_s: { type: 'number' }, out_s: { type: 'number' } }, required: ['asset', 'in_s', 'out_s'], additionalProperties: false },
          },
          required: ['happening', 'job', 'feel', 'why'], additionalProperties: false,
        },
      },
      against: { type: 'array', maxItems: 12, items: { type: 'object', properties: { happenings: { type: 'array', minItems: 1, items: string }, why: string }, required: ['happenings', 'why'], additionalProperties: false } },
    },
    additionalProperties: false,
  },
};
// What a person said of the stories, passed on by an agent.
export const SAID_SHAPE = {
  type: 'object',
  properties: {
    choose: string, story: string,
    change: {
      type: 'object',
      properties: {
        do: { type: 'string', enum: ['put', 'out', 'swap', 'move', 'take', 'set', 'name'] }, happening: string, at: { type: 'integer', minimum: 0 }, place: { type: 'integer', minimum: 0 }, for: string, text: string, does: string, costs: string,
        job: { type: 'string', maxLength: 16 }, feel: { type: 'number', minimum: -1, maximum: 1 }, why: string, technique: string, sets_up: string, answers: string, take: { type: 'object', properties: { asset: string, in_s: { type: 'number' }, out_s: { type: 'number' } }, additionalProperties: false },
      },
      required: ['do'], additionalProperties: false,
    },
  },
  additionalProperties: false,
};
export const STORIES_SHORT = 'ways to tell the film: first read cut0://stories/<project>/how';
export const STORIES_FIELD = 'two or three ways to tell the film, at once: {name*, does*: what it does to who watches, costs*: what is lost by it, from: the story it is a change of, moments* [{happening*, job*: at most 16 letters, feel*: -1 goes wrong to 1 goes well, why*, technique, sets_up | answers: a happening, instead: [...], take: {asset, in_s, out_s}}, ...] in order, against: [{happenings, why: what is gained}] where it goes against what they keep or turned down}. Or {on: a story, says}: your answer to what they changed. How: cut0://stories/<project>/how';

// The offers of a propose, checked before anything is written, or null: write(who) keeps them and gives what each became.
export function offered(store, a, { reader, lane }) {
  if (a.stories === undefined) return null;
  const list = readOffers(store, a.project, a.stories, { reader, lane });
  return { n: list.length, write: (who) => { const made = writeOffers(store, who, a.project, list); doneFinding(store, a.project, lane); return made; } };
}
export const offeredLine = (made) => {
  const n = made.filter((x) => x.action === 'offer').length;
  const m = made.length - n;
  return [...(n ? [`${n} ${n === 1 ? 'story' : 'stories'} (${made.filter((x) => x.action === 'offer').map((x) => x.story).join(', ')}), on the person's Story page now: Story, in the row at the top of cut0`] : []), ...(m ? [`${m} ${m === 1 ? 'word' : 'words'} on a story`] : [])];
};

// relay {project, text, story: {story, change} | {choose}}: what they said of the stories, in their words.
export function relayedStory(store, voice, a, { reader, cutStory }) {
  // A story is every agent's of the film, and so is what they made of it: nothing of this can be kept from one.
  if (a.class !== undefined && a.class !== 'D') throw new Refusal({ field: 'class', fix: 'a story, and what they changed or chose of it, is read by every agent of the film, so it cannot be kept private. Leave class out, or pass on their words alone, without story.' });
  const bad = unknownFields(a, ['project', 'text', 'story', 'class', 'model'], { what: 'what they said of a story' });
  if (bad.length) throw new Refusal(bad);
  const r = relayStory(store, a.project, a.story, { voice, words: a.text, reader, cutStory });
  return { ...r, line: r.already ? `They chose ${r.story} on the page already. Lay it: cut0 kit lay . --story` : r.action === 'choose' ? `Recorded that they chose ${r.story} (author relayed). Lay it: cut0 kit lay . --story` : `Recorded their change as ${r.story}${r.from ? `, a story of theirs beside ${r.from}` : ''} (author relayed). It stands on their Story page.` };
}

export function readStoriesAt(store, uri, { reader, cutStory, rulings = () => [] }) {
  const m = /^cut0:\/\/stories\/([^/?]+)(?:\/([^/?]+))?$/.exec(uri);
  const bad = () => new Refusal({ field: 'uri', fix: 'stories address is cut0://stories/<project>, cut0://stories/<project>/<story>, or cut0://stories/<project>/how for how an order is found.' });
  if (!m) throw bad();
  let project; let one;
  try { [project, one] = [decodeURIComponent(m[1]), m[2] ? decodeURIComponent(m[2]) : null]; } catch { throw bad(); }
  if (one === 'how' && reader.lane) nowFinding(store, project, reader.lane);
  if (one === 'how') return { uri, ...howToFind(store, project, { reader, rules: rulings(project) }) };
  const all = readStories(store, project, { reader, cut: cutStory(project, { reader }) });
  if (!one) return { uri, ...all, stories: all.stories.map(forAgent) };
  const s = all.stories.find((x) => x.id === one);
  if (!s) throw new Refusal({ field: 'uri', fix: `${JSON.stringify(asTyped(one).slice(0, 60))} is no story of this film: cut0://stories/${project} has them.` }, 404);
  return { uri, project, story: forAgent(s) };
}
// What the page plays from is not read again by an agent: a happening's best seconds are in the happenings.
const forAgent = ({ left_out, changed, chosen, ...s }) => ({
  ...s, ...(chosen ? { chosen } : {}), left_out: left_out.length,
  moments: s.moments.map(({ plays, technique, to, instead, take, sets_up, answers, ...m }) => ({ ...m, ...(technique ? { technique: technique.id } : {}), ...(sets_up ? { sets_up } : {}), ...(answers ? { answers } : {}), ...(instead.length ? { instead } : {}), ...(take ? { take } : {}) })),
  ...(changed ? { changed: changed.what } : {}),
});
