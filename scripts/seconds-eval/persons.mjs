// Whether the order of the pieces that is learned from the shots of a film (src/clip-learnt.mjs) finds out who takes by what, and from how many
// shots; and whether it does harm to somebody who takes by nothing that is measured. The clips are those of made trips, the persons are made up:
//   node scripts/seconds-eval/persons.mjs --data <cut0 data>,<cut0 data> [--reps 6] [--code <a cut0>]
//
// Each person takes one stretch of a clip by chance, those with more of what they like more often. Learned is from some clips, asked is of
// others. What stands in the table is worked out over all the person could have taken, so it has no luck of the draw in it: how often of
// 100 a piece lies over what they take by half. A person is known best where one knows how they take (the last column): nobody can do better.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2); const opt = (name, d = null) => { const i = args.indexOf(`--${name}`); return i < 0 ? d : args[i + 1]; };
const code = path.resolve(opt('code', path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'))); const load = (f) => import(pathToFileURL(path.join(code, 'src', f)));
const datas = (opt('data') ?? '').split(',').filter(Boolean); if (!datas.length) { console.error('say --data, the data of one made trip or of several'); process.exit(2); }
const REPS = Number(opt('reps', 6)); const TEST = 60; const LONGS = [1, 1.5, 2.5]; const SHOTS = [0, 5, 10, 20, 40, 80, 110];
const { openStore } = await load('store.mjs'); const { candidates, readClip } = await load('clip-seconds.mjs'); const { learnFrom, lessonOf } = await load('clip-learnt.mjs');

// How much more likely the stretch that stands highest in its clip by a sign is taken than the one that stands lowest: e to the power of this.
const PERSONS = {
  'who is near, weakly': { people: 1.3, near: 0.5 }, 'who is near': { people: 3.5 }, movement: { act: 3.5 }, 'movement, weakly': { act: 1.6 }, sound: { sound: 3.5 },
  'a camera that stands, nobody': { steady: 2.5, people: -2.5 }, 'nothing that is measured': {},
};
let seed = 5; const chance = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const mixed = (list) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(chance() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// One clip and one length: every start, the ranks of its signs, and what each person takes of it.
const clips = [];
for (const data of datas) {
  const store = openStore(path.join(data, 'cut0.db'), { readOnly: true });
  for (const { project, asset } of store.db.prepare("SELECT DISTINCT project, asset FROM asset_paths WHERE path LIKE '/%' ORDER BY asset").all()) {
    let clip = null; try { clip = readClip(store, project, asset); } catch { /* not a clip */ } if (!clip || clip.dur < 4) continue;
    const of = LONGS.map((long) => { const l = lessonOf(clip, 0, long); return l && { clip, long, l, starts: l.starts }; }).filter(Boolean); if (of.length) clips.push(of);
  }
  store.close();
}
const taken = (c, taste) => { const e = c.l.rows.map((r) => Math.exp(Object.entries(taste).reduce((v, [k, w]) => v + w * r[c.l.signs.indexOf(k)], 0))); const all = e.reduce((a, b) => a + b, 0); return e.map((x) => x / all); };
const over = (c, p, at) => p.reduce((v, x, j) => v + (at.some((a) => Math.abs(c.starts[j] - a) <= c.long / 2 + 1e-6) ? x : 0), 0);
const evenly = (c, p, n) => { let v = 0; const room = c.starts.at(-1); for (let k = 0; k < 20; k++) v += over(c, p, Array.from({ length: n }, (_, j) => (room / n) * (j + (k + 0.5) / 20))); return v / 20; };
function best(c, p, n) { const left = [...p]; const at = []; while (at.length < n) { const v = c.starts.map((a) => over(c, left, [a])); const i = v.indexOf(Math.max(...v)); at.push(c.starts[i]); c.starts.forEach((s, j) => { if (Math.abs(s - c.starts[i]) <= c.long / 2 + 1e-6) left[j] = 0; }); } return at; }

console.log(`${clips.length} clips. Of 100, how often the first piece / one of three lies over what the person takes by half`);
for (const [name, taste] of Object.entries(PERSONS)) {
  console.log(`\ntakes by ${name}\n${'learned from'.padEnd(14)}${'with it'.padEnd(16)}${'without it'.padEnd(16)}${'guesses'.padEnd(16)}who knows them`);
  for (const shots of SHOTS) {
    if (shots + 20 > clips.length) continue; const sum = Array.from({ length: 4 }, () => [0, 0]); let n = 0;
    for (let r = 0; r < REPS; r++) {
      const all = mixed(clips);
      const lessons = all.slice(0, shots).map((of) => { const c = of[Math.floor(chance() * of.length)]; const p = taken(c, taste); let u = chance(); let i = 0; while (i < p.length - 1 && (u -= p[i]) > 0) i++; return lessonOf(c.clip, c.starts[i], c.starts[i] + c.long); });
      const learnt = learnFrom(lessons);
      for (const of of all.slice(shots, shots + TEST)) {
        const c = of[Math.floor(chance() * of.length)]; const p = taken(c, taste); n++; const at = (l) => candidates(c.clip, c.long, { most: 3, learnt: l }).map((x) => x.from_s);
        [at(learnt), at(null), null, best(c, p, 3)].forEach((s, k) => { sum[k][0] += s ? over(c, p, s.slice(0, 1)) : evenly(c, p, 1); sum[k][1] += s ? over(c, p, s) : evenly(c, p, 3); });
      }
    }
    const f = ([a, b]) => `${((100 * a) / n).toFixed(1)} / ${((100 * b) / n).toFixed(1)}`.padEnd(16); console.log(`${`${shots} shots`.padEnd(14)}${sum.map(f).join('')}`.trimEnd());
  }
}
