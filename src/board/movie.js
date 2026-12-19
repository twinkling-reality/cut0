// The film as one movie file, asked for from the film itself: one row of its facts, as a version's own
// file is one. It says how the file stands (/api/board/deliver), what is being made, or which parts are
// not ready and why, with the one act that comes next; the finished file downloads from it.
import { h } from './view.js';

// Why a part cannot go in as it is, after its name (deliver/plan.mjs).
const WHY = {
  'no version': 'no version picked', 'no file': 'no movie yet', held: 'footage you hold back', older: 'its file is older than its version', newer: 'its file is of a later version',
  length: 'its file is of another length', size: 'another size', rate: 'another frame rate', scan: 'another scan', colour: 'another colour', tracks: 'more than one sound track', unknown: 'clips cut0 does not have',
};
const EVERY_MS = 1000;
const clock = (s) => { const t = Math.round(s); const [m, x] = [Math.floor(t / 60) % 60, String(t % 60).padStart(2, '0')]; const hours = Math.floor(t / 3600); return hours ? `${hours}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const named = (list) => (list.length < 3 ? list.join(' and ') : `${list[0]} and ${list.length - 1} more`);
const live = (view) => ['queued', 'being made'].includes(view?.status);

// What stands in the way, and the acts that go on: { text, acts }. answer: what asking for the file gave.
function waitsWords({ problems = [], parts = [] }) {
  const by = new Map();
  for (const p of problems) { const e = by.get(p.scene) ?? { scene: p.scene, name: p.name, why: p.why ?? WHY[p.kind] ?? 'not ready', can: p.can }; e.can = e.can.filter((x) => p.can.includes(x)); by.set(p.scene, e); }
  const odd = [...by.values()];
  // Each part goes on the fullest way it can: made from its clips, as its file is, or left out.
  const how = (e) => ['own', 'anyway', 'without'].find((x) => e.can.includes(x));
  const of = (way) => odd.filter((e) => how(e) === way);
  const body = Object.fromEntries(['own', 'anyway', 'without'].map((w) => [w, of(w).map((e) => e.scene)]).filter(([, l]) => l.length));
  const out = of('without');
  const more = parts.length > odd.length;
  const acts = [];
  if (more || out.length < odd.length) {
    const ways = [of('own').length ? 'from the clips' : of('anyway').length ? 'as it is' : null, out.length ? `without ${named(out.map((e) => e.name))}` : null].filter(Boolean);
    acts.push({ id: 'make', label: `Make it ${ways.join(', ')}`, body });
  }
  if (more && out.length < odd.length) acts.push({ id: 'make', label: odd.length === 1 ? `Without ${odd[0].name}` : 'Without them', body: { without: odd.map((e) => e.scene) } });
  // Two parts are named; more of them with one reason are counted.
  const one = odd.length > 2 && odd.every((e) => e.why === odd[0].why);
  const few = odd.slice(0, 2).map((e) => `${e.name} (${e.why})`);
  return { text: `Not ready: ${one ? `${odd.length} parts (${odd[0].why})` : `${few.join(', ')}${odd.length > 2 ? ` and ${odd.length - 2} more` : ''}`}.`, acts };
}
// What the row says: { text, file, acts }, or null where there is nothing to say. movie: { view, waits }.
export function movieWords(movie) {
  const { view, waits } = movie ?? {};
  if (!view) return null;
  const again = { id: 'make', label: 'Make it again', body: {} };
  if (live(view)) {
    const doing = String(view.doing ?? '').trim();
    const text = /^waits /.test(doing) ? `${doing[0].toUpperCase()}${doing.slice(1)}` : view.status === 'queued' ? 'Waits its turn' : `${doing ? '' : 'Being made, '}${Math.round((view.progress ?? 0) * 100)}%${doing ? `, ${doing}` : ''}`;
    // One line while the work goes on, cut at its end, so that nothing under it moves as its words change.
    return { text, line: !/^waits /.test(doing), acts: [{ id: 'stop', label: 'Stop' }] };
  }
  if (waits) return waitsWords(waits);
  if (view.status === 'failed') return { text: view.failed, acts: [again] };
  const { film } = view;
  if (!film) return { text: null, acts: [{ id: 'make', label: 'Make the movie file', body: {} }] };
  if (!film.there) return { text: 'The file was moved or changed.', acts: [again] };
  const cut = film.parts.filter((p) => p.from_clips).length;
  const said = [clock(film.seconds), cut ? `${cut === film.parts.length ? 'made' : `${cut} of ${film.parts.length} parts made`} from the clips` : null, film.left_out.length ? `without ${named(film.left_out.map((p) => p.name))}` : null].filter(Boolean).join(', ');
  return { file: { name: film.file.split('/').at(-1), url: `/api/board/deliver/file?project=${encodeURIComponent(view.project)}` }, text: `${said}${film.since.length ? '. The film changed since.' : ''}`, acts: film.since.length ? [again] : [] };
}

// The row's value.
export function movieCell(movie, on) {
  const w = movieWords(movie);
  const link = { class: 'reading-download', type: 'button', onmousedown: (ev) => ev.preventDefault() };
  const bits = [w.file && h('a', { class: 'reading-download', href: w.file.url, download: w.file.name, text: w.file.name }), w.text && h('span', { class: 'movie-said', text: w.text }),
    ...w.acts.map((a) => h('button', { ...link, 'data-movie': a.id, ...(movie.busy ? { disabled: '' } : {}), onclick: () => on?.movie?.(a) }, a.label))].filter(Boolean);
  return h('dd', { class: `reading-movie${w.line ? ' line' : ''}` }, h('span', {}, ...bits.flatMap((b, i) => (i ? [w.file && i === 1 ? ', ' : ' ', b] : [b]))));
}

// How the file stands, read with the story, and again by itself while one is being made. st.movie is the
// film's own: another film's is never shown for it.
let timer = 0;
export async function readMovie(api, st, draw) {
  clearTimeout(timer);
  const { project } = st;
  const [view, now] = await Promise.all([
    api.read(`/api/board/deliver?project=${encodeURIComponent(project)}`).catch(() => null),
    // What stood in the way is looked at again: a part settled meanwhile is not named any more.
    st.movie?.project === project && st.movie.waits ? api.post('/api/owner/deliver/look', { project }).catch(() => null) : null,
  ]);
  if (st.project !== project) return;
  if (st.movie?.project !== project) st.movie = { project, view: null, waits: null, busy: false };
  const { movie } = st;
  const was = JSON.stringify([movie.view, movie.waits?.problems]);
  const making = live(movie.view);
  if (view) movie.view = view;
  if (live(movie.view)) movie.waits = null; else if (now && movie.waits) movie.waits = now.problems?.length ? now : null;
  if (live(movie.view)) { clearTimeout(timer); timer = setTimeout(() => readMovie(api, st, draw), EVERY_MS); }
  if (was === JSON.stringify([movie.view, movie.waits?.problems])) return;
  // While it is being made only its words change: they change in their place, so that a press on Stop
  // is not lost to a new drawing.
  const said = making && live(movie.view) ? document.querySelector('.reading-movie .movie-said') : null;
  if (said) said.textContent = movieWords(movie).text; else draw();
}
// An act of the row. What cut0 answers is said in the row: what stands in the way, or that it is being
// made. Gives a line only where cut0 could not be asked or refused for another reason.
export async function movieAct(api, st, act, draw) {
  const { movie, project } = st;
  if (!movie || movie.busy) return null;
  movie.busy = true;
  draw();
  let line = null;
  movie.waits = null;
  try { await api.post(`/api/owner/deliver/${act.id === 'stop' ? 'stop' : 'make'}`, { project, ...(act.body ?? {}) }); } catch (e) {
    if (e.answer?.status === 'waits') movie.waits = e.answer; else line = e.line ?? 'cut0 could not be reached. Nothing was made.';
  }
  movie.busy = false;
  if (st.movie === movie) { if (!movie.waits) await readMovie(api, st, draw); draw(); }
  return line;
}
