// Several made-up films for what stands behind a film's name (src/board/films.js): each a film of cards
// (film-cards-made.mjs) with ids and pictures of its own, and the one read of them all.
import { cardsFilm, painted } from './film-cards-made.mjs';

// [name, parts, versions of each part]
export const FILMS = [['The north coast', 8, [3, 1, 4, 2, 2, 1, 3, 1]], ['Harbour in winter', 5, [2, 2, 1, 3, 1]], ['Ten years of the bakery', 6, [1, 2, 1, 1, 4, 1]], ['Two brothers, one boat', 4, [1, 3, 1, 2]],
  ['Rehearsal', 3, [2, 1, 1]], ['What the river took with it in the spring, and what it gave', 7, [1, 1, 2, 1, 1, 1, 1]], ['Night market', 5, [1, 2, 1, 1, 1]], ['Birthday', 2, [1, 1]]];

// `counts`: how many. Film i has the id f1, f2 and so on, the newest worked on first; `more(i)` adds to its card.
export function severalFilms({ n = 3, more = () => ({}), slow = {} } = {}) {
  const paint = {};
  const stories = new Map();
  const explains = new Map();
  const films = Array.from({ length: n }, (_, i) => {
    const [title, parts, counts] = FILMS[i % FILMS.length];
    const id = `f${i + 1}`;
    const made = cardsFilm({ n: parts, counts });
    // Every id of it gets the film's number: p3 is p203 in the second, its versions and clips the same.
    const own = (x) => JSON.parse(JSON.stringify(x).replace(/\bp(\d{1,2})(?=["-]|:|$)/g, (_m, k) => `p${100 * i + Number(k)}`).replace(/\ba0{13}/g, `a${String(i + 1).padStart(3, '0')}0000000000`).replace(/"project":"film"/g, `"project":"${id}"`));
    for (const [k, v] of Object.entries(own(made.paint))) paint[k] = [v[0], v[1] + i * 101, v[2], v[3]];
    const story = own(made.story);
    // What the film opens on differs, so that one is told from another.
    const turned = [...story.film.children.slice(i), ...story.film.children.slice(0, i)];
    let t = 0;
    for (const c of turned) { Object.assign(c, { film_in_s: t, film_out_s: t + c.duration_s }); t += c.duration_s; }
    story.film.children = turned;
    stories.set(id, story);
    explains.set(id, own(made.answers['/api/board/explain']));
    const last = turned[0].choices[0].options[0];
    const hours = 5 + i * 30;
    return { id, title: n > FILMS.length && i >= FILMS.length ? `${title} ${i + 1}` : title, time: new Date(Date.now() - (hours + 900) * 3600e3).toISOString(), last_worked: new Date(Date.now() - hours * 3600e3).toISOString(),
      holds: true, length_s: t, picture: { id: last.preview.id, ask: last.preview.request }, working: 0, waits: false, ...more(i) };
  });
  const made = cardsFilm({ n: 2 }).answers;
  const wait = (id) => new Promise((r) => { setTimeout(r, slow[id] ?? 0); });
  return { films, paint, stories, story: async (id) => { await wait(id); return stories.get(id); },
    answers: { ...made, '/api/board/learned': { entries: [] }, '/api/board/films': () => ({ films }), '/api/board/explain': (q) => explains.get(q.get('project')),
      '/api/board/state': { projects: films.map(({ id, title, time, last_worked }) => ({ id, title, time, last_worked, assets: { video: 6 }, settings: {} })) } } };
}
export const paintedFilms = (made) => painted(made.paint);
