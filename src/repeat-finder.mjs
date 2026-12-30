// Generalized whole-film repeat finder (modelled on twice.py, with zero hardcoded taste).
//
// Lists every source moment used more than once across an entire film (all parts, optionally
// including credits photo tables and outtakes):
//   - overlaps:  exact overlapping source ranges (>= min_overlap_s)
//   - near:      same clip within near_s without overlap
//   - same_clip: same clip used in multiple disjoint stretches
//   - photos:    exact duplicate photo IDs used across parts or credits tables
//
// By itself, this is strictly a measurement (ok: true, findings: []). It fails ONLY when a
// standing owner rule for `footage.repeat` reaches the project and matches a non-exempt repeat.
// With nothing to look at it is not_measured (ok: null), never a pass.
import fs from 'node:fs';
import path from 'node:path';
import { OWNER_READER } from './continuity/context.mjs';
import { SAME_MOMENT_S, picturesOf } from './continuity/duplicates.mjs';
import { standingChecksFor, intentMarksFor, matchingIntent, DETECTOR_RULES } from './continuity/rules.mjs';
import { parseEditTableTsv, clipKeyOf, isPartTableFile, resolvePartKey } from './edit-table-parse.mjs';
import { copyIndexOf } from './copies.mjs';
import { round6 } from './records.mjs';
import { formatClock as fmtClock } from './clock.mjs';
import { DEFAULT_FPS } from './frame-rate.mjs';
import { FILM } from './scenes.mjs';
import { lacking } from './moments.mjs';
import { readSentFilmTimeline } from './sent-films.mjs';
import { filmNow, filmParts } from './timeline-expand.mjs';
import { versionShotsOf } from './version-shots.mjs';
import { listKey } from './work-folders/version-file.mjs';

const CREDIT_RE = /\bcredits?\b/i;
const OUTTAKE_RE = /\bouttakes?\b/i;
const DEFAULT_NEAR_S = 2.0;

const normKey = (file, media, asset, canonicalOf) => clipKeyOf({ file, media, asset }, canonicalOf);

// Parse part tables directly from a film manifest directory (e.g. film/v5/ or film/v5/sent/film-v7p/).
export function loadFilmTableUses({ dir, filmManifest = null, parts = null, fps = DEFAULT_FPS, creditsPrints = null, canonicalOf = null } = {}) {
  const partOrder = [];
  const startFrames = new Map();
  let curFrame = 0;

  if (filmManifest && fs.existsSync(filmManifest)) {
    const lines = fs.readFileSync(filmManifest, 'utf8').split(/\r?\n/).filter((l) => l.trim());
    const header = (lines[0] ?? '').split('\t').map((h) => h.trim().toLowerCase());
    const iPart = header.indexOf('part');
    const iFrames = header.indexOf('frames');
    const iStarts = header.indexOf('starts');
    for (const line of lines.slice(1)) {
      const cols = line.split('\t');
      const name = cols[iPart]?.trim();
      if (!name) continue;
      const starts = iStarts >= 0 && cols[iStarts] ? Number(cols[iStarts]) : curFrame;
      const frames = iFrames >= 0 && cols[iFrames] ? Number(cols[iFrames]) : 0;
      partOrder.push(name);
      startFrames.set(name.toLowerCase(), Number.isFinite(starts) ? starts : curFrame);
      curFrame = (Number.isFinite(starts) ? starts : curFrame) + (Number.isFinite(frames) ? frames : 0);
    }
  }

  const files = [];
  if (Array.isArray(parts) && parts.length) {
    for (const p of parts) files.push(p);
  } else if (dir && fs.existsSync(dir)) {
    const entries = fs.readdirSync(dir).filter((f) => isPartTableFile(f) && !/^INSIDE\.tsv$/i.test(f));
    const mapByName = new Map(entries.map((f) => [resolvePartKey(path.parse(f).name), path.join(dir, f)]));
    const seen = new Set();
    for (const pname of partOrder) {
      const hit = mapByName.get(resolvePartKey(pname));
      if (hit && !seen.has(hit)) {
        seen.add(hit);
        files.push({ part: pname, path: hit, startFrame: startFrames.get(pname.toLowerCase()) ?? 0 });
      }
    }
    if (!partOrder.length) {
      for (const f of entries.sort()) {
        const full = path.join(dir, f);
        if (seen.has(full)) continue;
        const name = path.parse(f).name;
        files.push({ part: name, path: full, startFrame: startFrames.get(name.toLowerCase()) ?? 0 });
      }
    }
  }

  const uses = [];
  const photos = [];
  for (const f of files) {
    const text = fs.readFileSync(f.path, 'utf8');
    const parsed = parseEditTableTsv(text, { part: f.part });
    const startF = Number(f.startFrame) || 0;
    for (const r of parsed.rows) {
      if (r.kind !== 'pic') continue;
      if (r.src_in === null || r.src_out === null || !(r.src_out > r.src_in)) continue;
      const key = normKey(r.file, r.media, r.asset, canonicalOf);
      if (!key) continue;
      const filmInS = r.rec_in !== null ? round6((startF + r.rec_in) / fps) : null;
      const filmOutS = r.rec_out !== null ? round6((startF + r.rec_out) / fps) : null;
      uses.push({
        part: f.part,
        scene: f.scene ?? f.part,
        scene_name: f.part,
        row: r.row,
        key,
        asset: r.asset ?? null,
        media: r.media ?? path.parse(path.basename(r.file ?? '')).name,
        source_in_s: round6(r.src_in),
        source_out_s: round6(r.src_out),
        film_in_s: filmInS,
        film_out_s: filmOutS,
        clock: filmInS !== null ? fmtClock(filmInS) : null,
        note: r.note ?? null,
      });
    }
  }

  if (creditsPrints && fs.existsSync(creditsPrints)) {
    try {
      const list = JSON.parse(fs.readFileSync(creditsPrints, 'utf8'));
      if (Array.isArray(list)) {
        list.forEach((p, idx) => {
          const id = p?.id ?? p?.file ?? p?.src;
          if (!id) return;
          photos.push({ part: 'Credits', slot: idx, id: String(id), note: p.note ?? null });
        });
      }
    } catch { /* ignore unreadable json */ }
  }

  return { uses, photos, parts: files.map((f) => f.part) };
}

// Neutral repeat measurement over a list of shot uses (and optional photo list).
// Evaluates against standing `footage.repeat` owner rules if `store` + `project` are provided.
export function findRepeats({
  uses = [],
  photos = [],
  minOverlapS = SAME_MOMENT_S,
  nearS = DEFAULT_NEAR_S,
  store = null,
  project = null,
  reader = { owner: true },
  canonicalOf = null,
} = {}) {
  const byKey = new Map();
  for (const u of uses) {
    const k = u.key ?? normKey(u.file, u.media, u.asset, canonicalOf);
    if (!k) continue;
    let arr = byKey.get(k);
    if (!arr) { arr = []; byKey.set(k, arr); }
    arr.push({ ...u, key: k });
  }

  const overlaps = [];
  const near = [];
  const same_clip = [];
  for (const [key, list] of byKey) {
    if (list.length < 2) continue;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const ovIn = Math.max(a.source_in_s, b.source_in_s);
        const ovOut = Math.min(a.source_out_s, b.source_out_s);
        const ovDur = round6(ovOut - ovIn);
        const crossPart = a.part !== b.part;
        const entry = {
          key,
          asset: a.asset ?? b.asset ?? null,
          media: a.media ?? key,
          same_scene: !crossPart,
          cross_part: crossPart,
          occurrences: [a, b],
        };
        const minNeed = Math.min(minOverlapS, a.source_out_s - a.source_in_s, b.source_out_s - b.source_in_s);
        if (ovDur >= minNeed - 1e-6 && ovDur > 0) {
          overlaps.push({ ...entry, overlap: { in_s: round6(ovIn), out_s: round6(ovOut), duration_s: ovDur } });
        } else {
          const gap = round6(Math.max(a.source_in_s - b.source_out_s, b.source_in_s - a.source_out_s));
          if (gap >= 0 && gap <= nearS) near.push({ ...entry, gap_s: gap });
          else same_clip.push({ ...entry, gap_s: Math.max(0, gap) });
        }
      }
    }
  }

  // Duplicate photos (e.g. on credits table)
  const photoRepeats = [];
  const seenPhoto = new Map();
  for (const p of photos) {
    if (seenPhoto.has(p.id)) {
      photoRepeats.push({ id: p.id, occurrences: [seenPhoto.get(p.id), p] });
    } else {
      seenPhoto.set(p.id, p);
    }
  }

  // Rule gating: NEVER fail without a standing `footage.repeat` owner rule.
  const standing = store && project ? standingChecksFor(store, project).filter((c) => c.measure === 'footage.repeat') : [];
  const intents = store && project ? intentMarksFor(store, project, reader) : [];
  const clipOf = (id) => (canonicalOf?.get(id) ?? id);
  const findings = [];
  const exempted = [];

  for (const ov of overlaps) {
    const intent = matchingIntent(ov, 'duplicate_footage', intents, clipOf);
    if (intent) ov.intent = intent;
    for (const chk of standing) {
      if (!DETECTOR_RULES.duplicate_footage.matches(ov, chk.condition, {})) continue;
      if (intent && chk.condition.exempt_marked_intent !== false) {
        exempted.push({ rule: chk.id, intent, repeat: ov });
        continue;
      }
      findings.push({
        check: 'duplicate_footage',
        measure: 'footage.repeat',
        rule: chk.id,
        status: 'fail',
        blocking: chk.condition.blocking !== false,
        ...ov,
        message: `${ov.media} overlaps ${ov.overlap.in_s}-${ov.overlap.out_s} s (${ov.overlap.duration_s} s) in ${ov.occurrences[0].part} (${ov.occurrences[0].row ?? ov.occurrences[0].clock}) and ${ov.occurrences[1].part} (${ov.occurrences[1].row ?? ov.occurrences[1].clock}).`,
      });
      break;
    }
  }

  for (const pr of photoRepeats) {
    for (const chk of standing) {
      if (chk.condition.include_credits === false && pr.occurrences.some((o) => CREDIT_RE.test(o.part))) continue;
      if (chk.condition.include_outtakes === false && pr.occurrences.some((o) => OUTTAKE_RE.test(o.part))) continue;
      findings.push({
        check: 'duplicate_footage',
        measure: 'footage.repeat',
        rule: chk.id,
        status: 'fail',
        blocking: chk.condition.blocking !== false,
        photo: pr.id,
        occurrences: pr.occurrences,
        message: `Photo ${pr.id} appears more than once (${pr.occurrences.map((o) => `${o.part} slot ${o.slot}`).join(', ')}).`,
      });
      break;
    }
  }

  const suggestion = !standing.length && (overlaps.length || photoRepeats.length)
    ? {
      measure: 'footage.repeat',
      count: overlaps.length + photoRepeats.length,
      suggested_condition: DETECTOR_RULES.duplicate_footage.suggest,
      prompt: 'Make "no moment twice" a rule for this film?',
    }
    : null;

  // With nothing to look at there is nothing to pass.
  const none = !uses.length && !photos.length;
  return {
    status: none ? 'not_measured' : !standing.length ? 'measured' : findings.length ? 'fail' : 'pass',
    ok: none ? null : findings.length === 0,
    rule_count: standing.length,
    counts: {
      overlaps: overlaps.length,
      near: near.length,
      same_clip: same_clip.length,
      photos: photoRepeats.length,
      findings: findings.length,
      exempted: exempted.length,
    },
    measurements: { overlaps, near, same_clip, photos: photoRepeats },
    findings,
    exempted,
    ...(suggestion ? { suggestion } : {}),
    line: none ? 'Nothing was read, so this is no pass.' : standing.length
      ? `${findings.length} repeat rule failure${findings.length === 1 ? '' : 's'} (${overlaps.length} overlap, ${near.length} near, ${same_clip.length} same-clip measured).`
      : `Measured repeats (${overlaps.length} overlap, ${near.length} near, ${same_clip.length} same-clip, ${photoRepeats.length} photo): no standing repeat rule, so nothing fails.`,
  };
}

// What is seen in the film as it is now: in the newest cut that was sent, but a part that was made again since as its newest
// version has it, and where no cut was sent in the film as it stands, part by part (timeline-expand.mjs filmParts).
// Gives { uses, parts, read: { cut, versions: [{ part, version }] }, not_read }. not_read: how many shots nothing can be said
// of, as cut0 lacks their clip, or it is held back from whoever asks.
function seenNow(store, project, reader, canonicalOf) {
  const { ctx, film } = filmNow(store, project, reader);
  const shots = versionShotsOf(store);
  const tl = readSentFilmTimeline(store, project, {});
  const cut = tl.sent && tl.shots.length ? tl : null;
  const later = ({ branch: b }) => !!b && (shots.savedOf(b.id) ?? shots.movedAt(b.id, b.time)) > Date.parse(cut.date);
  const stands = filmParts(ctx, film).filter((p) => !p.under && (!cut || later(p)));
  const nameOf = ({ id, row }) => (id === FILM ? 'the film' : reader.owner || reader.seen(project, row.class) ? row.name : id);
  const uses = [];
  let not_read = 0;
  const put = (part, asset, from, to, more) => uses.push({
    part, row: null, asset, key: canonicalOf.get(asset) ?? asset, media: asset, source_in_s: round6(from), source_out_s: round6(to), film_in_s: null, film_out_s: null, ...more,
  });

  const again = new Set(stands.flatMap(({ node }) => [node.row.name, node.id]).filter(Boolean).map(listKey));
  for (const s of cut?.shots ?? []) {
    if (s.kind !== 'pic' || again.has(listKey(s.part))) continue;
    if (s.asset && s.src_out_s > s.src_in_s && (reader.owner || reader.shown({ asset: s.asset, in_s: s.src_in_s, out_s: s.src_out_s }))) {
      put(s.part, s.asset, s.src_in_s, s.src_out_s, { row: s.row, film_in_s: s.film_in_s, film_out_s: s.film_out_s, clock: s.clock });
    } else not_read += 1;
  }

  const all = stands.flatMap((p) => p.uses.map((it) => ({ it, target: p })))
    .filter(({ it }) => it.enabled !== false && it.kind !== 'gap' && it.kind !== 'transition' && ctx.assetOf(it.asset)?.type !== 'audio');
  const pictures = picturesOf(all, { isOwner: !!reader.owner, ctx, clipOf: (id) => id });
  for (const { it, target: p, from, to } of pictures) {
    const plays = !cut && !p.made && !it.off;
    put(nameOf(p.node), it.asset, from, to, { row: it.shot ? `S${it.shot}` : null, ...(plays ? { film_in_s: round6(it.at.toNumber()), film_out_s: round6(it.end.toNumber()) } : {}), clock: fmtClock(it.part_at.toNumber()) });
  }
  not_read += all.length - pictures.length + stands.reduce((n, p) => n + (p.branch ? lacking(store, p.branch.id, p.pinned) : 0), 0);

  return {
    uses, not_read,
    parts: [...new Set([...(cut?.parts.map((p) => p.name) ?? []), ...stands.map((p) => nameOf(p.node))])],
    read: { cut: cut?.name ?? null, versions: stands.filter((p) => p.branch).map((p) => ({ part: nameOf(p.node), version: p.branch.id })) },
  };
}

// The repeats of the film as it is now. What was read is said first, and where nothing was, that this is no pass.
export function projectRepeats(store, project, { reader = OWNER_READER } = {}) {
  store.needProject(project);
  const { canonicalOf } = copyIndexOf(store, project);
  const { uses, parts, read, not_read } = seenNow(store, project, reader, canonicalOf);
  const found = findRepeats({ uses, store, project, reader, canonicalOf });
  const missed = not_read ? `${not_read} shot${not_read === 1 ? '' : 's'} could not be read` : null;
  const newer = read.versions.map((v) => `${v.part} as ${v.version} has it`);
  const of = read.cut ? `${read.cut}${newer.length ? `, with ${newer.length > 3 ? `${newer.length} parts as they were made again since` : newer.join(', ')}` : ''}` : `the film as it stands, ${parts.length} part${parts.length === 1 ? '' : 's'}`;
  return {
    project, parts, read, not_read, ...found,
    line: uses.length ? `Read: ${of}. ${found.line}${missed ? ` ${missed}, and nothing is said of ${not_read === 1 ? 'it' : 'them'}.` : ''}`
      : `Nothing was read: ${missed ?? 'no cut was sent, and no part has a version'}. This is no pass.`,
  };
}
