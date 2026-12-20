// What the owner did on a film, each act as a plain fact: what it was done to, with what cut0 measured
// about it, and what stood beside it that he did not choose. act-records.mjs says which acts there
// are and how each is named.
//
//   a kept shot       its length, what is seen and heard in it, where it sits; the shots around it
//   a locked part     the version as it stood; the versions of that part there were
//   a shot asked back the same as a kept shot; what took its place
//   a pick            the version or option; how each one passed over differs from it, in numbers
//   a verdict         the version and his word for it; the version it was made from
//   a dropped suggestion   the rule it would have been
//   a name for a clip      his name; what cut0 called it
//
// cut0 draws nothing from them: no taste, no pattern, no score. An agent reads them, thinks, and may
// suggest a rule that cites at least three (check_proposals with acts, learning.mjs); he decides.
//
// The read gives an agent what the door would give it of each thing named here and no more: the films
// its token reaches, no held media, no speech and no private words the owner does not share. A fact
// that rests on something this reader may not have is left out, and the read says that something was
// left out: not what, not how much. Numbers are of a version as it stood when he acted.
//
//   read("cut0://acts/<project>?kind=&before=&limit=")             an agent's read, newest first
//   GET /api/board/acts?project=<id>&kind=&before=&limit=          the owner's, the same with all in it
import { Refusal, checkProjectId, singleLine } from './refusal.mjs';
import { underHold } from './holds.mjs';
import { FILM } from './scenes.mjs';
import { MEASURES, integrated } from './learning.mjs';
import { ACT_KINDS, FEWEST_ACTS, actsIn, lengthsOf } from './act-records.mjs';
import { inPlaceOf, keepsOf, holdingOf, OWNER_READER } from './keeps.mjs';
import { matchShots, changesOf, removedOf } from './work-folders/changes.mjs';
import { saidWhen, versionShotsOf } from './version-shots.mjs';
import { buildClipLabel, sureOf } from './clip-labels.mjs';
import { canSeeClass, canSeeSpeech, cleanLabel, SOUND_EVENT_FLOOR, VISION_LABEL_FLOOR } from './footage/common.mjs';
import { heardKey } from './own-film.mjs';

export const ACTS_DEFAULT = 20;
export const ACTS_MOST = 50;
// How many versions a pick or a lock names beside the one he chose, the newest first.
const MOST_BESIDE = 4;
// How many of the shots he keeps are asked how long they are, the newest first.
const MOST_KEPT = 1000;
// The most labels of what is seen and heard in a shot, and the longest text taken from one.
const MOST_WORDS = 5;
const TEXT_MAX = 200;
// Two lists of shots are matched one by one only while that is cheap.
const MOST_PAIRS = 1e6;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const num = (x) => typeof x === 'number' && Number.isFinite(x);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const some = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && !v.length)));

const memo = new WeakMap();
// The one reader of his acts of a store.
export function actsOf(store) {
  let a = memo.get(store);
  if (!a) { a = createActs({ store }); memo.set(store, a); }
  return a;
}

function createActs({ store }) {
  const db = store.db;
  const keeps = keepsOf(store);
  const plays = versionShotsOf(store);
  const q = {
    run: db.prepare('SELECT run FROM observations WHERE project = ? AND asset = ? AND name = ? ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC LIMIT 1'),
    rows: db.prepare('SELECT class, in_s, out_s, value FROM observations WHERE project = ? AND asset = ? AND name = ? AND run = ? ORDER BY event DESC LIMIT 2000'),
    decision: db.prepare('SELECT class, scene, data FROM decisions WHERE id = ?'),
    precedent: db.prepare('SELECT project, class, data FROM precedents WHERE id = ?'),
    before: db.prepare('SELECT id FROM branches WHERE project = ? AND scene = ? AND event < ? AND id <> ? ORDER BY event DESC LIMIT ?'),
    type: db.prepare('SELECT type FROM assets WHERE id = ?'),
    standing: db.prepare("SELECT data FROM checks WHERE project = ? AND status = 'standing' AND measure = 'shot.kept'"),
  };

  // ---------- one reader ----------

  // One answer's eyes: what this reader may have, and whether anything was left out of it.
  function eyes(project, reader) {
    const e = {
      project, owner: !!reader.owner, left: false,
      leave() { e.left = true; return null; },
      seen: (cls) => reader.owner || (cls !== 'N' && !!reader.seen(project, cls ?? 'D')) || !!e.leave(),
      shown: (asset, from = null, to = null) => reader.owner || !!reader.shown({ asset, in_s: from, out_s: to }) || !!e.leave(),
      hold: (asset) => (reader.owner ? null : store.heldOf(asset)),
      speech: (cls) => canSeeSpeech(reader, project, cls) || !!e.leave(),
      fact: (cls) => canSeeClass(reader, project, cls),
      words: (a) => (a.words === null || a.words === undefined ? null : e.seen(a.words_class) ? a.words : null),
    };
    return e;
  }
  // Answers are kept until the log moves on. What a reader may have hangs on the film's settings and
  // holds, which are in the log, and on the classes its token is capped to.
  let kept = { head: null, by: new Map() };
  function once(key, reader, project, f) {
    const head = store.head().hash;
    if (kept.head !== head || kept.by.size > 500) kept = { head, by: new Map() };
    const k = `${reader.owner ? 'O' : [reader.seen(project, 'D'), reader.seen(project, 'P'), !!reader.speechSeen?.(project, 'P')].map(Number).join('') + heardKey()}\0${project}\0${key}`;
    if (!kept.by.has(k)) kept.by.set(k, f());
    return kept.by.get(k);
  }

  // ---------- what cut0 measured of a range of a clip ----------

  function observed(project, asset, name, hold) {
    const run = q.run.get(project, asset, name)?.run;
    if (!run) return [];
    return q.rows.all(project, asset, name, run)
      .map((r) => underHold({ name, run, class: r.class, about: { in_s: r.in_s, out_s: r.out_s }, value: parse(r.value) }, hold)).filter((o) => o?.value);
  }
  const top = (counts, most) => [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, most).map(([k]) => k);
  // { clip, in_s, out_s, length_s, seen, people, shows, framing, camera, heard, loudness_lufs, said }:
  // each only when cut0 measured it. Null when the clip is held back from this reader.
  function measured(e, asset, from, to, length = to - from) {
    if (!e.shown(asset, from, to)) return null;
    const hold = e.hold(asset);
    const of = (name) => observed(e.project, asset, name, hold);
    const within = (r) => (r.about.in_s ?? 0) < to && (r.about.out_s ?? Infinity) > from;
    const open = (o) => e.fact(o.class) || !!e.leave();

    const frames = of('vision.frames').filter(open).flatMap((o) => o.value.frames ?? []).filter((f) => f.t >= from - 0.5 && f.t <= to + 0.5);
    const labels = new Map();
    for (const f of frames) for (const l of f.labels ?? []) {
      const [name, score] = Array.isArray(l) ? l : [l?.label, l?.score ?? l?.confidence];
      if (typeof name === 'string' && score >= VISION_LABEL_FLOOR) labels.set(cleanLabel(name), (labels.get(cleanLabel(name)) ?? 0) + Number(score));
    }
    const people = frames.length ? Math.max(...frames.map((f) => Math.max(Number(f.people) || 0, Number(f.faces) || 0))) : null;

    // Of several descriptions over the range, the one about the least else.
    const shot = of('vlm.shot').filter((o) => within(o) && open(o)).sort((a, b) => ((a.about.out_s ?? 1e9) - (a.about.in_s ?? 0)) - ((b.about.out_s ?? 1e9) - (b.about.in_s ?? 0)))[0]?.value ?? {};
    const text = (s) => singleLine(typeof s === 'string' ? s : '', TEXT_MAX) || null;

    const sounds = new Map();
    for (const w of of('sound.windows').filter(open).flatMap((o) => o.value.windows ?? [])) {
      if (!(w.t < to && w.t + (w.d || 1) > from)) continue;
      for (const [name, score] of w.top ?? []) if (score >= SOUND_EVENT_FLOOR) sounds.set(cleanLabel(name), (sounds.get(cleanLabel(name)) ?? 0) + 1);
    }
    const loud = of('loudness.momentary').filter((o) => Array.isArray(o.value.values) && open(o))[0]?.value;
    const lufs = loud ? integrated([{ m: { ...loud, values: loud.values.map((x) => x ?? -Infinity) }, a: from, b: to }]) : null;

    const lines = of('speech.text').filter(within).sort((a, b) => a.about.in_s - b.about.in_s);
    const said = lines.length && e.speech(lines[0].class) ? text(lines.map((o) => o.value.text).filter(Boolean).join(' ')) : null;
    return some({
      clip: asset, in_s: r2(from), out_s: r2(to), length_s: r2(length), seen: top(labels, MOST_WORDS), people: people || null, shows: text(shot.shot_description) ?? text(shot.action),
      framing: text(shot.framing), camera: text(shot.camera_motion), heard: top(sounds, MOST_WORDS), loudness_lufs: lufs === null ? null : r1(lufs), said,
    });
  }

  // ---------- a version as it stood ----------

  // How long a shot plays: its place in the film when the file gives one, else its source range.
  const lengthOf = (s, frame) => (s.rec && frame > 0 ? (s.rec[1] - s.rec[0]) * frame : num(s.in) && num(s.out) ? s.out - s.in : null);
  // Its shots as they were at an event, each with `at_s` (where it starts) and `told` (whether this
  // reader may have what it plays).
  function stood(e, id, event) {
    const v = keeps.shotsAt(e.project, id, event);
    if (!v) return null;
    let at = 0;
    const shots = v.shots.map((s) => {
      const length = lengthOf(s, v.frame);
      const out = { ...s, length, at_s: at, told: !s.asset || e.shown(s.asset, s.in ?? null, s.out ?? null) };
      at = at === null || length === null ? null : at + length;
      return out;
    });
    return { shots, frame: v.frame, length: at };
  }
  const spread = (shots) => {
    const l = shots.filter((s) => s.told && s.length !== null).map((s) => s.length).sort((a, b) => a - b);
    if (!l.length) return {};
    const mid = (l.length - 1) / 2;
    return { shortest_s: r2(l[0]), middle_s: r2((l[Math.floor(mid)] + l[Math.ceil(mid)]) / 2), longest_s: r2(l.at(-1)) };
  };
  const branchOf = (e, id) => { const b = id ? store.getBranch(id) : null; return b && b.project === e.project && e.seen(b.class) ? b : null; };
  // A version in numbers, as it stood: { version, label, shots, length_s, shortest_s, middle_s,
  // longest_s, changed_since? }, or null when this reader may not have it.
  function numbers(e, id, event) {
    const b = branchOf(e, id);
    if (!b) return null;
    const v = stood(e, id, event);
    const since = plays.changedSince(id, saidWhen(event));
    return some({ version: id, label: b.label, shots: v?.shots.length, length_s: v && v.length !== null ? r2(v.length) : null, ...(v ? spread(v.shots) : {}), changed_since: since?.at });
  }
  // Another version against the one he chose: how many shots both play, and what only one of them does.
  function against(e, id, chosen, event) {
    const [a, b] = [stood(e, chosen, event), stood(e, id, event)].map((v) => v && { ...v, shots: v.shots.filter((s) => s.told) });
    if (!a || !b || a.shots.length * b.shots.length > MOST_PAIRS) return {};
    const to = matchShots(a.shots, b.shots);
    const did = changesOf(a.shots, b.shots, to, a.frame > 0 ? a.frame : 0.05);
    const n = (f) => did.filter(f).length;
    return {
      against_chosen: {
        in_both: n((c) => c.change !== 'new'), only_in_chosen: n((c) => c.change === 'new'), only_here: removedOf(b.shots, to).length,
        ...some({ trimmed: n((c) => c.change === 'trimmed' || c.trimmed) || null, moved: n((c) => c.change === 'moved') || null }),
      },
      compare: `cut0://compare/${e.project}/${id}/${chosen}`,
    };
  }
  const partOf = (e, scene) => {
    if (!scene || scene === FILM) return { part: 'the whole film' };
    const r = store.sceneRow(e.project, scene);
    return some({ part: scene, part_name: r && e.seen(r.class) ? r.name : null });
  };
  const named = (v) => `"${v.label}" (${v.version})`;
  const told = (v) => (v.shots === undefined ? 'cut0 cannot read its shots' : `${plural(v.shots, 'shot')}${v.length_s === undefined ? '' : `, ${v.length_s} s`}${v.middle_s === undefined ? '' : `, middle shot ${v.middle_s} s`}`);

  // ---------- each act ----------

  // A fact of one act, or null when this reader may not have the thing itself.
  const FACTS = {
    kept_shot(e, a) {
      const c = a.check;
      const shot = measured(e, c.asset, c.in_s, c.out_s);
      if (!shot) return null;
      // One nothing holds any more is his act, and speaks for no suggestion.
      const gone = keeps.stillHeld(e.project, a.id) ? null : { held: false };
      const lost = gone ? ' No version holds it now, so no suggestion may cite it.' : '';
      const b = branchOf(e, c.from?.version);
      const v = b ? stood(e, b.id, a.event) : null;
      const i = v ? v.shots.findIndex((s) => s.index === c.from.shot) : -1;
      if (i < 0) return { shot, ...gone, line: `Kept a ${c.least_s ? 'moment' : 'shot'} of ${shot.length_s} s.${lost}` };
      const his = new Set(q.standing.all(e.project).map((r) => parse(r.data)?.from).filter((f) => f?.version === b.id).map((f) => f.shot));
      const rest = v.shots.filter((s) => !his.has(s.index));
      const near = (s) => (s?.told && s.length !== null ? { shot: s.index, length_s: r2(s.length) } : null);
      return {
        shot, at: some({ version: b.id, label: b.label, shot: c.from.shot, of: v.shots.length, at_s: v.shots[i].at_s === null ? null : r2(v.shots[i].at_s), of_s: v.length === null ? null : r2(v.length), ...partOf(e, b.scene) }),
        beside: some({ shots_not_kept: rest.length, ...spread(rest), before: near(v.shots[i - 1]), after: near(v.shots[i + 1]) }),
        ...gone, line: `Kept shot ${c.from.shot} of ${v.shots.length} of "${b.label}" (${b.id}): ${shot.length_s} s.${lost}`,
      };
    },
    locked_part(e, a) {
      const v = numbers(e, a.check.version, a.event);
      if (!v) return null;
      const part = partOf(e, a.check.scene);
      return { ...part, version: v, beside: others(e, a, a.check.scene, v.version), line: `Locked ${part.part_name ?? part.part} as it stands in ${named(v)}: ${told(v)}.` };
    },
    asked_back(e, a) {
      const s = a.shot_back;
      const shot = measured(e, s.clip, s.in_s, s.out_s);
      if (!shot) return null;
      const [from, lost] = [branchOf(e, s.from), branchOf(e, a.branch)];
      const was = from ? stood(e, from.id, s.at ?? a.event) : null;
      const now = lost ? stood(e, lost.id, a.event) : null;
      return {
        shot, ...(was ? { at: { version: from.id, label: from.label, shot: s.shot, of: was.shots.length, ...partOf(e, from.scene) } } : {}),
        ...(lost ? { lost_in: { version: lost.id, label: lost.label, how: s.state === 'gone' ? 'gone' : 'cut short' } } : {}),
        ...(was && now ? { beside: instead(e, s, was, now, lost) } : {}),
        line: `Asked back ${was ? `shot ${s.shot} of "${from.label}" (${from.id})` : 'a shot'}, ${shot.length_s} s${lost ? `, which "${lost.label}" (${lost.id}) ${s.state === 'gone' ? 'lost' : 'cut short'}` : ''}.`,
      };
    },
    picked(e, a) {
      const d = a.decision ? q.decision.get(a.decision) : null;
      if (d && !e.seen(d.class)) return null;
      const options = d ? parse(d.data)?.options ?? [] : (a.branches ?? a.options ?? []).map((id) => ({ id, label: id, branch: a.branches ? id : null }));
      const versionOf = (o) => (d ? plays.branchOfOption(e.project, a.decision, d.scene ?? a.scene, o) : o.branch);
      const why = (id) => a.rejected.find((r) => r.option === id)?.reason ?? null;
      const one = options.find((o) => o.id === a.pick) ?? { id: a.pick, label: a.pick };
      const id = versionOf(one);
      const part = a.scene ? partOf(e, a.scene) : {};
      const question = d ? parse(d.data)?.question ?? null : a.question;
      if (!id) {
        return { ...part, ...some({ question }), option: one.label, beside: options.filter((o) => o !== one).slice(0, 20).map((o) => some({ option: o.label, reason: why(o.id) })), line: `Picked "${one.label}"${options.length > 1 ? ` over ${plural(options.length - 1, 'other option')}` : ''}.` };
      }
      const v = numbers(e, id, a.event);
      if (!v) return null;
      const over = options.filter((o) => o !== one).map((o) => ({ o, id: versionOf(o) }));
      const beside = over.map(({ o, id: x }) => (x ? (() => { const n = numbers(e, x, a.event); return n && some({ ...n, ...against(e, x, id, a.event), reason: why(o.id) }); })() : some({ option: o.label, reason: why(o.id) }))).filter(Boolean);
      const list = beside.slice(-MOST_BESIDE).reverse();
      return {
        ...part, ...some({ question }), version: v, beside: list, ...(beside.length > list.length ? { beside_more: beside.length - list.length } : {}),
        line: `Picked ${named(v)}: ${told(v)}${list.length ? `; passed over ${list.map((x) => (x.version ? `${named(x)}: ${told(x)}` : `"${x.option}"`)).join('; ')}` : ''}.`,
      };
    },
    gave_verdict(e, a) {
      const v = numbers(e, a.branch, a.event);
      if (!v) return null;
      const b = store.getBranch(a.branch);
      const made = b.parent ? numbers(e, b.parent, a.event) : null;
      const beside = made ? [{ ...made, ...against(e, made.version, v.version, a.event) }] : others(e, a, b.scene, v.version, 1);
      return { ...partOf(e, b.scene), verdict: a.verdict, version: v, beside, line: `Gave ${named(v)} the verdict "${a.verdict}": ${told(v)}.` };
    },
    dropped_suggestion(e, a) {
      if (a.of === 'lift_proposal') {
        const t = q.precedent.get(a.precedent);
        const text = t && e.seen(t.class) ? parse(t.data)?.text ?? null : null;
        return text ? { suggested: { rule: text, reach: a.level }, line: `Dropped the suggestion that the rule "${singleLine(text, 80)}" reaches further.` } : null;
      }
      const says = MEASURES[a.measure]?.says(a.condition ?? {}) ?? a.measure;
      return { suggested: { measure: a.measure, condition: a.condition, says }, line: `Dropped the suggested rule: ${says}.` };
    },
    corrected_label(e, a) {
      if (!e.seen(a.class)) return null;
      const hold = e.hold(a.asset);
      if (hold) return e.leave();
      const of = (name) => observed(e.project, a.asset, name, hold)[0]?.value;
      const counts = new Map();
      for (const w of of('sound.windows')?.windows ?? []) { const x = w.top?.[0]?.[0]; if (x && x !== 'silence') counts.set(x, (counts.get(x) ?? 0) + 1); }
      const pictures = of('vision.frames');
      const was = buildClipLabel({ type: q.type.get(a.asset)?.type ?? 'video', visionLabels: pictures ? sureOf(pictures.frames) : of('vision.labels')?.labels ?? [], visionPeopleMax: of('vision.people')?.max ?? 0, soundEvents: top(counts, 2) });
      const before = was.label_source === 'analysis' ? was.label : null;
      return { clip: a.asset, label: a.label, beside: some({ label_by_cut0: before }), line: `Named a clip "${a.label}"${before ? `; cut0 called it "${before}"` : ''}.` };
    },
  };
  // The versions of a part there were at an act, beside the one he chose.
  function others(e, a, scene, chosen, most = MOST_BESIDE) {
    return q.before.all(e.project, scene ?? FILM, a.event, chosen, most).map((r) => { const n = numbers(e, r.id, a.event); return n && { ...n, ...against(e, r.id, chosen, a.event) }; }).filter(Boolean);
  }
  // What took the place of a shot a version lost, or what it left of one it cut short. Of a version
  // read from a followed file an agent gets a shot's number and length (keeps.mjs).
  function instead(e, s, was, now, lost) {
    if (s.state !== 'gone') {
      const h = holdingOf({ asset: s.clip, in_s: s.in_s, out_s: s.out_s }, now.shots, { within: now.frame > 0 ? now.frame : 0.05 });
      return h.held ? { left_of_it: { shot: h.shot, length_s: r2(h.held[1] - h.held[0]) } } : {};
    }
    const i = was.shots.findIndex((x) => x.index === s.shot);
    const at = i < 0 ? null : inPlaceOf(now.shots, was.shots, i);
    const x = at === null ? null : now.shots[at];
    if (!x || !x.told) return {};
    const full = x.asset && num(x.in) && num(x.out) && (e.owner || !keeps.filedShots(e.project, lost.id)) ? measured(e, x.asset, x.in, x.out, x.length ?? undefined) : null;
    return { in_its_place: some({ shot: x.index, ...(full ?? { length_s: x.length === null ? null : r2(x.length) }) }) };
  }

  const factOf = (e, a) => {
    if (a.class !== 'D' && !e.seen(a.class)) return null;
    const f = FACTS[a.kind](e, a);
    if (!f) return e.leave();
    const { line, ...rest } = f;
    return { id: a.id, act: a.kind, time: a.time, ...rest, ...some({ words: e.words(a) }), line };
  };

  // Whether this reader may have an act at all: what it may cite.
  function mayCite(project, reader, a) {
    return reader.owner || once(`cite ${a.id}`, reader, project, () => !!factOf(eyes(project, reader), a));
  }

  // How long the shots he keeps are, those this reader may have and something still holds.
  function keptLengths(e) {
    return lengthsOf(actsIn(db, e.project, { kind: 'kept_shot', limit: MOST_KEPT }).filter((a) => keeps.holdsAct(e.project, a) && e.shown(a.check.asset, a.check.in_s, a.check.out_s)));
  }

  // ---------- the read ----------

  function read(project, reader = OWNER_READER, { kind = null, before = null, limit = ACTS_DEFAULT } = {}) {
    return once(`${kind ?? ''}\0${before ?? ''}\0${limit}`, reader, project, () => {
      const e = eyes(project, reader);
      const acts = [];
      let at = before;
      let more = true;
      // On past the ones this reader may not have, so a page says as much as it can.
      while (acts.length < limit && more) {
        const got = actsIn(db, project, { before: at, limit: limit + 1, kind });
        more = got.length > limit;
        for (const a of got.slice(0, limit)) {
          if (acts.length === limit) { more = true; break; }
          at = a.event;
          const f = factOf(e, a);
          if (f) acts.push(f);
        }
      }
      const kept = before === null && (kind === null || kind === 'kept_shot') ? keptLengths(e) : null;
      const query = (o) => Object.entries(o).filter(([, v]) => v !== null).map(([k, v]) => `${k}=${v}`).join('&');
      return {
        project, acts, ...(kept ? { kept_lengths: kept } : {}), left_out: e.left, ...(more ? { next: `cut0://acts/${project}?${query({ kind, limit: limit === ACTS_DEFAULT ? null : limit, before: at })}` } : {}),
        line: `${acts.length ? `${plural(acts.length, 'act')} of the owner's on this film, newest first${more ? '; next has the ones before' : ''}.` : 'Nothing the owner did on this film yet that counts here: no shot kept, part locked, shot asked back, version picked or judged, suggestion dropped or clip named.'}${e.left ? ' Something was left out: it rests on what the owner does not share.' : ''}`,
        use: `These are facts, not his taste: cut0 draws nothing from them. Where ${FEWEST_ACTS} or more point the same way, you may suggest a rule that cites them: propose check_proposals with acts, a list of their ids. A length that none of the shots you cite has needs a why: say where the number comes from. He decides.`,
      };
    });
  }

  function asked(query, what) {
    const bad = [...query.keys()].find((k) => !['kind', 'before', 'limit'].includes(k));
    if (bad) throw new Refusal({ field: bad, fix: `unknown query parameter ${JSON.stringify(bad)} on ${what}: give kind, before and limit.` });
    const out = {};
    const whole = (k, lo, hi, fix) => {
      const v = query.get(k);
      if (v === null || v === '') return;
      const n = Number(v);
      if (!Number.isInteger(n) || n < lo || n > hi) throw new Refusal({ field: k, fix });
      out[k] = n;
    };
    whole('limit', 1, ACTS_MOST, `limit is a whole number from 1 to ${ACTS_MOST}.`);
    whole('before', 1, Number.MAX_SAFE_INTEGER, 'before is the number the last page gave in next.');
    const kind = query.get('kind');
    if (kind) {
      if (!ACT_KINDS.includes(kind)) throw new Refusal({ field: 'kind', fix: `kind is one of ${ACT_KINDS.join(', ')}.` });
      out.kind = kind;
    }
    return out;
  }
  function route(p, query) {
    if (p !== '/api/board/acts') return undefined;
    const project = query.get('project');
    checkProjectId(project, 'project');
    store.needProject(project);
    const rest = new URLSearchParams(query);
    rest.delete('project');
    const r = read(project, OWNER_READER, asked(rest, 'acts'));
    return { ...r, ...(r.next ? { next: `/api/board/acts?project=${project}&${r.next.split('?')[1]}` } : {}) };
  }
  return { read, asked, mayCite, route };
}
