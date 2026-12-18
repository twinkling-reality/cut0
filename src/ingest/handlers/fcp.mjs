// Final Cut Pro watched-backup read handler.
import { importFcp } from '../../fcp/connector.mjs';
import { watchOf } from '../../fcp/watch.mjs';

export function createFcpHandlers(ctx, { queueAsset, wakeAll }) {
  const { store, dataDir, log, fcpWait, reads } = ctx;

  // A read of the newest finished backup of a watched library (see fcp/watch.mjs).
  async function fcpRead(job) {
    const w = watchOf(dataDir, job.data.watch);
    if (!w) return { status: 'skipped', note: 'the watch was turned off' };
    const source = { backups: { ...(w.root ? { root: w.root } : {}), ...(w.library ? { library: w.library } : {}) } };
    const r = await importFcp({
      store, project: job.project, source, dataDir, log, wait: fcpWait,
      ingest: { queueAsset, kick: wakeAll },
      allowedRoots: reads ? reads.roots() : store.allFolders(),
    });
    return { note: r.line, data: { run: r.run, unchanged: r.unchanged, observations: r.observations, steps: r.steps, files: r.files } };
  }

  return { fcpRead };
}
