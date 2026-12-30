// What a sentence typed in Footage finds (library.js): the clips and photos all of it is true of, or, where it is
// true of none, those that come nearest; each with the seconds it was found at and why, in plain words. The sentence
// is read and answered by the same search an agent asks (src/footage/asked.mjs). A clip is found by its name too, by
// what he said or wrote about it, and a song by its parts (src/moment-search.mjs): of those every word typed.
const MOST = 100;
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const upper = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const TOLD = { owner_words: (t) => `Your words: "${clip(t, 90)}"`, note: (t) => `Your comment: "${clip(t, 90)}"`, claim: (t) => `Noted: ${clip(t, 90)}`, music: (t) => `Music: ${clip(t, 90)}`, name: () => 'Found by its name' };
// "358", "#358" or "358, 650": clips by their numbers (src/clip-numbers.mjs).
const NUMBERS = /^#?[1-9]\d{0,6}(?:(?:\s*,\s*|\s+and\s+|\s+)#?[1-9]\d{0,6})*$/;
const numbersOf = (q) => (NUMBERS.test(q) ? [...new Set(q.match(/\d+/g).map(Number))] : []);
const NUMBER_FIELDS = 'id,type,number,label,label_source,file_name,name,poster,url,duration,width,height,held';

// { q, rows, fit, near, said, typed, left, emptied, order, unread, short }: `rows` each { clip, at: { in_s, out_s } or null,
// why, kind, lacks }, the first `fit` of them fit all of it, `near` whether any only comes close, `lacks` in a word or
// two what such a one has not of it, `said` what went wrong, `short` that what is over in a moment may lie between two stills. clipOf(id, card): the page's own clip of a file, and
// whether it is a clip, a photo or a sound.
export async function foundBy(api, project, q, clipOf) {
  const numbers = numbersOf(q);
  if (numbers.length) return byNumber(api, project, q, numbers, clipOf);
  const [film, told] = await Promise.all([
    api.read(`/api/board/footage?${new URLSearchParams({ project, view: 'clips', short: 'true', fields: 'asset,from_s,to_s,why,without,in_short', q })}`).catch((e) => ({ failed: e })),
    api.read(`/api/board/search?${new URLSearchParams({ project, q, kind: Object.keys(TOLD).join(','), limit: String(MOST), per: '1' })}`).catch(() => null),
  ]);
  // A sentence with nothing in it to look for would be true of everything.
  const asked = film.asked ? film : { matches: [], near: [] };
  const rows = [];
  const add = (clip, row, first = false) => { if (clip && !rows.some((x) => x.clip === clip)) rows[first ? 'unshift' : 'push']({ clip, ...row }); };
  const measured = (m) => {
    const it = clipOf(m.asset, null);
    // One held back whole is found by its name alone, and nothing is said of what is in it.
    if (it.held === 'held') return;
    add(it, { at: it.type === 'image' ? null : { in_s: m.from_s, out_s: m.to_s }, why: upper([m.why, m.without].filter(Boolean).join(', but ')), kind: 'footage', ...(m.without ? { lacks: upper(m.in_short ?? m.without) } : {}) });
  };
  for (const m of asked.matches ?? []) measured(m);
  const words = told?.words?.length ?? 0;
  const named = [];
  for (const g of told?.groups ?? []) {
    const m = g.moments?.[0];
    if (!g.asset?.id || !m || (m.kind !== 'name' && m.matched < words)) continue;
    const row = { at: m.at ?? null, why: TOLD[m.kind]?.(String(m.text ?? '')) ?? '', kind: m.kind };
    if (m.kind === 'name') named.push([g, row]); else add(clipOf(g.asset.id, g.asset), row);
  }
  // Every word typed is in its name: it stands before what else was found.
  for (const [g, row] of named.reverse()) add(clipOf(g.asset.id, g.asset), row, true);
  // Under a few that fit stand those that have only a part of it.
  const fit = rows.length;
  if (fit < ENOUGH) for (const m of asked.near ?? []) measured(m);
  return {
    q, rows, fit, near: rows.length > fit,
    said: film.failed && !told ? `The search did not answer. ${film.failed?.line ?? ''}`.trim() : null,
    typed: Object.values(film.asked?.typed ?? {}),
    left: film.asked?.could_not_use ?? [],
    emptied: film.asked?.emptied_by ?? [],
    order: film.asked?.order_only ?? [],
    unspoken: /What is said was searched in [^.]*\./.exec(film.looked ?? '')?.[0] ?? null,
    unread: /\d[^.]* not read yet\./.exec(film.looked ?? '')?.[0].replace(' more ', ' ') ?? null,
    short: film.short_events ?? null,
  };
}

// Those with these numbers, in the order typed; where a # was not typed, under them those with the digits in their name.
async function byNumber(api, project, q, numbers, clipOf) {
  const words = !q.includes('#');
  const [film, told] = await Promise.all([
    api.read(`/api/board/media?${new URLSearchParams({ project, sources: 'files', numbers: numbers.slice(0, NUMBERS_MOST).join(','), fields: NUMBER_FIELDS })}`).catch((e) => ({ failed: e })),
    words ? api.read(`/api/board/search?${new URLSearchParams({ project, q, kind: 'name', limit: String(MOST), per: '1' })}`).catch(() => null) : null,
  ]);
  const rows = [];
  const add = (clip, why) => { if (clip && !rows.some((x) => x.clip === clip)) rows.push({ clip, at: null, why, kind: 'name' }); };
  for (const a of film.assets ?? []) add(clipOf(a.id, a), 'Found by its number');
  const has = rows.length;
  for (const g of told?.groups ?? []) if (g.asset?.id) add(clipOf(g.asset.id, g.asset), TOLD.name());
  const no = film.no_clip ?? []; const none = `No clip has the number${no.length > 1 ? 's' : ''} ${no.map((n) => `#${n}`).join(', ')}.`;
  return { q, rows, fit: rows.length, near: false, said: film.failed ? `The search did not answer. ${film.failed.line ?? ''}`.trim() : no.length && (has || !rows.length) ? none : null, typed: [], left: [], emptied: [], order: [], unread: null };
}
const NUMBERS_MOST = 120;

// So few are seen at once: they stand larger (library.js), and nothing says how many.
export const FEW = 6;
// Where fewer than so many fit all of it, those that come close stand under them.
const ENOUGH = 5;
const quoted = (list) => list.map((x) => `"${x}"`).join(' and ');
export const CLOSE = 'These come close.';
// The piece that no clip has, or that is only known by its sound.
const missing = (list) => { const none = list.filter((x) => x.no_clip_has_it).map((x) => `"${x.said}"`); const heard = list.filter((x) => x.only_heard).map((x) => `cut0 can only hear "${x.said}" and not see it in a picture, so a clip may show it all the same.`); return [none.length ? `No clip has ${none.join(', ').replace(/, (?=[^,]*$)/, ' or ')}.` : null, ...heard].filter(Boolean).join(' ') || null; };
// Where none fits: the first piece without which some would, and the sentence that asks it: { said, ask }, or null.
export function withoutOf(r) {
  const x = r.done && !r.fit ? (r.emptied ?? []).find((y) => y.ask && y.without_it) : null;
  return x ? { said: `${x.without_it} would fit without "${x.said}"`, ask: x.ask } : null;
}
// The one line over what was found, for what the field and the pictures do not say: how many where they are not seen at
// once, that none fits all of it, what a word was read as, and which piece was left out and why. Nothing where there is
// nothing of it to say.
export function headOf(r) {
  if (!r.done) return 'Searching';
  if (r.said) return r.said;
  const count = (type, one) => { const n = r.rows.filter((x) => (x.clip.type ?? 'video') === type).length; return n ? plural(n, one) : null; };
  const all = [count('video', 'clip'), count('image', 'photo'), count('audio', 'sound')].filter(Boolean);
  const why = new Map();
  const alone = r.left.filter((x) => x.pictures).map((x) => x.said);
  for (const x of r.left) if (!x.pictures) why.set(x.because, [...why.get(x.because) ?? [], x.said]);
  return [
    r.near ? (r.fit ? null : `Nothing fits all of it. ${CLOSE}`) : !r.rows.length ? `Nothing found.${r.unread ? ` ${upper(r.unread)}` : ''}${r.unspoken ? ` ${r.unspoken}` : ''}` : r.rows.length > FEW ? `${all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]}.` : null,
    r.fit ? null : missing(r.emptied ?? []),
    (r.fit ?? r.rows.length) < ENOUGH ? r.short : null,
    r.order?.length && r.rows.length > FEW ? `${quoted(r.order)} ${r.order.length > 1 ? 'choose' : 'chooses'} only the order.` : null,
    r.typed.length ? `Read as ${quoted(r.typed)}.` : null,
    alone.length ? `Looked for ${quoted(alone)} in the pictures alone.` : null,
    ...[...why].map(([because, said]) => `Left out ${quoted(said)}: ${because}.`),
  ].filter(Boolean).join(' ');
}

// The second its picture is of: what was seen in a second is told from the one frame looked at, in its middle, and
// the stretch begins with that second.
export const pictureAt = (at) => at.in_s + Math.min(0.5, Math.max(0, at.out_s - at.in_s) / 2);
const time = (t) => { const s = Math.max(0, Math.round(Number(t) || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// Where in its clip the one in hand was found, in seconds; `whole`, how long the clip is, tells the whole of it from a part.
export function foundAt(at, whole = null) {
  if (!at) return null;
  const [a, b] = [time(at.in_s), time(at.out_s)];
  if (whole > 0 && a === time(0) && b === time(whole)) return `Whole clip \u00b7 ${b}`;
  return a === b ? `at ${a}` : `${a} to ${b}`;
}
