// How right cut0 is about the seconds of a clip, held against a made-up trip of which every second is known:
//   node scripts/seconds-eval/run.mjs --film <trip>,<trip> --data <cut0 data>,<cut0 data> [--project <id>,<id>] [--code <a cut0>] [--today] [--unfollowed] [--show <file>]
//
// It says, for each kind of thing that happens, how many of the true ones are told within half a second and how many a minute
// are told where there is nothing; and how often the seconds it would take are those one would take: they lie over the true
// ones by half or more. --today asks what a cut0 without clip-seconds.mjs has to say, --code lays another cut0's files under it.
// --unfollowed asks as of clips that came in before they were followed ten times a second (clip.follow), as those of an older film are.
// Reads only. A drawn trip is plainer than life: its people move in few ways, its light is even, its cameras sway like a
// clock. What is wrong here is wrong; what is right here has still to be looked at in filmed clips.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { truthOf } from './truth.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, d = null) => { const i = args.indexOf(`--${name}`); return i < 0 ? d : args[i + 1]; };
const has = (name) => args.includes(`--${name}`);
const code = path.resolve(opt('code', path.join(here, '..', '..')));
const load = (f) => import(pathToFileURL(path.join(code, 'src', f)));
const own = (f) => import(pathToFileURL(path.join(here, '..', '..', 'src', f)));
const [films, datas, projects] = ['film', 'data', 'project'].map((k) => (opt(k) ?? '').split(',').filter(Boolean));
if (!films.length || films.length !== datas.length || (projects.length && projects.length !== films.length)) { console.error('say --film and --data, as many of each, and --project for each where a data folder holds more than one'); process.exit(2); }
const NEAR = 0.5; const LONG = Number(opt('long', 3));
const { ledOf } = await own('clip-events.mjs');
const { openStore } = await load('store.mjs');
const { rankMoments } = await load('moments.mjs');
const { projectClipProfiles } = await load('footage/profile-cache.mjs');
const seconds = has('today') ? null : await load('clip-seconds.mjs');

// What a cut0 without events of its own has to say of when things happen: where the states it knows by the second change.
function today(store, project, profiles, id) {
  const facts = profiles.clips.get(id)?.facts ?? []; const out = []; const put = (kind, at_s) => out.push({ kind, at_s });
  const led = /pan|tilt|push|pull|whip/;
  const cam = facts.filter((f) => f.kind === 'camera_motion').sort((a, b) => a.from_s - b.from_s);
  cam.forEach((f, i) => { if (!led.test(f.label)) return; if (i && !led.test(cam[i - 1].label)) put('camera starts', f.from_s); if (cam[i + 1] && !led.test(cam[i + 1].label)) put('camera settles', f.to_s); });
  const frames = store.listObservations({ project, asset: id, name: 'vision.frames', full: true })[0]?.value?.frames ?? [];
  frames.forEach((f, i) => { const was = frames[i - 1]; if (!was) return; for (let k = was.people ?? 0; k < (f.people ?? 0); k++) put('comes in', (was.t + f.t) / 2); for (let k = f.people ?? 0; k < (was.people ?? 0); k++) put('goes out', (was.t + f.t) / 2); });
  for (const m of rankMoments(store, project, { asset: id, limit: 20 }).moments) { put('movement begins', m.setup_s ?? m.in_s); put('movement peaks', m.peak_s ?? (m.in_s + m.out_s) / 2); }
  for (const f of facts) { if (f.kind === 'sound_event' && f.from_s > 0.2) put('a sound', f.from_s); if (f.kind === 'speech') { put('speech begins', f.from_s); put('speech ends', f.to_s); } }
  return out;
}
function readClip(store, project, id) {
  if (!has('unfollowed')) return seconds.readClip(store, project, id);
  const m = seconds.measuredOf(store, project, id); if (m) delete m.measured.follow;
  return m && Object.keys(m.measured).length ? seconds.clipFrom(m) : null;
}
const over = (a, b) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0])) / Math.max(a[1] - a[0], b[1] - b[0]);
const pct = (x, n) => (n ? `${((100 * x) / n).toFixed(1)}` : '-');

// What somebody filmed for begins or is at its height with some change: how often anything that begins or ends, or is at its height, is told
// within half a second of it, and how often that would be at any second whatever.
const EDGES = new Set(['movement begins', 'movement ends', 'comes in', 'goes out', 'arms up', 'jumps', 'goes down', 'gets up', 'looks at the camera', 'camera settles', 'camera starts', 'a sound', 'speech begins', 'a laugh']);
const PEAKS = new Set(['movement peaks', 'arms up', 'jumps', 'goes down', 'gets up', 'a sound', 'movement ends']);
const edge = { of: 0, begins: 0, beginsLuck: 0, height: 0, heightLuck: 0 };
const near = (list, t) => list.some((e) => Math.abs(e.at_s - t) <= NEAR);
const luck = (list, dur) => { let n = 0; for (let k = 0; k < 100; k++) if (near(list, ((k + 0.5) / 100) * dur)) n++; return n / 100; };
// That somebody looks at the camera is told from when to when: of that time, how much somebody really does, whoever it is, and how much of the clips somebody does.
const look = { told: 0, right: 0, true_: 0, found: 0, all: 0 };
const tally = {}; let minutes = 0; const pick = { of: 0, first: 0, three: 0, five: 0, guess: 0, guess3: 0, guess5: 0, start: 0, middle: 0, strongest: 0, start1: 0, line: 0, lineOf: 0, action: 0, actionOf: 0 };
let took = 0; let asked = 0; let fine = 0;
for (const [i, film] of films.entries()) {
  const store = openStore(path.join(datas[i], 'cut0.db'), { readOnly: true });
  const all = store.db.prepare("SELECT DISTINCT project FROM asset_paths WHERE path LIKE '/%' ORDER BY project").all().map((r) => r.project); const project = projects[i] ?? (all.length === 1 ? all[0] : null);
  if (!all.includes(project)) { console.error(`${datas[i]} ${project ? `has no ${project}` : 'holds more than one or none'}: say --project, ${all.join(' or ') || 'nothing was read in there'}`); process.exit(2); }
  const profiles = projectClipProfiles(store, project);
  const byFile = new Map(store.db.prepare("SELECT asset, path FROM asset_paths WHERE project = ? AND path LIKE '/%'").all(project).map((r) => [path.basename(r.path), r.asset]));
  for (const t of truthOf(path.resolve(film), { ledOf, long: LONG })) {
    const id = byFile.get(t.file); if (!id) continue;
    asked++; minutes += t.dur / 60;
    const t0 = performance.now();
    const clip = seconds ? readClip(store, project, id) : null; if (seconds && !clip) continue;
    const told = seconds ? clip.events : today(store, project, profiles, id);
    if (clip?.tracks.fine) fine++;
    for (const [kind, true_] of Object.entries(t.events)) {
      const s = (tally[kind] ??= { of: 0, hit: 0, near1: 0, told: 0, wrong: 0, off: [] });
      const mine = told.filter((e) => e.kind === kind); s.of += true_.length; s.told += mine.length;
      const pairs = []; true_.forEach((a, x) => mine.forEach((e, y) => { const d = Math.abs(e.at_s - a); if (d <= 1) pairs.push([d, x, y, e.at_s - a]); })); pairs.sort((a, b) => a[0] - b[0]);
      const [mx, my] = [new Set(), new Set()];
      for (const [d, x, y, e] of pairs) if (!mx.has(x) && !my.has(y)) { mx.add(x); my.add(y); s.near1++; s.off.push(e); if (d <= NEAR) s.hit++; }
      const also = kind.startsWith('movement') ? [...t.also, ...t.moments.flatMap((m) => [m.from, m.at, m.to])] : kind === 'a sound' ? [...t.sounds.map((x) => x.at), ...t.says.map((x) => x.at)] : kind === 'speech begins' ? t.says.map((x) => x.at) : kind === 'speech ends' ? t.says.map((x) => x.to) : [];
      mine.forEach((e, y) => { if (my.has(y) && true_.some((a) => Math.abs(a - e.at_s) <= NEAR)) return; if (also.some((a) => Math.abs(a - e.at_s) <= NEAR) || (kind === 'a sound' && t.sounds.some((x) => x.at <= e.at_s && x.to >= e.at_s))) return; s.wrong++; });
      if (opt('show') === t.file) console.log(`${kind}: true ${true_.join(' ') || 'none'} | told ${mine.map((e) => e.at_s).join(' ') || 'none'}`);
    }
    { const [b, p] = [told.filter((e) => EDGES.has(e.kind)), told.filter((e) => PEAKS.has(e.kind))]; for (const m of t.moments) if (m.whole && m.from > 0.3) { edge.of++; edge.begins += near(b, m.from); edge.beginsLuck += luck(b, t.dur); edge.height += near(p, m.at); edge.heightLuck += luck(p, t.dur); } }
    if (t.looks) { const said = told.filter((e) => e.kind === 'looks at the camera' && e.to_s > e.at_s).map((e) => [e.at_s, e.to_s]); const in_ = (list, x) => list.some(([a, b]) => x >= a && x <= b); for (let x = 0.05; x < t.dur; x += 0.1) { const [m, r] = [in_(said, x), in_(t.looks, x)]; look.all++; look.told += m; look.true_ += r; look.right += m && r; } }
    const strongest = rankMoments(store, project, { asset: id, limit: 1 }).moments[0];
    const pieces = seconds ? seconds.candidates(clip, LONG) : strongest ? rankMoments(store, project, { asset: id, limit: 5 }).moments.map((m) => { const a = Math.max(0, Math.min(t.dur - LONG, (m.in_s + m.out_s) / 2 - LONG / 2)); return { from_s: a, to_s: a + LONG }; }) : [];
    took += performance.now() - t0;
    const best = t.best.length ? t.best : t.lines; if (!best.length) continue; // what they filmed for, or where that is nothing that moves, what is said
    const right = (p) => p && best.some((b) => over([p.from_s, p.to_s], b) >= 0.5);
    const at = (a) => ({ from_s: Math.max(0, Math.min(t.dur - LONG, a)), to_s: Math.max(0, Math.min(t.dur - LONG, a)) + LONG });
    pick.of++; if (right(pieces[0])) pick.first++; if (pieces.slice(0, 3).some(right)) pick.three++; if (pieces.slice(0, 5).some(right)) pick.five++;
    if (pieces[0] && best.some((b) => Math.abs(b[0] - pieces[0].from_s) <= 1)) pick.start1++;
    if (right(at(0))) pick.start++; if (right(at(t.dur / 2 - LONG / 2))) pick.middle++; if (strongest && right(at((strongest.in_s + strongest.out_s) / 2 - LONG / 2))) pick.strongest++;
    // What somebody who guesses gets: every start is as likely as any other; several guesses lie apart by half a piece or more, spread evenly.
    let g = 0; const N = 200; for (let k = 0; k < N; k++) if (right(at(((k + 0.5) / N) * (t.dur - LONG)))) g++; g /= N; pick.guess += g;
    const spread = (m) => { let h = 0; for (let k = 0; k < 50; k++) { const step = (t.dur - LONG) / m; for (let j = 0; j < m; j++) if (right(at((j + (k + 0.5) / 50) * step))) { h++; break; } } return h / 50; };
    pick.guess3 += spread(3); pick.guess5 += spread(5);
    if (t.best.length) { pick.actionOf++; if (pieces.slice(0, 3).some((p) => t.best.some((b) => over([p.from_s, p.to_s], b) >= 0.5))) pick.action++; }
    if (t.lines.length) { pick.lineOf++; if (pieces.slice(0, 3).some((p) => t.lines.some((b) => over([p.from_s, p.to_s], b) >= 0.5))) pick.line++; }
    if (opt('show') === t.file) { console.log(`moments ${t.moments.map((m) => `${m.what} ${m.from}/${m.at}/${m.to}${m.whole ? '' : ' (cut off)'}`).join('; ')}\nfaults ${t.faults.map((f) => `${f.kind} ${f.from}-${f.to}`).join(', ')}\nbest true ${JSON.stringify(best)}`); for (const p of pieces) console.log(' ', JSON.stringify(p)); if (seconds) for (const e of clip.events) console.log('   ', e.at_s, e.kind, '|', e.what, e.sure); }
  }
  store.close();
}
console.log(`${asked} clips, ${minutes.toFixed(1)} minutes${seconds ? `, ${fine} of them followed` : ', as a cut0 without events says it'}; ${(took / asked).toFixed(1)} ms a clip`);
console.log(`${'what happens'.padEnd(22)}${'true'.padStart(6)}${'within 0.5 s'.padStart(14)}${'within 1 s'.padStart(12)}${'wrong a minute'.padStart(16)}${'median off'.padStart(12)}`);
let [all, hit, wrong] = [0, 0, 0];
for (const [kind, s] of Object.entries(tally)) {
  const off = s.off.sort((a, b) => a - b); all += s.of; hit += s.hit; wrong += s.wrong;
  console.log(`${kind.padEnd(22)}${String(s.of).padStart(6)}${`${s.hit} (${pct(s.hit, s.of)})`.padStart(14)}${pct(s.near1, s.of).padStart(12)}${(s.wrong / minutes).toFixed(2).padStart(16)}${(off.length ? off[off.length >> 1].toFixed(2) : '-').padStart(12)}`);
}
console.log(`${'all'.padEnd(22)}${String(all).padStart(6)}${`${hit} (${pct(hit, all)})`.padStart(14)}${''.padStart(12)}${(wrong / minutes).toFixed(2).padStart(16)}`);
if (!look.all) console.log('somebody looks at the camera: not known of these trips, there is no work/facts.jsonl for them as they were drawn');
else if (look.told) console.log(`somebody looks at the camera: of the time that is told ${pct(look.right, look.told)} of 100 is so (of all the time ${pct(look.true_, look.all)}), and of the time that is so ${pct(look.right, look.true_)} is told`);
console.log(`what they filmed for (${edge.of}): something begins or ends within 0.5 s of its beginning ${pct(edge.begins, edge.of)} (at any second ${pct(edge.beginsLuck, edge.of)}), something is at its height within 0.5 s of its own ${pct(edge.height, edge.of)} (at any second ${pct(edge.heightLuck, edge.of)})`);
console.log(`best ${LONG} s, lying over the true ones by half, of ${pick.of} clips: first ${pct(pick.first, pick.of)}, of three ${pct(pick.three, pick.of)}, of five ${pct(pick.five, pick.of)}; start within 1 s ${pct(pick.start1, pick.of)}`);
console.log(`  a guess ${pct(pick.guess, pick.of)}, three guesses ${pct(pick.guess3, pick.of)}, five ${pct(pick.guess5, pick.of)}; the start ${pct(pick.start, pick.of)}, the middle ${pct(pick.middle, pick.of)}, the strongest moment of today ${pct(pick.strongest, pick.of)}`);
console.log(`  of three: what they filmed for ${pick.action} of ${pick.actionOf} (${pct(pick.action, pick.actionOf)}), a line whole ${pick.line} of ${pick.lineOf} (${pct(pick.line, pick.lineOf)})`);
