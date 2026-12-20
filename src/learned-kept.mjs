// What a chat keeps for the person after it explained a word to him: the word, one plain line and a moment that
// shows it, on the chat's own film. It asks nobody; it stands in Learned (learned.js) and goes with one press.
// The list of terms that every film shares is another thing and stays as guarded as it is: a word kept here that
// is on it is only joined to it.
//
// A chat writes it as a post of its own:
//   board_post { ..., detail: { learned: { name, line, clip | version, from_s, to_s, at_s? } } }
// or with the moment as its first media, a file from a folder the owner added as footage (a post takes no other).
//
//   POST /api/owner/begin  {"op": "learned_drop", "project", "entry": "p12", "drop": true|false}
import { Refusal, checkProjectId, requestMeta, singleLine, unknownFields } from './refusal.mjs';
import { conceptLookup, staticConceptsMap } from './technique-names.mjs';
import { seeWith } from './see-with.mjs';

// The source of the owner's event, of the kind "connector": a cut0 from before it reads past it.
export const KEPT = 'learned-kept';
const NAME_MOST = 60;
const LINE_MOST = 200;
// A moment longer than this is no example of one thing.
const MOMENT_MOST_S = 10;
const num = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;

export const KEPT_VIEWS = `
CREATE TABLE IF NOT EXISTS learned_dropped (
  project TEXT NOT NULL,
  entry TEXT NOT NULL,
  event INTEGER NOT NULL,
  PRIMARY KEY (project, entry)
);
`;
export const KEPT_TABLES = ['learned_dropped'];

export function applyLearnedKept(db, ev, p) {
  if (p.source !== KEPT) return;
  if (p.drop) db.prepare('INSERT OR REPLACE INTO learned_dropped (project, entry, event) VALUES (?, ?, ?)').run(ev.project, p.entry, ev.id);
  else db.prepare('DELETE FROM learned_dropped WHERE project = ? AND entry = ?').run(ev.project, p.entry);
}

// detail.learned of a post (posts.mjs): what is wrong with it is added to problems.
export function checkKept(detail, media, problems) {
  const x = detail?.learned;
  if (x === undefined || x === null) return;
  const f = 'detail.learned';
  if (typeof x !== 'object' || Array.isArray(x)) { problems.push({ field: f, fix: 'learned is an object: {"name", "line", "clip" or "version", "from_s", "to_s"}.' }); return; }
  problems.push(...unknownFields(x, ['name', 'line', 'clip', 'version', 'from_s', 'to_s', 'at_s'], { prefix: f, what: 'learned' }));
  const text = (k, most, what) => { if (typeof x[k] !== 'string' || !x[k].trim() || x[k].length > most || /[\r\n]/.test(x[k])) problems.push({ field: `${f}.${k}`, fix: `${k} is ${what}, on one line, ${most} characters at most.` }); };
  text('name', NAME_MOST, 'the word itself');
  text('line', LINE_MOST, 'what it is, in plain words');
  if (x.clip === undefined && x.version === undefined) {
    if (!media.length) problems.push({ field: f, fix: 'a word is kept with something that shows it: "clip" (an asset id) or "version" (b12) with "from_s" and "to_s", or a file as the first media.' });
    return;
  }
  if (x.clip !== undefined && x.version !== undefined) problems.push({ field: `${f}.clip`, fix: 'the moment is on a clip or in a version, not both.' });
  if (x.version !== undefined && !/^b\d+$/.test(String(x.version))) problems.push({ field: `${f}.version`, fix: 'version is the id of a version, like b12.' });
  if (!num(x.from_s) || !num(x.to_s) || x.to_s <= x.from_s || x.to_s - x.from_s > MOMENT_MOST_S) problems.push({ field: `${f}.to_s`, fix: `from_s and to_s are seconds, to_s after from_s by ${MOMENT_MOST_S} at most.` });
  if (x.at_s !== undefined && !(num(x.at_s) && x.at_s >= x.from_s && x.at_s <= x.to_s)) problems.push({ field: `${f}.at_s`, fix: 'at_s is the second in it where the thing itself is.' });
}

// ---------- read ----------

const plain = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// The term of the shared list a word is, by its name or another name it has; null for a word that is on no list.
function termOf(store, name) {
  const want = plain(name);
  // One of them or several: "L-cuts" is the L-cut of the list.
  const is = (x) => plain(x) === want || `${plain(x)}s` === want;
  const known = conceptLookup(store);
  for (const [id, c] of staticConceptsMap()) if ([c.prefLabel, id.replace(/-/g, ' '), ...(c.altLabel ?? [])].some(is)) return known(id);
  const row = store.db.prepare('SELECT id, label, data FROM concepts').all().find((r) => is(r.label));
  return row ? known(row.id) : null;
}

// What chats kept for him on a film, the newest first, as entries of /api/board/learned: the moment is `right`, there
// is no wrong beside it, no note and no rule. The same word kept again is one entry, with each time he asked.
export function keptOf(store, project) {
  const { db } = store;
  const label = db.prepare('SELECT label FROM branches WHERE id = ? AND project = ?');
  const media = db.prepare('SELECT data FROM media WHERE post = ? ORDER BY n LIMIT 1');
  const title = db.prepare('SELECT title FROM projects WHERE id = ?').get(project)?.title ?? project;
  const rows = db.prepare(`SELECT p.id, p.time, p.lane, p.data FROM posts p WHERE p.project = ? AND json_extract(p.data, '$.detail.learned.name') IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM learned_dropped d WHERE d.project = p.project AND d.entry = p.id) ORDER BY p.event DESC LIMIT 500`).all(project);
  const by = new Map();
  for (const r of rows) {
    const x = JSON.parse(r.data).detail.learned;
    const had = by.get(plain(x.name));
    if (had) { had.you.unshift({ did: 'asked', at: r.time, where: null }); continue; }
    const tool = seeWith(x.name);
    const term = tool ? null : termOf(store, x.name);
    const m = media.get(r.id);
    const file = m ? JSON.parse(m.data) : null;
    const version = x.version ? { id: x.version, label: label.get(x.version, project)?.label ?? null } : null;
    const clip = version ? null : x.clip ?? file?.asset ?? null;
    if ((x.version && !version.label) || (!version && !clip)) continue;
    const whole = file?.duration ?? null;
    const [from, to] = [x.from_s ?? 0, x.to_s ?? (whole === null ? 0 : Math.min(MOMENT_MOST_S, whole))];
    by.set(plain(x.name), {
      id: r.id, name: tool?.name ?? term?.label ?? singleLine(x.name), line: tool?.line ?? singleLine(x.line), see: tool ? 'sound' : null, technique: term?.id ?? null, kept: true,
      from_film: { id: project, title }, note: null, wrong: null, right: { version, clip, from_s: from, to_s: to, at_s: x.at_s ?? (from + to) / 2 },
      you: [{ did: 'asked', at: r.time, where: null }], agents: null,
    });
  }
  return [...by.values()];
}

export function watchKept({ store }) {
  store.ownerOp('learned_drop', (input, request) => {
    const bad = unknownFields(input ?? {}, ['op', 'project', 'entry', 'drop'], { what: 'learned_drop' });
    if (bad.length) throw new Refusal(bad);
    const { project, entry, drop = true } = input ?? {};
    checkProjectId(project, 'project');
    store.needProject(project);
    if (typeof drop !== 'boolean') throw new Refusal({ field: 'drop', fix: 'drop is true, or false to take it back.' });
    const post = typeof entry === 'string' && /^p\d+$/.test(entry) ? store.getPost(entry) : null;
    if (!post || post.project !== project || !post.detail?.learned) throw new Refusal({ field: 'entry', fix: 'entry is the id of a word a chat kept on this film, like p12.' }, 404);
    return { kind: 'connector', project, ref: null, about: null, class: 'N', payload: { source: KEPT, entry, drop, request: requestMeta(request) } };
  });
}
