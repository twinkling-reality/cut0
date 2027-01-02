// cut0:// URI dispatcher and read_many batch reader for door tools.
import { clockTold } from '../clock-words.mjs';
import { SHOTS, shotsTold } from '../clip-cuts.mjs';
import { MARKS, MARK_WORDS, marksTold } from '../clip-marks-told.mjs';
import { Refusal, checkProjectId, unknownFields } from '../refusal.mjs';
import { checkAddress } from '../addresses.mjs';
import { underHold } from '../holds.mjs';
import { parseSubject, rangeUri, round6, ASSET_ID } from '../records.mjs';
import { parseClock, tellClock } from '../one-clock.mjs';
import { coveredBy, filmIn } from '../not-searched.mjs';
import { withAskedOut } from '../asks-out.mjs';
import { withKeptOut } from '../keep-out.mjs';
import { seconds, readRangeUri } from '../time.mjs';
import { doubtsOf, unsureOf } from '../footage/doubt.mjs';
import { answersTold } from '../clip-questions/told.mjs';
import { clipLine, knownOfClip } from '../known.mjs';
import { copyOf } from '../copies.mjs';
import { wordsOfClip } from '../words-read.mjs';
import { numbersBeside } from '../clip-numbers.mjs';
import { placementOf } from '../levels.mjs';
import { heard, hears } from '../own-film.mjs';
import { firstAssets, projectForAgent } from '../read-budget.mjs';
import { CEILING, asItGoes, firstOf, fitAnswer, restOf, splitMore } from '../read-parts.mjs';
import { pageOf } from '../footage/short.mjs';
import { plainLabels } from '../footage/common.mjs';
import { notLookedIn } from '../not-looked.mjs';
import { clipsWhen } from '../clip-when.mjs';
import { damageSaid, damagedIn } from '../damaged.mjs';
import { deriveCameraMotionFacts, deriveShotFramingFacts, deriveVisualQualityFacts, loadRunsIndex } from '../footage-analysis.mjs';
import { BATCH_ID, clampLimit } from '../batches/schema.mjs';
import { batchMetricsOf, taskCountsOf, elapsedSecondsOf } from '../batches/digest.mjs';

const READ_MANY_MAX = 50;
const READ_MANY_DEFAULT_BYTES = CEILING;
const READ_MANY_MAX_BYTES = 1024 * 1024;

export function createUriReader({
  store, ingest, graph, gate, loop, views, need, boundOf, guard, redact, getToolNames,
}) {
  const {
    privateAllowed, heldOf, muted, couldBe, assetView, observationView,
    claimView, refusedRecord, claimWithheld, postView, wordsView, projectView,
  } = views;

  // The film an answer is of, where neither the chat nor the address says it.
  const filmSaid = (res) => res?.project?.id ?? res?.project ?? res?.branch?.project ?? (typeof res?.asset === 'string' ? store.assetPaths(res.asset)[0]?.project : null) ?? null;
  // An answer that names a clip in which somebody asks that it stays out says so first (asks-out.mjs), and before that what of it is not to be used in this
  // film (keep-out.mjs).
  const askedFirst = (project, res) => (typeof project === 'string' ? withKeptOut(store, project, graph.reader(), withAskedOut(store, project, graph.reader(), res)) : res);

  function saidFirst(uri, bound, res) {
    const covers = coveredBy(uri);
    if (!covers.length || / not searched/.test(res.line ?? '')) return res;
    const line = graph.notShared(covers, bound ?? filmIn(uri) ?? filmSaid(res));
    if (!line) return res;
    const { uri: at, ...rest } = res;
    return { uri: at, not_shared: line, ...rest };
  }

  // The shots inside a clip that was edited before, or inside a stretch of it: a piece is best cut within one.
  const shotsIn = (obs, hold, within) => { const shots = shotsTold(obs.find((o) => o.name === SHOTS)?.value, within, hold); return shots ? { shots } : {}; };
  // And what was put on it before it came here, or on that stretch of it.
  const marksOn = (obs, within) => { const words = obs.find((o) => o.name === MARK_WORDS); const on = marksTold(obs.find((o) => o.name === MARKS)?.value ?? null, { words: words && observationView(words, { full: true })?.withheld === undefined ? words.value : null, within }); return on ? { on_the_picture: on } : {}; };
  // Whether what is said in a clip was read yet, beside its lines: no lines are not nobody talking. within: a stretch of it was asked for,
  // and of a clip in which somebody talks elsewhere only that is said.
  const wordsIn = (project, id, lines, within = false) => {
    const words = wordsOfClip(store, project, id); if (!words) return {};
    return { words: within && !lines && words.state === 'talk' ? { state: 'elsewhere', line: 'Somebody talks in this clip, and no words were found in these seconds.' } : words };
  };
  // How well it is known, in the four marks that are never one (known.mjs).
  const knownIn = (project, id) => { const line = project ? clipLine(knownOfClip(store, project, id, graph.reader())) : null; return line ? { known: line } : {}; };
  // A line under which hardly any speech is heard says why it may be none, and one whose words are not sure says so beside it.
  const lineOf = (project, id) => { const doubt = doubtsOf(store, project); return (s) => { if (s.withheld) return { id: s.id, about: s.about, withheld: s.withheld }; const why = doubt(id, s.about.in_s, s.about.out_s); return { id: s.id, about: s.about, text: s.value.text, ...(why ? { doubtful: why } : {}), ...(unsureOf(s.value.clear, why) ? { unsure: unsureOf(s.value.clear, why) } : {}) }; }; };
  const decoded = (s) => { try { return decodeURIComponent(s); } catch { throw new Refusal({ field: 'uri', fix: 'This address is cut0://so-far/<project>, or one of /said, /shots, /tried, /decided, /left after it, as start_here gives it.' }); } };

  // rest: with nothing left out, for the rest of a list; { limit } when that many of it were asked for.
  function readBare(uri, bound, rest = false) {
    checkAddress(uri, getToolNames());
    // With the film before it, as the other addresses have it. One that is no clip of that film is one that is not there.
    const of = /^cut0:\/\/asset\/([^/?]+)\/([^/?]+)$/.exec(uri);
    if (of) {
      const [, named, id] = of; if ((bound && named !== bound) || !ASSET_ID.test(id) || !store.getProject(named) || !hears(named) || !store.inProject(named, id)) throw new Refusal({ field: 'uri', fix: `no asset ${id}.` }, 404);
      return { ...readBare(`cut0://asset/${id}`, bound ?? named, rest), uri };
    }
    gate.uri(uri, bound);
    // The film it is answered for: a run's one, or the one of a chat's that the address is of.
    const film = bound ?? gate.film(uri);
    let m;
    if (uri === 'cut0://projects') return { uri, projects: store.listProjects().filter((p) => hears(p.id)).map((p) => ({ ...p, uri: `cut0://project/${p.id}` })) };
    if ((m = /^cut0:\/\/so-far\/([^/?]+)(?:\/([^/?]+))?(?:\?(.*))?$/.exec(uri))) return { uri, ...loop.soFar(decoded(m[1]), m[2] ?? null, new URLSearchParams(m[3] ?? ''), graph.asking()) };
    if (heard() && uri === 'cut0://identities') return { uri, identities: store.listIdentities().filter((x) => heard().some((f) => x.id === placementOf(store.db, f)?.identity)) };
    if ((m = /^cut0:\/\/project\/([^/?]+)(?:\?limit=(.*))?$/.exec(uri))) {
      const p = store.needProject(m[1]) && store.getProject(m[1]);
      if (m[2] && !/^[1-9]\d{0,6}$/.test(m[2])) throw new Refusal({ field: 'limit', fix: 'limit is a whole number, 1 or more.' });
      const limit = m[2] ? Number(m[2]) : null;
      const fit = (res) => (limit ? firstOf({ ...res, uri: `cut0://project/${p.id}`, assets: firstAssets(res.assets) }, 'assets', limit) : projectForAgent(res, { project: p.id, rest }));
      // Something failed for a tool: the tools are looked at first, so that no tool that is here now
      // is said to be missing.
      if (ingest?.waitsOnTool?.(p.id)) return ingest.look(p.id).then(() => fit(projectView(uri, p)));
      return fit(projectView(uri, p));
    }
    if ((m = /^cut0:\/\/asset\/([^/]+)$/.exec(uri))) {
      const a = ASSET_ID.test(m[1]) ? store.getAsset(m[1]) : null;
      if (!a) throw new Refusal({ field: 'uri', fix: `no asset ${m[1]}.` }, 404);
      const project = film ?? store.assetPaths(a.id)[0]?.project;
      const hold = heldOf(a.id);
      const copy = hold === true ? null : copyOf(store, project, a.id);
      const lost = project ? notLookedIn(store, project, a.id) : null; const broken = project ? damagedIn(store, project).get(a.id) : null;
      const obs = store.listObservations({ asset: a.id, project, full: true }).map((o) => underHold(o, hold, muted)).filter(Boolean);
      const moments = obs.filter((o) => o.name === 'segment.moment').map((o) => ({ id: o.id, in_s: o.about.in_s, out_s: o.about.out_s, why: o.value.why, speech: o.value.speech, uri: `cut0://range/${a.id}/${o.about.in}-${o.about.out}` }));
      const speech = obs.filter((o) => o.name === 'speech.text').map((o) => observationView(o, { full: true })).filter(Boolean);
      return {
        uri, project, asset: assetView(a, project), ...(project && hold !== true ? (({ length_s, taken }) => ({ ...(length_s ? { length_s } : {}), ...(taken ? { taken } : {}) }))(clipsWhen(store, project, graph.reader())(a.id)) : {}), ...(copy ? { copy } : {}), ...(broken ? { damaged: damageSaid(broken) } : {}), ...(lost ? { not_looked_at: lost } : {}), ...knownIn(project, a.id), ...(hold === true ? {} : clockTold(store, project, a.id)), ...answersTold(store, project, a.id, graph.reader()),
        observations: obs.filter((o) => !['segment.moment', 'speech.text'].includes(o.name)).map((o) => observationView(o)).filter(Boolean),
        ...shotsIn(obs, hold), ...marksOn(obs), moments, speech: speech.map(lineOf(project, a.id)), ...wordsIn(project, a.id, speech.length),
        claims: store.listClaims({ project, asset: a.id }).map(claimView).filter(Boolean),
        ...couldBe(project, a.id),
      };
    }
    const [bare, asked] = uri.startsWith('cut0://range/') ? uri.split(/\?(.*)/s) : [uri];
    if ((m = readRangeUri(bare))) {
      const a = ASSET_ID.test(m.asset) ? store.getAsset(m.asset) : null;
      if (!a) throw new Refusal({ field: 'uri', fix: `no asset ${m.asset}.` }, 404);
      const project = film ?? store.assetPaths(a.id)[0]?.project;
      const s = parseSubject(m, { project, getAsset: () => a }, 'uri');
      const lo = seconds(s.about.in).toNumber();
      const hi = seconds(s.about.out).toNumber();
      const hold = heldOf(a.id);
      const query = new URLSearchParams(asked ?? ''); const view = query.get('view');
      if (view !== null && view !== 'clock') throw new Refusal({ field: 'view', fix: 'view is clock: what is said, heard, seen and measured on one time line, a row an instant.' });
      if (view === null && query.has('step')) throw new Refusal({ field: 'step', fix: 'step is how long a row of view=clock is: ?view=clock&step=0.5.' });
      const words = () => store.listOwnerWords({ project, asset: a.id, overlap: [lo, hi] }).map(wordsView).filter(Boolean);
      if (view) return { uri, project, ...tellClock(store, project, a, [round6(lo), round6(hi)], parseClock(query), graph.reader(), { words: words(), address: (from, to) => `${rangeUri(a.id, round6(from), round6(to))}?${query}` }) };
      const obs = store.listObservations({ asset: a.id, project, full: true }).map((o) => underHold(o, hold, muted)).filter(Boolean);
      const within = (t) => t >= lo && t < hi;
      const loud = obs.find((o) => o.name === 'loudness.momentary')?.value;
      const lv = loud ? loud.values.filter((v, k) => within(loud.t0 + k * loud.step - 0.2) && v > -120) : [];
      const mot = obs.find((o) => o.name === 'motion.ydif')?.value;
      const mv = mot ? mot.values.filter((v, k) => k > 0 && within(mot.times[k])) : [];
      const held = obs.find((o) => o.name === 'motion.held')?.value?.frames?.filter((f) => within(f.t)) ?? [];
      const frames = obs.find((o) => o.name === 'vision.frames')?.value?.frames?.filter((f) => within(f.t)) ?? [];
      const sound = obs.find((o) => o.name === 'sound.windows')?.value?.windows?.filter((w) => within(w.t + w.d / 2)) ?? [];
      const overlap = (o) => o.about?.in_s < hi && o.about?.out_s > lo;
      const beats = obs.find((o) => o.name === 'music.beats')?.value;
      const spans = (name) => obs.filter((o) => o.name === name && overlap(o)).map((o) => ({ id: o.id, in_s: o.about.in_s, out_s: o.about.out_s, ...o.value }));
      const vObs = obs.find((o) => o.name === 'vision.frames');
      const fObs = store.settingOf(project, 'vision.faces') === true ? obs.find((o) => o.name === 'vision.faces') : null;
      const mObs = obs.find((o) => o.name === 'motion.ydif');
      const runsIdx = loadRunsIndex(store, project);
      const camMotion = vObs ? deriveCameraMotionFacts(frames, mObs?.value ?? null, a.id, hi, runsIdx.byId.get(vObs.run), mObs ? runsIdx.byId.get(mObs.run) : null, vObs.id, vObs.time).filter((x) => x.from_s < hi && x.to_s > lo) : [];
      const framing = (vObs || fObs) ? deriveShotFramingFacts(frames, (fObs?.value?.frames ?? []).filter((f) => within(f.t)), a.id, hi, vObs ? runsIdx.byId.get(vObs.run) : null, fObs ? runsIdx.byId.get(fObs.run) : null, vObs?.id ?? fObs?.id, vObs?.time ?? fObs?.time).filter((x) => x.from_s < hi && x.to_s > lo) : [];
      const visQuality = vObs ? deriveVisualQualityFacts(frames, a.id, hi, runsIdx.byId.get(vObs.run), vObs.id, vObs.time).filter((x) => x.from_s < hi && x.to_s > lo) : [];
      const rangeAnalyzers = {};
      for (const o of obs) {
        const rm = runsIdx.byId.get(o.run);
        if (rm && !rangeAnalyzers[rm.extractor]) rangeAnalyzers[rm.extractor] = { tool: rm.tool, version: rm.version, run: rm.id, at: rm.time };
      }
      return {
        uri: s.subject, asset: a.id, in: s.about.in, out: s.about.out, in_s: round6(lo), out_s: round6(hi),
        loudness: lv.length ? { max: Math.max(...lv), mean: round6(10 * Math.log10(lv.reduce((x, v) => x + 10 ** (v / 10), 0) / lv.length)), unit: 'LUFS momentary' } : null,
        motion: mv.length ? { mean: round6(mv.reduce((x, v) => x + v, 0) / mv.length), max: Math.max(...mv), held_frames: held } : null,
        ...shotsIn(obs, hold, [lo, hi]), ...marksOn(obs, [lo, hi]),
        camera_motion: camMotion.map((x) => ({ from_s: x.from_s, to_s: x.to_s, label: x.label, raw: x.raw, analyzer: x.analyzer })),
        framing: framing.map((x) => ({ from_s: x.from_s, to_s: x.to_s, label: x.label, raw: x.raw, analyzer: x.analyzer })),
        visual_quality: visQuality.map((x) => ({ from_s: x.from_s, to_s: x.to_s, label: x.label, raw: x.raw, analyzer: x.analyzer })),
        sound: sound.length ? { speech: round6(sound.filter((w) => w.speech >= 0.5).length / sound.length), labels: plainLabels(sound.flatMap((w) => w.top.map((t) => t[0]))).slice(0, 8) } : null,
        vision: frames.length ? { people_max: Math.max(...frames.map((f) => f.people ?? 0)), labels: plainLabels(frames.flatMap((f) => (f.labels ?? []).map((l) => l[0]))).slice(0, 8) } : null,
        moments: obs.filter((o) => o.name === 'segment.moment' && overlap(o)).map((o) => ({ id: o.id, in_s: o.about.in_s, out_s: o.about.out_s, why: o.value.why })),
        music: beats ? { beats: beats.beats.filter(within), downbeats: beats.downbeats.filter(within), sections: spans('music.section'), marks: spans('music.mark') } : null,
        speech: obs.filter((o) => o.name === 'speech.text' && overlap(o)).map((o) => observationView(o, { full: true })).filter(Boolean).map(lineOf(project, a.id)),
        ...wordsIn(project, a.id, obs.some((o) => o.name === 'speech.text' && overlap(o)), true),
        analyzers: rangeAnalyzers,
        claims: store.listClaims({ project, asset: a.id, overlap: [lo, hi] }).map(claimView).filter(Boolean),
        owner_words: words(), ...answersTold(store, project, a.id, graph.reader(), [lo, hi]),
        ...couldBe(project, a.id, [lo, hi]),
      };
    }
    if ((m = /^cut0:\/\/observation\/(o\d+)$/.exec(uri))) {
      const o = store.getObservation(m[1]);
      const refused = refusedRecord(o);
      if (refused === 403) throw new Refusal({ field: 'uri', fix: `${m[1]} is about media the owner holds; it is not shared.` }, 403);
      if (refused) throw new Refusal({ field: 'uri', fix: `no observation ${m[1]}.` }, 404);
      return { uri, observation: observationView(o, { full: true }) };
    }
    if ((m = /^cut0:\/\/claim\/(c\d+)$/.exec(uri))) {
      const refused = refusedRecord(store.getClaim(m[1]));
      if (refused === 403) throw new Refusal({ field: 'uri', fix: `${m[1]} is about media the owner holds; it is not shared.` }, 403);
      if (refused) throw new Refusal({ field: 'uri', fix: `no claim ${m[1]}.` }, 404);
      const c = claimView(store.getClaim(m[1]));
      const current = {};
      for (const [pred, v] of Object.entries(store.currentValues(c.project, c.subject, { classes: ['D', 'P'] }))) {
        const other = store.getClaim(v.claim);
        current[pred] = claimView(other) ? v : { claim: v.claim, ...claimWithheld(other) };
      }
      return { uri, claim: c, verdicts: store.verdictsOn(c.id), current };
    }
    if ((m = /^cut0:\/\/post\/(p\d+)$/.exec(uri))) {
      const p = store.getPost(m[1]);
      if (!p) throw new Refusal({ field: 'uri', fix: `no post ${m[1]}.` }, 404);
      return { uri, post: postView(p) };
    }
    if ((m = /^cut0:\/\/run\/(r\d+)$/.exec(uri))) {
      const r = store.getRun(m[1]);
      const refused = refusedRecord(r);
      if (refused === 403) throw new Refusal({ field: 'uri', fix: `${m[1]} measured media the owner holds; it is not shared.` }, 403);
      if (refused) throw new Refusal({ field: 'uri', fix: `no run ${m[1]}.` }, 404);
      // What was carried over from another file of the recording names that file, unless it is held since. That it was read off
      // the same file in another film is not told: whoever works on one film hears nothing of another.
      const { carried_from: from, read_before: _before, ...params } = r.params ?? {};
      const told = from && from.asset !== r.asset && heldOf(from.asset) !== true;
      return { uri, run: { ...r, params: told ? { ...params, carried_from: from } : params } };
    }
    if ((m = /^cut0:\/\/export\/(x\d+)$/.exec(uri))) {
      const x = store.getExport(m[1]);
      if (!x) throw new Refusal({ field: 'uri', fix: `no export ${m[1]}.` }, 404);
      const { file, ...rest } = x;
      return { uri, export: rest };
    }
    if ((m = /^cut0:\/\/batches\/([^/?]+)(?:\/([^/?]+))?(?:\?(.*))?$/.exec(uri))) {
      const project = checkProjectId(m[1], 'project');
      store.needProject(project);
      const allowPrivate = privateAllowed('P', project);
      const params = new URLSearchParams(m[3] ?? '');
      const visibleAssets = (list) => (Array.isArray(list) ? list.filter((aid) => heldOf(aid) !== true) : undefined);
      const formatBatch = (b, tasks, includeTasks = false) => {
        const metrics = batchMetricsOf(store, b, tasks);
        const base = {
          id: b.id,
          project: b.project,
          title: allowPrivate ? b.title : null,
          status: b.status,
          stop_reason: b.stop_reason,
          pause_reason: b.pause_reason,
          stop_at: b.stop_at,
          started_at: b.started_at,
          ended_at: b.ended_at,
          updated_at: b.updated_at,
          elapsed_s: elapsedSecondsOf(b),
          reported_cost_usd: b.reported_cost_usd,
          limits: b.limits,
          policy: b.policy,
          ...(b.shard ? { shard: b.shard } : {}),
          active_runs: metrics.active_runs,
          shards_done: metrics.shards_done,
          shards_total: metrics.shards_total,
          clips_done: metrics.clips_done,
          clips_total: metrics.clips_total,
          eta_s: metrics.eta_s,
          counts: taskCountsOf(tasks, b),
          progress: metrics.progress,
        };
        if (includeTasks) {
          base.tasks = tasks.map((t) => ({
            key: t.key,
            idx: t.idx,
            scene: t.scene ?? null,
            mode: t.mode,
            status: t.status,
            attempts: t.attempts,
            run: t.run ?? null,
            exports: t.exports,
            cost_usd: t.cost_usd,
            after: t.after,
            ...(t.shard_assets ? { shard_assets: visibleAssets(t.shard_assets) } : {}),
            ...(allowPrivate ? { text: t.text, ...(t.held ? { held: t.held } : {}) } : {}),
            progress: store.getProgress?.('batch_task', `${b.id}:${t.key}`) ?? null,
            started_at: t.started_at,
            ended_at: t.ended_at,
            updated_at: t.updated_at,
          }));
        }
        return base;
      };
      if (m[2]) {
        if (!BATCH_ID.test(m[2])) throw new Refusal({ field: 'uri', fix: `invalid batch id ${m[2]}.` });
        const b = store.getBatch(m[2]);
        if (!b || b.project !== project) throw new Refusal({ field: 'uri', fix: `no batch ${m[2]} in project ${project}.` }, 404);
        const tasks = store.listBatchTasks(b.id);
        return { uri, project, batch: formatBatch(b, tasks, true) };
      }
      const limit = clampLimit(params.get('limit'), 50, 200);
      const statusParam = params.get('status');
      const rows = store.listBatches({ project, ...(statusParam ? { status: statusParam.split(',').filter(Boolean) } : {}), limit });
      const tasksByBatch = store.listBatchTasksFor(rows.map((b) => b.id));
      const batches = rows.map((b) => formatBatch(b, tasksByBatch.get(b.id) ?? [], false));
      return { uri, project, progress: store.batchProgressSummary?.(project) ?? null, batches };
    }
    const story = graph.read(uri, bound, rest);
    if (story) return story;
    throw new Refusal({ field: 'uri', fix: `${uri} is not a cut0 address this door knows. Try "cut0://projects".` }, 404);
  }

  // An address, with what was left out of its answer for a switch of the owner's, said first: a long
  // answer is cut at its end. That there is no such record says it too, alike whether one is kept back.
  function readUri(uri, bound = null) {
    const refused = (e) => {
      const line = e instanceof Refusal && e.status === 404 ? graph.notShared(coveredBy(uri, { missing: true }), bound ?? filmIn(uri)) : null;
      throw line ? new Refusal(e.problems.map((p, i) => (i ? p : { ...p, fix: `${p.fix} ${line}` })), 404) : e;
    };
    // As much as a chat takes whole, unless it says how many it wants; or what was left out of an answer.
    const more = splitMore(uri);
    const at = more?.uri ?? uri;
    const fit = (r) => { const film = bound ?? filmIn(at) ?? filmSaid(r); const said = askedFirst(film, saidFirst(at, bound, numbersBeside(store, film, /^cut0:\/\/([a-z-]+)/.exec(at)?.[1], r))); return more ? restOf(said, { ...more, limit: more.limit ?? pageOf(at, more.path) }) : /[?&]limit=/.test(at) ? said : fitAnswer(said, at); };
    let res;
    try { res = readBare(at, bound, more ?? false); } catch (e) { refused(e); }
    return typeof res?.then === 'function' ? res.then(fit, refused) : fit(res);
  }

  async function read_many(ctx, a = {}) {
    need(ctx, 'read');
    const bad = unknownFields(a, ['uris', 'max_bytes'], { what: 'read_many' });
    if (bad.length) throw new Refusal(bad);
    if (!Array.isArray(a.uris) || a.uris.length < 1 || a.uris.length > READ_MANY_MAX) {
      throw new Refusal({ field: 'uris', fix: `uris must be a list of 1 to ${READ_MANY_MAX} cut0:// addresses.` });
    }
    for (let i = 0; i < a.uris.length; i++) {
      if (typeof a.uris[i] !== 'string' || !a.uris[i].startsWith('cut0://')) {
        throw new Refusal({ field: `uris[${i}]`, fix: 'each entry in uris must be a cut0:// address.' });
      }
    }
    let maxBytes = READ_MANY_DEFAULT_BYTES;
    if (a.max_bytes !== undefined) {
      if (!Number.isInteger(a.max_bytes) || a.max_bytes < 1024 || a.max_bytes > READ_MANY_MAX_BYTES) {
        throw new Refusal({ field: 'max_bytes', fix: `max_bytes must be a whole number from 1024 to ${READ_MANY_MAX_BYTES}.` });
      }
      maxBytes = a.max_bytes;
    }
    const bound = boundOf(ctx);
    const results = [];
    let usedBytes = 0;
    let truncated = false;
    let okCount = 0;
    let errorCount = 0;
    for (const uri of a.uris) {
      let entry;
      try {
        const raw = await readUri(uri, bound);
        entry = { uri, ok: true, data: guard(raw) };
      } catch (e) {
        if (e instanceof Refusal) {
          const safe = redact(e);
          entry = { uri, ok: false, status: safe.status, error: 'refused', problems: safe.problems };
        } else {
          throw e;
        }
      }
      const entryBytes = Buffer.byteLength(asItGoes(entry), 'utf8');
      if (usedBytes + entryBytes > maxBytes) {
        truncated = true;
        break;
      }
      usedBytes += entryBytes;
      results.push(entry);
      if (entry.ok) okCount += 1;
      else errorCount += 1;
    }
    const omitted = a.uris.length - results.length;
    return {
      requested: a.uris.length,
      returned: results.length,
      ok_count: okCount,
      error_count: errorCount,
      truncated,
      omitted,
      bytes: usedBytes,
      max_bytes: maxBytes,
      results,
      line: `Read ${okCount} of ${a.uris.length} URIs${errorCount ? ` (${errorCount} refused)` : ''}${truncated ? ` (truncated at ${usedBytes} bytes; ${omitted} omitted)` : ''}.`,
    };
  }

  return { readUri, read_many, askedFirst };
}
