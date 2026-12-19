// agent and the owner to think about.
import { GENERIC_VISION } from './clip-labels.mjs';


// "41 s", "6.5 s", "3 min 20 s".
export function lasting(s) {
  if (s < 9.95) return `${Math.round(s * 10) / 10} s`;
  const n = Math.round(s);
  return n < 60 ? `${n} s` : `${Math.floor(n / 60)} min${n % 60 ? ` ${n % 60} s` : ''}`;
}
const clock = (s) => `${Math.floor(Math.floor(s) / 60)}:${String(Math.floor(s) % 60).padStart(2, '0')}`;
export const whoIs = (row) => row.name ?? (/^person-\d+$/.test(row.id) ? `Person ${row.id.slice(7)}` : row.label);
// Words the picture reader has for nearly everything: true, and no news to anybody.
const NO_NEWS = new Set([...GENERIC_VISION, 'clothing', 'land', 'liquid', 'material', 'wood_processed']);
const news = (row) => !NO_NEWS.has(String(row.id).replaceAll('-', '_'));


// How much of everybody, of the things and of the places is in it, in one line: the ways to say it, the
// longest first, for whoever has only so much room. None when nobody and nothing is known to be in it.
const MOST_SAID = [[4, 3, 3], [3, 2, 2], [2, 1, 1]];
export function filmLines(now, project, safe = (x) => x, newest = null) {
  const kinds = [['people', 'person', 'people'], ['objects', 'thing', 'things'], ['places', 'place', 'places']].map(([kind, one, many]) => ({ kind, one, many, rows: now[kind].filter(news) }));
  if (!(now.duration_s > 0) || kinds.every((k) => !k.rows.length)) return [];
  const unknown = now.not_known_s >= Math.max(1, now.duration_s / 20) ? `, of which cut0 cannot say it for ${lasting(now.not_known_s)}` : '';
  return MOST_SAID.map((most) => {
    const said = kinds.map(({ kind, one, many, rows }, i) => {
      const shown = rows.slice(0, most[i]).map((r) => `${kind === 'people' ? safe(whoIs(r)) : `"${safe(r.label)}"`} in ${lasting(r.seconds)}`);
      const left = rows.length - shown.length;
      return [...shown, ...(left ? [`${left} more ${left === 1 ? one : many}`] : [])].join(', ');
    }).filter(Boolean);
    const where = !newest ? 'the film as it is cut' : `${newest.length === 1 ? `${newest[0]}, the newest version` : 'the newest version of each part'}, since nothing is picked for the film yet`;
    return `Counted in ${where} (${lasting(now.duration_s)}${unknown}): ${said.join('; ')}. All of it: cut0://presence/${project}, and of one version with its id behind that.`;
  });
}

// ---------- what stands out ----------

const MOST_LINES = 2;
// Somebody in this much of the footage in which anybody is known, and in this many seconds of it, is in it a lot.
const A_LOT = 0.12;
const A_LOT_S = 20;
// Far above the rest: in this much of the version, and this many times as long as the next one, and
// more so than in the footage.
const FAR = { share: 0.35, times: 3, than_footage: 1.25 };
// A thing that comes back: this many times, with this long between, and in few of the clips.
const BACK = { times: 3, apart_s: 3, clips: 0.1 };

// At most two lines, the most telling first, or none. now: the version's numbers, whose things carry the
// times they are seen (at: [[from, to]]). footage: { people: [{ id, name, label, seconds }], things: Map of
// an id to how many clips it is seen in, clips }. film: ids of everybody in the film as it plays. safe:
// how a name or a word is made fit for where it is said.
export function standsOut(now, footage, film, safe = (x) => x) {
  const who = (row) => safe(whoIs(row));
  const out = [];
  const all = footage.people.reduce((n, p) => n + p.seconds, 0);
  const here = new Set(now.people.map((p) => p.id));
  const missing = footage.people.find((p) => p.seconds >= A_LOT_S && p.seconds >= A_LOT * all && !here.has(p.id) && !film.has(p.id));
  if (missing) out.push({ key: `missing ${missing.id}`, text: `${who(missing)} is in ${lasting(missing.seconds)} of the footage, and in neither this version nor the film.` });
  const [first, next] = now.people;
  if (first && next && first.seconds >= FAR.share * now.duration_s && first.seconds >= FAR.times * next.seconds) {
    const total = now.people.reduce((n, p) => n + p.seconds, 0);
    const share = (footage.people.find((p) => p.id === first.id)?.seconds ?? 0) / (all || 1);
    if (first.seconds / total >= FAR.than_footage * share) out.push({ key: `most ${first.id}`, text: `${who(first)} is in ${lasting(first.seconds)} of its ${lasting(now.duration_s)}; the next one, ${who(next)}, is in ${lasting(next.seconds)}.` });
  }
  const back = now.objects.filter(news).map((o) => {
    const at = [];
    for (const [a, b] of o.at ?? []) if (!at.length || a - at.at(-1)[1] >= BACK.apart_s) at.push([a, b]); else at.at(-1)[1] = Math.max(at.at(-1)[1], b);
    return { o, at, clips: footage.things.get(o.id) ?? 0 };
  }).filter((x) => x.at.length >= BACK.times && footage.clips >= 10 && x.clips <= BACK.clips * footage.clips).sort((a, b) => b.at.length - a.at.length || a.clips - b.clips || a.o.label.localeCompare(b.o.label))[0];
  if (back) out.push({ key: `back ${back.o.id}`, text: `"${safe(back.o.label)}" comes back ${back.at.length} times (${back.at.slice(0, 4).map(([a]) => clock(a)).join(', ')}${back.at.length > 4 ? ' ...' : ''}), and is in ${back.clips} of ${footage.clips} clips.` });
  return out.slice(0, MOST_LINES);
}
