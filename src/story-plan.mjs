// Story & Songs First plan: owner-confirmed premise, planned parts, and chosen songs
// linked to analyzed cut0 song maps (BPM, real starts, phrase ends, vocal entries, zero lyrics).
//
// Append-only event kind: 'story_plan' (owner confirms; agent may propose when not yet confirmed).
// Board route: GET /api/board/story-plan?project=<id>
// Agent read:  cut0://story-plan/<project>
import { filmSong } from './film-songs.mjs';
import path from 'node:path';
import { Refusal, checkProjectId, unknownFields } from './refusal.mjs';
import { requestMeta } from './store.mjs';
import { eventClass } from './private-source.mjs';
import { projectSongMaps } from './song-maps.mjs';
import { withoutEnding } from './board/clip-name.js';
export { STORY_PLAN_KINDS, STORY_PLAN_VIEWS, STORY_PLAN_TABLES, applyStoryPlan } from './story-plan-store.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const ASSET_ID = /^a[0-9a-f]{16}$/;
const LYRIC_GUARD_RE = /\b(?:lyrics?:|verse lyrics|chorus lyrics)\b/i;

function cleanText(val, field, { max = 240, required = false } = {}) {
  if (val === undefined || val === null || val === '') {
    if (required) throw new Refusal({ field, fix: `${field} is required (up to ${max} characters).` });
    return null;
  }
  if (typeof val !== 'string') throw new Refusal({ field, fix: `${field} must be a string.` });
  const s = val.replace(/\s+/g, ' ').trim();
  if (!s) {
    if (required) throw new Refusal({ field, fix: `${field} cannot be empty.` });
    return null;
  }
  if (s.length > max) throw new Refusal({ field, fix: `${field} is at most ${max} characters.` });
  if (LYRIC_GUARD_RE.test(s)) throw new Refusal({ field, fix: `${field} must not contain song lyrics: keep musical structure and story notes only.` });
  return s;
}

// `byOwner`: written on the Film page a line at a time, so that a part or a song may be there before the sentence is.
export function validateStoryPlanInput(input, { store = null, project = null, byOwner = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Refusal({ field: 'story_plan', fix: 'story_plan is an object: { premise, parts?, songs?, class? }.' });
  }
  const allowed = ['premise', 'parts', 'songs', 'class', ...(byOwner ? ['op', 'project'] : [])];
  const bad = unknownFields(input, allowed, { what: 'story_plan' });
  if (bad.length) throw new Refusal(bad);

  const premise = cleanText(input.premise, 'premise', { max: 600, required: !byOwner });
  let cls = 'D';
  if (input.class !== undefined) {
    if (input.class !== 'D' && input.class !== 'P') {
      throw new Refusal({ field: 'class', fix: 'class must be "D" or "P".' });
    }
    cls = input.class;
  }

  const rawParts = input.parts === undefined ? [] : input.parts;
  if (!Array.isArray(rawParts) || rawParts.length > 40) {
    throw new Refusal({ field: 'parts', fix: 'parts must be a list of up to 40 planned parts.' });
  }
  const parts = rawParts.map((p, i) => {
    const base = `parts[${i}]`;
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      throw new Refusal({ field: base, fix: `${base} must be an object { name, order?, role?, feel? }.` });
    }
    const pbad = unknownFields(p, ['name', 'order', 'role', 'feel'], { what: base });
    if (pbad.length) throw new Refusal(pbad);
    const name = cleanText(p.name, `${base}.name`, { max: 120, required: true });
    let order = i + 1;
    if (p.order !== undefined && p.order !== null) {
      const n = Number(p.order);
      if (!Number.isInteger(n) || n < 1 || n > 100) {
        throw new Refusal({ field: `${base}.order`, fix: `${base}.order must be an integer from 1 to 100.` });
      }
      order = n;
    }
    const role = cleanText(p.role, `${base}.role`, { max: 240 });
    const feel = cleanText(p.feel, `${base}.feel`, { max: 160 });
    return {
      order,
      name,
      ...(role ? { role } : {}),
      ...(feel ? { feel } : {}),
    };
  }).sort((a, b) => a.order - b.order);

  const rawSongs = input.songs === undefined ? [] : input.songs;
  if (!Array.isArray(rawSongs) || rawSongs.length > 24) {
    throw new Refusal({ field: 'songs', fix: 'songs must be a list of up to 24 chosen songs.' });
  }
  const songs = rawSongs.map((s, i) => {
    const base = `songs[${i}]`;
    if (!s || typeof s !== 'object' || Array.isArray(s)) {
      throw new Refusal({ field: base, fix: `${base} must be an object { asset?, title?, part?, role?, feel? }.` });
    }
    const sbad = unknownFields(s, ['asset', 'title', 'part', 'role', 'feel'], { what: base });
    if (sbad.length) throw new Refusal(sbad);
    let asset = null;
    if (s.asset !== undefined && s.asset !== null && s.asset !== '') {
      if (typeof s.asset !== 'string' || !ASSET_ID.test(s.asset.trim())) {
        throw new Refusal({ field: `${base}.asset`, fix: `${base}.asset must be a clip asset id like "a0123456789abcdef".` });
      }
      asset = s.asset.trim();
      if (store && project && !store.inProject(project, asset) && !filmSong(store, project, asset)) {
        throw new Refusal({ field: `${base}.asset`, fix: `asset ${asset} is not in project ${project}.` }, 404);
      }
    }
    const title = cleanText(s.title, `${base}.title`, { max: 160 });
    if (!asset && !title) {
      throw new Refusal({ field: base, fix: `${base} needs either an asset id or a song title.` });
    }
    const part = cleanText(s.part, `${base}.part`, { max: 120 });
    const role = cleanText(s.role, `${base}.role`, { max: 200 });
    const feel = cleanText(s.feel, `${base}.feel`, { max: 160 });
    return {
      ...(asset ? { asset } : {}),
      ...(title ? { title } : {}),
      ...(part ? { part } : {}),
      ...(role ? { role } : {}),
      ...(feel ? { feel } : {}),
    };
  });

  return { premise, parts, songs, class: cls };
}

function compactSongMap(m) {
  if (!m) return null;
  return {
    duration_s: m.duration_s ?? null,
    bpm: m.bpm ?? null,
    meter: m.meter ?? 4,
    beat_count: m.beat_count ?? 0,
    bar_count: Array.isArray(m.bars) ? m.bars.length : 0,
    section_count: Array.isArray(m.sections) ? m.sections.length : 0,
    real_starts: (m.real_starts ?? []).slice(0, 6).map((x) => ({ at_s: x.at_s, reason: x.reason })),
    phrase_ends: (m.phrase_ends ?? []).slice(0, 8).map((x) => ({ at_s: x.at_s, label: x.label })),
    vocal_entries: (m.vocal_entries ?? []).slice(0, 8).map((x) => ({ from_s: x.from_s, to_s: x.to_s })),
  };
}

function rawPlanRow(store, project) {
  return store.db.prepare('SELECT * FROM story_plans WHERE project = ?').get(project) ?? null;
}

function isRowVisible(store, project, row, reader) {
  if (!row) return false;
  if (reader?.owner) return true;
  const cls = eventClass(store.db, row.event, row.class);
  return cls !== 'P' || !!reader?.seen?.(project, 'P');
}

export function storyPlanAdvisory(store, project, { reader = OWNER_READER } = {}) {
  const row = rawPlanRow(store, project);
  const visible = isRowVisible(store, project, row, reader);
  if (visible && row.status === 'confirmed') return null;
  const proposed = visible && row.status === 'proposed';
  return {
    kind: 'story_plan_missing',
    severity: 'advisory',
    blocking: false,
    status: proposed ? 'proposed' : 'none',
    message: proposed
      ? 'A story and songs plan was proposed, but the owner has not confirmed it yet. Confirm the premise, parts, and songs before locking cuts.'
      : 'No agreed story and songs plan yet. Consider proposing premise, parts, and songs (linked to cut0://song-maps) before cutting.',
  };
}

export function readStoryPlan(store, project, { reader = OWNER_READER, includeAvailable = false } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const row = rawPlanRow(store, project);
  const visible = isRowVisible(store, project, row, reader);
  const advisory = storyPlanAdvisory(store, project, { reader });

  let songMapLookup = null;
  let availableSongs = [];
  const loadMaps = () => {
    if (songMapLookup) return songMapLookup;
    const sm = projectSongMaps(store, project, {}, reader);
    songMapLookup = new Map((sm.songs ?? []).map((s) => [s.asset, s]));
    availableSongs = (sm.songs ?? []).map((s) => ({
      asset: s.asset,
      duration_s: s.duration_s ?? null,
      bpm: s.bpm ?? null,
      meter: s.meter ?? 4,
      beat_count: s.beat_count ?? 0,
      section_count: Array.isArray(s.sections) ? s.sections.length : 0,
      real_starts: (s.real_starts ?? []).slice(0, 4).map((x) => ({ at_s: x.at_s, reason: x.reason })),
      phrase_ends: (s.phrase_ends ?? []).slice(0, 6).map((x) => ({ at_s: x.at_s, label: x.label })),
      vocal_entries: (s.vocal_entries ?? []).slice(0, 6).map((x) => ({ from_s: x.from_s, to_s: x.to_s })),
    }));
    return songMapLookup;
  };

  if (includeAvailable) loadMaps();

  if (!visible) {
    return {
      project,
      agreed: false,
      status: 'none',
      plan: null,
      advisory,
      ...(includeAvailable ? { available_songs: availableSongs } : {}),
      line: `No story and songs plan agreed for ${project} yet.`,
    };
  }

  let parts = [];
  let rawSongs = [];
  try { parts = JSON.parse(row.parts_json); } catch { parts = []; }
  try { rawSongs = JSON.parse(row.songs_json); } catch { rawSongs = []; }

  const maps = rawSongs.some((s) => s?.asset) ? loadMaps() : new Map();
  const songs = [];
  for (const s of rawSongs) {
    if (!s || typeof s !== 'object') continue;
    if (s.asset && !reader?.owner && reader?.shown && !reader.shown({ asset: s.asset, in_s: null, out_s: null })) {
      continue;
    }
    const found = s.asset ? maps.get(s.asset) ?? null : null;
    songs.push({
      ...(s.asset ? { asset: s.asset } : {}),
      ...(s.title ? { title: s.title } : {}),
      ...(s.part ? { part: s.part } : {}),
      ...(s.role ? { role: s.role } : {}),
      ...(s.feel ? { feel: s.feel } : {}),
      map: compactSongMap(found),
    });
  }

  const cls = eventClass(store.db, row.event, row.class);
  const agreed = row.status === 'confirmed';
  const plan = {
    event: row.event,
    time: row.time,
    by: row.actor_type === 'owner' ? { owner: true } : { lane: row.author },
    status: row.status,
    agreed,
    class: cls,
    premise: row.premise || null,
    parts,
    songs,
  };

  return {
    project,
    agreed,
    status: row.status,
    plan,
    advisory,
    ...(includeAvailable ? { available_songs: availableSongs } : {}),
    line: `Story and songs plan for ${project} (${row.status}): ${parts.length} planned part${parts.length === 1 ? '' : 's'}, ${songs.length} chosen song${songs.length === 1 ? '' : 's'}.`,
  };
}

// What the plan says as it was written, with nothing measured beside it: { agreed, premise, parts, songs, by, by_type, time, event }, or
// null where there is none this reader may have.
export function plannedStory(store, project, { reader = OWNER_READER } = {}) {
  const row = rawPlanRow(store, project);
  if (!isRowVisible(store, project, row, reader)) return null;
  const list = (text) => { try { return JSON.parse(text); } catch { return []; } };
  return { agreed: row.status === 'confirmed', premise: row.premise || null, parts: list(row.parts_json), songs: list(row.songs_json), by: row.author, by_type: row.actor_type, time: row.time, event: row.event };
}

// Compact plan summary for storyOf() (returns null when no visible plan exists).
export function readStoryPlanSummary(store, project, { reader = OWNER_READER } = {}) {
  const row = rawPlanRow(store, project);
  if (!isRowVisible(store, project, row, reader)) return null;
  const full = readStoryPlan(store, project, { reader, includeAvailable: false });
  return full.plan;
}

// One short line for the top of session_brief (keeps total brief cleanly inside MOST_BRIEF).
// when: when it was written, as words, and whether anything was made of it since, where the caller tells that.
export function storyPlanBriefLine(store, project, { reader = OWNER_READER, plain = (x) => String(x ?? ''), quoted = (x) => `"${x}"`, when = null, unused = false } = {}) {
  const row = rawPlanRow(store, project);
  if (!isRowVisible(store, project, row, reader)) return null;
  let parts = [];
  let songs = [];
  try { parts = JSON.parse(row.parts_json); } catch { parts = []; }
  try { songs = JSON.parse(row.songs_json); } catch { songs = []; }
  const visibleSongs = songs.filter((s) => !s?.asset || reader?.owner || !reader?.shown || reader.shown({ asset: s.asset, in_s: null, out_s: null }));
  const label = row.status === 'confirmed' ? 'agreed by owner' : 'proposed, not yet confirmed';
  const bits = [`Story & songs plan (${label})${when ? `, ${when}` : ''}${row.premise ? `: ${quoted(row.premise, 110)}` : ''}.`];
  if (parts.length) {
    const names = parts.slice(0, 6).map((p) => plain(p.name)).filter(Boolean);
    if (names.length) bits.push(`Parts (${parts.length}): ${names.join(', ')}${parts.length > 6 ? ', ...' : ''}.`);
  }
  if (visibleSongs.length) {
    const labels = visibleSongs.slice(0, 4).map((s) => plain(s.title ?? s.asset)).filter(Boolean);
    if (labels.length) bits.push(`Songs (${visibleSongs.length}): ${labels.join(', ')}${visibleSongs.length > 4 ? ', ...' : ''}.`);
  }
  if (unused) bits.push('Nothing was made of it since: ask whether it still holds before you build on it.');
  return bits.join(' ');
}

// What the owner calls a song: the name he gave it in cut0, else its file's, else the one it has in Final
// Cut Pro. Null where there is none. For his page alone: an agent is not told a file's name.
export function songNames(store, project) {
  const own = store.assetLabels(project);
  const file = store.db.prepare("SELECT path FROM asset_paths WHERE asset = ? AND path LIKE '/%' ORDER BY project = ? DESC, event LIMIT 1");
  const cut = store.db.prepare("SELECT value FROM observations WHERE project = ? AND asset = ? AND name = 'fcp.name' ORDER BY event DESC LIMIT 1");
  return (id) => {
    if (own.get(id)?.label) return own.get(id).label;
    const at = file.get(id, project)?.path ?? filmSong(store, project, id)?.files[0];
    if (at) return withoutEnding(path.basename(at)) || null;
    const { name } = JSON.parse(cut.get(project, id)?.value ?? '{}');
    return typeof name === 'string' ? withoutEnding(name.split('/').pop()) || null : null;
  };
}

export function createStoryPlan({ store }) {
  store.ownerOp('story_plan', (input, request) => {
    const project = input?.project;
    checkProjectId(project, 'project');
    store.needProject(project);
    const clean = validateStoryPlanInput(input, { store, project, byOwner: true });
    return {
      kind: 'story_plan',
      project,
      ref: project,
      about: null,
      class: clean.class,
      payload: {
        premise: clean.premise,
        parts: clean.parts,
        songs: clean.songs,
        request: requestMeta(request),
      },
    };
  });

  return {
    route(p, q) {
      if (p !== '/api/board/story-plan') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      const out = readStoryPlan(store, project, { reader: OWNER_READER, includeAvailable: true });
      const nameOf = songNames(store, project);
      for (const s of [...(out.plan?.songs ?? []), ...out.available_songs]) if (s.asset) s.name = nameOf(s.asset);
      return out;
    },
  };
}
