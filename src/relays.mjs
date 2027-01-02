// What a voice other than the owner's may write, and what it may never change: a lane's own records,
// the lead's, a run's, and the owner's words a lane relays from chat. A relay only makes things
// stricter, and it never replaces what the owner set. Two rules, held here for every such write, in
// the store as the event is written (store.mjs append), whatever door or tool it came by:
//   - owned: a write that would replace or retire a record the owner set (an identity, an outlet, a
//     placement, a precedent or a level record of the owner's) is refused;
//   - reach: a write of a kind that can change what a standing no or a check applies to is applied
//     and its works are read again: if a check or a no that held there no longer holds, it is
//     refused and nothing is written.
// Each kind below says whether it can change that reach, and why. A kind an agent or a relay can
// write that is not listed here is refused (test/relays.test.mjs keeps the list whole).
import { Refusal } from './refusal.mjs';
import { createChecks } from './learning.mjs';
import { createRulings } from './rulings.mjs';
import { ownerSceneLock } from './scenes.mjs';

const one = (p) => (p ? [p] : []);
export const RELAY_WRITES = Object.freeze({
  // Can change what a standing no or a check applies to: read again after the write.
  precedent: { reach: true, fields: ['kind', 'supersedes', 'decision', 'branches'], why: 'a reversal, a supersede or a newer ruling on the same decision or versions ends the no it replaces', works: (env) => one(env.project) },
  placement: { reach: true, fields: ['identity', 'outlet'], why: 'which identity and outlet a work is in says which identity and outlet checks reach it', works: (env, p) => one(p.project) },
  override: { reach: true, fields: ['rule', 'project', 'outlet', 'retire'], why: 'an override sets a check aside in one work or in the works of one outlet', works: (env, p, db) => {
    if (env.project) return [env.project];
    const outlet = p.outlet ?? (p.retire ? db.prepare('SELECT outlet FROM level_records WHERE id = ?').get(p.retire)?.outlet : null);
    return outlet ? db.prepare('SELECT project FROM placements WHERE outlet = ?').all(outlet).map((r) => r.project) : [];
  } },
  // Cannot.
  identity: { reach: false, fields: ['title', 'about'], why: 'a brand\'s name and words; checks reach by its id, which does not change' },
  outlet: { reach: false, fields: ['platform', 'title', 'url'], why: 'an outlet keeps its identity, and checks reach it by its id' },
  arc: { reach: false, why: 'where an identity is headed, in words' },
  series: { reach: false, why: 'a series of an identity, in words' },
  reference: { reach: false, why: 'a look book entry' },
  fact: { reach: false, why: 'a platform fact with its source: not the owner\'s taste, kept current by a newer one' },
  setup: { reach: false, why: 'a setup a work opens' },
  payoff: { reach: false, why: 'pays off a setup' },
  lift_proposal: { reach: false, why: 'asks the owner to lift a precedent; only the owner lifts' },
  conflict: { reach: false, why: 'lists two rules that disagree, for the owner' },
  check_proposal: { reach: false, why: 'suggests a check to the owner; it changes nothing until the owner makes it a check' },
  decision: { reach: false, why: 'a question with options; a no keeps the options it named, a newer decision on the same choice included' },
  branch: { reach: false, why: 'a new version, never changed; one that answers a turned-down option is held by that no too' },
  version_state: { reach: false, why: 'updates a version\'s build state, built seconds, current row or hold; never replaces a state set by the owner' },
  concept: { reach: false, why: 'an editing concept' },
  concept_link: { reach: false, why: 'links two concepts' },
  step: { reach: false, why: 'a step of an edit' },
  action: { reach: false, why: 'an action of a step' },
  guide: { reach: false, why: 'a Final Cut Pro guide' },
  practice: { reach: false, why: 'how a guide\'s step went' },
  answer: { reach: false, why: 'the owner\'s answer to a lane\'s question, in words' },
  owner_words: { reach: false, why: 'the owner\'s words, kept as words' },
  claim: { reach: false, why: 'a claim about a range' },
  post: { reach: false, why: 'a post on the board' },
  checkpoint: { reach: false, why: 'a lane\'s own place' },
  export: { reach: false, why: 'an export, written after the owner\'s noes are tested' },
  hold: { reach: false, why: 'holds media back from agents; only the owner releases a hold' },
  token: { reach: false, why: 'a lane token, within its minter\'s scopes' },
  revoke: { reach: false, why: 'ends a token' },
  project: { reach: false, why: 'a new work' },
  folder: { reach: false, why: 'a footage folder of a work' },
  scene_proposal: { reach: false, why: 'asks the owner to change the scenes; only the owner accepts, and scenes never change what the film plays' },
  film_parts: { reach: false, why: 'groups Final Cut projects into scenes and versions before the owner arranges the film; never replaces the owner\'s scenes' },
  thread: { reach: false, why: 'a thread across scenes, with its notes; a no on a version or a check does not follow threads' },
  prior_route: { reach: false, why: 'records an earlier whole-film route and its pieces; a lane never changes or ends a prior route set by the owner' },
  project_premise: { reach: false, why: 'a one-sentence premise for the film; never replaces a premise set by the owner' },
  story_plan: { reach: false, why: 'story and songs plan for the film; never replaces a plan confirmed by the owner' },
  story_way: { reach: false, why: 'one way to tell the film, beside the others; never changes one the owner made, or their choice' },
  happening: { reach: false, why: 'what happens in clips filmed in one go, and which belong together; never replaces what the owner wrote or put together' },
  range_fact: { reach: false, why: 'a canonical range fact on a clip interval; never supersedes a range fact set by the owner' },
  range_fact_check: { reach: false, why: 'confirms or disputes another lane\'s range fact; never changes a range fact set or verified by the owner' },
  agent_ask_reply: { reach: false, why: 'records that a lane answered an owner ask' },
});
// The owner's alone (the store refuses them from any other voice): what they change is the owner's.
export const OWNER_ONLY = Object.freeze(['verdict', 'comment', 'setting', 'passkey', 'check', 'connector', 'lift', 'run_decision', 'allow', 'role_merge', 'reveal', 'scene', 'scene_work', 'listen_decision', 'connect', 'disconnect', 'batch', 'asset_tag', 'project_title', 'version_hold', 'note_status', 'agent_ask', 'person_name', 'person_link', 'place_name', 'asset_label', 'clip_answer', 'clock']);
// What the relay tool takes, and the kind it writes.
export const RELAY_TOOL = Object.freeze({
  precedent: 'precedent', verdicts: 'precedent', practice: 'practice', identity: 'identity', outlet: 'outlet', placement: 'placement', override: 'override',
  arc: 'arc', series: 'series', reference: 'reference', post: 'answer', text: 'owner_words',
});

const STRICTER = 'a relay only makes things stricter: the owner changes it on the board.';

export function relayGuard(store) {
  const db = store.db;
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  let held = null;
  const rulings = () => {
    if (!held) {
      const checks = createChecks({ store });
      held = { checks, rulings: createRulings({ store, checks }) };
    }
    return held;
  };
  // What holds in a work: its standing checks, and each enforced no with what holds it.
  const snapshot = (project) => rulings().rulings.holdingSnapshot(project);
  const lostSince = (snap) => rulings().rulings.holdingLost(snap);
  // The record of the owner's a write would replace or retire, as words, or null.
  function owned(kind, p, env) {
    const by = (sql, id) => (typeof id === 'string' && get(sql, id)?.author === 'owner' ? id : null);
    if (kind === 'identity' && by('SELECT author FROM identities WHERE id = ?', p.id)) return `identity ${p.id}`;
    if (kind === 'outlet' && by('SELECT author FROM outlets WHERE id = ?', p.id)) return `outlet ${p.id}`;
    if (kind === 'placement' && by('SELECT author FROM placements WHERE project = ?', p.project)) return `the placement of work ${p.project}`;
    if (kind === 'project_premise') {
      const proj = p.project ?? env?.project;
      if (typeof proj === 'string') {
        const row = get('SELECT premise, premise_by_type FROM projects WHERE id = ?', proj);
        if (row?.premise !== null && row?.premise !== undefined && row?.premise_by_type === 'owner') {
          return `the premise of work ${proj}`;
        }
      }
    }
    if (kind === 'story_plan') {
      const proj = p.project ?? env?.project;
      if (typeof proj === 'string') {
        const row = get('SELECT status, actor_type FROM story_plans WHERE project = ?', proj);
        if (row?.status === 'confirmed' || row?.actor_type === 'owner') {
          return `the story and songs plan of work ${proj}`;
        }
      }
    }
    if (kind === 'story_way' && typeof env?.ref === 'string') {
      const row = get('SELECT actor_type, steps FROM story_ways WHERE project = ? AND id = ?', env.project, env.ref);
      if (!['choose', 'answer'].includes(p.action) && (row?.actor_type === 'owner' || JSON.parse(row?.steps ?? '[]').some((s) => s.by === 'owner'))) return `story ${env.ref}`;
      const chosen = get('SELECT actor_type, story FROM story_choices WHERE project = ?', env.project);
      if (chosen?.actor_type === 'owner' && (p.action === 'choose' || (p.action !== 'answer' && chosen.story === env.ref))) return 'the story they chose';
    }
    if (kind === 'range_fact' && typeof p.supersedes === 'string') {
      const row = get('SELECT actor_type FROM range_facts WHERE id = ?', p.supersedes);
      if (row?.actor_type === 'owner') return `range fact ${p.supersedes}`;
    }
    if (kind === 'range_fact_check' && typeof p.fact === 'string') {
      const row = get('SELECT actor_type, checked_by_type FROM range_facts WHERE id = ?', p.fact);
      if (row?.actor_type === 'owner' || row?.checked_by_type === 'owner') return `range fact ${p.fact}`;
    }
    if (kind === 'film_parts') {
      const proj = p.project ?? env?.project;
      const touched = [
        ...(Array.isArray(p.patch?.end) ? p.patch.end.map((e) => e?.id) : []),
        ...(Array.isArray(p.patch?.set) ? p.patch.set.map((s) => s?.id) : []),
        ...(Array.isArray(p.patch?.move) ? p.patch.move.map((m) => m?.id) : []),
        ...(Array.isArray(p.patch?.current) ? p.patch.current.map((c) => c?.scene) : []),
        ...(Array.isArray(p.touched_scenes) ? p.touched_scenes : []),
      ].filter((x) => typeof x === 'string' && x && !x.startsWith('new:'));
      if (typeof proj === 'string') {
        const locked = ownerSceneLock(db, proj, touched);
        if (locked) return locked;
      }
    }
    if (kind === 'version_state' && typeof p.branch === 'string') {
      const b = get('SELECT author FROM branches WHERE id = ?', p.branch);
      if (b?.author === 'owner') return `version ${p.branch}`;
      const bs = get('SELECT owner_event FROM branch_states WHERE branch = ?', p.branch);
      if (bs && bs.owner_event !== null) return `the state of version ${p.branch}`;
      if (b && b.author !== env.actor) {
        const isCriticHold = Object.keys(p).every((k) => k === 'branch' || k === 'held' || k === 'held_options' || k === 'held_about')
          && typeof p.held === 'string' && p.held.length > 0
          && get('SELECT role FROM role_joins WHERE lane = ? ORDER BY event DESC LIMIT 1', env.actor)?.role === 'critic';
        if (!isCriticHold) {
          throw new Refusal({ field: 'branch', fix: `version ${p.branch} is ${b.author}'s: a lane updates only versions it authored.` }, 403);
        }
      }
    }
    if (kind === 'prior_route' && typeof p.route === 'string') {
      const r = get('SELECT author FROM prior_routes WHERE id = ?', p.route);
      if (r?.author === 'owner') return `prior route ${p.route}`;
      if (r && r.author !== env.actor) {
        throw new Refusal({ field: 'route', fix: `prior route ${p.route} is ${r.author}'s: a lane changes only the prior routes it made.` }, 403);
      }
    }
    for (const id of [p.retire, ...[].concat(p.supersedes ?? [])]) {
      if (by('SELECT author FROM level_records WHERE id = ?', id) || by('SELECT author FROM precedents WHERE id = ?', id)) return id;
    }
    return null;
  }
  return {
    // Before an event of a voice other than the owner's: refuses what it may never write, and
    // returns what to read again after it, or null.
    before(env, kind, p) {
      if (env.type !== 'agent') return null;
      const w = RELAY_WRITES[kind];
      if (!w) throw new Refusal({ field: kind, fix: `${kind} is not a record cut0 lets a lane or a relay write.` }, 403);
      const mine = owned(kind, p ?? {}, env);
      if (mine) throw new Refusal({ field: kind, fix: `${mine} was set by the owner, and a relay never replaces what the owner set: ${STRICTER}` }, kind === 'film_parts' ? 409 : 422);
      if (!w.reach) return null;
      const works = [...new Set(w.works(env, p ?? {}, db))];
      return works.length ? { kind, works, was: works.map(snapshot) } : null;
    },
    // After it is applied, in the same transaction: refused, and so not written, when a check or a
    // no that held in one of its works no longer holds.
    after(watch) {
      if (!watch) return;
      watch.works.forEach((project, i) => {
        const lost = lostSince(watch.was[i]);
        if (lost.length) throw new Refusal({ field: watch.kind, fix: `this would end what holds in work ${project}: ${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ', ...' : ''}. A ${watch.kind} from a lane or a relay never loosens a standing no or a check: ${STRICTER}` });
      });
    },
  };
}
