// Settings: what he can set (settings.js), and under it what cut0 keeps to: his rules, and what was learned
// from his notes (techniques.js), as one page (page.js) over the film.
import { sheet } from './live.js';
import { SMALL, openPage } from './page.js';
import { settingsRoom } from './settings.js';
import { techniquesRoom } from './techniques.js';

let P = null;
export const settingsOpen = () => !!P;

// `open` is the group it opens at, or 'chat:<lane>'; `rule` a rule or a suggestion by its id, or what was learned
// ("learned:<id>"); true for the first there is. `openAt` shows a technique where it stands (footage.js),
// `onFaceCheck` opens the check of the strangers, `toFilm` another film's settings (settings.js).
export async function openSettings({ api, project, title = null, open = null, rule = null, connect, nameOf, openAt, onFaceCheck, notSaved, toFilm, closed = () => {} }) {
  if (P || !project || !api) return;
  const me = P = { page: null };
  await Promise.all(['page', 'settings', 'techniques'].map(sheet));
  if (P !== me) return;
  const page = me.page = openPage({ name: 'settings-page', label: 'Settings', here: 'settings', title, field: false, round: true, closed: () => { P = null; closed(); } });
  me.set = page.add(settingsRoom(page, { api, project, title, open, connect, onFaceCheck, notSaved, toFilm, newRule: () => me.kept?.writeRule() }));
  // On a phone it opens on the names of its groups: which of them he came for is his to say.
  if (innerWidth <= SMALL && !open && !rule) page.phase = 'list';
  page.show(me.set, 'film');
  const read = me.set.load();
  me.kept = page.add(techniquesRoom(page, { api, project, title, half: 'rules', nameOf, openAt }));
  if (rule) page.stand(null, null, me.kept);
  page.draw();
  await me.kept.load();
  if (P === me && rule) me.kept.go(rule === true ? null : rule);
  await read;
}
export function closeSettings() {
  const was = P;
  P = null;
  was?.page?.close();
}
export const settingsChanged = () => { P?.kept?.changed(); };
