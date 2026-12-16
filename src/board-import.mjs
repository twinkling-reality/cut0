// Import from an earlier review board on this Mac: its decisions with their options, the answers
// and comments on its posts as precedents in the voice they were given, and the media of its posts
// as assets by reference. The board is only read, with GET; nothing is sent to it but those
// requests. Media bytes stream past to make cut0's content id and are not kept: each asset points at
// the board's address for it (class N), so the same file ingested later is the same asset. Held
// media is not fetched. Every decision and precedent from the board is class P: post bodies and
// answers can name people.
import { DAEMON, VERSION, extractorActor } from './store.mjs';
import { Refusal } from './refusal.mjs';
import { contentIdOfStream } from './media.mjs';

export const MAX_POSTS = 64 * 1024 * 1024;
const MAX_BUFFERED = 256 * 1024 * 1024;
const OPTION_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;
const MEDIA_TYPES = new Set(['video', 'image', 'audio']);

// The board's origin: http on this Mac only, with no path.
export function boardOrigin(from) {
  let u;
  try { u = new URL(from); } catch { u = null; }
  const local = u && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (!u || u.protocol !== 'http:' || !local || u.username || u.password || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) {
    throw new Refusal({ field: 'from', fix: 'from is the board\'s address on this Mac, e.g. "http://127.0.0.1:4747", with no path.' });
  }
  return u.origin;
}

// GET only, to the board's own origin, never following a redirect.
async function get(origin, route, { timeout = 60000, signal = null } = {}) {
  const url = new URL(route, origin);
  if (url.origin !== origin) throw new Error(`${route} is not on the board`);
  const timeoutSignal = AbortSignal.timeout(timeout);
  const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const res = await fetch(url, { method: 'GET', redirect: 'error', signal: combined, headers: { accept: '*/*' } });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`GET ${url.pathname} answered ${res.status}`);
  }
  return res;
}

export async function fetchPosts(origin, { maxBytes = MAX_POSTS } = {}) {
  const ctrl = new AbortController();
  const res = await get(origin, '/api/posts', { signal: ctrl.signal });
  const cl = res.headers.get('content-length');
  if (cl !== null && /^\d{1,15}$/.test(cl) && Number(cl) > maxBytes) {
    ctrl.abort();
    await res.body?.cancel().catch(() => {});
    throw new Error('the board\'s posts are too large to read');
  }
  const chunks = [];
  let total = 0;
  if (res.body) {
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          ctrl.abort();
          await reader.cancel().catch(() => {});
          throw new Error('the board\'s posts are too large to read');
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      }
    } finally {
      reader.releaseLock();
    }
  }
  const text = Buffer.concat(chunks, total).toString('utf8');
  const body = JSON.parse(text);
  const items = Array.isArray(body) ? body : body?.items;
  if (!Array.isArray(items)) throw new Error('the board did not answer with a list of posts');
  return items.filter((p) => p && typeof p === 'object' && typeof p.id === 'string');
}

// cut0's content id for one media item of the board, from its bytes as they stream past.
async function mediaId(origin, url) {
  const ctrl = new AbortController();
  const res = await get(origin, url, { timeout: 600000, signal: ctrl.signal });
  const length = res.headers.get('content-length');
  if (length !== null && /^\d{1,15}$/.test(length) && res.headers.get('content-encoding') === null) return contentIdOfStream(Number(length), res.body);
  const chunks = [];
  let n = 0;
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > MAX_BUFFERED) {
        ctrl.abort();
        await reader.cancel().catch(() => {});
        throw new Error('too large to read without its size');
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    reader.releaseLock();
  }
  return contentIdOfStream(n, chunks);
}

const short = (s, n) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, n) : undefined);
const isoOr = (s) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) ? s : undefined);
// The first post of a chain names the choice: its id, then its key as a readable word.
const choiceOf = (root) => {
  const word = String(root.key ?? '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z0-9]+/, '').replace(/[-_]+$/, '').slice(0, 100);
  return `board.${root.id.toLowerCase()}${word ? `.${word}` : ''}`;
};
// "notes/story.md:12, 1 Jan 10:00" says the file; the line number and the time are left out, since lines move.
const sourceOf = (s, quote) => {
  const file = typeof s === 'string' ? s.split(/:\d/)[0].split(',')[0].trim() : '';
  return file && !file.startsWith('/') && !file.startsWith('~') && quote && quote.length <= 2000 ? [{ file: file.slice(0, 300), quote }] : undefined;
};

// Write the board's posts into a project. Run again, it writes only what is new.
export async function importBoard({ store, project, from, lane = 'lead', log = () => {}, posts: given } = {}) {
  const origin = boardOrigin(from);
  let posts = given;
  if (!posts) {
    try { posts = await fetchPosts(origin); } catch (e) {
      throw new Refusal({ field: 'from', fix: `the board at ${origin} did not give its posts (${e.cause?.message ?? e.message}): check the address and that the board is running.` }, 502);
    }
  }
  store.createProject(DAEMON, { id: project, title: 'Imported from the earlier board' });
  const env = { actor: lane, type: 'agent', tool: 'board-import' };
  // The content id is cut0's own measurement of the bytes.
  const reader = extractorActor('board-import', 'cut0', VERSION);
  const voice = { actor: 'relayed', type: 'agent', relayed_by: lane };
  const seen = (table, src) => store.db.prepare(`SELECT id FROM ${table} WHERE project = ? AND src = ?`).get(project, src)?.id;
  const out = { posts: posts.length, assets: { added: 0, known: 0, held: 0, failed: 0 }, decisions: { added: 0, known: 0, skipped: 0 }, precedents: { added: 0, known: 0, skipped: 0 }, other: {} };
  const problems = [];
  const assetOf = new Map();
  const byId = new Map(posts.map((p) => [p.id, p]));
  const ordered = [...posts].sort((a, b) => String(a.time ?? '').localeCompare(String(b.time ?? '')) || Number(a.id.slice(1)) - Number(b.id.slice(1)));

  // Media first, as assets by reference.
  for (const p of ordered) {
    for (const m of Array.isArray(p.media) ? p.media : []) {
      if (!m || !Number.isInteger(m.n) || typeof m.url !== 'string') continue;
      if (m.hold || m.status === 'held') { out.assets.held++; continue; }
      const type = MEDIA_TYPES.has(m.type) ? m.type : null;
      if (!type) { out.assets.failed++; continue; }
      try {
        const where = new URL(m.url, origin).href;
        const { id, size } = await mediaId(origin, m.url);
        const probe = {
          type, bytes: size, source: 'board',
          ...(Number.isFinite(m.width) ? { width: m.width } : {}), ...(Number.isFinite(m.height) ? { height: m.height } : {}),
          ...(Number.isFinite(m.duration) ? { duration: m.duration } : {}), ...(Number.isFinite(m.fps) ? { fps_board: m.fps } : {}),
        };
        const r = store.recordAsset(reader, project, { id, path: where, reference: true, type, probe });
        out.assets[r.created ? 'added' : 'known']++;
        assetOf.set(`${p.id}/${m.n}`, id);
      } catch (e) {
        out.assets.failed++;
        problems.push(`${p.id} media ${m.n}: ${e.message}`);
      }
    }
  }

  // The first post of a chain of versions gives the choice key, so later versions supersede it.
  const rootOf = (p) => {
    let at = p;
    for (let i = 0; i < 50 && at?.supersedes && byId.has(at.supersedes); i++) at = byId.get(at.supersedes);
    return at ?? p;
  };
  const decisionFor = new Map();
  const precedent = (p, item, tag, extra) => {
    const src = `board:${p.id}/${tag}`;
    if (seen('precedents', src)) { out.precedents.known++; return; }
    const text = short(item.text, 8000) ?? short(item.words, 8000);
    if (!text) { out.precedents.skipped++; return; }
    const by = [item.author && `by ${short(String(item.author), 60)}`, item.by && `relayed by ${short(String(item.by), 60)}`].filter(Boolean).join(', ');
    const when = short(item.chat_time, 200);
    try {
      store.addPrecedent(voice, project, {
        kind: 'note', scope: 'item', text, words_kind: 'verbatim', class: 'P',
        ...(p.where?.section ? { scene: short(p.where.section, 200) } : {}),
        origin: short(`the earlier board, ${p.kind} ${p.id}${by ? `, ${by}` : ''}`, 300),
        ...(isoOr(item.said_at) ? { said_at: item.said_at } : {}),
        ...(sourceOf(item.source, text) ? { source: sourceOf(item.source, text) } : {}),
        ...(when ? { context: `said ${when}` } : {}),
        from: { system: 'board', id: `${p.id}/${tag}` },
        ...extra(text),
      });
      out.precedents.added++;
    } catch (e) {
      out.precedents.skipped++;
      problems.push(`${p.id} ${tag}: ${e.problems?.map((x) => `${x.field}: ${x.fix}`).join('; ') ?? e.message}`);
    }
  };

  for (const p of ordered) {
    if (p.kind === 'decision') {
      const src = `board:${p.id}`;
      let id = seen('decisions', src);
      if (id) out.decisions.known++;
      else {
        const detail = p.detail ?? {};
        let options = Array.isArray(detail.options) ? detail.options : [];
        if (!options.length && detail.answer === 'yes-no') options = [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }];
        const ids = new Set();
        const opts = options.map((o, i) => {
          let oid = typeof o?.id === 'string' && OPTION_ID.test(o.id) && !ids.has(o.id) ? o.id : `o${i + 1}`;
          if (ids.has(oid)) oid = `o${i + 1}-${ids.size}`;
          ids.add(oid);
          const media = (Array.isArray(o?.media) ? o.media : []).map((n) => assetOf.get(`${p.id}/${n}`)).filter(Boolean).map((a) => `cut0://asset/${a}`);
          const held = (Array.isArray(o?.media) ? o.media : []).length > media.length;
          const note = [short(o?.evidence, 1500), oid !== o?.id && o?.id ? `board option id ${short(String(o.id), 100)}` : null, held ? 'some of its media is held or was not read' : null].filter(Boolean).join('; ');
          return {
            id: oid, label: short(o?.label, 300) ?? short(String(o?.id ?? ''), 300) ?? `option ${i + 1}`,
            ...(detail.recommend !== undefined && o?.id === detail.recommend ? { recommended: true } : {}),
            ...(media.length ? { media } : {}), ...(note ? { note: note.slice(0, 2000) } : {}),
          };
        });
        const prev = p.supersedes ? decisionFor.get(p.supersedes) : null;
        try {
          if (opts.length < 2) throw new Error('fewer than two options');
          const r = store.addDecision(env, project, {
            choice: choiceOf(rootOf(p)), question: short(detail.question, 1000) ?? short(p.title, 1000) ?? 'A question from the earlier board',
            ...(p.where?.section ? { scene: short(p.where.section, 200) } : {}),
            options: opts, class: 'P', source: { system: 'board', id: p.id, ...(prev ? { after: prev } : {}) },
            ...(short(p.body, 4000) ? { context: short(p.body, 4000) } : {}),
          });
          id = r.id;
          out.decisions.added++;
        } catch (e) {
          out.decisions.skipped++;
          problems.push(`${p.id}: ${e.problems?.map((x) => `${x.field}: ${x.fix}`).join('; ') ?? e.message}`);
        }
      }
      if (id) decisionFor.set(p.id, id);
    } else {
      out.other[p.kind ?? 'post'] = (out.other[p.kind ?? 'post'] ?? 0) + 1;
    }
    const d = decisionFor.get(p.id);
    const live = d && !store.db.prepare('SELECT superseded_by FROM decisions WHERE id = ?').get(d)?.superseded_by;
    for (const a of Array.isArray(p.answers) ? p.answers : []) {
      precedent(p, a, `a${a.id}`, () => (live ? { decision: d } : { question: short(p.detail?.question ?? p.title, 1000) }));
    }
    for (const c of Array.isArray(p.comments) ? p.comments : []) {
      const asset = Number.isInteger(c.media) ? assetOf.get(`${p.id}/${c.media}`) : null;
      const label = Number.isInteger(c.media) ? p.media?.find((m) => m.n === c.media)?.label : null;
      const at = Number.isFinite(c.t) ? ` at ${c.t}${Number.isFinite(c.t_end) ? ` to ${c.t_end}` : ''} s` : '';
      precedent(p, c, `c${c.id}`, () => ({
        question: short(p.title, 1000),
        context: short(`on ${label ? `"${label}"` : 'the post'}${at}${asset ? `, ${Number.isFinite(c.t) && Number.isFinite(c.t_end) && c.t_end > c.t ? `cut0://range/${asset}/${c.t}-${c.t_end}` : `cut0://asset/${asset}`}` : ''}`, 4000),
      }));
    }
  }
  const line = `Imported from the earlier board into ${project}: ${out.decisions.added} decisions (${out.decisions.known} already here), ${out.precedents.added} answers and comments as precedents (${out.precedents.known} already here), ${out.assets.added} media as assets by reference (${out.assets.held} held and not read)${problems.length ? `; ${problems.length} not imported` : ''}.`;
  log(line);
  return { project, ...out, problems: problems.slice(0, 50), line };
}

