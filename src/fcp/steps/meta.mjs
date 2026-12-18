// Shared constants, limits, and placement/marker extractors for Final Cut Pro step generation.

import { Q, seconds, ratSeconds } from '../../time.mjs';
import { walkItems } from '../diff.mjs';

const PAGE = (slug) => `https://support.apple.com/guide/final-cut-pro/${slug}/13.0/mac/27`;
export const GUIDE_PAGES = Object.freeze({
  blade: PAGE('cut-clips-in-two-ver4e30479'),
  trim: PAGE('extend-or-shorten-clips-ver9847ec25'),
  roll: PAGE('make-roll-edits-ver1632d9ae'),
  slip: PAGE('make-slip-edits-ver1632d8e4'),
  slide: PAGE('make-slide-edits-ver1632caff'),
  remove: PAGE('remove-clips-from-projects-verc5d34129'),
  arrange: PAGE('arrange-clips-in-the-timeline-verc147f195'),
  insert: PAGE('insert-clips-ver4e2eff6'),
  append: PAGE('append-clips-to-your-project-ver7a77f584'),
  connect: PAGE('connect-clips-ver7a77ef9e'),
  replace: PAGE('replace-clips-ver4e2fcf0'),
  range: PAGE('select-ranges-ver28cca92'),
  timecode: PAGE('navigate-using-timecode-ver1632d762'),
  speed: PAGE('change-clip-speed-ver40b00150'),
  ramp: PAGE('create-variable-speed-effects-ver95783cbbc'),
  speedTransitions: PAGE('add-speed-transitions-ver41a2cd3ae'),
  hold: PAGE('create-hold-segments-ver4c2173c9'),
  reverse: PAGE('reverse-or-rewind-clips-ver15f879b3'),
  transition: PAGE('add-transitions-and-fades-ver761c7432'),
  transitionTime: PAGE('adjust-transitions-in-the-timeline-vercf3c662c'),
  transitionDelete: PAGE('delete-transitions-ver761c6cec'),
  volume: PAGE('adjust-volume-verc1fabb77'),
  volumeKeys: PAGE('keyframe-audio-effects-ver717f5914'),
  fades: PAGE('fade-audio-in-and-out-ver39580fed'),
  split: PAGE('create-split-edits-ver1632d82c'),
  title: PAGE('add-titles-ver4e3251c'),
  roles: PAGE('view-and-reassign-roles-verb71cbb80'),
  transform: PAGE('resize-move-and-rotate-clips-verfc8a4713'),
  crop: PAGE('crop-clips-verb8e5db98'),
  conform: PAGE('conform-frame-sizes-and-rates-ver3363b44e'),
  effectAdd: PAGE('add-video-effects-ver4e33bc9'),
  effectAdjust: PAGE('adjust-effects-ver4e3296f'),
  effectRemove: PAGE('remove-or-turn-off-effects-ver4e321d5'),
  keyframes: PAGE('add-video-effect-keyframes-ver8e3f20ea'),
  disable: PAGE('solo-or-disable-clips-ver4e2fbd2'),
  markers: PAGE('add-and-remove-markers-verf3fd3b5c'),
  markerEdit: PAGE('edit-and-move-markers-ver39727e41'),
  storyline: PAGE('add-storylines-ver8e3f1748'),
  skimming: PAGE('skim-media-vere9ba3609'),
});
export const APP = Object.freeze({ name: 'Final Cut Pro', version: '13.0' });

export const NOT_COVERED = 'The Final Cut Pro User Guide does not cover';
export const SKIMMING = 'Turn off skimming';
// what an item is called in a step, when it is not a clip of a medium cut0 names
export const KIND_NAMES = { compound: 'compound clip', reference: 'compound clip', gap: 'gap', title: 'title', generator: 'generator', caption: 'caption', storyline: 'storyline', audition: 'audition', multicam: 'multicam clip' };
export const MEDIA = new Set(['clip', 'compound', 'reference']);
export const REPLACES = new Set(['clip.replaced', 'clip.sourceChanged', 'template.changed']); // changes Replace makes
export const ZERO = new Q(0n);
export const MARKS = { marker: 'marker', todo: 'to-do marker', 'todo-done': 'completed to-do marker', chapter: 'chapter marker' };
export const ROLE_NAMES = { video: ['Video', 'video'], titles: ['Titles', 'video'], dialogue: ['Dialogue', 'audio'], music: ['Music', 'audio'], effects: ['Effects', 'audio'] };
export const SAMPLING = { floor: 'Fast (Floor)', 'nearest-neighbor': 'Fast (Nearest Frame)', 'frame-blending': 'Good (Frame Blending)' };
export const CROP_TYPES = { trim: 'Trim', crop: 'Crop', pan: 'Ken Burns' };
export const SPATIAL = { fit: 'Fit', fill: 'Fill', none: 'None' };
export const UNREAD = {
  'multicam angles': 'the multicam angles', 'audio channels': 'the audio channel settings', 'audio roles of its parts': 'the audio roles of its parts',
  'text styles': 'the text style (font, size, colour)', 'sub-roles': 'the sub-roles', 'compound clip contents': 'what is inside the compound clip', 'multicam clip contents': 'what is inside the multicam clip',
};
// Lines on connected items that share time: an item over this many others or more is said in one
// line; past what the last step's check holds, at most MOST_LOOKS steps of their own, the last of
// them counting the rest.
export const MOST_PAIRS = 3;
export const MOST_LOOKS = 3;
export const ROWS = 'look at where Final Cut Pro puts them, as it draws connected clips that share time in rows of its own';
export const NEAR = 0.0015; // rounded seconds from a library read agree to 1 ms
export const LIMITS = { do: 2000, why: 2000, check: 2000, panel: 300, control: 300, value: 300, at: 300 }; // the guide record's
export const REORDERED = 'new place in its storyline';
export const NEW_LANE = 'new lane';
// The most items a version may hold, and the most clips that may change places in one storyline,
// for cut0 to give the steps: past them, matching the clips takes seconds and the drags are more
// than anyone would follow.
export const MOST_ITEMS = 5000;
export const MOST_DRAGS = 100;
export const MOST_LEFT = 10; // places the steps leave unlike the new version, named one by one
// An item's own settings, as the inspector shows them (diff.mjs compares the same), with the
// parts cut0 does not read (sub-roles among them): one string, equal for two items whose settings are.
export const OWN = ['effects', 'adjusted', 'volume', 'audioFades', 'audio', 'rateConform', 'templateParams', 'templateValues', 'spatialConformType', 'template'];
export const ownOf = (it) => JSON.stringify([...OWN.map((k) => it[k] ?? null), it._unread ?? null], (k, v) => (k === 'key' ? undefined : v));
export const MOST_SPEED = 100000; // in percent, the fastest speed cut0 turns into steps
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const tooMany = (n) => ({ subgoals: [], unsupported: [{ step: 'timeline', text: `cut0 cannot turn this change into Final Cut steps: a version holds ${n} items, and cut0 gives the steps for timelines of up to ${MOST_ITEMS}.` }] });
// The work the steps of one guide may take, in items the working copy looks at: about a second.
// Past it there are no steps, so a guide never holds up the rest of cut0 for long.
export const MOST_WORK = 3_000_000;
export const tooMuch = Object.defineProperty(
  { subgoals: [], unsupported: [{ step: 'timeline', text: 'cut0 cannot turn this change into Final Cut steps: there is more in it to work out than cut0 takes on for one guide.' }] },
  '_left', { value: Infinity, enumerable: false },
);
// What a lane is, said once in a guide whose steps name one: as FCPXML documents it, and what cut0
// takes it to be on screen, which Apple does not document.
export const LANES = 'In these steps, a lane is the number Final Cut Pro keeps for where a connected clip sits (the lane of FCPXML): lane 1 and up are above the primary storyline (the main storyline), lane -1 and down are below it, and a video clip in a higher lane plays over one in a lower lane. Apple does not say that a lane number is a row on screen: cut0 counts lane 1 as the first row above the primary storyline and lane -1 as the first row below it, and connected clips that share time may be drawn in rows of Final Cut Pro\'s own, so check where each one is.';
export const SCALED = 'its frames are scaled to the project\'s rate (FCPXML conform-rate with scaleEnabled), which cut0 does not turn into steps';
export const STRUCTURE = /\.(trimmed|resized|replaced|slipped|sourceChanged|moved)$|^template\.changed$/;
export const effectName = (item) => item?.effects?.[0]?.name ?? null;

export const READ_NOTES = Object.freeze([
  'Times count from 00:00:00:00, non-drop frame: cut0 does not read the project\'s start timecode or drop frame setting from a library. If the project starts at another timecode, add it to each time.',
  'Source timecodes are at each medium\'s own frame rate, non-drop frame: cut0 does not read a medium\'s timecode format from a library.',
]);

// Where each item of a version sits: kind, lane, parent, the item before it in its storyline,
// exact start and end, media and source in-point. model: a project model (reader or FCPXML).
export function placementsOf(model) {
  const out = new Map();
  walkItems(model?.timeline, (it, { parent, rel, prev }) => {
    const start = ratSeconds(it.startR ?? it.atR ?? it.start ?? it.at ?? 0);
    const duration = ratSeconds(it.durationR ?? it.duration ?? 0);
    const src = it.sourceStartR ?? it.sourceStart;
    const sourceIn = src === undefined || src === null ? null : ratSeconds(src);
    out.set(it.id, {
      id: it.id, kind: it.kind, lane: it.lane ?? 0, parent: parent?.id ?? null, rel, prev: prev?.id ?? null, start, duration,
      end: it.kind === 'transition' ? start : start.add(duration), assets: it.assets ?? null,
      sourceIn, sourceOut: sourceIn === null ? null : it.sourceEndR ? ratSeconds(it.sourceEndR) : sourceIn.add(duration), edge: it.edge ?? null, item: it,
      sourceRate: it.sourceRate ? seconds(it.sourceRate) : null, sourceDrop: it.sourceDrop ?? null,
    });
  });
  return out;
}

// The markers of a version, each on its item, as far into it as it is (exact, from its timeline time).
export function marksOf(model, placements) {
  return (model?.markers ?? []).filter((m) => m.id && placements.has(m.on)).map((m) => ({
    id: m.id, on: m.on, kind: m.kind, tc: m.tc, nameChars: m.nameChars ?? null,
    local: (m.tR ? ratSeconds(m.tR) : seconds(m.t)).sub(placements.get(m.on).start),
  }));
}
