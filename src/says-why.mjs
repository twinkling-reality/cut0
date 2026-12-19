// What counts as a version's reason, and the one line that asks an agent for it when it saves a version
// or a shot without one. The work is kept as it is; the line shows the form to give the reason in, with
// the version just saved as its example. What it is for is left for the agent to say: cut0 does not know
// it, and a reason made up here would come back as the agent's own.
import { listed, numbers } from './agent-loop/words.mjs';

// What a followed version carries as its reason while its file gives none.
export const NO_LINE = 'The file gives no line for this version.';
// The form itself, sent back unfilled: "<why this version: ...>".
export const isForm = (text) => /^\s*<[^<>]*>\s*$/.test(text);

// The reason a version gives (its why, else its rationale), or null.
export function reasonOf(branch) {
  for (const t of [branch?.why, branch?.rationale]) if (typeof t === 'string' && t.trim() && t.trim() !== NO_LINE && !isForm(t)) return t.trim();
  return null;
}

const ofVersion = (before) => `<why this version${before ? `: what it does that ${before} does not` : ': what it is for'}>`;
const ofShot = (n) => `<${n === 1 ? 'why it opens with shot 1' : `why shot ${n} comes after shot ${n - 1}`}>`;

// For a version file. line: it says why the version is there; shots: how many it has; missing: the
// numbers of those that give no reason; before: the version it is compared with, if any. Null when
// nothing is missing.
export function askInFile({ line, shots, missing, before = null }) {
  if (line && !missing.length) return null;
  const n = missing[0];
  const one = missing.length === 1;
  const all = missing.length === shots;
  const some = all ? (one ? 'its one shot' : `its ${shots} shots`) : `${one ? 'shot' : 'shots'} ${numbers(missing)}`;
  const who = line ? `${some[0].toUpperCase()}${some.slice(1)} ${one ? 'gives' : 'give'} no reason`
    : missing.length ? `This version and ${some} give no reason` : 'This version gives no reason';
  const forms = [
    line ? null : `"line": "${ofVersion(before)}"`,
    missing.length ? `in shot ${n}${one ? '' : ', and so in each'}, "why": "${ofShot(n)}"` : null,
  ].filter(Boolean);
  return `${who}. Write ${missing.length + (line ? 0 : 1) === 1 ? 'it' : 'them'} in the file, in this form: ${forms.join(' and, ')}.`;
}

// Those of the versions a lane just saved as records that give no reason, asked for after the line of the
// answer: the first of them as the example, beside the version it comes from or the one before it in its
// part. '' when none lacks one.
export function askInRecords(store, project, ids, lane, most = 6) {
  const list = [...new Set(ids)].map((id) => store.getBranch(id)).filter((b) => b && b.project === project && b.author === lane && !reasonOf(b));
  if (!list.length) return '';
  const [b] = list;
  const before = b.parent ?? store.db.prepare(`SELECT id FROM branches WHERE project = ? AND scene = ? AND class = ?
    AND event < (SELECT event FROM branches WHERE id = ?) ORDER BY event DESC LIMIT 1`).get(project, b.scene, b.class, b.id)?.id ?? null;
  const shown = list.slice(0, most).map((x) => x.id);
  const named = listed(list.length > most ? [...shown, `${list.length - most} more`] : shown);
  const form = JSON.stringify({ project, version_states: [{ branch: b.id, why: ofVersion(before) }] });
  return ` ${named} ${list.length === 1 ? 'gives' : 'give'} no reason. Say it with propose, in this form${list.length === 1 ? '' : ', one entry for each'}: ${form}.`;
}
