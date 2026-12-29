// Clip reference and suggested owner-action validation for runner answers.
import { rangeUrisIn } from '../time.mjs';
import { parseSubject } from '../records.mjs';
import { cap } from '../runner-stream.mjs';
import { RUN_ID } from './prompts.mjs';

const SUGGEST_OPS = new Set([
  'story_pick', 'hold_answer', 'hold_lift', 'hold_decline', 'version',
  'note', 'tag', 'untag', 'scene', 'precedent', 'project_title', 'project_premise', 'reveal', 'allow',
  'run', 'run_go', 'run_decline', 'run_pick',
]);

export function createSuggestHelper({ store, door, q, getAsset }) {
  function clipOf(run, uri) {
    const range = rangeUrisIn(uri)[0];
    if (!range) return null;
    try {
      const s = parseSubject(range.uri, { project: run.project, getAsset: getAsset(run.project) }, 'clip');
      return s.about?.in ? s.subject : null;
    } catch { return null; }
  }

  // Validate and normalize a suggested owner act from an answer so the board can offer it as a chip.
  // Enforces project boundary, known op whitelist, valid targets inside run.project, and path scrubbing.
  function suggestOf(run, raw) {
    if (!raw || typeof raw !== 'object') return null;
    const bodyIn = raw.body && typeof raw.body === 'object' && !Array.isArray(raw.body) ? raw.body : null;
    const op = typeof (bodyIn?.op ?? raw.op) === 'string' ? String(bodyIn?.op ?? raw.op).trim() : '';
    if (!SUGGEST_OPS.has(op)) return null;
    if (bodyIn?.project !== undefined && bodyIn.project !== null && bodyIn.project !== run.project) return null;

    const cleanStr = (v, max = 300) => {
      if (typeof v !== 'string') return null;
      const t = door.scrub(v).replace(/\s+/g, ' ').trim();
      return t ? cap(t, max) : null;
    };
    const project = run.project;
    const target = {};
    const body = { op, project };

    const checkBranchId = (v) => {
      if (typeof v !== 'string' || !/^b\d{1,12}$/.test(v)) return null;
      const br = store.getBranch(v);
      return br && br.project === project ? br : null;
    };
    const checkSceneRef = (v) => {
      if (typeof v !== 'string' || !v.trim()) return null;
      const s = store.sceneFor(project, v.trim());
      return s?.id ? s : null;
    };
    const checkAssetId = (v) => (typeof v === 'string' && /^a[0-9a-f]{16}$/.test(v) && store.inProject(project, v) ? v : null);
    const checkRunId = (v) => {
      if (typeof v !== 'string' || !RUN_ID.test(v)) return null;
      const sr = q.start.get(v);
      return sr && sr.project === project ? sr : null;
    };

    if (op === 'story_pick') {
      const choice = typeof bodyIn?.choice === 'string' ? bodyIn.choice.trim() : '';
      const option = typeof bodyIn?.option === 'string' ? bodyIn.option.trim() : '';
      if (!choice || !option) return null;
      if (/^d\d{1,12}$/.test(choice)) {
        const d = store.getDecision(choice);
        if (!d || d.project !== project) return null;
        if (!d.options.some((o) => o.id === option)) return null;
        if (d.scene) target.scene = d.scene;
      } else if (choice.startsWith('versions:')) {
        const sc = checkSceneRef(choice.slice('versions:'.length));
        const br = checkBranchId(option);
        if (!sc || !br || br.scene !== sc.id) return null;
        target.scene = sc.id;
        target.branch = br.id;
      } else {
        return null;
      }
      target.choice = choice;
      target.option = option;
      body.choice = choice;
      body.option = option;
      const text = cleanStr(bodyIn?.text, 500);
      if (text) body.text = text;
    } else if (['hold_answer', 'hold_lift', 'hold_decline'].includes(op)) {
      const br = checkBranchId(bodyIn?.branch);
      if (!br) return null;
      target.branch = br.id;
      if (br.scene) target.scene = br.scene;
      body.branch = br.id;
      if (op === 'hold_answer') {
        const opt = typeof bodyIn?.option === 'string' && bodyIn.option.trim() ? bodyIn.option.trim() : null;
        const text = cleanStr(bodyIn?.text, 500);
        if (!opt && !text) return null;
        if (opt) { target.option = opt; body.option = opt; }
        if (text) body.text = text;
      } else {
        const text = cleanStr(bodyIn?.text, 500);
        if (text) body.text = text;
      }
    } else if (op === 'version') {
      const sc = checkSceneRef(bodyIn?.scene);
      if (!sc || sc.id === 'film') return null;
      target.scene = sc.id;
      body.scene = sc.id;
      if (bodyIn?.parent !== undefined) {
        const par = checkBranchId(bodyIn.parent);
        if (!par) return null;
        target.branch = par.id;
        body.parent = par.id;
      }
      const label = cleanStr(bodyIn?.label, 120);
      const direction = cleanStr(bodyIn?.direction, 300);
      if (label) body.label = label;
      if (direction) body.direction = direction;
      if (typeof bodyIn?.state === 'string' && ['not built', 'building', 'done'].includes(bodyIn.state)) body.state = bodyIn.state;
      if (typeof bodyIn?.planned_s === 'number' && Number.isFinite(bodyIn.planned_s) && bodyIn.planned_s > 0) body.planned_s = bodyIn.planned_s;
    } else if (op === 'note') {
      const seq = checkAssetId(bodyIn?.sequence);
      const t = typeof bodyIn?.t === 'number' && Number.isFinite(bodyIn.t) && bodyIn.t >= 0 ? bodyIn.t : null;
      const text = cleanStr(bodyIn?.text, 500);
      if (!seq || t === null || !text) return null;
      target.sequence = seq;
      target.t = t;
      body.sequence = seq;
      body.t = t;
      body.text = text;
    } else if (op === 'tag' || op === 'untag') {
      const aid = checkAssetId(bodyIn?.asset);
      const tag = cleanStr(bodyIn?.tag, 64);
      if (!aid || !tag) return null;
      target.asset = aid;
      target.tag = tag;
      body.asset = aid;
      body.tag = tag;
    } else if (op === 'scene') {
      const action = typeof bodyIn?.action === 'string' ? bodyIn.action.trim() : '';
      if (!['add', 'rename', 'divide', 'merge', 'order', 'planned_after'].includes(action)) return null;
      body.action = action;
      if (bodyIn?.scene !== undefined) {
        const sc = checkSceneRef(bodyIn.scene);
        if (!sc) return null;
        target.scene = sc.id;
        body.scene = sc.id;
      }
      const name = cleanStr(bodyIn?.name, 120);
      if (name) body.name = name;
      if (typeof bodyIn?.planned_after === 'string') body.planned_after = bodyIn.planned_after;
    } else if (op === 'precedent') {
      const kind = typeof bodyIn?.kind === 'string' ? bodyIn.kind.trim() : '';
      if (!['note', 'rule', 'rejection', 'ask'].includes(kind)) return null;
      const text = cleanStr(bodyIn?.text, 500);
      if (!text) return null;
      body.kind = kind;
      body.text = text;
      if (bodyIn?.scene !== undefined) {
        const sc = checkSceneRef(bodyIn.scene);
        if (!sc) return null;
        target.scene = sc.id;
        body.scene = sc.id;
      }
    } else if (op === 'project_title') {
      const title = cleanStr(bodyIn?.title, 120);
      if (!title) return null;
      body.title = title;
    } else if (op === 'project_premise') {
      const premise = cleanStr(bodyIn?.premise, 400);
      if (!premise) return null;
      body.premise = premise;
    } else if (op === 'reveal') {
      const choice = typeof bodyIn?.choice === 'string' ? bodyIn.choice.trim() : '';
      if (!choice) return null;
      if (/^d\d{1,12}$/.test(choice)) {
        const d = store.getDecision(choice);
        if (!d || d.project !== project) return null;
        if (d.scene) target.scene = d.scene;
      } else if (choice.startsWith('versions:')) {
        const sc = checkSceneRef(choice.slice('versions:'.length));
        if (!sc) return null;
        target.scene = sc.id;
      } else if (choice.startsWith('run:')) {
        if (!checkRunId(choice.slice('run:'.length))) return null;
      } else {
        return null;
      }
      target.choice = choice;
      body.choice = choice;
    } else if (op === 'allow') {
      const ruling = typeof bodyIn?.ruling === 'string' && /^t\d{1,12}$/.test(bodyIn.ruling) ? bodyIn.ruling : null;
      const p = ruling ? store.getPrecedent(ruling) : null;
      if (!p || p.project !== project) return null;
      target.ruling = ruling;
      body.ruling = ruling;
      if (bodyIn?.for === 'good') body.for = 'good';
      else if (bodyIn?.run) {
        if (!checkRunId(bodyIn.run)) return null;
        target.run = bodyIn.run;
        body.run = bodyIn.run;
      } else return null;
    } else if (op === 'run') {
      const mode = bodyIn?.mode === 'ask' ? 'ask' : 'agent';
      const text = cleanStr(bodyIn?.text, 1000);
      if (!text) return null;
      body.mode = mode;
      body.text = text;
      if (bodyIn?.scene !== undefined) {
        const sc = checkSceneRef(bodyIn.scene);
        if (!sc || sc.id === 'film') return null;
        target.scene = sc.id;
        body.scene = sc.id;
      }
      const rawVer = bodyIn?.branch ?? bodyIn?.version;
      if (rawVer !== undefined) {
        const br = checkBranchId(rawVer);
        if (!br) return null;
        target.branch = br.id;
        target.version = br.id;
        if (!target.scene && br.scene && br.scene !== 'film') { target.scene = br.scene; body.scene = br.scene; }
        body.branch = br.id;
      }
    } else if (op === 'run_go' || op === 'run_decline' || op === 'run_pick') {
      const sr = checkRunId(bodyIn?.run);
      if (!sr) return null;
      target.run = sr.lane;
      body.run = sr.lane;
      if (op === 'run_pick') {
        const ver = typeof bodyIn?.version === 'string' && /^x\d{1,12}$/.test(bodyIn.version) ? bodyIn.version : null;
        const ex = ver ? store.getExport(ver) : null;
        if (!ex || ex.project !== project) return null;
        target.version = ex.id;
        body.version = ex.id;
      }
    }

    const defaultLabel = () => {
      if (op === 'story_pick') return `Pick ${target.option}`;
      if (op === 'hold_lift') return `Lift hold on ${target.branch}`;
      if (op === 'hold_decline') return `Decline ${target.branch}`;
      if (op === 'hold_answer') return `Answer hold on ${target.branch}`;
      if (op === 'version') return `Plan version on ${target.scene}`;
      if (op === 'run') return `Run agent${target.scene ? ` on ${target.scene}` : ''}`;
      if (op === 'note') return `Add note at ${target.t} s`;
      if (op === 'tag') return `Tag ${target.tag}`;
      if (op === 'untag') return `Remove tag ${target.tag}`;
      if (op === 'reveal') return `Reveal ${target.choice}`;
      if (op === 'run_go') return `Start ${target.run}`;
      if (op === 'run_decline') return `Decline ${target.run}`;
      if (op === 'run_pick') return `Pick ${target.version}`;
      return op.replace(/_/g, ' ');
    };
    const label = cleanStr(raw.label ?? bodyIn?.label, 100) ?? defaultLabel();
    return { op, label, target, body };
  }

  return { clipOf, suggestOf };
}
