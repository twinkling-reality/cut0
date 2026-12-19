// What the picture, movement and loudness steps measured of the clips of a version, in one read.
export function loadShotSignals(db, project, assetIds) {
  const map = new Map();
  if (!assetIds.size) return map;
  const ids = [...assetIds];
  const ph = ids.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT asset, name, value FROM observations
    WHERE project = ? AND asset IN (${ph}) AND name IN ('vision.frames', 'motion.ydif', 'loudness.momentary')
    ORDER BY event DESC
  `).all(project, ...ids);
  for (const r of rows) {
    let m = map.get(r.asset);
    if (!m) { m = new Map(); map.set(r.asset, m); }
    if (m.has(r.name)) continue;
    try { m.set(r.name, JSON.parse(r.value)); } catch { /* ignore */ }
  }
  return map;
}
