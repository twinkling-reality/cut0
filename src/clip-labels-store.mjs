// Owner-only clip display labels (`asset_label` events and `asset_labels` view table).
// Kept separate from clip-labels.mjs to avoid static import cycles through store.mjs.
import { Refusal, isStr, singleLine } from './refusal.mjs';

export const CLIP_LABEL_KINDS = Object.freeze({ owner: ['asset_label'] });
export const CLIP_LABEL_VIEWS = `
CREATE TABLE IF NOT EXISTS asset_labels (
  project TEXT NOT NULL,
  asset TEXT NOT NULL,
  label TEXT,
  class TEXT NOT NULL,
  by TEXT NOT NULL,
  time TEXT NOT NULL,
  event INTEGER NOT NULL,
  PRIMARY KEY (project, asset)
);
`;
export const CLIP_LABEL_TABLES = ['asset_labels'];

export const LABEL_MAX = 160;
const ASSET_ID = /^a[0-9a-f]{16}$/;

export function checkAssetLabelInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Refusal({ field: 'asset', fix: 'send { project, asset, label, class? }.' });
  }
  if (typeof input.asset !== 'string' || !ASSET_ID.test(input.asset)) {
    throw new Refusal({ field: 'asset', fix: 'asset is an asset id like "a0123456789abcdef".' });
  }
  let label = null;
  if (input.label !== null && input.label !== undefined) {
    if (!isStr(input.label) || !input.label.trim() || input.label.trim().length > LABEL_MAX) {
      throw new Refusal({ field: 'label', fix: `label is plain text of 1 to ${LABEL_MAX} characters, or null to clear.` });
    }
    label = singleLine(input.label, LABEL_MAX);
  }
  const cls = input.class === undefined || input.class === null ? 'P' : input.class;
  if (cls !== 'P' && cls !== 'D') {
    throw new Refusal({ field: 'class', fix: 'class is "P" (private to owner unless share.private is on) or "D".' });
  }
  return { asset: input.asset, label, cls };
}

export function applyAssetLabels(db, ev, p) {
  if (ev.kind !== 'asset_label') return false;
  db.prepare(`INSERT OR REPLACE INTO main.asset_labels (project, asset, label, class, by, time, event)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(ev.project, p.asset, p.label ?? null, ev.class, ev.actor, ev.time, ev.id);
  return true;
}

export function clipLabelStore({ db }) {
  const qByProject = db.prepare('SELECT project, asset, label, class, by, time, event FROM asset_labels WHERE project = ? AND label IS NOT NULL');
  const qOne = db.prepare('SELECT project, asset, label, class, by, time, event FROM asset_labels WHERE project = ? AND asset = ?');
  return {
    assetLabels(project) {
      const m = new Map();
      for (const r of qByProject.all(project)) m.set(r.asset, r);
      return m;
    },
    getAssetLabel(project, asset) {
      const r = qOne.get(project, asset);
      return r?.label ? r : null;
    },
  };
}
