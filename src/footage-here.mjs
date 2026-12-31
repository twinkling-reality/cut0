// How much of the footage a film holds, where that is little of what lies in its folders and beside them: "127 of about 3,400
// files", with why for each group, so that nobody works for days with a part of it and takes it for all. The numbers are those
// kept when the folders were counted last (ingest/count-here.mjs). A folder is named for the owner alone, and a clip that is
// held back is in no number.
import path from 'node:path';
import { findingClips } from './kit/files-in.mjs';

// So many files, and so much of all, have to be missing before it is said.
const MANY = 20;
const SHARE = 0.1;
const num = (n) => n.toLocaleString('en-US');
// To two figures, as files come and go between two counts.
const round = (n) => { if (n < 100) return n; const u = 10 ** (Math.floor(Math.log10(n)) - 1); return Math.round(n / u) * u; };
const READ_IN = 'one press in Settings, Folders, Read In';
const is = (n) => (n === 1 ? 'is' : 'are');

// What changes when it is counted again, for an answer that is kept.
export const countedMark = (store, project) => store.db.prepare("SELECT max(json_extract(data, '$.here.at')) AS at FROM jobs WHERE project = ? AND kind = 'scan'").get(project).at ?? '';

// { holds, files, fresh, missing: [{ why, files }], line }, or null where nothing to speak of is missing or it is not counted yet. New files in
// a folder of the film are told however few they are. all: so is everything else, for whoever is about to say that all of the footage was
// looked at.
export function footageHere(store, project, { owner = false, all: every = false } = {}) {
  if (findingClips(store, project)) return null;
  const counted = store.folders(project).map((f) => ({ folder: f.path, scan: store.jobFor('scan', f.path, project) })).filter((x) => x.scan?.status === 'done' && x.scan.data?.here);
  if (!counted.length) return null;
  const n = { holds: 0, fresh: 0, growing: 0, offline: 0, failed: 0, kinds: 0, left_out: 0, hidden: 0, links: 0, beside: 0 };
  let more = false;
  const paths = store.db.prepare('SELECT DISTINCT path, asset FROM main.asset_paths WHERE project = ? AND path >= ? AND path < ?');
  const mine = new Set(store.db.prepare('SELECT DISTINCT asset FROM asset_paths WHERE project = ?').all(project).map((r) => r.asset));
  for (const { folder, scan } of counted) {
    const { here } = scan.data;
    const rows = paths.all(project, `${folder}/`, `${folder}0`);
    const held = rows.filter((r) => store.heldOf(r.asset) === true).length;
    const out = rows.filter((r) => !mine.has(r.asset) && store.heldOf(r.asset) !== true).length;
    const holds = Math.max(0, rows.length - held - out - here.absent);
    n.holds += holds;
    n.fresh += here.fresh; n.growing += here.growing;
    n.failed += Math.max(0, here.files - held - holds - out - here.fresh - here.growing);
    n.offline += here.offline; n.kinds += here.kinds; n.left_out += here.left_out + out; n.hidden += here.hidden ?? 0; n.links += here.links ?? 0;
    n.beside += here.beside?.files ?? 0;
    more ||= !!here.beside?.more;
  }
  const theFolder = counted.length === 1 ? 'the folder' : 'the folders';
  const missing = [
    ['beside', (k) => `${k} ${n.beside === 1 ? 'lies' : 'lie'} beside ${theFolder} this film was given`],
    ['fresh', (k) => `${k} ${is(n.fresh)} new in ${theFolder}`],
    ['growing', (k) => `${k} ${is(n.growing)} still being copied`],
    ['offline', (k) => `${k} ${is(n.offline)} in iCloud and not downloaded`],
    ['kinds', (k) => `${k} ${is(n.kinds)} of a kind cut0 cannot read`],
    ['hidden', (k) => `${k} ${n.hidden === 1 ? 'lies' : 'lie'} in a folder with a dot in front of its name`],
    ['links', (k) => `${k} ${n.links === 1 ? 'is a link to a file' : 'are links to files'} elsewhere`],
    ['failed', (k) => `${k} could not be read`],
    ['left_out', (k) => `${k} ${n.left_out === 1 ? 'was' : 'were'} left out by the person`],
  ].filter(([key]) => n[key]);
  const lost = missing.reduce((s, [key]) => s + n[key], 0);
  const all = n.holds + lost;
  // What the person left out themselves is no news alone.
  const much = lost - n.left_out >= MANY && lost >= SHARE * all;
  if (!much && !n.fresh && !(every && lost)) return null;
  const out = { holds: n.holds, files: all, ...(n.fresh ? { fresh: n.fresh } : {}), missing: missing.map(([why]) => ({ why, files: n[why] })) };
  const press = `The person takes ${n.fresh === 1 ? 'it' : 'them'} in with ${READ_IN}. cut0 does not do it by itself.`;
  if (!much && !every) return { ...out, line: `${num(n.fresh)} new ${n.fresh === 1 ? 'file lies' : 'files lie'} in ${theFolder} of this film that cut0 has not read in. ${press}` };
  const root = n.beside ? path.dirname(counted[0].folder) : counted[0].folder;
  const one = n.beside ? new Set(counted.filter((x) => x.scan.data.here.beside?.files).map((x) => path.dirname(x.folder))).size === 1 && counted.every((x) => path.dirname(x.folder) === root) : counted.length === 1;
  const where = owner && one ? root : n.beside ? 'its folders and beside them' : counted.length === 1 ? 'its folder' : 'its folders';
  const only = lost === n.fresh + n.left_out + n.growing;
  return {
    ...out,
    line: `cut0 holds ${num(n.holds)} of ${more ? 'at least' : 'about'} ${num(round(all))} files of footage in ${where}: ${missing.sort(([a], [b]) => n[b] - n[a]).map(([key, say]) => say(num(key === 'fresh' ? n[key] : round(n[key])))).join(', ')}.${n.fresh ? ` ${press.replace('takes them in', 'takes the new ones in').replace('takes it in', 'takes the new one in')}` : ''}${only ? '' : ` Ask the person whether the film is to have ${n.fresh ? 'the rest' : 'them'}.`}`,
  };
}

// What stands behind "nothing is left to look at": the files that nobody could look at, since cut0 never took them in. Null where there are none.
export const neverTaken = (store, project) => { const here = footageHere(store, project, { all: true }); return here ? `That is of the clips cut0 has. ${here.line}` : null; };
