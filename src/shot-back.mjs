// Asking for a shot back. A version lost a shot or cut it short, and the owner wants exactly that shot
// again: one owner action, ask_agent with shot_back, says which. cut0 works out the rest (the clip, the
// range, where it stood, why it was there) and sends the ask to the lane that made the version; when
// no lane did (a version read from a followed folder), or the lane has gone, whoever reads the film's
// brief next gets it (agent-asks.mjs).
//
//   {"op": "ask_agent", "project", "shot_back": {"version": "b14", "from": "b12", "shot": 3}}
//     version  the version that lost the shot or cut it short
//     from     the version the shot was in; left out, the version that one was made from
//     shot     its number there
//   or  {"version": "b14", "check": "q7"}: a shot he keeps that the version breaks, by the keep's id
//
// cut0 closes the ask itself when a later version of the part plays the whole range again, whoever made
// it and however it came in. What a lane answers meanwhile is kept beside the ask and closes nothing.
//
// Why the shot was there: an agent reads the reason of a version made in cut0 as it may read that
// version. The words of a followed version file are the owner's side alone, so an agent gets the
// place in the file, unless the owner sends the words himself (shot_back.why).
import { DAEMON, Refusal, checkProjectId, isStr, requestMeta, unknownFields } from './refusal.mjs';
import { HELD } from './graph/schema.mjs';
import { recordUnderHold } from './holds.mjs';
import { FILM } from './scenes.mjs';
import { checkTargetLane } from './agent-asks.mjs';
import { roleKey } from './roles.mjs';
import { shownIn, HIDDEN } from './reasons.mjs';
import { matchShots } from './work-folders/changes.mjs';

const TEXT_MAX = 4000;
const WHY_MAX = 2000;
const r2 = (x) => Math.round(x * 100) / 100;

// keeps: what keeps.mjs knows of versions (shotsFor, shotsAt, holding, newestIn, lastWith, relation,
// sceneOf, changedAfter, standingOne, versionIn, viewFor, followed()).
export function createShotBack({ store, keeps }) {
  const no = (field, fix, status) => { throw new Refusal({ field, fix }, status); };
  const at = (name) => `shot_back.${name}`;
  // The shot an ask is for, in the shape keeps.mjs measures a kept shot in.
  const rangeOf = (a) => ({ id: a.id, event: a.shot_back.at ?? Number(a.id.slice(1)), asset: a.shot_back.clip, in_s: a.shot_back.in_s, out_s: a.shot_back.out_s, from: { version: a.shot_back.from, shot: a.shot_back.shot } });

  function draft(input, request) {
    const project = input.project;
    checkProjectId(project, 'project');
    store.needProject(project);
    const bad = unknownFields(input, ['op', 'project', 'shot_back', 'text', 'class', 'lane', 'role'], { what: 'ask_agent with shot_back' });
    if (bad.length) throw new Refusal(bad);
    const want = input.shot_back;
    if (!want || typeof want !== 'object' || Array.isArray(want)) no('shot_back', 'shot_back says which shot: {"version": the version that lost it, "from": the version it was in, "shot": its number there}.');
    const odd = unknownFields(want, ['version', 'from', 'shot', 'check', 'why'], { what: 'shot_back' });
    if (odd.length) throw new Refusal(odd);
    if (input.text !== undefined && (!isStr(input.text) || !input.text.trim() || input.text.length > TEXT_MAX)) no('text', `text is the owner's own words, up to ${TEXT_MAX} characters. Leave it out when there are none.`);
    if (want.why !== undefined && (!isStr(want.why) || !want.why.trim() || want.why.length > WHY_MAX)) no(at('why'), `why is the reason to send with the shot, up to ${WHY_MAX} characters. Leave it out when there is none.`);
    if (input.class !== undefined && !['D', 'P'].includes(input.class)) no('class', 'class is "D" (shared with agents) or "P" (private until share.private is on).');

    const lost = keeps.versionIn(project, want.version, at('version'));
    const now = keeps.shotsFor(project, lost.id);
    if (!now) no(at('version'), `cut0 cannot read the shots of ${lost.id}, so it cannot tell what it lost: ask in words instead.`);
    let from;
    let shot;
    let then = null;
    let range;
    if (want.check !== undefined) {
      if (want.from !== undefined || want.shot !== undefined) no(at('check'), 'give check, or from and shot, not both.');
      keeps.standingOne(project, want.check, at('check'));
      const c = keeps.standing(project).find((x) => x.id === want.check);
      // No other version holds it, and he kept it from this one: its file changed since.
      const last = keeps.lastWith(project, c, lost);
      const stood = last ?? (c.from?.version === lost.id ? lost : null);
      if (!stood) no(at('check'), `no version cut0 can read holds ${want.check}, so cut0 cannot say where the shot stood: give from and shot.`);
      from = stood;
      shot = last ? keeps.holding(project, c, stood.id).shot : c.from.shot;
      if (!last) then = c.event;
      range = { asset: c.asset, in_s: c.in_s, out_s: c.out_s };
    } else {
      const before = want.from ?? keeps.followed()?.beforeOf(project, lost.id) ?? lost.parent;
      if (!before) no(at('from'), `cut0 does not know which version ${lost.id} was made from: give from, the version the shot was in.`);
      from = keeps.versionIn(project, before, at('from'));
      const was = keeps.shotsFor(project, from.id);
      if (!was) no(at('from'), `cut0 cannot read the shots of ${from.id}: ask in words instead.`);
      if (!Number.isInteger(want.shot) || want.shot < 1) no(at('shot'), `shot is the number of the shot in ${from.id}, from 1.`);
      shot = want.shot;
      const s = was.shots.find((x) => x.index === shot);
      if (!s) no(at('shot'), `${from.id} has no shot ${shot} that cut0 can read; it has ${was.shots.length}.`);
      if (!s.asset || typeof s.in !== 'number' || typeof s.out !== 'number') no(at('shot'), `cut0 does not have the clip and range of shot ${shot} of ${from.id}, so it could not tell when it is back: ask in words instead.`);
      range = { asset: s.asset, in_s: s.in, out_s: s.out };
    }
    if (!recordUnderHold(range, store.heldOf(range.asset))) no(at('shot'), 'you hold this clip back from agents, so none could put the shot back: let the clip go first.', 409);

    const probe = { id: `ask ${range.asset} ${range.in_s} ${range.out_s}`, ...range };
    const is = keeps.holding(project, probe, lost.id);
    if (is.state === 'kept') no(at('version'), `${lost.id} plays this shot already, as shot ${is.shot}.`, 409);
    const scene = keeps.sceneOf(lost);
    const newest = keeps.newestIn(project, scene);
    const later = newest && newest.id !== lost.id ? keeps.holding(project, probe, newest.id) : null;
    if (later?.state === 'kept') no(at('version'), `${newest.id}, the newest version of this part, plays this shot again, as shot ${later.shot}.`, 409);
    const twin = store.openShotAsks(project).find((a) => (a.scene ?? FILM) === scene && a.shot_back.clip === range.asset && a.shot_back.in_s === range.in_s && a.shot_back.out_s === range.out_s);
    if (twin) no('shot_back', `you asked for this shot back already (${twin.id}), and it is still open.`, 409);

    // To the lane he names, else the one that made the version.
    const lane = input.lane !== undefined && input.lane !== null ? checkTargetLane(input.lane) : null;
    if (input.role !== undefined && input.role !== null && (!isStr(input.role) || !roleKey(input.role))) no('role', 'role is the role name or key to address.');
    const role = isStr(input.role) ? roleKey(input.role) : null;
    const maker = lane || role || keeps.followed()?.versionOf(project, lost.id) ? null : laneOf(lost);
    const state = is.state;
    return {
      kind: 'agent_ask', project, ref_prefix: 'k', about: null, class: input.class ?? 'D',
      payload: {
        text: input.text?.trim() ?? `Put back shot ${shot} of ${from.id}, which ${lost.id} ${state === 'gone' ? 'lost' : 'cut short'}.`,
        ...(lane ?? maker ? { lane: lane ?? maker } : {}), ...(role ? { role } : {}), ...(scene === FILM ? {} : { scene }), branch: lost.id,
        shot_back: { clip: range.asset, in_s: range.in_s, out_s: range.out_s, from: from.id, shot, ...(then ? { at: then } : {}), state, ...(want.check ? { check: want.check } : {}), ...(want.why ? { why: want.why.trim() } : {}) },
        request: requestMeta(request),
      },
    };
  }
  // The agent lane that made a version, or null for one the owner or cut0 itself wrote.
  const laneOf = (b) => { try { return checkTargetLane(b.author); } catch { return null; } };

  // An ask's shot as one reader may see it; null for an ask that asks no shot back.
  function shown(project, reader, ask) {
    const s = ask?.shot_back;
    if (!s) return null;
    const { told, whatIs, named, labelOf } = keeps.viewFor(project, reader).say;
    const c = rangeOf(ask);
    const lostId = ask.branch;
    if (!told(c)) return { ...HELD, state: s.state, line: 'The owner asks for a shot back whose clip they now hold back from agents: say so, and ask them.' };
    // The shot is numbered in the version it was in as that stood when he asked.
    const was = keeps.shotsAt(project, s.from, s.at ?? Number(ask.id.slice(1)));
    const now = keeps.shotsFor(project, lostId);
    const is = now ? keeps.holding(project, c, lostId) : null;
    // Where it goes in the version that lost it: after the nearest shot before it that is still there.
    let after = null;
    if (was && now && is.state === 'gone') {
      const to = matchShots(now.shots, was.shots);
      const i = was.shots.findIndex((x) => x.index === s.shot);
      const still = new Map(to.map((j, k) => [j, k]).filter(([j]) => j !== null));
      after = 0;
      for (let j = i - 1; j >= 0; j--) if (still.has(j)) { after = now.shots[still.get(j)].index; break; }
    }
    const what = whatIs(c);
    const why = whyOf(project, reader, s, was?.shots.find((x) => x.index === s.shot) ?? null);
    const place = after === null ? null : after ? `after shot ${after} of ${named(lostId)}` : `at the start of ${named(lostId)}`;
    return {
      clip: s.clip, in_s: s.in_s, out_s: s.out_s, what, state: s.state, ...(s.check ? { check: s.check } : {}),
      stood: { version: s.from, label: labelOf(s.from), shot: s.shot, of: was?.shots.length ?? null },
      lost_in: { version: lostId, label: labelOf(lostId), shot: is?.state === 'shortened' ? is.shot : null, after_shot: after }, ...why,
      line: `Put this shot back whole: ${what ? `${what}, ` : ''}${r2(s.in_s)} to ${r2(s.out_s)} s of ${s.clip}${place ? `, ${place}` : is?.state === 'shortened' ? `, which shot ${is.shot} of ${named(lostId)} cuts short` : ''}. It stood as shot ${s.shot} of ${named(s.from)}.${typeof why.why === 'string' && why.why !== HIDDEN ? ` Why it was there: "${why.why}"` : ''}${why.why_at ? ` ${why.why_at}` : ''} The ask closes by itself when a version of this part plays it again.`,
    };
  }
  // Why the shot was there: { why, why_of: 'shot' | 'version' | 'owner', why_at? }.
  // shot: the shot as it stood when he asked, where the version is followed from a file.
  function whyOf(project, reader, s, shot) {
    if (s.why) return { why: s.why, why_of: 'owner' };
    const filed = keeps.followed()?.whyOf(project, s.from, s.shot, shot);
    if (filed !== undefined && filed !== null) {
      if (reader.owner) return { why: filed.text, why_of: 'shot' };
      return { why: null, why_of: 'shot', ...(filed.text ? { why_at: `The version file of ${s.from} says why, at shot ${s.shot}.` } : {}) };
    }
    const b = store.getBranch(s.from);
    if (!b) return { why: null, why_of: null };
    const text = reader.owner ? (shownIn(store, project).branch(b.id) ? b.why ?? b.rationale ?? null : HIDDEN) : reader.why?.(b) ?? null;
    return { why: text, why_of: text === null ? null : 'version' };
  }

  // A version that appeared or changed, against the shots asked back: each one it plays whole again
  // closes its ask. Returns the ids closed.
  function found(project, id) {
    const open = store.openShotAsks(project);
    const b = open.length ? store.getBranch(id) : null;
    if (!b || b.project !== project) return [];
    const closed = [];
    for (const a of open) {
      if (!keeps.relation(project, a.scene ?? FILM, keeps.sceneOf(b)) || !keeps.changedAfter(b, a.event)) continue;
      const h = keeps.holding(project, rangeOf(a), id);
      if (h?.state !== 'kept') continue;
      const by = keeps.followed()?.versionOf(project, id) ? null : b.author === 'owner' ? 'owner' : laneOf(b);
      store.shotFound(DAEMON, project, a.id, { ref: id, by, note: `${id} plays the shot again, as shot ${h.shot}.` });
      closed.push(a.id);
    }
    return closed;
  }

  return { draft, shown, found };
}
