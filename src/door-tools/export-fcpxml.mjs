// FCPXML export tool handler (plain ranges, cut_list, and edits over an owner's FCP base).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Refusal, isStr, didYouMean } from '../refusal.mjs';
import { parseSubject, readTime, round6, gridOf, ASSET_ID, checkAnswersNotes } from '../records.mjs';
import { buildFcpxml, buildCutListFcpxml } from '../fcpxml.mjs';
import { MOST_EDITS, MOST_RANGES, unknownEditFields } from '../fcp/export.mjs';
import { NO_BASE_LINE, STALE_LINE } from '../fcp/bases.mjs';
import { seconds, readTv, readRangeUri, rateOf, isProjectRate } from '../time.mjs';
import { ASK_AFTER } from '../rulings.mjs';
import { versionShotsOf } from '../version-shots.mjs';
import { checkShape } from '../door-filter.mjs';
import { MINUTE_S, smallFirstOf } from '../first-minute.mjs';
import { beforeLaid, heardInVersion, shotsOfVersion, toldTo } from '../before-laid.mjs';
import { resolveCutList } from './cut-list.mjs';
import { short, plural } from './views.mjs';
import { fileAt } from '../links.mjs';

const EXPORT_FIELDS = ['project', 'name', 'ranges', 'title', 'event', 'labels', 'rate', 'dry_run'];
const EXPORT_EXTRA_FIELDS = ['version', 'answers_notes'];
const RANGE_FIELDS = ['asset', 'in', 'out', 'audioStart', 'audioDuration'];
const BASE_FIELDS = ['base', 'base_version', 'edits'];
const SPLIT_EDIT = /audio|sound|video|picture|split|[jl][-_ ]?cut|lead|lag|offset/i;
export const SPLIT_EDIT_LINE = 'A split edit (sound and picture cut at different times, as in a J-cut or an L-cut) is given on a range as audioStart (where its sound starts, seconds on the asset) and audioDuration (how long the sound runs), and no other way.';

export function createExportTool({
  store, origin, exportStep, bases, graph, checks, rulings, need, env,
  exportDir, partOf, withHolds, wholly, baseShown, views,
}) {
  const { versionNamed, rangesToWrite, versionOf, refusedRecord } = views;

  async function export_fcpxml(ctx, a = {}) {
    need(ctx, 'export');
    store.needProject(a.project);
    const named = versionNamed(a);
    let said = null;
    if (named && a.ranges === undefined && a.edits === undefined && a.cut_list === undefined) {
      const own = rangesToWrite(named, a.base);
      said = own.said;
      a = { ...a, ranges: own.ranges };
    }
    const withBase = a.base !== undefined && a.base !== null && a.base !== false;
    if (a.edits !== undefined && !withBase) throw new Refusal({ field: 'edits', fix: 'edits are edits of a base, the owner\'s own timeline: give base too (its id and base_version, from the listing), or give ranges alone.' });
    if (a.edits !== undefined && a.ranges !== undefined) throw new Refusal({ field: 'edits', fix: 'give ranges (a version: cut0 works out the edits) or edits (your own), not both.' });
    if (a.cut_list !== undefined && (withBase || a.ranges !== undefined || a.edits !== undefined)) {
      throw new Refusal({ field: 'cut_list', fix: 'give cut_list alone (without ranges, edits or base).' });
    }
    const unknown = [
      ...Object.keys(a).filter((k) => !EXPORT_FIELDS.includes(k) && !EXPORT_EXTRA_FIELDS.includes(k) && !BASE_FIELDS.includes(k) && k !== 'cut_list').map((k) => ({ field: k, k, of: `a field of export_fcpxml. export_fcpxml takes ${EXPORT_FIELDS.slice(0, -1).join(', ')} and ${EXPORT_FIELDS.at(-1)} (plus ${EXPORT_EXTRA_FIELDS.join(', ')}); over the owner's timeline, ${BASE_FIELDS.join(', ')} too; or cut_list for a multi-lane timeline` })),
      ...(Array.isArray(a.ranges) ? a.ranges : []).flatMap((r, i) => (r && typeof r === 'object' && !Array.isArray(r) ? Object.keys(r).filter((k) => !RANGE_FIELDS.includes(k)).map((k) => ({ field: `ranges[${i}].${k}`, k, of: 'a field of a range' })) : [])),
    ];
    const badEdits = Array.isArray(a.edits) ? a.edits.flatMap((e, i) => unknownEditFields(e, `edits[${i}]`)) : [];
    if (unknown.length || badEdits.length) {
      throw new Refusal([
        ...unknown.map((u) => ({
          field: u.field, code: 'unknown-field',
          fix: `${u.k} is not ${u.of}.${didYouMean(u.k, u.field.startsWith('ranges[') ? RANGE_FIELDS : [...EXPORT_FIELDS, ...EXPORT_EXTRA_FIELDS, ...BASE_FIELDS, 'cut_list'])} A range is a claim id ("c12"), an observation id ("o40"), a range address ("cut0://range/<asset>/<in>-<out>") or {"asset", "in", "out"}, with "audioStart" and "audioDuration" where its sound is cut apart from its picture, and nothing more.${SPLIT_EDIT.test(u.k) ? ` ${SPLIT_EDIT_LINE}` : ''}`,
        })),
        ...badEdits,
      ]);
    }
    if (a.dry_run !== undefined && typeof a.dry_run !== 'boolean') throw new Refusal({ field: 'dry_run', fix: 'dry_run is true to check the export and write nothing, or left out.' });
    if (withBase && Array.isArray(a.ranges) && a.ranges.length > MOST_RANGES) throw new Refusal({ field: 'ranges', fix: `${a.ranges.length} ranges; one export over a base carries at most ${MOST_RANGES}.` }, 413);
    if (Array.isArray(a.edits) && a.edits.length > MOST_EDITS) throw new Refusal({ field: 'edits', fix: `${a.edits.length} edits; one export carries at most ${MOST_EDITS}. Give a version (ranges) instead, or export in steps.` }, 413);
    const base = withBase ? bases.pick(a.project, a.base) : null;
    if (base && !base.newest) throw new Refusal({ field: 'base', fix: `base ${base.id} is no longer the newest of its timeline: list the timeline again (export_fcpxml with base: true, or the newest base's id).` }, 409);
    if (base && a.edits !== undefined) {
      if (typeof a.base !== 'string') throw new Refusal({ field: 'base', fix: 'edits name the base by the id the listing gave (base: "b3") and its base_version; base: true is for a listing.' });
      if (typeof a.base_version !== 'string') throw new Refusal({ field: 'base_version', fix: 'edits name the base_version the listing gave, so they are never done on a timeline other than the one listed.' });
      if (a.base_version !== base.base_version) throw new Refusal({ field: 'base_version', fix: `base ${base.id} is not the timeline those items were listed from: list the timeline again.` }, 409);
    }
    const job = base ? { base: base.id, file: base.file, sha256: base.sha256 } : null;
    if (base && a.ranges === undefined && a.edits === undefined) {
      if (a.name !== undefined) throw new Refusal({ field: 'name', fix: 'a name is for an export: give ranges (a version) or edits with it, or leave name out to list the base.' });
      const other = Object.keys(a).find((k) => !['project', 'base', 'base_version'].includes(k));
      if (other) throw new Refusal({ field: other, fix: `${other} is not a field of export_fcpxml with a base: give ranges (a version) or edits (with base_version), or base alone to list it.` });
      const r = await withHolds(a.project, { op: 'list', ...job });
      return { base: baseShown(base), base_version: base.base_version, items: r.items, version: r.version, line: `${base.line} Give ranges (a version) or edits of these items, with base "${base.id}" and base_version "${base.base_version}", to export over it.` };
    }
    if (!isStr(a.name) || !/^[\w .-]{1,80}$/.test(a.name)) throw new Refusal({ field: 'name', fix: 'name is a short file name: letters, digits, spaces, dots and dashes, e.g. "rough cut 1".' });
    const withCutList = a.cut_list !== undefined && a.cut_list !== null;
    if (!base && !withCutList && (!Array.isArray(a.ranges) || !a.ranges.length)) throw new Refusal({ field: 'ranges', fix: 'ranges lists what goes in, in order: claim ids ("c12"), observation ids ("o40"), range URIs, or {"asset", "in", "out"}, or give cut_list.' });
    if (a.ranges !== undefined && (!Array.isArray(a.ranges) || !a.ranges.length)) throw new Refusal({ field: 'ranges', fix: 'ranges lists what goes in, in order: claim ids ("c12"), observation ids ("o40"), range URIs, or {"asset", "in", "out"}.' });
    checkShape({ title: a.title, event: a.event, labels: a.labels }, 'export');
    let exportAnswersNotes;
    if (a.answers_notes !== undefined && a.answers_notes !== null) {
      const noteExists = (id) => !!store.db.prepare("SELECT 1 FROM precedents WHERE id = ? AND project = ? AND kind = 'note'").get(id, a.project);
      const list = checkAnswersNotes(a.answers_notes, 'answers_notes', { noteExists });
      if (list.length) exportAnswersNotes = list;
    }
    const getAsset = (id) => (store.inProject(a.project, id) ? store.getAsset(id) : null);

    const resolvedCutList = withCutList ? resolveCutList(a.cut_list, { project: a.project, store, getAsset }) : null;
    const clips = withCutList ? [] : (a.ranges ?? []).map((r, i) => {
      const field = `ranges[${i}]`;
      let about = null;
      let note = null;
      if (typeof r === 'string' && /^[co]\d+$/.test(r)) {
        const rec = r.startsWith('c') ? store.getClaim(r) : store.getObservation(r);
        const refused = rec?.project === a.project ? refusedRecord(rec) : 404;
        if (refused === 403) throw new Refusal({ field, fix: `${r} is about media the owner holds; it is not exported.` }, 403);
        if (refused) throw new Refusal({ field, fix: `${r} is not a record of project ${a.project}.` }, 404);
        if (!rec.about?.in) throw new Refusal({ field, fix: `${r} is not about a range of an asset.` });
        about = rec.about;
        note = `cut0 ${r}`;
      } else {
        const uriM = base ? readRangeUri(r) : null;
        const explicit = uriM ? uriM
          : (base && r && typeof r === 'object' && !Array.isArray(r) && (r.in !== undefined || r.out !== undefined) ? r : null);
        if (explicit) {
          const a0 = typeof explicit.asset === 'string' && ASSET_ID.test(explicit.asset) ? getAsset(explicit.asset) : null;
          if (!a0) throw new Refusal({ field, fix: `asset ${JSON.stringify(explicit.asset)} is not in project ${a.project}: find asset ids with find or read("cut0://project/${a.project}").` }, 404);
          const grid = gridOf(a0);
          if (!grid) throw new Refusal({ field, fix: `${a0.id} is a ${a0.type}: ranges apply to video, sound and sequences only. Use "cut0://asset/${a0.id}" as the subject.` });
          const ri = readTime(explicit.in); const ro = readTime(explicit.out);
          if (!ri || !ro) throw new Refusal({ field, fix: 'in and out are seconds from the start of the asset, as numbers (3.5) or exactly ("7007/2000"), with out after in.' });
          if (ro.cmp(ri) <= 0) throw new Refusal({ field, fix: 'in is a time from 0 on, and out later than in.' });
          const dur = seconds(a0.media?.duration_exact ?? a0.duration_exact ?? a0.duration ?? 0);
          if (ro.sub(dur).toNumber() > 2 / grid.toNumber() + 0.001) throw new Refusal({ field, fix: `out ${round6(ro.toNumber())} s is past the end of ${a0.id} (${a0.duration} s).` });
          about = { asset: a0.id, in: ri.toString(), out: ro.toString() };
          note = `cut0 cut0://range/${a0.id}/${about.in}-${about.out}`;
        } else {
          const s = parseSubject(r, { project: a.project, getAsset, extraFields: ['audioStart', 'audioDuration'] }, field);
          if (!s.about?.in) {
            const asset = getAsset(s.about?.asset);
            if (!asset) throw new Refusal({ field, fix: 'give a range, not the whole project.' });
            about = { asset: asset.id, in: '0', out: String(asset.duration) };
          } else about = s.about;
          note = `cut0 ${s.subject}`;
        }
      }
      const asset = getAsset(about.asset);
      const src = store.assetPaths(about.asset, a.project)[0]?.path;
      if (!asset || !src) throw new Refusal({ field, fix: `asset ${about.asset} is not in project ${a.project}.` }, 404);
      const split = {};
      for (const k of ['audioStart', 'audioDuration']) {
        if (r?.[k] === undefined) continue;
        split[k] = readTime(r[k]);
        if (split[k] === null) throw new Refusal({ field: `${field}.${k}`, fix: `${k} is seconds on the asset, like in and out: a number or an exact time like "1001/30000".` });
      }
      // The range lies on the clip's own frames. What was asked for, before it was put there, says how long it
      // lasts and where its sound is (fcpxml.mjs).
      const asked = said?.[i] ?? (r && typeof r === 'object' && readTime(r.in) && readTime(r.out) ? { in: readTime(r.in).toString(), out: readTime(r.out).toString() } : null);
      return { asset, src, in: about.in, out: about.out, ...(asked ? { said: asked } : {}), note, name: a.labels?.[i], ...split, held: store.holdOf(asset.id, src) };
    });
    // The rate of a file that is asked for with none: the version's own, else the film's, where a Final Cut
    // project can have it; else the one most of its clips have (sequenceRate).
    const shotsIn = versionShotsOf(store);
    const projectRate = (x) => { const r = rateOf(x?.toString()); return r && isProjectRate(r) ? r.toString() : undefined; };
    const isOf = versionOf(ctx, a, named, a.edits !== undefined ? null : withCutList ? resolvedCutList.spine.filter((x) => x.kind === 'clip' && x.in !== undefined) : clips);
    let text; let info; let format; let made = null; let sha;
    if (base) {
      const media = new Map();
      const want = (id, field) => {
        if (typeof id !== 'string' || media.has(id)) return;
        const asset = getAsset(id);
        const src = asset && store.assetPaths(id, a.project)[0]?.path;
        if (!src) return;
        if (wholly(asset.id)) throw new Refusal({ field, fix: `${asset.id} is held by the owner; it is not exported.` }, 403);
        media.set(id, { asset, src });
      };
      (Array.isArray(a.edits) ? a.edits : []).forEach((e, i) => { if (e?.op === 'insert') want(e.asset, `edits[${i}].asset`); });
      clips.forEach((c, i) => want(c.asset.id, `ranges[${i}]`));
      try {
        made = await withHolds(a.project, a.edits !== undefined
          ? { op: 'edits', ...job, edits: a.edits, media: [...media] }
          : { op: 'version', ...job, media: [...media], ranges: clips.map((c) => ({ asset: c.asset.id, in: String(c.in), out: String(c.out), ...(c.audioStart !== undefined ? { audioStart: String(c.audioStart) } : {}), ...(c.audioDuration !== undefined ? { audioDuration: String(c.audioDuration) } : {}) })) });
      } catch (e) {
        if (e instanceof Refusal && a.edits !== undefined && e.status !== 503) throw new Refusal([...e.problems, { field: 'base', fix: 'or export without a base: the plain export writes ranges as they are, without the timeline\'s titles and effects.' }], e.status);
        throw e;
      }
      ({ text, sha256: sha } = made);
      format = `FCPXML ${/<fcpxml\s[^>]*version="([^"]+)"/.exec(text)?.[1] ?? ''}`;
      const m = made.info;
      const unlaid = m.unread.map((u) => `${u.count} ${u.what}${u.count === 1 ? '' : 's'}`);
      info = {
        base: base.id, base_sha256: base.sha256, edits: m.edits, made: m.made, notes: m.notes, carried: m.carried ?? [], clips: m.laid, duration: m.duration, rate: m.rate, stale: base.stale,
        ...(unlaid.length ? { not_laid: [`what cut0 cannot play here, black and silent in this preview: ${unlaid.join(', ')}`] } : {}),
      };
    } else if (withCutList) {
      ({ text, info } = buildCutListFcpxml({
        title: a.title ?? a.name,
        event: a.event ?? `cut0 ${a.project}`,
        rate: a.rate ?? projectRate(shotsIn.filmRate(a.project)),
        ...resolvedCutList,
      }));
      format = 'FCPXML 1.14';
      sha = crypto.createHash('sha256').update(text).digest('hex');
    } else {
      ({ text, info } = buildFcpxml({ title: a.title ?? a.name, event: a.event ?? `cut0 ${a.project}`, clips, rate: a.rate ?? projectRate((isOf ? shotsIn.playing(isOf.id, a.project, {})?.rate : null) ?? null) ?? projectRate(shotsIn.filmRate(a.project)) }));
      format = 'FCPXML 1.14';
      sha = crypto.createHash('sha256').update(text).digest('hex');
    }
    const ours = new Map();
    const isOurs = (id) => { if (!ours.has(id)) ours.set(id, !!getAsset(id)); return ours.get(id); };
    const ranges = base
      ? made.info.played.filter((r) => isOurs(r.asset)).map((r) => ({ asset: r.asset, in_s: readTv(r.in).toNumber(), out_s: readTv(r.out).toNumber() }))
      : withCutList
        ? [
          ...resolvedCutList.spine.filter((x) => x.kind === 'clip' && x.in !== undefined).map((c) => ({ asset: c.asset.id, in_s: seconds(c.in).toNumber(), out_s: seconds(c.out).toNumber() })),
          ...resolvedCutList.connected.filter((c) => c.in !== undefined).map((c) => ({ asset: c.asset.id, in_s: seconds(c.in).toNumber(), out_s: seconds(c.out).toNumber() })),
        ]
        : clips.map((c) => ({ asset: c.asset.id, in_s: seconds(c.in).toNumber(), out_s: seconds(c.out).toNumber() }));
    const secs = (x) => readTv(x).toNumber();
    const over = base ? {
      length: secs(made.info.duration), unread: made.info.unread,
      shots: made.info.shots.map((x) => ({ where: `${x.item} (${x.kind}) at ${round6(secs(x.at))} s`, length_s: secs(x.duration) })),
    } : {};
    const turn = () => (base ? new Promise((go) => setImmediate(go)) : null);
    await turn();
    const most = ctx.budget?.exports;
    if (Number.isInteger(most)) {
      const mine = rulings.madeBy(ctx.lane);
      const splits = (x) => `${(x.clips ?? []).some((c) => c.audio) ? JSON.stringify(x.clips.map((c) => c.audio ?? null)) : ''}${x.framing ? JSON.stringify(x.framing.map((f) => f.line)) : ''}`;
      const same = mine.find((x) => x.project === a.project && x.info && splits(x.info) === splits(info) && rulings.samePlayed(info, x.info));
      if (same) {
        throw new Refusal({ field: 'ranges', code: 'same-version', fix: `${base ? 'this export makes' : 'these ranges make'} the same version as ${same.id}, which this run made already as "${same.name}". A version needs ranges of its own; if the change cannot be made with ranges alone, say so in your done line instead.` }, 409);
      }
      if (mine.length >= most) {
        rulings.refused(ctx.lane, 'versions');
        throw new Refusal({ field: 'budget', code: 'versions-made', fix: `${ctx.lane} has made ${mine.length} of the ${most} version${most === 1 ? '' : 's'} the plan the owner agreed to allows. Do not export again: end with your done line. The owner starts a new run for more.` }, 409);
      }
    }
    const against = rulings.broken(a.project, info, ctx.lane, over);
    if (against.length) {
      const t = rulings.refused(ctx.lane, 'noes', against.map((x) => x.ruling));
      const run = Number.isInteger(ctx.budget?.exports);
      const then = !run ? '' : t.noes >= ASK_AFTER ? ` This run has had ${t.noes} exports refused for the owner's standing noes: it ends here and asks the owner.`
        : ` After ${ASK_AFTER} exports refused for the owner's standing noes, dry runs included, the run ends and asks the owner.`;
      throw new Refusal(against.map((x) => ({
        field: x.field, code: 'standing-no', ruling: x.ruling,
        fix: `${x.ruling}: the owner said no to this change, and that no stands. Leave the change out of this version, or end without exporting and say that the owner must allow ${x.ruling} for this run.${then}`,
      })), 409);
    }
    // How each clip that asked for it sits in the frame, read from the file; and what the file cannot carry.
    const framedAs = withCutList ? {
      ...(info.framing ? { frame: `${info.frame.width} by ${info.frame.height}${info.frame.guessed ? ', a guess' : ''}`, framing: info.framing.map((x) => x.line) } : {}),
      ...(info.not_carried ? { not_carried: info.not_carried } : {}),
    } : {};
    const lost = framedAs.not_carried?.length ? ` ${framedAs.not_carried.length === 1 ? 'One thing' : `${framedAs.not_carried.length} things`} Final Cut cannot take from this file: see not_carried.` : '';
    // What stands against it before it is made: said, and nothing is held up by it (before-laid.mjs). The clips of the owner's own timeline
    // are theirs, so nobody is asked why one follows the other there.
    const standsAgainst = () => {
      const from = (list) => { let at = 0; return list.flatMap((x, i) => { const s = { ...x, at_s: round6(at), n: i + 1 }; at += x.out_s - x.in_s; return x.asset ? [s] : []; }); };
      const its = isOf ? shotsOfVersion(store, store.getBranch(isOf.id)) : [];
      const pics = withCutList ? resolvedCutList.spine.filter((x) => x.kind === 'clip' || x.kind === 'gap').map((c) => (c.kind === 'clip' && c.in !== undefined ? { asset: c.asset.id, in_s: seconds(c.in).toNumber(), out_s: seconds(c.out).toNumber(), why: c.note } : { in_s: 0, out_s: readTime(c.duration)?.toNumber() ?? 0 }))
        : ranges.filter((r) => getAsset(r.asset)?.type !== 'audio').map((r, i) => ({ ...r, ...(base ? { theirs: true } : { why: its[i]?.asset === r.asset ? its[i].why : null }) }));
      const songs = withCutList ? resolvedCutList.connected.filter((c) => c.role === 'music' && c.asset).map((c) => ({ asset: c.asset.id, name: null, at_s: c.at_s ?? null })) : [];
      const heard = withCutList ? resolvedCutList.connected.filter((c) => c.role !== 'music' && (c.lane < 0 || c.role === 'dialogue') && c.asset && c.in !== undefined && Number.isFinite(c.at_s)).map((c) => ({ asset: c.asset.id, in_s: seconds(c.in).toNumber(), at_s: c.at_s, end_s: c.at_s + seconds(c.out).toNumber() - seconds(c.in).toNumber() })) : isOf ? heardInVersion(store, store.getBranch(isOf.id)) : [];
      const told = toldTo(beforeLaid(store, a.project, graph.reader())(from(pics), songs, { heard }), { files: false, head: 'Against it, and nothing is held up by it', how: 'A cut_list says it in the note of each clip, a version in the note of its ranges' });
      // A whole film whose first minute has no yes: said, with the call that shows that minute. Not of the owner's own timeline.
      const all = from(pics); const small = base ? null : smallFirstOf(store, a.project, all, { id: isOf?.id ?? null, reader: graph.reader(), of: isOf ? { branch: isOf.id } : { ranges: all.filter((s) => s.at_s < MINUTE_S).map((s) => ({ asset: s.asset, in: round6(s.in_s), out: round6(s.out_s) })) } });
      return { reply: { ...(told?.unlooked ? { unlooked: told.unlooked } : {}), ...(told ? { before: told.before } : {}), ...(small ? { first_minute: small } : {}) }, line: [told?.line, small].filter(Boolean).map((l) => `\n${l}`).join('') };
    };
    if (a.dry_run === true) {
      await turn();
      const told = standsAgainst();
      const checked = checks.run(a.project, ranges, { whole: true, ...over });
      const what = base ? `the owner's timeline (base ${base.id}) with ${plural(made.info.edits, 'edit')}` : `${info.clips.length} clips, ${round6(info.duration_s)} s at ${info.rate_name} fps`;
      return {
        dry_run: true, written: false, name: a.name, format, ...(isOf ? { version: isOf.id } : {}), ...(base ? { base: base.id, base_version: base.base_version, edits: made.edits, notes: made.info.notes } : { rate: info.rate_name, duration_s: round6(info.duration_s), clips: info.clips.length, warnings: info.warnings, ...framedAs }),
        ...(checked.checks ? { checks: checked } : {}), ...told.reply,
        line: `Checked "${a.name}": ${what}. Nothing was written, and a dry run is not an export.${lost}${checks.line(checked)}${told.line}`,
      };
    }
    const dir = path.join(exportDir, a.project);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `${a.name.replace(/\s+/g, '-')}-${Date.now()}.fcpxml`);
    const part = partOf(file);
    let ev;
    const parentBranch = typeof ctx.budget?.parent === 'string' ? ctx.budget.parent : null;
    try {
      await fsp.writeFile(part, text, { mode: 0o600 });
      exportStep('written');
      await turn();
      ev = store.recordExport(env(ctx), a.project, { name: a.name, file, sha256: sha, info: { ...info, format, ...(isOf ? { version: isOf.id } : {}), ...(parentBranch ? { parent: parentBranch } : {}), ...(exportAnswersNotes?.length ? { answers_notes: exportAnswersNotes } : {}) } });
    } catch (e) {
      await fsp.rm(part, { force: true });
      throw e;
    }
    exportStep('recorded');
    await fsp.rename(part, file);
    await turn();
    const checked = checks.run(a.project, ranges, { whole: true, ...over });
    const told = standsAgainst();
    const link = fileAt(origin, ev.ref);
    const opens = isOf ? `It is the file of ${isOf.id} ("${short(isOf.label)}"), and the owner finds it there (${link}).`
      : `The owner opens it from the board (${link}).${Number.isInteger(ctx.budget?.exports) ? '' : ' It is the file of no version: give version ("b12") and it stands with that one.'}`;
    if (base) {
      const m = made.info;
      return {
        id: ev.ref, name: a.name, format, ...(isOf ? { version: isOf.id } : {}), base: base.id, base_version: base.base_version, ...(parentBranch ? { parent: parentBranch } : {}), edits: made.edits, made: m.made, notes: m.notes, carried: m.carried ?? [], stale: base.stale, sha256: sha,
        ...(checked.checks ? { checks: checked } : {}),
        ...told.reply,
        line: `Exported "${a.name}" as ${ev.ref}: the owner's timeline (base ${base.id}) with ${plural(m.edits, 'edit')}${m.notes.length ? `; ${m.notes.join(' ')}` : ''}. ${base.stale ? `Base ${base.id}: ${STALE_LINE}. ` : ''}${opens}${checks.line(checked)}${checked.unchecked?.length ? ` Checks ${checked.unchecked[0].words}.` : ''}${told.line}`,
      };
    }
    return {
      id: ev.ref, name: a.name, format, ...(isOf ? { version: isOf.id } : {}), ...(parentBranch ? { parent: parentBranch } : {}), rate: info.rate_name, duration_s: round6(info.duration_s), clips: info.clips.length,
      ...(withCutList ? { connected: info.connected?.length ?? 0, transitions: info.transitions ?? 0, markers: info.markers ?? 0 } : {}),
      warnings: info.warnings, ...framedAs, sha256: sha,
      ...(checked.checks ? { checks: checked } : {}),
      ...told.reply,
      line: `Exported "${a.name}" as ${ev.ref}: ${info.clips.length} clips${withCutList && info.connected?.length ? `, ${info.connected.length} connected` : ''}, ${round6(info.duration_s)} s at ${info.rate_name} fps. ${NO_BASE_LINE} ${opens}${lost}${checks.line(checked)}${told.line}`,
    };
  }

  return { export_fcpxml };
}
