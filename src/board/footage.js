// Footage: every clip, who, what and where is seen in them, and the techniques found there, as one page
// (page.js) over the film. Each of its parts is a file of its own:
//
//   clips    CLIPS, SAID, SOUND, TAKEN and FOLDERS, and what a sentence in the field finds (library.js)
//   seen     PEOPLE, THINGS and PLACES, each with how long it is in the film and the clips it is seen in,
//            and the film's songs (breakdown.js)
//   made     TECHNIQUES (techniques.js)
import { sheet } from './live.js';
import { openPage } from './page.js';
import { clipsRoom } from './library.js';
import { breakdownRoom } from './breakdown.js';
import { techniquesRoom } from './techniques.js';

// The list from the top: what there is, who and what is seen in it, what is heard, when it was taken, and what
// was made of it.
const ORDER = ['clips', 'people', 'things', 'places', 'said', 'sound', 'taken', 'folders', 'techniques'];
// Where an address or a link opens it: the heading, and the row chosen under it.
const ROWS = { clips: 'clips:all', people: 'film:people', things: 'film:objects', places: 'film:places' };

let F = null;
export const footageOpen = () => !!F;

// `film` and `runs` give the main screen's film and runs, `goPart` chooses a part there, `see` goes to any thing on it, `nameOf` names the chats, `ask` opens the panel of the one button. `open` is the heading it opens at, or a technique ({ group, id, cell }).
export async function openFootage({ api, project, title, film, runs, goPart, see, nameOf, ask, questions, open = 'clips', closed = () => {} }) {
  if (F || !project) return;
  const me = F = { page: null };
  await Promise.all(['page', 'library', 'breakdown', 'techniques'].map(sheet));
  if (F !== me) return;
  const page = me.page = openPage({ name: 'footage-page', label: 'Footage', here: 'footage', title, order: ORDER, closed: () => { F = null; closed(); } });
  me.clips = page.add(clipsRoom(page, { api, project, film, runs, goPart, see, nameOf, ask, questions, onHeld: () => me.seen.readAgain() }));
  me.seen = page.add(breakdownRoom(page, { api, project, openClips: (who) => { page.lend(me.clips, 'clips'); me.clips.narrowTo(who); page.draw(); } }));
  me.made = page.add(techniquesRoom(page, { api, project, title, nameOf }));
  const technique = typeof open === 'object' ? open : null;
  const at = technique || open === 'techniques' ? 'techniques' : ROWS[open] ? open : 'clips';
  page.show(at === 'clips' ? me.clips : at === 'techniques' ? me.made : me.seen, at, ROWS[at] ?? null);
  // The techniques are read once what he sees first is there, or at once when he comes for them.
  await Promise.all([me.clips.read, me.seen.read]);
  if (F !== me) return;
  await me.made.load();
  if (F === me && technique) me.made.openTechnique(technique);
}
export function closeFootage() {
  const was = F;
  F = null;
  was?.page?.close();
}
// The log moved on (app.js, from the live stream).
export const footageChanged = (kind) => { F?.clips?.changed(); if (kind === 'clock') F?.clips?.moved(); F?.made?.changed(); };
// The main screen read its film and its runs again.
export const footageReread = () => { F?.clips?.reread(); };
// What the panel of the one button asks about here, or null: the moment found that is in hand.
export const footageAbout = () => F?.clips?.about() ?? null;
