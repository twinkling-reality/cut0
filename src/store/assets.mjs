// Store submodule for projects, folders, assets, extractor runs, observations, and exports.
import { Refusal, checkProjectId, isStr } from '../refusal.mjs';
import { checkPremise } from '../records.mjs';
import { LATEST_WITH } from '../moment-search.mjs';
import { copyIndexOf } from '../copies.mjs';
import { numberFor } from '../clip-numbers.mjs';
import { fileLinks, keptTurn } from '../newest.mjs';
import { rowsByRun } from '../clips-out.mjs';

export const json = (s) => (s === null || s === undefined ? null : JSON.parse(s));
export const plain = (v) => JSON.parse(JSON.stringify(v ?? {}));
export const range = (r) => (r.asset ? { asset: r.asset, in: r.t_in, out: r.t_out, in_s: r.in_s, out_s: r.out_s } : null);

export function assetOut(row) {
  if (!row) return null;
  return { id: row.id, type: row.type, time: row.time, ...JSON.parse(row.data), media: JSON.parse(row.media), full_hash: row.full_hash };
}

export function observationOut(row, { full = true } = {}) {
  if (!row) return null;
  const out = {
    id: row.id, time: row.time, project: row.project, run: row.run, extractor: row.extractor, about: range(row),
    name: row.name, class: row.class, derived_from: json(row.derived_from),
  };
  if (full) out.value = json(row.value);
  return out;
}

export function createAssetsStore({ db, q, tx, append, appendEvents, needProject, settingsOf, ownSettingsOf, carriesOut, newestRun, getHead, store }) {
  // What a film holds by kind, kept until the next event: the one count of its clips, each clip once.
  // Final Cut's own entry for a clip whose file is here is that clip and no second one, and so are the
  // other files of a clip (copies.mjs). `no_file`: the entries among them whose file cut0 does not have,
  // so that no view can show them.
  const holdsMemo = { at: null, of: new Map() };
  const assetsMemo = { at: null, turn: -1, of: new Map(), firstPaths: new Map() };
  function clearAssetsMemoIfStale() {
    const head = getHead();
    const turn = keptTurn();
    if (assetsMemo.at !== head || assetsMemo.turn !== turn) {
      assetsMemo.at = head;
      assetsMemo.turn = turn;
      assetsMemo.of.clear();
      assetsMemo.firstPaths.clear();
    }
  }
  function holdsOf(project) {
    const head = getHead();
    if (holdsMemo.at !== head) { holdsMemo.at = head; holdsMemo.of.clear(); }
    if (!holdsMemo.of.has(project)) {
      const rows = q.projectAssetKinds.all(project);
      const files = new Set(rows.filter((r) => r.file).map((r) => r.id));
      const { newest } = fileLinks(store, project);
      const { siblingsOf } = copyIndexOf(store, project);
      const counted = new Set();
      const assets = {};
      const no_file = {};
      for (const r of rows) {
        if (counted.has(r.id)) continue;
        for (const id of siblingsOf.get(r.id) ?? []) if (id !== r.id) counted.add(id);
        if (!r.file && r.type !== 'sequence') {
          if (files.has(newest.get(r.id))) continue;
          no_file[r.type] = (no_file[r.type] ?? 0) + 1;
        }
        assets[r.type] = (assets[r.type] ?? 0) + 1;
      }
      holdsMemo.of.set(project, Object.keys(no_file).length ? { assets, no_file } : { assets });
    }
    return holdsMemo.of.get(project);
  }

  return {
    // ---------- projects and folders ----------

    createProject(env, { id, title, owner_event } = {}) {
      checkProjectId(id, 'id');
      if (title !== undefined && !isStr(title)) throw new Refusal({ field: 'title', fix: 'title is a short name for the project.' });
      return tx(() => {
        if (q.project.get(id)) return { project: store.getProject(id), created: false };
        append({ ...env, project: id, ref: id }, 'project', { title: title ?? id, ...carriesOut(env, owner_event) });
        return { project: store.getProject(id), created: true };
      });
    },
    getProject(id) {
      const row = q.project.get(id);
      if (!row) return null;
      const times = [row.last_worked, store.activity?.lastProjectTime?.(id) ?? null, q.lastJob.get(id)?.time ?? null].filter(Boolean);
      const last_worked = times.length ? times.reduce((a, b) => (a > b ? a : b)) : null;
      // What it holds is counted when it is asked for: most who ask want its title.
      return {
        id: row.id, title: row.title, actor: row.actor, time: row.time, last_worked,
        get assets() { return { ...holdsOf(id).assets }; },
        get no_file() { const { no_file } = holdsOf(id); return no_file && { ...no_file }; },
        settings: settingsOf(id),
        own_settings: ownSettingsOf(id),
      };
    },
    // undone: also the films the owner took back as cut0 had made them by itself (setup/offers.mjs).
    listProjects({ undone = false } = {}) {
      const gone = new Set(undone ? [] : db.prepare(`SELECT project FROM events INDEXED BY events_owner WHERE actor_type = 'owner' AND kind = 'connector'
        AND json_extract(payload, '$.source') = 'setup' AND json_extract(payload, '$.undo') = 'film'`).all().map((r) => r.project));
      return db.prepare('SELECT id FROM projects ORDER BY event').all().filter((r) => !gone.has(r.id)).map((r) => store.getProject(r.id));
    },
    getProjectPremise(id) {
      const row = q.project.get(id);
      if (!row || !row.premise) return null;
      return {
        text: row.premise,
        by: row.premise_by ?? null,
        by_type: row.premise_by_type ?? null,
        at: row.premise_at ?? null,
        class: row.premise_class ?? 'D',
        event: row.premise_event ?? null,
      };
    },
    setProjectPremise(env, project, input) {
      needProject(project);
      const raw = typeof input === 'string' ? { premise: input } : (input ?? {});
      const textVal = raw.premise !== undefined ? raw.premise : raw.text;
      const clean = checkPremise(textVal, 'premise', { allowNull: env.type === 'owner' });
      const cls = raw.class ?? 'D';
      if (cls !== 'D' && cls !== 'P') throw new Refusal({ field: 'class', fix: 'class is "D" or "P".' });
      return tx(() => append({ ...env, project, ref: project, class: cls }, 'project_premise', { premise: clean }));
    },
    setStoryPlan(env, project, clean) {
      needProject(project);
      const cls = clean.class ?? 'D';
      if (cls !== 'D' && cls !== 'P') throw new Refusal({ field: 'class', fix: 'class is "D" or "P".' });
      return tx(() => append({ ...env, project, ref: project, class: cls }, 'story_plan', {
        premise: clean.premise,
        parts: clean.parts ?? [],
        songs: clean.songs ?? [],
      }));
    },

    // A story the film could be told by, and what is done with it (stories.mjs). ref: the story, or null for a new one.
    storyWay(env, project, ref, payload) {
      needProject(project);
      return tx(() => append({ ...env, project, ref: ref ?? ((id) => `sw${id}`), class: 'D' }, 'story_way', payload));
    },

    addFolder(env, project, { path: folderPath, reference = false, owner_event }) {
      needProject(project);
      return tx(() => {
        const seen = db.prepare('SELECT 1 FROM folders WHERE project = ? AND path = ?').get(project, folderPath);
        if (!seen) append({ ...env, project, class: 'N' }, 'folder', { path: folderPath, reference: !!reference, ...carriesOut(env, owner_event) });
        return { added: !seen };
      });
    },
    // The folders of a film. ever: with those taken out of it, whose files a clip that stays is read from.
    folders(project, { ever = false } = {}) {
      return db.prepare(`SELECT path, reference FROM ${ever ? 'main.' : ''}folders WHERE project = ? ORDER BY event`).all(project).map((f) => ({ path: f.path, reference: !!f.reference }));
    },
    allFolders({ ever = true } = {}) { return db.prepare(`SELECT DISTINCT path FROM ${ever ? 'main.' : ''}folders`).all().map((r) => r.path); },

    // ---------- assets ----------

    // own: the number the file carries itself, where those of its folder count (clip-numbers.mjs).
    recordAsset(env, project, { id, path: assetPath, reference = false, type, probe, own = null }) {
      needProject(project);
      return tx(() => {
        const created = !q.asset.get(id);
        if (created) append({ ...env, project, ref: id, class: 'D' }, 'asset', { type, probe });
        const at = q.assetPath.get(project, assetPath);
        const moved = !at || at.asset !== id || !!at.reference !== !!reference;
        if (moved) append({ ...env, project, ref: id, class: 'N', about: { asset: id } }, 'asset-path', { path: assetPath, reference: !!reference, ...numberFor(store, project, { asset: id, file: assetPath, own }) });
        return { asset: assetOut(q.asset.get(id)), created, added: moved };
      });
    },
    assetMedia(env, id, update) {
      if (!q.asset.get(id)) throw new Refusal({ field: 'asset', fix: `no asset ${id}.` }, 404);
      return tx(() => append({ ...env, ref: id, class: 'N', about: { asset: id } }, 'asset-media', update));
    },
    assetHash(env, id, sha) { return tx(() => append({ ...env, ref: id, class: 'D', about: { asset: id } }, 'asset-hash', { sha256: sha })); },
    getAsset(id) { return assetOut(q.asset.get(id)); },
    inProject(project, id) { return !!q.inProject.get(project, id); },
    assetPaths(id, project, { ever = false } = {}) {
      // ever: where its files were found in any film, also one it is out of.
      return (ever ? q.everAt.all(id) : project ? q.assetPathsIn.all(id, project) : q.assetPaths.all(id)).map((r) => ({ project: r.project, path: r.path, reference: !!r.reference }));
    },
    assetFirstPaths(project) {
      clearAssetsMemoIfStale();
      let map = assetsMemo.firstPaths.get(project);
      if (!map) {
        map = new Map();
        for (const r of db.prepare('SELECT asset, path FROM asset_paths WHERE project = ? ORDER BY event').all(project)) {
          if (!map.has(r.asset)) map.set(r.asset, r.path);
        }
        if (assetsMemo.firstPaths.size >= 16) assetsMemo.firstPaths.clear();
        assetsMemo.firstPaths.set(project, map);
      }
      return new Map(map);
    },
    assetTags(project, asset = null) {
      if (asset !== null) {
        return db.prepare('SELECT tag FROM asset_tags WHERE project = ? AND asset = ? ORDER BY tag').all(project, asset).map((r) => r.tag);
      }
      const map = new Map();
      for (const r of db.prepare('SELECT asset, tag FROM asset_tags WHERE project = ? ORDER BY asset, tag').all(project)) {
        if (!map.has(r.asset)) map.set(r.asset, []);
        map.get(r.asset).push(r.tag);
      }
      return map;
    },
    listAssets(project, { type, reference } = {}) {
      if (reference === undefined) {
        clearAssetsMemoIfStale();
        let cached = assetsMemo.of.get(project);
        if (!cached) {
          cached = db.prepare(`SELECT a.*, min(p.event) AS first FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ?
            GROUP BY a.id ORDER BY first`).all(project).map(assetOut);
          if (assetsMemo.of.size >= 16) assetsMemo.of.clear();
          assetsMemo.of.set(project, cached);
        }
        return type ? cached.filter((a) => a.type === type) : [...cached];
      }
      const where = ['p.project = ?', 'p.reference = ?'];
      const args = [project, reference ? 1 : 0];
      if (type) { where.push('a.type = ?'); args.push(type); }
      return db.prepare(`SELECT a.*, min(p.event) AS first FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE ${where.join(' AND ')}
        GROUP BY a.id ORDER BY first`).all(...args).map(assetOut);
    },
    // Every path cut0 knows, also of what was taken out: they are withheld from agents (door-filter.mjs).
    allPaths() {
      return [...db.prepare('SELECT path FROM main.asset_paths').all().map((r) => r.path), ...store.allFolders()];
    },

    // ---------- extractor runs and observations ----------

    startRun(env, project, { asset = null, params = {} } = {}) {
      return tx(() => append({ ...env, project, ref: (id) => `r${id}`, about: asset ? { asset } : undefined, class: 'D' }, 'run', { params })).ref;
    },
    observe(runId, items) {
      const run = q.runAtAll.get(runId);
      if (!run) throw new Error(`no run ${runId}`);
      const env = { actor: run.extractor, type: 'extractor', tool: run.tool, version: run.version, project: run.project, run: runId };
      return appendEvents(items.map((o) => ({
        env: {
          ...env, ref: (id) => `o${id}`, about: o.about ?? (run.asset ? { asset: run.asset } : undefined),
          class: o.class ?? 'D', derived: o.derived ?? [],
        },
        kind: 'observation',
        payload: { name: o.name, value: o.value, ...(o.text ? { text: o.text } : {}) },
      }))).map((ev) => ev.ref);
    },
    getObservation(id) { return observationOut(q.observation.get(id)); },
    getRun(id) {
      const r = q.run.get(id);
      return r ? { id: r.id, time: r.time, project: r.project, extractor: r.extractor, tool: r.tool, version: r.version, params: json(r.params), asset: r.asset } : null;
    },
    listObservations({ project, asset, name, prefix, run, overlap, latest = true, full = false, limit = 5000 } = {}) {
      // The newest run of each name on each clip is looked up once, not once for each record: a clip's
      // records grow with every read of a library, and that search would grow with their square.
      const newestOf = (p, a, n) => {
        const at = newestRun(p, a, n);
        return at && (!LATEST_WITH[n] || newestRun(p, a, LATEST_WITH[n]) === at) ? at : null;
      };
      if (latest && project && asset && name) {
        const at = newestOf(project, asset, name);
        if (!at || (run && run !== at)) return [];
        run = at;
        latest = false;
      }
      const where = [];
      const args = [];
      if (project) { where.push('o.project = ?'); args.push(project); }
      if (asset) { where.push('o.asset = ?'); args.push(asset); }
      if (name) { where.push('o.name = ?'); args.push(name); }
      if (prefix) { where.push('o.name LIKE ?'); args.push(`${prefix}%`); }
      if (run) { where.push('o.run = ?'); args.push(run); }
      if (overlap) { where.push('o.in_s < ? AND o.out_s > ?'); args.push(overlap[1], overlap[0]); }
      const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const byRuns = rowsByRun(db, 'o');
      let rows;
      if (latest) {
        const newest = db.prepare(`SELECT DISTINCT o.project, o.asset, o.name FROM observations o ${filter}`).all(...args)
          .map((k) => [k.project, k.asset, k.name, newestOf(k.project, k.asset, k.name)]).filter((k) => k[3]);
        rows = newest.length ? db.prepare(`SELECT o.* FROM json_each(?) n CROSS JOIN ${byRuns.from}
          ON o.run = n.value ->> 3 AND o.asset IS n.value ->> 1 AND o.project = n.value ->> 0 AND o.name = n.value ->> 2
          WHERE ${[...where, byRuns.stays].join(' AND ')} ORDER BY o.asset, o.in_s, o.event LIMIT ?`).all(JSON.stringify(newest), ...args, limit) : [];
      } else {
        rows = db.prepare(`SELECT o.* FROM ${run ? `${byRuns.from} WHERE ${[...where, byRuns.stays].join(' AND ')}` : `observations o ${filter}`} ORDER BY o.asset, o.in_s, o.event LIMIT ?`).all(...args, limit);
      }
      return rows.map((r) => observationOut(r, { full }));
    },

    // ---------- exports ----------

    recordExport(env, project, { name, file: exportFile, sha256: sha, info }) {
      needProject(project);
      return tx(() => append({ ...env, project, ref: (id) => `x${id}` }, 'export', { name, file: exportFile, sha256: sha, info }));
    },
    recordExportDownload(env, id) {
      return tx(() => {
        const r = db.prepare('SELECT id, project, downloaded FROM exports WHERE id = ?').get(id);
        if (!r) throw new Refusal({ field: 'export', fix: `no export ${JSON.stringify(id)}.` }, 404);
        if (r.downloaded) return { id: r.id, downloaded: r.downloaded, recorded: false };
        const ev = append({ ...env, project: r.project, ref: r.id, class: 'D' }, 'export_download', { export: r.id });
        return { id: r.id, downloaded: ev.time, recorded: true };
      });
    },
    listExports(project) {
      return db.prepare('SELECT * FROM exports WHERE project = ? ORDER BY event').all(project)
        .map((r) => ({ id: r.id, time: r.time, author: r.author, name: r.name, file: r.file, sha256: r.sha256, ...JSON.parse(r.data), downloaded: r.downloaded ?? null }));
    },
    getExport(id) {
      const r = db.prepare('SELECT * FROM exports WHERE id = ?').get(id);
      return r ? { id: r.id, time: r.time, project: r.project, author: r.author, name: r.name, file: r.file, sha256: r.sha256, ...JSON.parse(r.data), downloaded: r.downloaded ?? null } : null;
    },
  };
}
