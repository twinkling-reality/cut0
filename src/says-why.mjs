// What counts as a version's reason, and the one line that asks an agent for it when it saves a version
// or a shot without one. The work is kept as it is; the line shows the form to give the reason in, with
// the version just saved as its example. What it is for is left for the agent to say: cut0 does not know
// it, and a reason made up here would come back as the agent's own.
import { listed, numbers } from './agent-loop/words.mjs';
import { Refusal } from './refusal.mjs';

// What a followed version carries as its reason while its file gives none.
export const NO_LINE = 'The file gives no line for this version.';
// The form itself, sent back unfilled: "<why this version: ...>".
export const isForm = (text) => /^\s*<[^<>]*>\s*$/.test(text);

// A form that was filled in with its brackets left round it: what was put there. The forms cut0 gives stay as they are.
const FORMS = /^(?:why this version\b|why it opens with shot \d|why shot \d+ comes after|what it tries, that |what they will see\b|what .+ does now that it did not in )/i;
export const unbracket = (text) => { const [, inside] = /^\s*<([^<>]+)>\s*$/.exec(text ?? '') ?? []; return inside && !FORMS.test(inside) ? inside.trim() : text; };

// What is no reason though it has words: the form as it was asked in, the version's own name, the reason of the
// version before, and words any version could have ("new version", "updated as asked"). It says what it does not count
// for, in words that follow "It", or null for a reason. names: the version's own and its part's; before: { name,
// reason } of the version it comes from.
const ANY_VERSION = new Set(`a an the this that these it its is was be of on in to for from with and or as at by per my your our their i we
  new newer newest version versions ver v cut cuts take takes draft drafts try tries tried trying trial attempt test tests testing option alternative alternate alt variant variation branch copy
  update updates updated updating change changes changed changing edit edits edited editing revision revised revise rev rework reworked fix fixes fixed tweak tweaks tweaked adjusted adjustment adjustments
  final latest current next first second third last another other different better improved improvement improvements best good nice small minor some few more again
  made make makes created create generated asked requested request wanted feedback comment comments note notes person owner user
  s t reason none no na n tbd todo default initial placeholder part film movie shot shots`.split(/\s+/));
const wordsOf = (t) => String(t ?? '').normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const sameWords = (a, b) => wordsOf(a).join(' ') === wordsOf(b).join(' ');
export function noReason(text, { names = [], before = null } = {}) {
  const t = String(text ?? '').trim();
  if (!t || t === NO_LINE) return 'is empty';
  if (/<[^<>]*>/.test(t) && !wordsOf(t.replace(/<[^<>]*>/g, ' ')).length) return 'is the form with nothing filled in';
  const own = new Set(names.flatMap(wordsOf));
  const left = wordsOf(t).filter((w) => !/^(?:v|ver|cut|take)?\d+[a-z]?$/.test(w));
  if (left.length && left.every((w) => own.has(w) || ANY_VERSION.has(w)) && left.some((w) => own.has(w) && !ANY_VERSION.has(w))) return 'is only its name';
  if (left.every((w) => ANY_VERSION.has(w))) return 'could be said of any version';
  if (before?.reason && sameWords(before.reason, t)) return `is the reason of ${before.name ?? 'the version before'} word for word`;
  return null;
}

// The reason a version gives (its why, else its rationale), or null.
export function reasonOf(branch) {
  for (const t of [branch?.why, branch?.rationale]) if (typeof t === 'string' && t.trim() && t.trim() !== NO_LINE && !isForm(t)) return t.trim();
  return null;
}

// The versions an agent is about to save as records, each held to a reason of its own: what is wrong with the first that
// has none, with the form to give it in, or nothing. at: the name of their list in what was sent.
export function needReasons(store, project, list, at = 'branches') {
  const bad = (Array.isArray(list) ? list : []).flatMap((b, i) => {
    if (!b || typeof b !== 'object') return [];
    const said = ['rationale', 'why'].filter((k) => typeof b[k] === 'string' && b[k].trim());
    const [key] = said;
    if (!key) return [];
    const parent = typeof b.parent === 'string' ? store.getBranch(b.parent) : null;
    const part = typeof b.scene === 'string' ? store.sceneRow(project, b.scene)?.name ?? b.scene : null;
    const held = { names: [b.label, part], before: parent ? { name: parent.id, reason: reasonOf(parent) } : null };
    const no = said.map((k) => noReason(b[k], held)).every(Boolean) ? noReason(b[key], held) : null;
    return no ? [{ field: `${at}[${i}].${key}`, fix: `${key} ${no}, so nobody can tell this version from the others by it. Nothing was saved. Send it again with ${key}: "${ofVersion(parent?.id ?? null)}", filled in.` }] : [];
  });
  if (bad.length) throw new Refusal(bad);
}

const ofVersion = (before) => `<why this version${before ? `: what it does that ${before} does not` : ': what it is for'}>`;
const ofShot = (n) => `<${n === 1 ? 'why it opens with shot 1' : `why shot ${n} comes after shot ${n - 1}`}>`;

// For a version file. line: it says why the version is there; empty: what is wrong with the reason it does give
// (noReason), if any; shots: how many it has; missing: the numbers of those that give no reason; before: the version it
// is compared with, if any. format: 'json' (default) or 'table' (TSV/CSV: never tells an agent to add JSON syntax).
export function askInFile({ line, empty = null, shots, missing, before = null, format = 'json', reasonColumn = 'note' }) {
  if (line && !missing.length) return null;
  const n = missing[0];
  const one = missing.length === 1;
  const all = missing.length === shots;
  const some = all ? (one ? 'its one shot' : `its ${shots} shots`) : `${one ? 'shot' : 'shots'} ${numbers(missing)}`;
  const cap = (t) => `${t[0].toUpperCase()}${t.slice(1)}`;
  const its = empty ? `The reason of this version ${empty}, so it is none` : null;
  if (format === 'table') {
    return [
      line ? null : `${its ?? 'This version gives no reason'}. Write it as the first line of the file, in this form: # why: ${ofVersion(before)}`,
      missing.length ? `${cap(some)} ${one ? 'has' : 'have'} an empty ${reasonColumn} column. Fill in the ${reasonColumn} column for ${one ? `shot ${n}` : 'those shots'} when ready.` : null,
    ].filter(Boolean).join('\n');
  }
  const who = line ? `${cap(some)} ${one ? 'gives' : 'give'} no reason`
    : its ? `${its}${missing.length ? `, and ${some} ${one ? 'gives' : 'give'} none` : ''}`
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
  const partOf = (b) => (b.scene ? store.sceneRow(project, b.scene)?.name ?? null : null);
  const list = [...new Set(ids)].map((id) => store.getBranch(id)).filter((b) => b && b.project === project && b.author === lane && noReason(reasonOf(b), { names: [b.label, partOf(b)] }));
  if (!list.length) return '';
  const [b] = list;
  const before = b.parent ?? store.db.prepare(`SELECT id FROM branches WHERE project = ? AND scene = ? AND class = ?
    AND event < (SELECT event FROM branches WHERE id = ?) ORDER BY event DESC LIMIT 1`).get(project, b.scene, b.class, b.id)?.id ?? null;
  const shown = list.slice(0, most).map((x) => x.id);
  const named = listed(list.length > most ? [...shown, `${list.length - most} more`] : shown);
  const form = JSON.stringify({ project, version_states: [{ branch: b.id, why: ofVersion(before) }] });
  return ` ${named} ${list.length === 1 ? 'gives' : 'give'} no reason. Say it with propose, in this form${list.length === 1 ? '' : ', one entry for each'}: ${form}.`;
}
