// The two checks a followed version gets with no call from anyone: the edit table its file names,
// and its movie. Both are other modules' checks (../edit-table.mjs and ../export-checks.mjs),
// called here and changed nowhere. What they find is a warning on the version: nothing is refused.
//
// The edit table: read as parseEditTableTsv reads it and checked by checkEditTables, with what
// ../edit-table.mjs gathers for a version of cut0's own (each clip's length, each song's real
// starts, which clips are copies of one another). Each row's clip is matched as a shot's is. Files
// the table names are never looked for: cut0 opens nothing outside the followed folder. The frame
// rate is the one the version file itself gives: with none the table is not checked, and no rate
// is taken from anywhere else.
//
// The movie: runExportChecks on the file, with the version's own cut for what that module reads
// from a cut. A version in no part has no cut in cut0, so only its movie is measured. Findings
// that module makes by laying the parts of the whole film over the measured file are left out and
// counted: a followed version's movie is one part's, and those boundaries are not in it.
import { parseEditTableTsv, checkEditTables } from '../edit-table.mjs';
import { runExportChecks, measureExportFile, buildPlainExportFindings, formatClock } from '../export-checks.mjs';
import { standingChecksFor, evaluateMeasurements } from '../continuity/rules.mjs';
import { projectSongMaps } from '../song-maps.mjs';
import { copyIndexOf } from '../copies.mjs';
import { withJobSignal } from '../media.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
export const MAX_TABLE_BYTES = 1024 * 1024;
// How many findings of one check a version keeps; the count says how many there are.
const MAX_FOUND = 200;
const MAX_ERRORS = 50;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const tally = (list, keyOf) => { const out = {}; for (const x of list) out[keyOf(x)] = (out[keyOf(x)] ?? 0) + 1; return out; };
const spoken = (counts) => Object.entries(counts).map(([k, n]) => `${k.replaceAll('_', ' ')} ${n}`).join(', ');

export function createChecks({ store }) {
  // What the table checker goes by, read once for each state of the log.
  let known = { head: null, projects: new Map() };
  function knownOf(project) {
    const head = store.head().hash;
    if (known.head !== head) known = { head, projects: new Map() };
    if (!known.projects.has(project)) {
      const lengths = new Map();
      for (const a of store.listAssets(project)) if (Number(a.duration) > 0) lengths.set(a.id, Number(a.duration));
      const starts = new Map();
      try {
        for (const s of projectSongMaps(store, project, {}, OWNER_READER).songs ?? []) starts.set(s.asset, (s.real_starts ?? []).map((r) => r.at_s));
      } catch { /* no song maps to go by: that check is then not made */ }
      known.projects.set(project, { lengths, starts, copies: copyIndexOf(store, project).canonicalOf, ownerChecks: standingChecksFor(store, project) });
    }
    return known.projects.get(project);
  }

  const readTable = (raw) => parseEditTableTsv(raw, {});

  // The edit table a version names, for the owner: { out, problem }, where problem is one plain
  // line when there is something to warn about, else null. entry is the table as last read
  // ({ parsed }), or { gone: true }, or { unread: why }, or null when it was never looked for.
  function table(project, entry, { named, name, part, rate, clipOf }) {
    const base = { file: named };
    const warn = (status, line, more = {}) => ({ out: { ...base, status, ...more, line }, problem: line });
    if (!entry) return { out: { ...base, status: 'not read', line: `cut0 has not looked for the edit table ${name} names: its folder is not followed now` }, problem: null };
    if (entry.gone) return warn('missing', `${name} names an edit table that is not in the followed folder as a .tsv file`);
    if (entry.unread) return warn('unread', `the edit table of ${name} could not be read: ${entry.unread}`);
    const errors = entry.parsed.parse_errors ?? [];
    const read = { rows: entry.parsed.rows.length, ...(errors.length ? { unread_lines: errors.length, parse_errors: errors.slice(0, MAX_ERRORS) } : {}) };
    if (!rate) return warn('not checked', `the edit table of ${name} was not checked: its version file gives no frame rate (fps), and none is taken from elsewhere`, read);
    const k = knownOf(project);
    let matched = 0;
    const rows = entry.parsed.rows.map((r) => {
      const times = { in: r.src_in, out: r.src_out };
      const asset = (r.media ? clipOf(project, r.media, times) : null) ?? (r.file ? clipOf(project, r.file, times) : null);
      if (asset) matched++;
      return { ...r, part, asset };
    });
    let res;
    try {
      res = checkEditTables([{ part, rows }], {
        fps: rate, checkFiles: false, durationsByKey: k.lengths, songRealStartsByKey: k.starts.size ? k.starts : null, canonicalMap: k.copies, ownerChecks: k.ownerChecks,
      });
    } catch (e) {
      // The checker refused the table as a whole: said as it says it, and nothing is made up.
      return warn('not checked', `the edit table of ${name} was not checked: ${String(e?.problems?.[0]?.fix ?? e?.message ?? e).split('\n')[0].slice(0, 300)}`, read);
    }
    const found = [
      ...res.faults.map((f) => ({ level: 'fault', ...f })), ...res.warnings.map((f) => ({ level: 'warning', ...f })), ...res.notes.map((f) => ({ level: 'note', ...f })),
    ].map(({ level, check, row, message }) => ({ level, check, row, message }));
    const faults = tally(res.faults, (f) => f.check);
    const warnings = tally(res.warnings, (f) => f.check);
    const said = [
      ...(res.fault_count ? [`${plural(res.fault_count, 'fault')} (${spoken(faults)})`] : []),
      ...(res.warning_count ? [`${plural(res.warning_count, 'warning')} (${spoken(warnings)})`] : []),
      ...(errors.length ? [`${plural(errors.length, 'line')} that could not be read`] : []),
    ];
    const line = said.length ? `the edit table of ${name} has ${said.join(', ')}` : `the edit table of ${name} was checked: ${plural(read.rows, 'row')}, nothing found`;
    return {
      out: {
        ...base, status: 'checked', ...read, fps: Math.round(rate * 1e6) / 1e6,
        // What the check had to go by: rows whose clip cut0 has (their lengths are known), and songs with real starts.
        rows_matched: matched, songs_with_starts: k.starts.size,
        faults: res.fault_count, warnings: res.warning_count, notes: res.note_count, fault_kinds: faults, warning_kinds: warnings,
        findings: found.slice(0, MAX_FOUND), line,
      },
      problem: said.length ? line : null,
    };
  }

  // The export checks on a version's movie: what is kept on the version, or null when the check
  // was stopped before it ended. sound says whether the movie has sound, when that is known.
  async function movie(project, { file, branch = null, sound = null }, signal) {
    const began = Date.now();
    const report = await withJobSignal(signal, async () => {
      if (branch) return runExportChecks(store, project, { file, version: branch }, OWNER_READER);
      const measured = await measureExportFile(file);
      const rawFindings = measured ? buildPlainExportFindings({ cont: null, measured }) : [];
      const evalRes = rawFindings.length
        ? evaluateMeasurements({ store, project, reader: OWNER_READER, rawFindings, totalDurationS: measured?.duration_s ?? 0 })
        : { findings: [], suggestions: [] };
      return {
        measured_file: Boolean(measured), duration_s: measured?.duration_s ?? null, loudness: measured?.loudness ?? null,
        findings: evalRes.findings,
        measurements: rawFindings,
      };
    });
    // A stopped measurement comes back empty, not refused: it is never kept as a result.
    if (signal?.aborted) return null;
    const all = report.findings ?? [];
    const kept = all.filter((f) => f.detail?.part === undefined);
    const windows = report.loudness?.windows ?? [];
    const unsure = [];
    if (!report.measured_file) unsure.push('the movie could not be measured: only what cut0 knows of its cut was checked');
    else if (sound === true && typeof report.loudness?.integrated_lufs !== 'number') unsure.push('the sound of this movie could not be measured, so its silent stretches are not known');
    else if (windows.length && windows[0].t_s > 1) unsure.push(`no sound was measured before ${formatClock(windows[0].t_s)} of the movie, so a silent stretch before that is not known`);
    return {
      status: 'done', measured: Boolean(report.measured_file), with_cut: Boolean(branch), duration_s: report.duration_s ?? null,
      loudness: { integrated_lufs: report.loudness?.integrated_lufs ?? null, true_peak_dbtp: report.loudness?.true_peak_dbtp ?? null, lra_lu: report.loudness?.lra_lu ?? null },
      total: kept.length, kinds: tally(kept, (f) => f.kind),
      findings: kept.slice(0, MAX_FOUND).map((f) => ({ kind: f.kind, at_s: f.at_s ?? null, ...(f.to_s !== undefined ? { to_s: f.to_s } : {}), time: f.time ?? null, sentence: f.sentence })),
      ...(all.length > kept.length ? { left_out: all.length - kept.length } : {}),
      ...(unsure.length ? { unsure } : {}),
      took_ms: Date.now() - began,
    };
  }

  // One plain line for a movie's checks, and one line for each kind of finding.
  function movieLine(name, c) {
    if (c.status === 'failed') return `the movie of ${name} could not be checked: ${c.error}`;
    const tail = c.unsure?.length ? `; ${c.unsure.join('; ')}` : '';
    return (c.total ? `the checks on the movie of ${name} found ${plural(c.total, 'thing')} (${spoken(c.kinds)})` : `the movie of ${name} was checked: nothing found`) + tail;
  }
  function movieProblems(name, c) {
    if (c.status === 'failed') return [{ kind: null, count: 0, reason: movieLine(name, c) }];
    const out = Object.entries(c.kinds ?? {}).map(([kind, count]) => {
      const first = c.findings.find((f) => f.kind === kind);
      return { kind, count, reason: `the movie of ${name}: ${first?.sentence ?? kind.replaceAll('_', ' ')}${count > 1 ? ` (and ${count - 1} more of this kind)` : ''}` };
    });
    for (const u of c.unsure ?? []) out.push({ kind: null, count: 0, reason: `the movie of ${name}: ${u}` });
    return out;
  }

  return { readTable, table, movie, movieLine, movieProblems };
}
