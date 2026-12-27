// A technique at its place in a cut, for the person whose film it is: what it is, their own shot with it and without it,
// why it works there, how it is done by hand, and where in their film it could be tried next. What they met is remembered
// over all their films (craft-memory.mjs), and what they know is not explained again.
//
//   GET  /api/board/craft?project=<id>[&name=<cut>]&technique=<id>&shot=<n>        owner board read
//        { id, label, what, known, compared, line, cut, shot, here: { measured, said }, without, none, steps, app, next }
//   GET  /api/board/craft?project=<id>&technique=<id>[&clip=<asset>&in=<s>&out=<s>]        owner board read
//        the same for one that stands anywhere, as Footage shows it: with the shot of the newest cut that plays that
//        stretch of the clip for it, else without a shot and what goes with one; null for one cut0 has no words of
//   GET  /api/board/craft/next?project=<id>[&name=<cut>]&technique=<id>             { next: [{ why, text, origin, ... }], movie } (craft-next.mjs)
//   GET  /api/board/craft/before?project=<id>&technique=<id>                        { id, known, compared, line }: what is remembered
//        of one, also of one cut0 finds in no cut, as an agent names it in a story
//   POST /api/board/craft/pair   { project, name?, technique, shot }                the two clips, made now if they are not there
//        { id, with, without, start_s, marks }, or { none }; null where another was asked for before it was made
//   GET  /api/board/craft/clip?id=<id>&side=with|without                            one of the two
//   POST /api/board/craft        { project, technique, did: "met"|"compared" }      what happened, no act of theirs
//   GET  /api/board/film-cut/story                                                  as film-story.mjs has it, and `known`, `named` and `compared`
//
// here: measured is cut0's, from what was measured at that place; said is the agent's own reason for the shot. Neither
// is ever told as the other, and what nobody measured or said is not there.
import fs from 'node:fs';
import { Refusal, checkProjectId, unknownFields } from './refusal.mjs';
import { createLays, READER } from './craft-lay.mjs';
import { createCraftMemory, SEEN } from './craft-memory.mjs';
import { NEXT_FOUND, nextFor } from './craft-next.mjs';
import { asHeard, cap, lasting, named, sentenceAt, soundAt } from './craft-said.mjs';
import { cameraMoves } from './footage/camera-moves.mjs';
import { noteOrigin, ofCut } from './note-origin.mjs';
import { CAMERA_MOVES } from './played.mjs';
import { conceptLookup, staticConceptsMap } from './technique-names.mjs';
import { FOUND } from './techniques.mjs';
import { planOf } from './without-it.mjs';
import { createWithout, SIDES } from './without-made.mjs';

export const WORDS = JSON.parse(fs.readFileSync(new URL('./craft-words.json', import.meta.url), 'utf8'));
const KNOWN = new Set([...FOUND, ...CAMERA_MOVES]);
// So much quieter than every shot around it is heard as quieter.
const QUIETER_DB = 3;
// A sentence about more than one: "The birds go on", "The voice goes on".
const many = (text, what) => (/s$/.test(what) ? text.replace(/ (goes|comes|stops) /, (_, w) => ` ${{ goes: 'go', comes: 'come', stops: 'stop' }[w]} `) : text);
const round3 = (x) => Math.round(x * 1000) / 1000;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// Why there is no clip without it, and what the one that is there shows.
const whyNone = ({ none, of }) => WORDS.none[none]?.replace('{what}', of === 'sound' ? 'a sound' : 'a picture') ?? null;

export function createCraft({ store, filmCut, filmStory, previews, dataDir, heavy }) {
  const memory = createCraftMemory({ store });
  const lays = createLays({ store, previews, filmCut });
  const without = createWithout({ dataDir, heavy });
  const noted = new Set();

  async function storyOf(q) {
    const story = await filmStory.route('/api/board/film-cut/story', q);
    if (!story?.name) return story;
    // A cut that was sent has them in it: written down once, the first time it is read.
    for (const t of story.techniques) {
      const key = [story.project, story.name, t.id].join('\u0000');
      if (!noted.has(key)) { noted.add(key); memory.note(t.id, story.project, 'used', story.name); }
    }
    return { ...story, techniques: story.techniques.map((t) => ({ ...t, known: memory.known(t.id), named: memory.named(t.id, story.project), compared: memory.compared(t.id) })) };
  }

  // The place that is asked for: { project, story, t, place, shot }.
  async function placeOf(q) {
    const project = q.get('project');
    checkProjectId(project, 'project');
    store.needProject(project);
    const story = await storyOf(new URLSearchParams({ project, ...(q.get('name') ? { name: q.get('name') } : {}) }));
    const t = story.techniques.find((x) => x.id === q.get('technique'));
    if (!t) throw new Refusal({ field: 'technique', fix: 'technique is one this cut has, by its id as /api/board/film-cut/story gives it.' }, 404);
    const shot = Number(q.get('shot'));
    const place = t.places.find((p) => p.shot === shot);
    if (!place) throw new Refusal({ field: 'shot', fix: `shot is the number of a shot of this cut that has it: ${t.places.slice(0, 5).map((p) => p.shot).join(', ')}.` }, 404);
    return { project, story, t, place, shot: story.shots.find((s) => s.index === shot) };
  }

  // The place laid out twice, or why it cannot be.
  async function planned({ project, story, t, place }) {
    const laid = await lays.of(project, story.name);
    const at = (index) => { const s = laid?.tl.shots.find((x) => x.kind === 'pic' && x.index === index); return s ? Math.round(s.film_in_s * laid.fps) : -1; };
    if (!laid) return { laid, plan: { none: 'unknown' } };
    const frame = at(place.shot);
    const last = t.id === 'montage' ? laid.tl.shots.findLast((s) => s.kind === 'pic' && s.film_in_s < place.to_s - 1e-3) : null;
    const plan = planOf(t.id, laid.lay, { at: frame, ...(last ? { last: at(last.index) } : {}) }, lays.help(project, laid));
    return { laid, frame, plan };
  }

  // What is heard over the cut of an L-cut or a J-cut: { said, what }, the words that are spoken or what else it is, where that
  // is known; null for any other technique, and where the place cannot be laid out.
  function heardOver({ project, t }, { laid, plan, frame }) {
    if ((t.id !== 'l-cut' && t.id !== 'j-cut') || !laid || plan.none) return null;
    const { lay, fps, files } = laid;
    const k = lay.pics.findIndex((p) => p.at === frame);
    const [p, n] = [lay.pics[k - 1], lay.pics[k]];
    if (!p || !n) return null;
    const long = (plan.marks.with_to - plan.marks.from) / fps;
    const [on, from] = t.id === 'l-cut' ? [p, p.in + (p.end - p.at) / fps] : [n, n.in - long];
    const id = files.get(on.file)?.asset ?? null;
    const said = id ? sentenceAt(store, project, id, from, from + long) : '';
    return { said, what: !said && id ? soundAt(store, project, id, from, from + long) : null };
  }
  // What is lost there without it: what stands in braces by its name, where that is known.
  function lostHere(at, is) {
    if (is.plan.none) return null;
    const heard = heardOver(at, is);
    const what = heard?.said ? 'the voice' : heard?.what ? `${heard.what}${at.t.id === 'l-cut' ? ' of the shot before' : ''}` : null;
    return many((is.plan.calm ? WORDS.calm : WORDS.techniques[at.t.id].without).replace(/\{(.+?)\}/, (_, is_) => what ?? is_), heard?.what ?? '');
  }

  // How long the shot k stays against those around it, and whether the camera stands still in it or moves least, and it is
  // the quietest of them: only where that was measured of every one of them.
  function stays(project, laid, k, still) {
    const long = (p) => (p.end - p.at) / laid.fps;
    const [n, near] = [laid.lay.pics[k], [-2, -1, 1, 2].map((d) => laid.lay.pics[k + d]).filter(Boolean)];
    const times = near.length ? long(n) / Math.max(...near.map(long)) : 0;
    const as = times < 1.8 ? null : times < 2.25 ? 'twice' : times < 2.75 ? 'two and a half times' : `${named(Math.round(times))} times`;
    const least = (of, by) => { const [own, ...rest] = [n, ...near].map(of); return rest.length > 0 && ![own, ...rest].includes(null) && by(own, Math.min(...rest)); };
    const is = lays.help(project, laid);
    return [
      `It stays ${lasting(long(n))}${as ? `, ${as} as long as any shot around it` : ''}.`,
      still ? 'The camera stands still in it.' : least(is.moves, (own, rest) => own <= rest / 2) ? 'The camera moves less in it than in the others.' : null,
      least(is.loud, (own, rest) => own <= rest - QUIETER_DB) ? 'It is also the quietest of them.' : null,
    ].filter(Boolean);
  }

  // What happens there, from what was measured: that it is one, and what more is known of it. Where nothing more is known,
  // nothing more is said.
  function measuredHere(at, { laid, plan, frame }) {
    const { project, t, place } = at;
    const { lay, fps, files } = laid ?? {};
    const line = asHeard(place.line, fps);
    if (!lay) return line ? [line] : [];
    const k = lay.pics.findIndex((p) => p.at === frame);
    const n = lay.pics[k];
    const idOf = (x) => files.get(x?.file)?.asset ?? null;
    const heard = heardOver(at, { laid, plan, frame });
    if (heard?.said) return [line, t.id === 'l-cut' ? `Somebody is still speaking: \u201c${heard.said}\u201d` : `Somebody is speaking already: \u201c${heard.said}\u201d`];
    if (heard) return [heard.what ? many(line.replace(/^The sound/, cap(heard.what)), heard.what) : line];
    const camera = (idOf(n) && cameraMoves(store, project, READER).get(idOf(n))?.facts || []).filter((f) => f.kind === 'camera_motion');
    const [from, to] = [n?.in, n && n.in + (n.end - n.at) / fps];
    if (t.id === 'hold' && n) return stays(project, laid, k, camera.some((f) => f.label === 'locked' && f.from_s <= from + 0.5 && f.to_s >= to - 0.5));
    if (CAMERA_MOVES.includes(t.id) && camera.some((f) => f.label === 'locked' && f.from_s > from + 0.5 && f.from_s < to - 0.4 && f.to_s >= to - 0.25)) return [line, 'It comes to rest before the cut.'];
    return line ? [line] : [];
  }

  // One by its name alone, or by a stretch of a clip: which shot of the newest cut plays it there.
  async function anywhere(q) {
    const [project, id] = [q.get('project'), q.get('technique')];
    checkProjectId(project, 'project');
    store.needProject(project);
    const is = WORDS.techniques[id] ? staticConceptsMap().get(id) : null;
    if (!is) return null;
    const story = await storyOf(new URLSearchParams({ project }));
    const t = story?.techniques?.find((x) => x.id === id) ?? null;
    const [clip, from, to] = [q.get('clip'), Number(q.get('in')), Number(q.get('out'))];
    if (t && clip && to > from) {
      const laid = await lays.of(project, story.name);
      const plays = (p) => {
        const at = Math.round((laid.tl.shots.find((s) => s.kind === 'pic' && s.index === p.shot)?.film_in_s ?? -1) * laid.fps);
        const pic = laid.lay.pics.find((x) => x.at === at);
        const long = pic ? ((pic.end - pic.at) / laid.fps) * ((pic.speed || 100) / 100) : 0;
        return !!pic && laid.files.get(pic.file)?.asset === laid.sameAs(clip) && Math.min(to, pic.in + long) - Math.max(from, pic.in) >= Math.min(to - from, long) / 2;
      };
      const place = laid ? t.places.find(plays) : null;
      if (place) return open(new URLSearchParams({ project, name: story.name, technique: id, shot: String(place.shot) }));
    }
    return {
      id, label: is.prefLabel, what: is.definition, known: memory.known(id), compared: memory.compared(id), line: memory.line(id, project),
      cut: story?.name ?? null, shot: null, here: { measured: [], said: null }, without: null, none: null,
      steps: WORDS.techniques[id].steps, app: WORDS.app.name, next: !!story?.name && NEXT_FOUND.includes(id),
    };
  }

  async function open(q) {
    if (!q.get('shot')) return anywhere(q);
    const at = await placeOf(q);
    const { project, story, t, place, shot } = at;
    const is = await planned(at);
    const words = WORDS.techniques[t.id];
    return {
      id: t.id, label: t.label, what: t.what, known: t.known, compared: t.compared, line: memory.line(t.id, project),
      cut: story.name, shot: place.shot, here: { measured: measuredHere(at, is), said: shot?.why ?? null },
      without: lostHere(at, is), none: is.plan.none ? whyNone(is.plan) : null,
      steps: words.steps, app: WORDS.app.name, next: NEXT_FOUND.includes(t.id),
    };
  }

  async function next(q) {
    const [project, id] = [q.get('project'), q.get('technique')];
    checkProjectId(project, 'project');
    store.needProject(project);
    if (!WORDS.techniques[id]) throw new Refusal({ field: 'technique', fix: 'technique is the id of a technique cut0 finds.' });
    const story = await storyOf(new URLSearchParams({ project, ...(q.get('name') ? { name: q.get('name') } : {}) }));
    const laid = story?.name ? await lays.of(project, story.name) : null;
    if (!laid) return { next: [], movie: null };
    const t = story.techniques.find((x) => x.id === id) ?? { id, label: staticConceptsMap().get(id).prefLabel, places: [] };
    const list = await nextFor(t.id, { store, project, laid, taken: new Set(t.places.map((p) => p.shot)) });
    const part = (s) => story.parts.find((p) => s >= p.start_s - 1e-3 && s < p.end_s)?.name ?? null;
    // The shot it is, by its clip, for a page that has no picture of the cut.
    const plays = (n) => {
      const at = Math.round((laid.tl.shots.find((s) => s.kind === 'pic' && s.index === n)?.film_in_s ?? -1) * laid.fps);
      const pic = laid.lay.pics.find((x) => x.at === at);
      const asset = laid.files.get(pic?.file)?.asset;
      return asset ? { asset, from_s: round3(pic.in), to_s: round3(pic.in + (pic.end - pic.at) / laid.fps) } : null;
    };
    return {
      movie: laid.url ?? null,
      next: list.map((x) => {
        if (x.clip) {
          const name = store.assetPaths(x.clip)[0]?.path.split('/').at(-1) ?? x.clip;
          return { ...x, url: `/media/asset/${x.clip}/file`, picture: `/media/asset/${x.clip}/poster`, text: `Try this for a ${t.label.toLowerCase()}: ${name} (${x.clip}) from ${clock(x.in_s)} to ${clock(x.out_s)}. ${x.note} Put it where it fits, in another version beside this one.`, origin: ofCut(story.name) };
        }
        const text = WORDS.techniques[t.id].ask.replaceAll('{shot}', String(x.shot)).replaceAll('{before}', String(x.shot - 1));
        return { ...x, part: part(x.at_s), plays: plays(x.shot), text: `${text} ${x.note} Make it in another version beside this one.`, origin: noteOrigin(story.name, x.at_s) };
      }),
    };
  }

  const isOne = (id) => typeof id === 'string' && (KNOWN.has(id) || !!conceptLookup(store)(id).definition);
  function before(q) {
    const [project, id] = [q.get('project'), q.get('technique')];
    checkProjectId(project, 'project');
    store.needProject(project);
    if (!isOne(id)) throw new Refusal({ field: 'technique', fix: 'technique is the id of a technique cut0 knows.' }, 404);
    return { id, known: memory.known(id), compared: memory.compared(id), line: memory.line(id, project) };
  }

  async function pair(body) {
    const bad = unknownFields(body ?? {}, ['project', 'name', 'technique', 'shot'], { what: 'craft pair' });
    if (bad.length) throw new Refusal(bad);
    const at = await placeOf(new URLSearchParams(Object.entries(body).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)])));
    const { laid, plan } = await planned(at);
    if (plan.none) return { none: whyNone(plan) };
    const { fps } = laid;
    const is = await without.make({ plan, lay: laid.lay, movie: laid.movie, sound: laid.sound, from_s: plan.start / fps, size: laid.size, frame: laid.frame });
    if (!is) return null;
    const url = (side) => `/api/board/craft/clip?id=${is.id}&side=${side}`;
    return { id: is.id, with: url('with'), without: url('without'), start_s: round3(plan.start / fps), marks: Object.fromEntries(Object.entries(plan.marks).map(([k, v]) => [k, round3(v / fps)])) };
  }

  function note(body) {
    const bad = unknownFields(body ?? {}, ['project', 'technique', 'did'], { what: 'craft' });
    if (bad.length) throw new Refusal(bad);
    const { project, technique, did } = body ?? {};
    checkProjectId(project, 'project');
    store.needProject(project);
    if (!isOne(technique)) throw new Refusal({ field: 'technique', fix: 'technique is the id of a technique cut0 knows.' });
    if (!SEEN.includes(did)) throw new Refusal({ field: 'did', fix: `did is one of ${SEEN.join(', ')}.` });
    memory.note(technique, project, did);
    return { known: memory.known(technique) };
  }

  return {
    dir: without.dir,
    clipFile: (q) => (SIDES.includes(q.get('side')) ? without.file(q.get('id'), q.get('side')) : null),
    route(p, q) {
      if (p === '/api/board/film-cut/story') return storyOf(q);
      if (p === '/api/board/craft') return open(q);
      if (p === '/api/board/craft/next') return next(q);
      if (p === '/api/board/craft/before') return before(q);
      return undefined;
    },
    post: (p, body) => (p === '/api/board/craft/pair' ? pair(body) : p === '/api/board/craft' ? note(body) : undefined),
  };
}
