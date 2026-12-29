// Runner mode/phase configuration, model routing, system prompts, and CLI argument builders.
import { GUIDE_MS } from '../fcp/guides.mjs';
import { PREFIX, PLAN_LINES, cap } from '../runner-stream.mjs';

export const MODES = { ask: 'Ask', agent: 'Agent' };
// What each phase may do. Ask and plan only look; make proposes and exports.
export const PHASES = {
  ask: { scopes: ['read'], tools: ['find', 'read', 'brief'] },
  plan: { scopes: ['read'], tools: ['find', 'read', 'brief'] },
  make: { scopes: ['read', 'propose', 'export'], tools: ['find', 'read', 'brief', 'propose', 'export_fcpxml'] },
};
export const RUN_BUDGET = { posts_per_hour: 0, claims_per_hour: 500, calls_per_minute: 120 };
// The most versions one run makes unless the owner sets run.versions_max: the board shows up to
// four versions of a scene side by side.
export const DEFAULT_VERSIONS_MAX = 4;
// Time limits in seconds: ask, plan, agent (the make phase), the guide of a run's version, and how
// soon the owner's read makes again a guide that was not made.
export const DEFAULT_LIMITS = { ask: 300, plan: 300, agent: 900, guide: GUIDE_MS / 1000, again: 60 };
export const DEFAULT_BATCH_MAX_RUNS = 4;

export const TEXT_MAX = 4000;
export const PLAN_MAX = 1000;
export const STDERR_KEEP = 4000;
export const RUN_ID = /^run-[1-9]\d{0,8}$/;
export const TEAM_ID = /^team-[1-9]\d{0,8}$/;
export const ASK_THREAD_ID = /^(?!th\d+$)[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
export const VERSION_REF_ID = /^(?:b|x)\d{1,12}$/;
export const MODEL = /^[A-Za-z0-9][A-Za-z0-9._[\]-]{0,79}$/;
export const TOUCHED_MAX = 200;
export const HISTORY_TURNS_MAX = 8;
const HISTORY_CHARS_MAX = 6000;
const OPEN_NOTES_MAX = 12;
const OPEN_NOTES_CHARS_MAX = 2400;

export const PHASE_MODELS = Object.freeze({
  tiered: Object.freeze({ ask: 'haiku', plan: 'haiku', make: 'sonnet' }),
});

export function resolvePhaseModel(settings = {}, { phase, explicit = null, fallback = null, profileRouting = null } = {}) {
  if (typeof explicit === 'string' && MODEL.test(explicit)) return explicit;
  const perPhase = settings?.[`run.model_${phase}`];
  if (typeof perPhase === 'string' && MODEL.test(perPhase)) return perPhase;
  const routing = settings?.['run.model_routing'] ?? profileRouting;
  if (routing === 'tiered' && PHASE_MODELS.tiered[phase]) return PHASE_MODELS.tiered[phase];
  return typeof fallback === 'string' && MODEL.test(fallback) ? fallback : null;
}

const NO_EXTRAS = 'Do not suggest anything the owner did not ask for.';
export const SYSTEM = {
  ask: [
    'You are cut0\'s Ask agent. The owner asked a question about their video project. Answer it from what cut0 holds, with cut0\'s tools only (find, read, brief).',
    'You cannot change anything, and you never see footage, frames or file paths: only measurements, records and ids.',
    'Before each tool call, say in one short sentence what you will look up and why.',
    'Your last message: the answer in one line first.',
    'Then, when a range of the owner\'s footage shows it, a line "Clip: cut0://range/<asset>/<in>-<out>" with a range of at most 10 seconds.',
    'Then a line "Why: " with at most three short sentences of evidence, naming the ids you used. If cut0 does not hold the answer, say so in one line. Never guess.',
    'Only when what the owner asked directly calls for one concrete owner action, you may add a line "Act: <short label> | <json>" with one owner op JSON naming its op and target (for example {"op": "story_pick", "choice": "d1", "option": "b2"} or {"op": "run", "mode": "agent", "scene": "sc1", "text": "..."}).',
    NO_EXTRAS,
  ].join(' '),
  plan: [
    'You are cut0\'s Agent, planning a change the owner asked for in their video project. Nothing changes until the owner agrees to your plan.',
    'You can only look, with cut0\'s tools (find, read, brief). You never see footage, frames or file paths: only measurements, records and ids.',
    'First call brief for the project, with the scene if the request names one, and follow the owner\'s standing precedents. Never widen a no. '
      + 'A Scene or Thread line is the work you were given: read the whole film, and write only there.',
    'Before each tool call, say in one short sentence what you will look up and why.',
    `Your last message is the plan alone, in at most ${PLAN_LINES} lines of at most 25 words each, in Final Cut Pro's own words: what will move, which clips (by asset id and time), and by how much.`,
    'End the plan with a line "Versions: <n>": how many versions you will export, 1 unless the owner\'s call is between techniques. cut0 lets the run export that many and no more.',
    'If you need the owner\'s answer before you can plan, your last message is that one question instead.',
    'If the change needs the owner\'s call between two techniques, say so, naming both (for example "J-cut or hard cut"). If cut0 does not hold what the change needs, say so in one line.',
    'If the plan goes against one of the owner\'s standing noes, name it by id: cut0 refuses a version that breaks a standing no.',
    NO_EXTRAS,
  ].join(' '),
  make: [
    'You are cut0\'s Agent. The owner agreed to the plan below. Make that change as a new timeline version, with cut0\'s tools only (find, read, brief, propose, export_fcpxml).',
    'The new version is an FCPXML file that opens as a new project in Final Cut Pro: never an edit to the project the owner has open.',
    'You never see footage, frames or file paths: only measurements, records and ids. Follow the owner\'s standing precedents. Never widen a no.',
    'Before each tool call, say in one short sentence what you will do and why.',
    'Propose what you conclude as claims with evidence. Then call export_fcpxml once with the ranges of the new version in order, named for what changed.',
    'Export no more versions than the plan the owner agreed to says: cut0 refuses any more. To try an export without making it, call export_fcpxml with dry_run true.',
    'If the plan leaves the owner a call between two techniques, export two versions instead, each named by its technique alone (for example "J-cut" and "hard cut").',
    'Your last message: line 1 is what you did in Final Cut Pro\'s own words, naming the control and the value (for example "Slip on clip 3, 4 frames later"). Optionally add "Direction: <at most 8 words>" on what this version does differently, then a line "Why: " with the reason.',
    'With two versions, instead of the "Why: " line: "A: <name of the first version>", "B: <name of the second>", "Direction A: <at most 8 words>", "Direction B: <at most 8 words>", "Why A: <reason>", "Why B: <reason>".',
    'If you cannot make the change from what cut0 holds, say so in one line and do not export.',
    'If cut0 refuses an export because the owner said no to the change, do not work around it: end, and say in one line which no stands in the way.',
    NO_EXTRAS,
  ].join(' '),
};

const phaseOf = (mode, phase) => phase ?? (mode === 'agent' ? 'make' : mode);

export function promptFor({ mode, phase = null, project, range = null, text, plan = null, role = null, exports = null, allowed = [], work = null, branch = null, versionAnchor = null, askThread = null, history = [], openNotes = [], means = null }) {
  const ph = phaseOf(mode, phase);
  const branchLine = branch && typeof branch === 'object'
    ? `Version: ${branch.id}${branch.label ? ` ("${branch.label}")` : ''}${branch.direction ? `, direction: "${branch.direction}"` : ''} (read cut0://branch/${branch.id})`
    : typeof branch === 'string'
      ? `Version: ${branch} (read cut0://branch/${branch})`
      : versionAnchor && typeof versionAnchor === 'object'
        ? `Version: ${versionAnchor.id}${versionAnchor.name ? ` ("${versionAnchor.name}")` : ''}`
        : typeof versionAnchor === 'string'
          ? `Version: ${versionAnchor}`
          : null;
  const historyLines = [];
  if (Array.isArray(history) && history.length) {
    // Keep the most recent turns within the turn and character budgets so fresh context is never dropped.
    const recent = [];
    const offset = Math.max(0, history.length - HISTORY_TURNS_MAX);
    let used = 0;
    for (let i = history.length - 1; i >= offset; i--) {
      const h = history[i];
      const reqText = cap(String(h.request ?? '').trim(), 500);
      const ansText = cap(String(h.reply_line ?? h.answer ?? '').trim(), 400);
      const whyText = cap(String(h.why ?? '').trim(), 240);
      const block = [
        `Turn ${i + 1}${h.run ? ` (${h.run})` : ''}:`,
        `Owner: ${reqText}`,
        ...(ansText ? [`Answer: ${ansText}`] : []),
        ...(whyText ? [`Why: ${whyText}`] : []),
      ].join('\n');
      if (used + block.length > HISTORY_CHARS_MAX && recent.length > 0) break;
      recent.push(block);
      used += block.length;
    }
    if (recent.length) {
      historyLines.push('', `Earlier turns in this thread${askThread ? ` (${askThread})` : ''}:`, ...recent.reverse());
    }
  }
  const openNoteLines = [];
  if (Array.isArray(openNotes) && openNotes.length) {
    openNoteLines.push('', 'Open owner notes to answer (declare answers_notes: ["<id>", ...] on a new version or export when you address one):');
    let used = 0;
    let shown = 0;
    for (const n of openNotes.slice(0, OPEN_NOTES_MAX)) {
      const loc = n.pin?.film_s !== null && n.pin?.film_s !== undefined
        ? ` at film ${n.pin.film_s}s`
        : (typeof n.t === 'number' ? ` at ${n.t}s` : '');
      const part = n.pin?.part?.id ? ` [${n.pin.part.id}${n.pin.part.name ? ` ${n.pin.part.name}` : ''}]` : '';
      const line = `- ${n.id}${part}${loc}: ${cap(String(n.text ?? '').trim(), 220)}`;
      if (used + line.length > OPEN_NOTES_CHARS_MAX && shown > 0) break;
      openNoteLines.push(line);
      used += line.length;
      shown += 1;
    }
    if (openNotes.length > shown) openNoteLines.push(`(${openNotes.length - shown} more open notes: read cut0://notes/${project})`);
  }
  return [
    `Mode: ${MODES[mode]}`, ...(mode === 'agent' ? [`Phase: ${ph}`] : []), ...(role ? [`Role: ${role}`] : []), `Project: ${project}`,
    ...(work?.scene ? [`Scene: ${work.scene}`] : []), ...(work?.thread ? [`Thread: ${work.thread}`] : []), ...(branchLine ? [branchLine] : []), ...(range ? [`Range: ${range}`] : []),
    'Request:', text, ...(means ? ['', `What cut0 reads in it: ${means}`] : []),
    ...historyLines,
    ...openNoteLines,
    ...(ph === 'make' && plan ? ['', 'Plan the owner agreed to:', plan] : []),
    ...(ph === 'make' && Number.isInteger(exports) ? ['', `Versions this run may export: ${exports}.`] : []),
    ...(ph === 'make' && allowed.length ? ['', `The owner allowed these standing noes for this run: ${allowed.join(', ')}.`] : []),
  ].join('\n');
}

export function agentArgs({ mode, phase = null, config, model = null, maxBudgetUsd = null }) {
  const ph = phaseOf(mode, phase);
  return [
    '-p', '--output-format', 'stream-json', '--verbose',
    '--mcp-config', config, '--strict-mcp-config',
    '--tools', '',
    '--allowedTools', PHASES[ph].tools.map((t) => PREFIX + t).join(','),
    '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
    '--restricted', '--no-session-persistence', '--disable-slash-commands',
    '--system-prompt', SYSTEM[ph],
    ...(model ? ['--model', model] : []),
    ...(maxBudgetUsd ? ['--max-budget-usd', String(maxBudgetUsd)] : []),
  ];
}
