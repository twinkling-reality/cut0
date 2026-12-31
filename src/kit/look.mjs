// `cut0 kit look <dir>`: the footage of a film looked at once, and what happens in it written down for good. It gives picture
// pages of the happenings nobody looked at yet, a few at a time: a row of stills for each clip, in the order they were filmed,
// each under the row it has in the form. What is filled in goes back with one command (--write), all of it or nothing, and
// brings the next pages. Where to go on is never kept anywhere: it is what has no words yet.
//
// What is held back is on no page. Whether an agent looks at pictures is for the person to say, and the page says so.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { createGraphDoor } from '../door-graph.mjs';
import { letterOf, peopleKnown, peopleLines, spanOf } from '../door-tools/look.mjs';
import { whenOf } from '../door-tools/happenings.mjs';
import { FRAMES, FRAMES_ASK } from '../frames.mjs';
import { LOOK_HERE } from '../happenings/by-mac.mjs';
import { ALSO, HOW } from '../happenings/form.mjs';
import { sheetsOf } from '../happenings/write.mjs';
import { createNamedClips } from '../named-clips.mjs';
import { displaySizeOf } from '../preview-plan.mjs';
import { ASSET_ID } from '../records.mjs';
import { groupsOf, lineOf, readHappenings } from '../happenings.mjs';
import { waysLine } from '../stories-next.mjs';
import { smallCopyOf } from '../small-copies.mjs';
import { asChat, hasChat } from './as-chat.mjs';
import { word } from './command-words.mjs';
import { filesIn } from './files-in.mjs';
import { plural, sheetFolder } from './footage.mjs';
import { PAGE, dropHeld, dropPages, layPages, pagesOf, secondsOf } from './pages.mjs';

const PAGES = 3; const MOST_PAGES = 8; const SIZE = 'middle'; const PAGES_MS = 85000;
export const PAGE_TOKENS = Math.ceil(PAGE.w / 28) * Math.ceil(PAGE.h / 28); // as a picture is counted: a square of 28 dots each
const LINE_TOKENS = 70; // written for a clip, as four who looked at 400 clips wrote it
const about = (n) => (n >= 1000 ? `${Math.round(n / 1000)} thousand` : String(Math.round(n / 100) * 100));

// How many stills a clip gets: enough to see what turns in it, none for the length alone.
const stillsOf = (c, alone) => (!c.seconds || c.photo ? 1 : !alone ? 2 : c.seconds < 3 ? 2 : c.seconds < 5 ? 3 : c.seconds <= 40 ? 4 : c.seconds <= 120 ? 6 : 8);

// What the pages of some happenings show: { list: [{ clip, times }], none: rows without a picture }.
function stillsFor(sheets, { media, root }) {
  const list = []; const none = [];
  sheets.forEach((s, i) => {
    let begins = true; const letter = letterOf(i);
    for (const row of s.rows) {
      const several = row.clips.length > 1; let shown = 0;
      row.clips.forEach((c, k) => {
        const m = media(c.asset); if (!m) return; const name = m.file ? path.basename(m.file) : null; const seconds = c.s ?? 0.1; const clip = { ...m, seconds, photo: !c.s };
        const times = secondsOf(clip, stillsOf(clip, !several || k === 0)); if (!times.length) return; shown++;
        list.push({ clip: { ...clip, label: [`${letter}${row.n}${several ? String.fromCharCode(97 + k) : ''}`, name, c.s ? `${Math.round(c.s * 10) / 10} s` : 'photo'].filter(Boolean).join('  '), times, begins, together: true, n: list.length }, times }); begins = false;
      });
      if (!shown) none.push(`${letter}${row.n}`);
    }
  });
  return { list, none, root };
}

// The files that can be shown, by clip: the small copy that plays where there is one, else the file itself.
function mediaOf(store, project, dir) {
  const { root, files, reading } = filesIn(store, project, dir); const here = new Map(files.map((x) => [x.asset.id, x.clip.file])); const { items } = groupsOf(store, project); const by = new Map(items.map((x) => [x.id, x])); const pathsOf = store.db.prepare('SELECT path FROM asset_paths WHERE asset = ? ORDER BY path'); const kept = new Map();
  const heldOf = (id) => { const l = (by.get(id)?.files ?? [id]).map((f) => store.heldOf(f)).filter(Boolean); return l.includes(true) ? true : l.length ? l.flat() : null; };
  const media = (id) => {
    if (kept.has(id)) return kept.get(id); const hold = heldOf(id); let out = null;
    if (hold !== true) for (const f of [id, ...(by.get(id)?.files ?? [])]) {
      const a = store.getAsset(f); if (!a) continue; const small = hold ? null : smallCopyOf(store, f) ?? (a.media?.proxy && typeof a.media.serve === 'string' && fs.existsSync(a.media.serve) ? a.media.serve : null); const input = small ?? pathsOf.all(f).map((r) => r.path).find((p) => fs.existsSync(p)); if (!input) continue;
      const [width, height] = displaySizeOf(a) ?? [16, 9]; out = { media: id, input, file: here.get(f) ?? here.get(id) ?? null, hold, width, height }; break;
    }
    kept.set(id, out); return out;
  };
  return { root, media, heldOf, reading };
}

// `--clip`: one clip closely, from one second to another, on one picture, each still with its second. It needs no form and writes
// nothing down. The file is named by its name, its number or its id.
const CLOSE = 12; export const MOST_CLOSE = 24;
export async function clipIn(store, project, dir, said, { from = null, to = null, stills = null } = {}) {
  if (stills !== null && !(Number.isInteger(stills) && stills >= 1 && stills <= MOST_CLOSE)) throw new Said(`--stills is how many, 1 to ${MOST_CLOSE}.`);
  const second = (v, k) => { if (v === null) return null; const n = Number(v); if (!(Number.isFinite(n) && n >= 0)) throw new Said(`With --clip, --${k} is a second of the clip, as 12.5.`); return n; };
  const { hits } = ASSET_ID.test(said) ? { hits: store.inProject(project, said) ? [said] : [] } : createNamedClips({ store, heldOf: (id) => store.heldOf(id), shown: () => true }).clipsCalled(project, said);
  const seconds = (id) => Math.round((store.getAsset(id)?.duration ?? 0) * 10) / 10;
  if (hits.length > 1) throw new Said(`${hits.length} clips have the name ${said}: ${hits.slice(0, 6).map((id) => `${id} (${seconds(id)} s)`).join(', ')}. Give the id of the one you mean.`);
  const of = mediaOf(store, project, dir); const id = hits[0]; const asset = id ? store.getAsset(id) : null;
  if (!asset || of.heldOf(id) === true) throw new Said(`No clip of this film is called ${said}. cut0 kit clips ${word(dir)} lists their names.`);
  if (asset.type !== 'video' || !(asset.duration > 0)) throw new Said(`${said} is not a clip that plays.`);
  const m = of.media(id); if (!m) throw new Said(`${said} is not on this Mac now, so it cannot be looked at.`);
  const [a, b] = [second(from, 'from') ?? 0, Math.min(second(to, 'to') ?? asset.duration, asset.duration)]; if (!(b > a)) throw new Said(`${said} is ${seconds(id)} s long: --to is later than --from, and both are inside it.`);
  const n = stills ?? Math.max(1, Math.min(CLOSE, Math.ceil(b - a - 1e-6))); const share = (b - a) / n;
  const times = [...new Set(secondsOf({ seconds: b, hold: [...(m.hold ?? []), ...(a > 0 ? [[0, a]] : [])] }, n, share >= 0.5 ? undefined : (x) => Math.round(x * 100) / 100))];
  if (!times.length) throw new Said('The person holds back all of that stretch, so there is no picture of it.');
  const folder = path.join(sheetFolder(store, path.join(dir, 'frames')), 'look'); dropHeld(folder, of.heldOf); const name = path.basename(m.file ?? said);
  const { pages } = await pagesOf([{ ...m, seconds: asset.duration, label: `${name}  ${Math.round(a * 100) / 100} to ${Math.round(b * 100) / 100} s`, times }], folder, { name: `clip-${id}-${a}-${b}-${n}`, size: 'large', most: 1 });
  const allowed = store.settingOf(project, FRAMES) === true; const file = pages[0]?.file; if (!file) throw new Said(`No picture could be had of ${said}.`);
  return { project, asset: id, from_s: a, to_s: b, sheet: file, times, line: [`${plural(times.length, 'still')} of ${name}, ${times[0]} to ${times.at(-1)} s, the second on each: ${file}`, m.hold ? 'What the person holds back in it is left out.' : null, allowed ? null : FRAMES_ASK].filter(Boolean).join('\n') };
}

// The happenings that go on the next pages: as many as fit, one at least.
function fitting(sheets, of, most) {
  let n = 0; let pages = 0;
  for (let k = 1; k <= sheets.length; k++) { const laid = layPages(stillsFor(sheets.slice(0, k), of).list, { size: SIZE }).length; if (k > 1 && laid > most) break; n = k; pages = laid; }
  return { now: sheets.slice(0, n), pages };
}
const many = (sheets) => new Set(sheets.map((s) => s.h.id)).size;
const clipsIn = (sheets) => sheets.reduce((s, x) => s + x.rows.reduce((k, r) => k + r.clips.length, 0), 0);
const costOf = (sheets, of) => { const { list } = stillsFor(sheets, of); const pages = Math.max(layPages(list, { size: SIZE }).length, sheets.length ? 1 : 0); return { pages, look: pages * PAGE_TOKENS, write: sheets.reduce((s, x) => s + x.rows.length, 0) * LINE_TOKENS }; };

// form: what was written, or null. shares: into how many parts the work is to go; from, to: one of them; again: happenings by name.
export async function lookIn(store, project, dir, { keyDir = null, form = null, shares = null, from = null, to = null, again = null, pages: most = PAGES, cut0 = 'cut0' } = {}) {
  if (!(Number.isInteger(most) && most >= 1 && most <= MOST_PAGES)) throw new Said(`--pages is how many pages at a time, 1 to ${MOST_PAGES}.`);
  if (shares !== null && !(Number.isInteger(shares) && shares >= 2 && shares <= 12)) throw new Said('--shares is into how many parts the work goes, 2 to 12.');
  const at = { keyDir, dir }; let wrote = null;
  if (form !== null) {
    if (!hasChat(at)) throw new Said('No chat of cut0 works in this folder, so nothing can be written down. cut0 use begins one.');
    const r = await asChat(at, 'look_at_happenings', { project, form }); if (!r) throw new Said('cut0 did not answer. Nothing was written: send it once more when cut0 runs.');
    if (r.status >= 300) { const faults = (r.out?.problems ?? []).map((p) => `${/^line \d/.test(p.field ?? '') ? `${p.field}: ` : ''}${p.fix}`); throw new Said(`Nothing was written:\n${faults.length ? faults.join('\n') : String(r.out?.line ?? r.out?.error ?? 'cut0 did not take it.').trim()}`); } wrote = r.out;
  }
  const reader = createGraphDoor({ store }).reader(); const of = mediaOf(store, project, dir); const folder = path.join(sheetFolder(store, path.join(dir, 'frames')), 'look'); dropHeld(folder, of.heldOf);
  const { happenings } = readHappenings(store, project, reader); const back = [...(from ? ['--from', from] : []), ...(to ? ['--to', to] : [])].map(word).join(' '); const go = `cut0 kit look ${word(dir)}${back ? ` ${back}` : ''}${most === PAGES ? '' : ` --pages ${most}`}`;
  const told = wrote ? [wrote.line] : []; const done = (o, lines) => ({ project, ...(wrote ? { wrote: wrote.wrote, ids: wrote.ids, ...(wrote.people ? { people_now: wrote.people } : {}) } : {}), ...o, line: [...told, ...lines].filter(Boolean).join('\n') });
  // Something was put right, and nothing looked at: that is all of the answer.
  if (wrote && !wrote.wrote?.happenings) return done({}, []);
  const all = again ? sheetsOf(store, project, reader, { ids: again }) : spanOf(sheetsOf(store, project, reader), { from, to }, happenings); const gone = again?.filter((_, i) => !all[i]) ?? []; if (gone.length) throw new Said(`There is no happening ${gone.join(', ')} in this film. They are named in cut0 kit footage ${word(dir)}.`);
  const shows = (s) => s.rows.some((r) => r.clips.some((c) => of.media(c.asset))); const left = all.filter(shows); const dark = clipsIn(all) - clipsIn(left);
  const notHere = dark ? `${plural(dark, 'clip')} cannot be looked at, as the file is not on this Mac now.` : null; const more = of.reading ? 'cut0 still goes through the folder, so more clips may come. What comes later is all that this shows then.' : null;
  const name = from || to ? `look-${crypto.hash('sha256', `${from} ${to}`).slice(0, 4)}` : 'look';
  if (!left.length) dropPages(folder, `${name}-`);
  if (!left.length) return done({ left: 0, happenings: [] }, [`${happenings.length ? `Nothing is left to look at${from || to ? ' in this share' : ''}: ${lineOf(happenings)}` : 'cut0 has no clips of this film yet.'} The film as what happens in it: cut0 kit footage ${word(dir)}`, from || to ? null : waysLine(store, project, reader, happenings, dir), notHere, more]);
  const whole = costOf(left, of); const cost = `${plural(many(left), 'happening')}, ${plural(clipsIn(left), 'clip')}, on ${whole.pages === 1 ? 'one page' : `${whole.pages} pages`}: about ${about(whole.look)} tokens to look at and ${about(whole.write)} to write`;
  if (shares) {
    const parts = []; const total = clipsIn(left); let at_ = 0; for (const s of left) { const mid = at_ + clipsIn([s]) / 2; at_ += clipsIn([s]); const same = parts.findIndex((l) => l?.at(-1).h.id === s.h.id); const k = same >= 0 ? same : Math.min(shares - 1, Math.floor((mid / total) * shares)); (parts[k] ??= []).push(s); }
    const list = parts.filter(Boolean).map((p) => ({ from: p[0].h.id, to: p.at(-1).h.id, clips: clipsIn(p), pages: costOf(p, of).pages, run: `${cut0} kit look ${word(dir)} --from ${p[0].h.id} --to ${p.at(-1).h.id}` }));
    return done({ left: left.length, shares: list }, [`Not looked at yet: ${cost}. In ${plural(list.length, 'share')}, each for one of you. Each runs its line until it says that nothing is left:`, ...list.map((s) => `${s.run}   (${plural(s.clips, 'clip')}, ${plural(s.pages, 'page')})`), notHere, more]);
  }
  const { now } = fitting(left, of, most); const { list, none } = stillsFor(now, of);
  if (hasChat(at)) await asChat(at, 'look_at_happenings', { project, looking: now.map((s) => s.h.id) });
  const made = await pagesOf(list.map((x) => x.clip), folder, { name, size: SIZE, most: Infinity, until: Date.now() + PAGES_MS });
  const files = made.pages.map((p) => p.file); const known = peopleLines(peopleKnown(store, project, reader)); const allowed = store.settingOf(project, FRAMES) === true;
  const heads = now.map((s, i) => { const l = letterOf(i); return `${l} ${s.h.id}.${s.code} | ${l}1${s.rows.length > 1 ? `-${s.rows.length}` : ''} | ${whenOf(s.h)}${s.h.place ? `, ${s.h.place}` : ''}${s.fresh ? ` | only what has no words yet of "${s.h.title}". Its own line can be left out` : ''}`; });
  const rest = left.slice(now.length);
  return done({ left: left.length, pages: made.pages, ...(made.left ? { pages_left: made.left } : {}), happenings: now.map((s, i) => ({ letter: letterOf(i), id: s.h.id, code: s.code, rows: s.rows.map((r) => r.clips.map((c) => c.asset)) })), cost: whole }, [
    `${wrote ? 'Left' : 'Not looked at yet'}: ${cost}. ${rest.length ? `${now.length === 1 ? 'This is the first part of them' : `These are the first ${many(now)}`}, ${plural(clipsIn(now), 'clip')}; the answer to what you write brings the next. You can stop after any of them and go on later with the same command.` : 'These are all of them.'}${!wrote && left.length > 12 && !(from || to) ? ` With helpers, --shares 4 gives each of them a line of its own.` : ''}`,
    ...(allowed ? [] : [FRAMES_ASK, ...(store.settingOf(project, LOOK_HERE) === true ? [] : ['If they would rather have no picture leave this Mac: Settings, This Mac, "Describe on This Mac" has the model here write it down, one clip after another.'])]),
    files.length ? `Look at ${files.length === 1 ? files[0] : `${files.join(' ')}, all in one go`}. A row of stills for each clip, its name in the form over it, the second on each still.${list.some((x) => /^[A-Z]+\d+[a-z] /.test(x.clip.label)) ? ' A3a, A3b are takes that look the same: they share the line A3.' : ''}` : null,
    made.left ? `${plural(made.left, 'page')} ${made.left === 1 ? 'is' : 'are'} not made yet, as this Mac is busy: run ${go} again, and it makes ${made.left === 1 ? 'it' : 'them'}. Write nothing of what you did not see.` : null,
    none.length ? `No picture could be had of ${none.join(', ')}: ? as its sentence says so.` : null,
    '', ...heads, ...(known.length ? ['', 'Seen before in this film:', ...known] : []),
    '', ...(wrote ? [`Written as before: ${go} --write - <<'SEEN' ... SEEN`] : [`Then write one line for each happening and one for each of its rows, and send them. ${HOW.split('\n').slice(-1)[0]}`, `${cut0} ${go.slice(5)} --write - <<'SEEN'`, `${letterOf(0)} ${now[0].h.id}.${now[0].code} | ${HOW.split('\n')[0].slice(4)}`, ...HOW.split('\n').slice(1, -1), 'SEEN', `To put something right later, sent the same way: ${ALSO.replaceAll('\n', ' | ')}`]), notHere, more,
  ]);
}
