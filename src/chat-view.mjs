// What a chat shows the person of their footage, in place of a sheet of stills an agent puts
// together: a few stretches that play with their sound, each with its exact times, the agent's
// reason, the words spoken in it and where it is loud. The chat draws it (an MCP Apps view,
// src/chat-view/); cut0 serves it.
//
// No picture and no sound is in any answer of these tools, in any field, nor a word spoken in the
// footage, a loud moment or a clip's name. An answer holds what the agent sent back to it (its
// ranges and its reasons), counts, the id of the showing and an address on this Mac. The view gets
// the rest from cut0 itself:
//
//   show_footage {project, clips | version | question}   a showing, kept in <data>/shown/<id>.json
//   open_shown {shown, reached}    for the view alone (the host keeps it from the model): a ticket,
//                                  only while the owner's switch chat.pictures is on for the film,
//                                  only for a showing this chat made, and only once the view says it
//                                  reached this Mac
//   GET  /chat/hello               204: the view can reach cut0 from the frame it is in
//   POST /chat/take                the ticket, once, within TICKET_S: what to show, and a pass
//   GET  /chat/media/<pass>/<n>    stretch n, as the small copy previews.mjs makes; by range
//   GET  /chat/still/<pass>/<n>    a picture of it, from its loudest moment or its middle
//   GET  /chat/font                the board's typeface
//
// A ticket is good for one showing, once. A pass is good for that showing's stretches, read only,
// for PASS_S, and stops at once when the switch goes off, the chat is disconnected or the owner
// holds what it shows. Neither is written down, and the pass never goes through the chat. With the
// switch off for every film /chat/ answers as an address that does not exist.
//
//   GET /api/board/shown?shown=   the same showing on the owner's board (board/shown.js)
import { withNumber } from './clip-numbers.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Refusal, checkProjectId, isStr, singleLine, didYouMean } from './refusal.mjs';
import { ASSET_ID, round6 } from './records.mjs';
import { seconds } from './time.mjs';
import { sendJson } from './media.mjs';
import { openRegularNoFollow, readRegularNoFollow, writeFileAtomic } from './io-safe.mjs';
import { overlaps } from './holds.mjs';
import { checkShape, looksLikeFile } from './door-filter.mjs';
import { kindsOf, MAX_RANGE_S } from './preview-plan.mjs';
import { createMomentSearch } from './moment-search.mjs';
import { loadProjectLabelContext } from './clip-labels.mjs';
import { SPEECH, SPEECH_AT } from './speech-switch.mjs';
import { APP, placeAt } from './links.mjs';
import { wordsIn, loudIn, momentOf, clock } from './stretch-facts.mjs';
import { answersOf, notesOn } from './moments-said.mjs';
import { momentWords, ofMoment, ofUnsure } from './note-origin.mjs';
import { playedIn } from './moments.mjs';
import { daysOf } from './footage/zones.mjs';
import { formatClock } from './clock.mjs';

export const SWITCH = 'chat.pictures';
// The switch as the owner's Settings names it: every line that sends him there uses this.
export const SWITCH_AT = 'Settings, Permissions, "Play footage in chats"';
export const MOST_SHOWN = 8;
export const MOST_CLIPS = 40;
export const TICKET_S = 20;
export const PASS_S = 30 * 60;
const WHY_MAX = 200;
const LOOKED = ['seen', 'reaction']; // what the agent saw in a clip, for the person to read
const NAME_MAX = 60;
// The showings kept in a data folder, and the passes alive at once; past either the oldest goes.
const KEPT = 500;
const PASSES = 200;
// How long a request for a stretch waits for it to be made before the view is asked to come back.
const MADE_WAIT_MS = 25000;
export const SHOWN_ID = /^show-[0-9a-f]{16}$/;
const PASS = /^[A-Za-z0-9_-]{43}$/;

export const UI = 'io.modelcontextprotocol/ui';
export const VIEW_MIME = 'text/html;profile=mcp-app';
export const VIEW_URI = 'ui://cut0/shown';

export const SHOW_TOOL = {
  name: 'show_footage', title: 'Show footage to the person',
  description: 'Show the person a few clips of their footage in this chat, each one playing with its sound, its exact times, the words spoken, the loud moments and your reason. '
    + 'Use it every time you would make a contact sheet, a grid of frames or a screenshot of footage for them.',
  inputSchema: {
    type: 'object',
    properties: {
      project: { type: 'string' },
      clips: {
        type: 'array', minItems: 1, maxItems: MOST_CLIPS,
        description: `the clips in the order to show them, ${MOST_SHOWN} at most in the chat, the rest in cut0`,
        items: {
          type: 'object',
          properties: {
            asset: { type: 'string', description: 'the clip\'s id, from find' },
            in: { type: ['number', 'string'], description: 'seconds from the start of the clip' },
            out: { type: ['number', 'string'], description: `seconds, at most ${MAX_RANGE_S} after in` },
            name: { type: 'string', maxLength: NAME_MAX, description: 'a few words the person knows the clip by, such as "Ferry leaves the pier"; the owner\'s own name for it goes first' },
            why: { type: 'string', maxLength: WHY_MAX, description: 'one line the person reads: why this clip is here' },
            seen: { type: 'string', maxLength: WHY_MAX, description: 'what happens in these seconds, as you saw it in the pictures; left out where you did not look' },
            reaction: { type: 'string', maxLength: WHY_MAX, description: 'how somebody reacts in it; left out where nobody does, or you do not know' },
          },
          required: ['asset', 'in', 'out', 'why'], additionalProperties: false,
        },
      },
      version: { type: 'string', description: 'or a version of the film (a branch, "b12"): what changed in it, shot by shot' },
      question: { type: 'string', maxLength: 300, description: 'or what to look for, in the person\'s words: the clips cut0 finds for it' },
    },
    required: ['project'], additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  _meta: { ui: { resourceUri: VIEW_URI, visibility: ['model'] } },
};
export const OPEN_TOOL = {
  name: 'open_shown', title: 'Open what is shown',
  description: 'For the view of show_footage alone: what it needs to play one showing from cut0 on this Mac.',
  inputSchema: {
    type: 'object',
    properties: { shown: { type: 'string' }, reached: { type: 'boolean' } },
    required: ['shown', 'reached'], additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
  _meta: { ui: { resourceUri: VIEW_URI, visibility: ['app'] } },
};
// Whether what a client says it can do has views in it.
export const showsViews = (caps) => {
  const x = caps?.extensions?.[UI];
  return !!x && typeof x === 'object' && (!Array.isArray(x.mimeTypes) || x.mimeTypes.includes(VIEW_MIME));
};

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const span = (x) => (x.in_s === null || x.in_s === undefined ? null : `${clock(x.in_s)} to ${clock(x.out_s)}`);
// What is shown, in one line: how many, of what, and what is not there.
const countOf = ({ of, question, title = null, count, missing, held }) => {
  const n = plural(count, 'clip', 'clips');
  return [of === 'question' ? `${n} found for "${question}"` : of === 'version' ? `What changed${title ? ` in ${title}` : ''}, ${n}` : n, missing && `${missing} not in cut0`, held && `${held} held and left out`].filter(Boolean).join(', ');
};
const cents = (x) => Math.round(x * 100) / 100;

export function createChatView({ store, previews, dataDir, api, boardOrigin, opens = boardOrigin, shotsOf, pathOf, log = () => {}, now = () => Date.now() }) {
  const dir = path.join(dataDir, 'shown');
  const board = fs.realpathSync(new URL('./board/', import.meta.url));
  const here = fs.realpathSync(new URL('./chat-view/', import.meta.url));
  const search = createMomentSearch({ store, agent: true });
  const tickets = new Map(); // hash of a ticket: { shown, until, taken }
  const passes = new Map(); // hash of a pass: { rec, until }
  const isOn = (project) => store.settingOf(project, SWITCH) === true;
  const anyOn = () => store.listProjects().some((p) => isOn(p.id));
  // Short, so it stays on one line of a terminal and can be pressed there.
  const openAt = (rec) => (opens === APP ? placeAt(APP, rec.project, 'shown', rec.id) : `${boardOrigin}/?shown=${rec.id}`);
  // What asks the person for the folder a clip is in: never what reads one in without them.
  const bringIn = (project) => `node bin/cut0.mjs use --project ${project} --footage <the folder it is in>`;

  // ---------- the showings, kept ----------

  const fileOf = (id) => path.join(dir, `${id}.json`);
  function read(id) {
    if (!SHOWN_ID.test(String(id))) return null;
    try {
      const rec = JSON.parse(openRegularNoFollow(fileOf(id), { maxBytes: 256 * 1024, encoding: 'utf8' }));
      return rec?.id === id && Array.isArray(rec.items) && typeof rec.project === 'string' ? rec : null;
    } catch { return null; }
  }
  const ids = () => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.json') && SHOWN_ID.test(f.slice(0, -5))).map((f) => f.slice(0, -5)); } catch { return []; } };
  function keep(rec) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileAtomic(fileOf(rec.id), `${JSON.stringify(rec)}\n`, { mode: 0o600 });
    const all = ids();
    if (all.length <= KEPT) return;
    const old = all.map((id) => ({ id, at: fs.statSync(fileOf(id)).mtimeMs })).sort((a, b) => a.at - b.at).slice(0, all.length - KEPT);
    for (const x of old) fs.rmSync(fileOf(x.id), { force: true });
  }

  // ---------- what a showing holds ----------

  // Whether the owner holds any part of a stretch now.
  const heldNow = (it) => (it.clips ?? [{ asset: it.asset, in: it.in_s, out: it.out_s }]).some((c) => {
    const h = store.heldOf(c.asset);
    return h === true || (Array.isArray(h) && overlaps(c.in, c.out, h));
  });
  // The preview request that plays a stretch.
  const askOf = (project, it) => (it.kind === 'version' ? { project, recipe: 'range', of: { branch: it.version } } : { project, recipe: 'range', of: { asset: it.asset, in: it.in, out: it.out } });

  function fromClips(project, list) {
    if (!Array.isArray(list) || !list.length || list.length > MOST_CLIPS) throw new Refusal({ field: 'clips', fix: `clips is a list of 1 to ${MOST_CLIPS}, each {"asset", "in", "out", "why"}.` });
    const out = { items: [], missing: [], held: 0 };
    list.forEach((c, i) => {
      const field = `clips[${i}]`;
      if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Refusal({ field, fix: `${field} is {"asset", "in", "out", "why"}.` });
      const extra = Object.keys(c).find((k) => !['asset', 'in', 'out', 'name', 'why', ...LOOKED].includes(k));
      if (extra !== undefined) throw new Refusal({ field: `${field}.${extra.slice(0, 40)}`, fix: 'one of clips has asset, in, out, name, why, seen and reaction.' });
      const why = isStr(c.why) ? singleLine(c.why) : '';
      if (!why || why.length > WHY_MAX) throw new Refusal({ field: `${field}.why`, fix: `say in one line of at most ${WHY_MAX} characters why the person sees this clip.` });
      checkShape(why, `${field}.why`);
      const called = isStr(c.name) ? singleLine(c.name) : '';
      if (c.name !== undefined && (!called || called.length > NAME_MAX)) throw new Refusal({ field: `${field}.name`, fix: `name is a few words the person knows the clip by, at most ${NAME_MAX} characters.` });
      checkShape(called, `${field}.name`);
      const name = called ? { name: called } : {};
      const looked = Object.fromEntries(LOOKED.filter((k) => c[k] !== undefined).map((k) => {
        const text = isStr(c[k]) ? singleLine(c[k]) : '';
        if (!text || text.length > WHY_MAX) throw new Refusal({ field: `${field}.${k}`, fix: `${k} is one line of at most ${WHY_MAX} characters. Leave it out where you do not know.` });
        checkShape(text, `${field}.${k}`);
        return [k, text];
      }));
      let from; let to;
      try { from = seconds(c.in); to = seconds(c.out); } catch { throw new Refusal({ field, fix: 'in and out are seconds from the start of the clip, as numbers (3.5) or exactly ("7007/2000").' }); }
      const t = { in: from.toString(), out: to.toString(), in_s: round6(from.toNumber()), out_s: round6(to.toNumber()) };
      if (!isStr(c.asset)) throw new Refusal({ field: `${field}.asset`, fix: 'give the clip\'s id, from find.' });
      // Not a clip of this film: said the same whatever was written, so nothing tells which files exist.
      if (!ASSET_ID.test(c.asset) || !store.inProject(project, c.asset)) { out.missing.push({ n: i + 1, ...name, why, in_s: t.in_s, out_s: t.out_s }); return; }
      const asset = store.getAsset(c.asset);
      if (asset.type === 'image') throw new Refusal({ field: `${field}.asset`, fix: `${c.asset} is a photo: it does not play. Leave it out.` });
      if (!(t.in_s >= 0) || !(t.out_s > t.in_s)) throw new Refusal({ field, fix: 'out is later than in, and in is 0 or more.' });
      if (asset.duration > 0 && t.out_s > asset.duration + 0.1) throw new Refusal({ field: `${field}.out`, fix: `${c.asset} is ${round6(asset.duration)} s long: out is at most that.` });
      if (t.out_s - t.in_s > MAX_RANGE_S) throw new Refusal({ field, fix: `at most ${MAX_RANGE_S} s of a clip is shown at once: show the part that matters.` });
      const it = { kind: 'clip', n: i + 1, asset: c.asset, ...t, ...name, why, ...looked };
      if (heldNow(it)) { out.held++; return; }
      try { previews.lookup(askOf(project, it)); } catch (e) {
        if (e instanceof Refusal) throw new Refusal(e.problems.map((p) => ({ ...p, field: field + (p.field.startsWith('of') ? p.field.slice(2) : '') })), e.status);
        throw e;
      }
      out.items.push(it);
    });
    return out;
  }

  // A version: the whole of it first where a short copy holds it, then the shots that changed against
  // the version before, in film order; every shot where none did or nothing says.
  function fromVersion(project, ref, reader) {
    if (!isStr(ref)) throw new Refusal({ field: 'version', fix: 'version is a version of the film, e.g. "b12": read("cut0://story/<project>") lists them.' });
    const of = shotsOf(project, ref.trim(), reader);
    const out = { items: [], missing: [], held: 0, title: null };
    const branch = /^b\d+$/.test(String(of.version ?? '')) ? store.getBranch(of.version) : null;
    const whole = [];
    // What the file says of a shot against the version before; else what the version it came from has.
    const before = branch?.parent ? (store.getBranch(branch.parent)?.ranges ?? []).map((r) => `${r.asset} ${round6(seconds(r.in).toNumber())} ${round6(seconds(r.out).toNumber())}`) : null;
    const changed = (s) => (typeof s.change === 'string' ? s.change !== 'same' : !!before && !before.includes(`${s.clip} ${s.source_in_s} ${s.source_out_s}`));
    for (const s of of.shots) {
      if (!s.clip || !store.inProject(project, s.clip) || s.source_in_s === null || !(s.source_out_s > s.source_in_s)) {
        if (s.withheld) out.held++; else if (s.missing || s.clip) out.missing.push({ n: s.index, why: null, in_s: s.source_in_s ?? null, out_s: s.source_out_s ?? null });
        continue;
      }
      const end = Math.min(s.source_out_s, s.source_in_s + MAX_RANGE_S);
      const it = { kind: 'clip', n: s.index, asset: s.clip, in: seconds(s.source_in_s).toString(), out: seconds(end).toString(), in_s: s.source_in_s, out_s: end, changed: changed(s) };
      if (heldNow(it)) { out.held++; whole.push(null); continue; }
      whole.push(it);
      out.items.push(it);
    }
    const fresh = out.items.filter((x) => x.changed);
    if (fresh.length) out.items = fresh;
    out.items = out.items.map(({ changed: _c, ...x }) => x);
    if (branch && whole.length && whole.every(Boolean) && of.duration_s > 0 && of.duration_s <= MAX_RANGE_S && !out.missing.length) {
      const it = { kind: 'version', n: 0, version: branch.id, in_s: 0, out_s: round6(of.duration_s), clips: whole.map((x) => ({ asset: x.asset, in: x.in_s, out: x.out_s })) };
      try { previews.lookup(askOf(project, it)); out.items.unshift(it); } catch (e) { if (!(e instanceof Refusal)) throw e; }
    }
    out.version = branch?.id ?? String(of.version);
    return out;
  }

  // What cut0 finds for a question: one stretch a moment, best first. Only what this agent may be told
  // is searched, since where a word is said says what was said: speech while share.speech is on, and
  // never a private claim or the owner's words.
  const STRETCH_LEAST = 3;
  const STRETCH_MOST = 15;
  function fromQuestion(project, text, reader) {
    if (!isStr(text) || text.length > 300) throw new Refusal({ field: 'question', fix: 'question is what to look for, in at most 300 characters.' });
    checkShape(text, 'question');
    const speech = reader.speechSeen(project, 'P');
    const q = new URLSearchParams({ project, q: text, limit: '30', per: '8', kind: ['sound', 'vision', 'moment', 'music', 'claim', ...(speech ? ['speech'] : [])].join(',') });
    const found = search(q);
    const out = { items: [], missing: [], held: 0, title: singleLine(text), ...(speech ? {} : { unsearched: 'speech' }) };
    const all = found.groups.flatMap((g) => g.moments.map((m) => ({ asset: g.asset, m })))
      .sort((x, y) => y.m.matched - x.m.matched || y.m.score - x.m.score);
    for (const { asset, m } of all) {
      if (out.items.length >= MOST_CLIPS) break;
      if (asset.type !== 'video' || !(asset.duration > 0)) continue;
      let [a, b] = m.at ? [m.at.in_s - 0.5, m.at.out_s + 0.5] : [0, STRETCH_LEAST];
      if (b - a < STRETCH_LEAST) { const mid = (a + b) / 2; [a, b] = [mid - STRETCH_LEAST / 2, mid + STRETCH_LEAST / 2]; }
      b = Math.min(b, a + STRETCH_MOST);
      if (a < 0) [a, b] = [0, b - a];
      if (b > asset.duration) [a, b] = [Math.max(0, a - (b - asset.duration)), Math.floor(asset.duration * 100) / 100];
      [a, b] = [cents(a), cents(b)];
      if (!(b > a) || out.items.some((x) => x.asset === asset.id && x.in_s < b && x.out_s > a)) continue;
      const it = { kind: 'clip', n: out.items.length + 1, asset: asset.id, in: seconds(a).toString(), out: seconds(b).toString(), in_s: a, out_s: b };
      if (heldNow(it)) { out.held++; continue; }
      try { previews.lookup(askOf(project, it)); } catch (e) { if (e instanceof Refusal) continue; throw e; }
      out.items.push(it);
    }
    out.held += found.held;
    return out;
  }

  // ---------- the tools ----------

  function show(ctx, a, reader) {
    const fields = ['project', 'clips', 'version', 'question'];
    const extra = Object.keys(a).find((k) => !fields.includes(k));
    if (extra !== undefined) throw new Refusal({ field: looksLikeFile(extra) ? 'arguments' : extra.slice(0, 40), fix: `show_footage takes project and one of clips, version or question.${looksLikeFile(extra) ? '' : didYouMean(extra, fields)}` });
    const project = checkProjectId(a.project, 'project');
    store.needProject(project);
    const given = ['clips', 'version', 'question'].filter((k) => a[k] !== undefined);
    if (given.length !== 1) throw new Refusal({ field: 'clips', fix: 'give one of clips (each with your reason), version (a version of the film) or question (what to look for).' });
    const of = given[0];
    const what = of === 'clips' ? fromClips(project, a.clips) : of === 'version' ? fromVersion(project, a.version, reader) : fromQuestion(project, a.question, reader);
    const rec = {
      v: 1, id: `show-${crypto.randomBytes(8).toString('hex')}`, time: new Date(now()).toISOString(), project, lane: ctx.lane, of,
      ...(what.version ? { version: what.version } : {}), ...(of === 'question' ? { question: what.title } : {}),
      ...(what.unsearched ? { unsearched: what.unsearched } : {}),
      items: what.items, missing: what.missing.slice(0, MOST_CLIPS), held: what.held,
    };
    keep(rec);
    const first = rec.items.slice(0, MOST_SHOWN);
    const on = isOn(project);
    const open = openAt(rec);
    const more = rec.items.length - first.length;
    const film = store.getProject(project)?.title ?? project;
    const said = answersOf(store, project, reader);
    // The small copies are made while the chat writes, quietly: the view asks for them in a moment.
    if (on) for (const it of first) previews.prerender(askOf(project, it)).catch(() => {});
    return {
      shown: rec.id, project, film, of, ...(rec.question ? { question: rec.question } : {}),
      items: first.map((it) => ({ n: it.n, ...(it.kind === 'version' ? { version: it.version } : { clip: it.asset, ...withNumber(store, project, it.asset) }), in_s: it.in_s, out_s: it.out_s, ...(it.name ? { name: it.name } : {}), ...(it.why ? { why: it.why } : {}), ...(it.asset && said(it) ? { they_said: said(it).says } : {}) })),
      more, held: rec.held,
      missing: rec.missing, ...(rec.missing.length ? { bring_in: bringIn(project) } : {}),
      ...(what.unsearched ? { unsearched: what.unsearched } : {}),
      pictures: on ? 'on' : 'off', ...(on ? {} : { where: SWITCH_AT }), open,
      // A chat that draws no views, a terminal's say: the same in plain lines, to hand on as they are.
      ...(ctx.views === true ? {} : { for_person: linesFor(rec, first, { film, more, open, reader }) }),
      line: `${plural(first.length, 'clip', 'clips')} for the person${more ? `, ${more} more in cut0` : ''}.`,
    };
  }

  // A showing in plain lines: what is shown, then each stretch in order, its reason first, since no
  // picture is there to say what it is, and under it the clip, where, and where it is loud; and the
  // one address where they play. The clip is named as this agent may read it and never by a word
  // spoken in it (clip-labels.mjs), so what is said waits in cut0 with the pictures. Two spaces end
  // each of these lines, so a chat that sets its text as Markdown keeps them apart.
  function linesFor(rec, first, { film, more, open, reader }) {
    let labels = null;
    const nameOf = (it) => {
      try {
        labels ??= loadProjectLabelContext(store, rec.project, { isOwner: false, seen: reader.seen });
        const l = labels.forAsset(store.getAsset(it.asset));
        // What cut0 made of the pictures can be off, and beside a reason it reads as a contradiction.
        return l.label_source === 'owner' ? l.label : it.name ?? (it.why || l.label_source === 'filename' ? null : l.label);
      } catch (e) { log(`a clip's name for a chat: ${e.message}`); return it.name ?? null; }
    };
    const shot = rec.of === 'version';
    const lines = [];
    const missing = rec.missing.map((m) => ({ ...m, missing: true }));
    for (const x of [...first, ...missing].sort((a, b) => (a.n ?? 0) - (b.n ?? 0))) {
      const name = x.missing ? (x.name ? `${x.name}, not in cut0` : 'Not in cut0') : x.kind === 'version' ? 'The whole version' : nameOf(x);
      const loud = x.missing || x.kind === 'version' ? [] : loudIn(store, rec.project, x.asset, x.in_s, x.out_s);
      const where = [name, span(x), loud.length ? `loud at ${loud.map((l) => clock(l.in_s)).join(' and ')}` : null].filter(Boolean).join(', ');
      lines.push(`${x.n ? `${shot ? 'Shot ' : ''}${x.n}. ` : ''}${x.why || where}`);
      if (x.why) lines.push(`   ${where}`);
    }
    const count = countOf({ of: rec.of, question: rec.question, count: rec.items.length, missing: rec.missing.length, held: rec.held });
    return [
      `${film}: ${count}`, ...(lines.length ? ['', lines.join('  \n')] : []), '',
      ...(more ? [`${more} more in cut0.`] : []),
      ...(rec.missing.length ? [`To bring ${rec.missing.length === 1 ? 'the missing clip' : 'the missing clips'} in: cut0, Settings, Add footage.`] : []),
      ...(rec.items.length ? [`Play them, with sound and what is said: ${open}`] : []),
    ].join('\n').trimEnd();
  }

  // For the view: whether pictures may come, and the ticket for them. A host that shows no views has
  // no business here, and a chat opens only what it showed itself.
  function open(ctx, a) {
    if (ctx.via !== 'mcp' || ctx.views !== true) throw new Refusal({ field: 'tool', fix: 'open_shown is for the view of show_footage in a chat that shows views. Call show_footage.' }, 403);
    const rec = read(a.shown);
    if (!rec || rec.lane !== ctx.lane) throw new Refusal({ field: 'shown', fix: 'this chat showed nothing by that id: call show_footage again.' }, 404);
    if (!isOn(rec.project)) return { pictures: 'off', where: SWITCH_AT };
    if (a.reached !== true) return { pictures: 'on' };
    const t = now();
    for (const [k, x] of tickets) if (x.until + 600000 < t) tickets.delete(k);
    const ticket = crypto.randomBytes(32).toString('base64url');
    tickets.set(sha(ticket), { shown: rec.id, until: t + TICKET_S * 1000, taken: false });
    return { pictures: 'on', ticket, seconds: TICKET_S };
  }

  // ---------- what the view gets from cut0 itself ----------

  // One showing as the person sees it: every stretch with its own words, its loud moments, and what
  // cut0 calls the clip. `most`: how many. The owner's to see: never given to an agent.
  function told(rec, most) {
    const out = [];
    let held = rec.held;
    let labels = null;
    const labelOf = (asset, own) => {
      try {
        labels ??= loadProjectLabelContext(store, rec.project);
        const l = labels.forAsset(asset);
        return l.label_source === 'owner' ? l.label : own ?? (l.label_source === 'filename' ? null : l.label);
      } catch (e) { log(`a clip's name for a chat: ${e.message}`); return own ?? null; }
    };
    let shots = null;
    const shotOf = (n) => {
      try { shots ??= shotsOf(rec.project, rec.version, null); } catch { shots = { shots: [] }; }
      return shots.shots.find((s) => s.index === n) ?? null;
    };
    const said = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    rec.items.forEach((it, i) => {
      if (heldNow(it)) { held++; return; }
      if (out.length >= most) return;
      const base = { i, n: it.n, kind: it.kind, in_s: it.in_s, out_s: it.out_s };
      if (it.kind === 'version') {
        const b = store.getBranch(it.version);
        out.push({ ...base, version: it.version, name: 'The whole version', why: said(b?.label), words: [], loud: [], sound: null });
        return;
      }
      const asset = store.getAsset(it.asset);
      const s = rec.of === 'version' ? shotOf(it.n) : null;
      out.push({
        ...base, asset: it.asset, name: labelOf(asset, it.name), why: it.why ?? said(s?.why) ?? said(s?.what), ...(it.why ? {} : s?.what && s?.why ? { what: said(s.what) } : {}),
        words: wordsIn(store, rec.project, it.asset, it.in_s, it.out_s), loud: loudIn(store, rec.project, it.asset, it.in_s, it.out_s), sound: kindsOf(asset).sound,
      });
    });
    const branch = rec.version ? store.getBranch(rec.version) : null;
    return {
      shown: rec.id, project: rec.project, film: store.getProject(rec.project)?.title ?? rec.project, time: rec.time, of: rec.of,
      title: rec.question ?? branch?.label ?? null, items: out, more: rec.items.filter((it) => !heldNow(it)).length - out.length, held, missing: rec.missing,
    };
  }

  const gone = (res, status, error, line) => sendJson(res, status, { error, line });
  const alive = (rec) => isOn(rec.project) && store.tokens().some((t) => t.lane === rec.lane && !t.revoked && !(t.expires && Date.parse(t.expires) <= now()));

  async function take(req, res, text) {
    const k = sha(String(text ?? '').trim());
    const t = tickets.get(k);
    if (!t) return gone(res, 403, 'no ticket', 'That is no ticket of cut0\'s.');
    if (t.taken) return gone(res, 410, 'taken', 'This was opened once already.');
    if (t.until < now()) return gone(res, 410, 'late', 'This ticket has ended.');
    // Taken before anything is read, so two at once never both get it.
    t.taken = true;
    const rec = read(t.shown);
    if (!rec || !alive(rec)) return gone(res, 403, 'off', `Turn it on in cut0: ${SWITCH_AT}.`);
    const pass = crypto.randomBytes(32).toString('base64url');
    for (const [p, x] of passes) if (x.until < now()) passes.delete(p);
    while (passes.size >= PASSES) passes.delete(passes.keys().next().value);
    const what = told(rec, MOST_SHOWN);
    passes.set(sha(pass), { rec, until: now() + PASS_S * 1000, may: new Set(what.items.map((x) => x.i)) });
    const items = what.items.map(({ i, asset: _a, version: _v, ...x }) => {
      let size = null;
      let shows = true;
      try { size = previews.request(askOf(rec.project, rec.items[i]), { owner: true, wait: true }).size.split('x').map(Number); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        shows = false;
      }
      return { ...x, size, ...(shows ? { media: `/chat/media/${pass}/${i}`, still: `/chat/still/${pass}/${i}` } : {}) };
    });
    return sendJson(res, 200, { ...what, items, open: openAt(rec), seconds: PASS_S });
  }

  // The picture a stretch is known by is the one at its moment: a still is the first picture of a range.
  const stillOf = (project, it) => (it.kind === 'version' ? askOf(project, it) : askOf(project, { ...it, in: momentOf(store, project, it.asset, it.in_s, it.out_s) }));
  // One stretch or its picture, for a pass that is still good now.
  async function serve(req, res, kind, pass, n) {
    const x = PASS.test(pass) ? passes.get(sha(pass)) : null;
    if (!x || !x.may.has(n)) return gone(res, 403, 'no pass', 'Nothing is served here.');
    if (x.until < now()) return gone(res, 410, 'late', 'Open this again from the chat.');
    const it = x.rec.items[n];
    if (!alive(x.rec)) return gone(res, 403, 'off', `Turn it on in cut0: ${SWITCH_AT}.`);
    if (heldNow(it)) return gone(res, 403, 'held', 'The owner holds this.');
    if (kind === 'still') {
      const { id: of } = await previews.stillFor(stillOf(x.rec.project, it), { by: now() + MADE_WAIT_MS });
      if (!alive(x.rec) || heldNow(it)) return gone(res, 403, 'off', 'Nothing is served here.');
      return previews.serveStill(req, res, new URL(`/media/still/${of}`, boardOrigin), { session: true, pathOf });
    }
    const { id } = previews.lookup(askOf(x.rec.project, it));
    for (const end = now() + MADE_WAIT_MS; now() < end && !res.destroyed;) {
      const st = previews.request(askOf(x.rec.project, it), { owner: true, wait: true }).status;
      if (st !== 'pending' && st !== 'waiting') break;
      await new Promise((r) => { setTimeout(r, 120); });
    }
    if (res.destroyed) return undefined;
    // Held, or turned off, while it was being made.
    if (!alive(x.rec) || heldNow(it)) return gone(res, 403, 'off', 'Nothing is served here.');
    return previews.serveId(req, res, id, { pathOf });
  }

  // Everything under /chat/: the only addresses of cut0 another page may read, and then only with a
  // ticket or a pass. `body`: reads what was posted, at most so many bytes.
  async function http(req, res, p, { body }) {
    if (!anyOn()) return sendJson(res, 404, { error: 'not found' });
    res.setHeader('cross-origin-resource-policy', 'cross-origin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST', 'access-control-allow-private-network': 'true', 'access-control-max-age': '60' });
      return res.end();
    }
    if (p === '/chat/take') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
      res.setHeader('access-control-allow-origin', '*');
      return take(req, res, await body(256));
    }
    if (!['GET', 'HEAD'].includes(req.method)) return sendJson(res, 405, { error: 'method not allowed' });
    if (p === '/chat/hello') { res.writeHead(204, { 'cache-control': 'no-store' }); return res.end(); }
    if (p === '/chat/font') {
      const data = readRegularNoFollow(path.join(board, 'fonts', 'InterVariable.woff2'));
      res.writeHead(200, { 'content-type': 'font/woff2', 'content-length': data.length, 'cache-control': 'private, max-age=86400', 'access-control-allow-origin': '*' });
      return res.end(req.method === 'HEAD' ? undefined : data);
    }
    const m = /^\/chat\/(media|still)\/([A-Za-z0-9_-]{43})\/(\d{1,2})$/.exec(p);
    return m ? serve(req, res, m[1], m[2], Number(m[3])) : sendJson(res, 404, { error: 'not found' });
  }

  // ---------- the view, as a host reads it ----------

  let page = null;
  function resource() {
    if (!page) {
      const part = (f) => readRegularNoFollow(path.join(here, f)).toString('utf8');
      page = part('view.html').replace('/* view.css */', () => part('view.css')).replace('/* view.js */', () => part('view.js')).replaceAll('{{cut0}}', () => api);
    }
    const origin = [api];
    return {
      uri: VIEW_URI, mimeType: VIEW_MIME, text: page,
      _meta: { ui: { csp: { connectDomains: origin, resourceDomains: origin, frameDomains: [], baseUriDomains: [] }, permissions: {}, prefersBorder: false } },
    };
  }

  // ---------- the owner's board ----------

  // Of a stretch: where the film as it is now plays it, in a few words. Where some of the film cannot be read, that is said.
  function inFilm(project) {
    const { uses, not_known } = playedIn(store, project, null);
    return ({ asset, in_s, out_s }) => {
      const all = uses.get(asset)?.uses ?? []; const [u, ...more] = all.filter((x) => Math.min(x.out_s, out_s) - Math.max(x.in_s, in_s) > 0.04);
      if (!u) return not_known ? 'Unknown' : all.length ? 'Other Seconds Only' : 'No';
      const at = [store.sceneRow(project, u.scene)?.name, u.at_s === null ? null : formatClock(u.at_s, { hours: true, floor: true })].filter(Boolean);
      return [...(at.length ? at : ['Yes']), more.length ? `${more.length} More ${more.length === 1 ? 'Place' : 'Places'}` : null].filter(Boolean).join(' \u00b7 ');
    };
  }

  function route(p, q) {
    if (p !== '/api/board/shown') return undefined;
    const rec = read(q.get('shown'));
    if (!rec) throw new Refusal({ field: 'shown', fix: 'cut0 no longer has what was shown there. Ask the chat to show it again.' }, 404);
    const r = told(rec, MOST_CLIPS + 1);
    const number = (x) => (x.n ? `${rec.of === 'version' ? 'Shot' : 'Clip'} ${x.n}` : null);
    const items = r.items.map((x) => ({
      i: x.i, n: x.n, number: number(x), at: span(x), in_s: x.in_s, out_s: x.out_s, name: x.name, why: x.why, said: x.words.map((w) => w.text).join(' ') || null, loud: x.loud.map(span).join(', ') || null, sound: x.sound,
      still: x.asset ? { asset: x.asset, in_s: momentOf(store, rec.project, x.asset, x.in_s, x.out_s), out_s: x.out_s } : {}, ask: askOf(rec.project, rec.items[x.i]),
    }));
    // To one of these he says yes, no or not sure there (moments-said.mjs); a shot of a version he keeps on the version's own page.
    if (rec.of !== 'version') {
      const [said, notes, plays, dayOn] = [answersOf(store, rec.project), notesOn(store, rec.project), inFilm(rec.project), daysOf(store, rec.project)];
      r.items.forEach(({ i, asset, in_s, out_s }, k) => {
        const range = { asset, in_s, out_s }; const { seen = null, reaction = null } = rec.items[i];
        Object.assign(items[k], {
          moment: { asset, in: in_s, out: out_s, origin: ofMoment(asset, in_s, out_s), unsure: ofUnsure(asset, in_s, out_s), words: momentWords({ clip: asset, in_s, out_s }) },
          answer: said(range), notes: notes(range), seen, reaction, in_film: plays(range), day: dayOn(asset), clip_s: store.getAsset(asset).duration ?? null,
        });
      });
    }
    const missing = r.missing.map((m, i) => ({ i: -1 - i, n: m.n, number: number(m), at: span(m), name: m.name ?? null, why: m.why, ask: null, still: null }));
    return {
      shown: rec.id, project: rec.project, line: countOf({ of: rec.of, question: rec.question, title: r.title, count: items.length, missing: missing.length, held: r.held }), held: r.held,
      unsearched: rec.unsearched ?? null, speech_shared: store.settingOf(rec.project, SPEECH) === true,
      items: [...items, ...missing].sort((a, b) => (a.n ?? 0) - (b.n ?? 0)),
    };
  }

  return { show, open, http, resource, route };
}

// What show_footage says to the agent. A chat that shows views has it on the screen: the agent is told
// not to write it out again. One that shows none is handed the lines to pass on as they are.
export function showLines(r, { views = false } = {}) {
  const lines = [];
  if (views) {
    if (!r.items.length) lines.push(r.of === 'question' ? 'cut0 found nothing to show for that.' : 'There is nothing to show.');
    else lines.push('The person has these in front of them in this chat: do not list them again.');
    for (const x of r.items) lines.push(`${x.n ? `${x.n}. ${x.clip}` : `The whole of version ${x.version}`}, ${span(x)}${x.why ? `: ${x.why}` : ''}`);
    if (r.more) lines.push(`${r.more} more in cut0.`);
    if (r.held) lines.push(`${plural(r.held, 'clip is', 'clips are')} held by the owner and left out.`);
    for (const m of r.missing) lines.push(`Not in cut0: clip ${m.n}${span(m) ? `, ${span(m)}` : ''}${m.why ? `, "${m.why}"` : ''}.`);
    if (r.pictures === 'off') lines.push(`Nothing plays in chats for this film yet. The owner turns it on in cut0: ${SWITCH_AT}.`);
    if (r.items.length) lines.push(`Open in cut0: ${r.open}`);
  } else lines.push('This chat draws no views. Put the lines below in your answer to the person as they stand, the address on a line of its own: the clips play there. Make no sheet or picture in their place.', '', r.for_person);
  const you = [];
  if (!views && r.of === 'clips' && r.items.some((x) => !x.name)) you.push('Give each clip a name, a few words, when you call this: here the person has no picture to tell them apart by.');
  if (!views && r.items.length) you.push(`The clips, in order: ${r.items.map((x) => x.clip ?? `version ${x.version}`).join(', ')}.`);
  if (r.items.some((x) => x.clip)) you.push('What they say to these, before any cut too: relay, {verdict: yes, no or unsure, clip, in, out, text: their words}, one for each clip, also where they answer several at once. A yes is kept for the film, a no left out.');
  const [yes, no, unsure] = ['yes', 'no', 'unsure'].map((says) => r.items.filter((x) => x.they_said === says).map((x) => x.n).join(', '));
  if (yes || no) you.push(`They answered already, so do not ask again: ${[yes && `yes to ${yes}`, no && `no to ${no}`].filter(Boolean).join('; ')}.`);
  if (unsure) you.push(`They were not sure about ${unsure}: ask about that again.`);
  if (r.missing.length) you.push(`cut0 knows clips by the ids find gives. To bring a clip in, ask the person with: ${r.bring_in}`);
  if (r.unsearched) you.push(`What is said in the footage was not searched: the owner has not shared it. ${SPEECH_AT}`);
  if (you.length) lines.push('', 'For you, not the person:', ...you);
  return lines.join('\n');
}
