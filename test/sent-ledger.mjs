// The films a project folder says were sent, put into a test's log one by one as the work folders put them.
import { DAEMON } from '../src/store.mjs';
import { recordSentFilm } from '../src/sent-films.mjs';
import { listSentFilms, readFilmManifest, readProjectFormat } from '../src/work-folders/project-format.mjs';

export function recordLedger(store, project, { root, format = readProjectFormat(root, store, project), toldByName = {} }) {
  const { last_sent, films } = listSentFilms(root, format);
  const m = readFilmManifest(root, format);
  // The film as it stands is told of the one that was sent last.
  const now = m ? { total_frames: m.total_frames, total_duration_s: m.total_duration_s, fps: m.fps, parts: m.parts.map(({ name, frames, starts, start_s, duration_s, end_s }) => ({ name, frames, starts, start_s, duration_s, end_s })) } : {};
  for (const f of films) recordSentFilm(store, DAEMON, project, { ...f, current: f.name === last_sent, told: toldByName[f.name] ?? f.told ?? null, has_phone: Boolean(f.phone_file), ...(f.name === last_sent ? now : {}) });
  return { last_sent, films: films.map((f) => f.name) };
}
