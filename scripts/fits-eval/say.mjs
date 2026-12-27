// What fits-eval.mjs prints: numbers in tables. Every word in it stands in this code: a name that comes from the process that
// read the film is printed only where cut0's own files have it too, and else as "?".
import fs from 'node:fs';
import path from 'node:path';
import { besideOf, luckOf, mean, middle, rangeOf } from './count.mjs';
import { BESIDE, FIT_SECONDS, SECONDS, plainNames, todayNames } from './ways.mjs';

const FIXED = new Set(['a guess', ...plainNames, ...todayNames, ...Object.keys(SECONDS), 'fits', 'fits, all kinds alike', 'fits told to look away', 'fits told to look away, with the reason written for the shot', ...Object.keys(FIT_SECONDS),
  'start', 'code', 'copy', 'open', 'cut', 'strip', 'footage', 'holes', 'ask', 'hidden', 'count', 'NO_SUCH_FILM', 'NO_CUT', 'TOO_FEW_SHOTS', 'NOT_HIDDEN', 'DATABASE', 'REFUSED', 'FAULT', 'ENDED', 'NO_MEMORY', 'PARTS_DIFFER']);
const WITHOUT = 'fits without ';
// The names that may be printed: those above, the kinds that stand as a text in fits.mjs and what it is made of, cut0's own files.
export function namesIn(code) {
  let source = ''; const src = path.join(code, 'src');
  for (const f of fs.readdirSync(src, { recursive: true })) if (/(?:^|\/)fits[\w-]*(?:\/[\w-]+)*\.mjs$/.test(String(f))) source += fs.readFileSync(path.join(src, String(f)), 'utf8');
  const kind = (k) => /^[a-z][a-z_ -]{0,30}$/.test(k) && new RegExp(`(?:['"]${k}['"]|\\b${k}:)`).test(source);
  const word = (w) => (FIXED.has(w) || /^E[A-Z]{3,12}$/.test(w ?? '') ? w : typeof w === 'string' && w.startsWith(WITHOUT) && kind(w.slice(WITHOUT.length)) ? w : '?');
  const places = (list) => { const l = (list ?? []).filter(([f, n]) => /^(?:src|scripts)\/[\w./-]+\.mjs$/.test(f) && !f.includes('..') && Number.isInteger(n) && fs.existsSync(path.join(code, f))).map(([f, n]) => `${f}:${n}`); return l.length ? ` (${l.join(' < ')})` : ''; };
  return { word, places };
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const numbers = (v) => (Array.isArray(v) ? v.map(numbers) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => /^[a-z_0-9]+$/.test(k)).map(([k, x]) => [k, numbers(x)])) : typeof v === 'boolean' ? v : num(v));
const pct = (v) => (v === null || v === undefined ? '-' : (Math.round(v * 1000) / 10).toFixed(1));
const pad = (s, n) => String(s).padStart(n);
const KEYS = ['clip_1', 'clip_5', 'clip_20', 'shown_5', 'clips_5', 'seconds_1', 'seconds_5', 'moment_1', 'moment_5', 'moment_20', 'clip_rr'];

function sideOf(got, names, aside) {
  const ways = got.rows.map(([name, list]) => {
    const own = list.filter((r) => r.aside === aside); const map = new Map(own.map((r) => [r.shot, { ...r, well: typeof r.well === 'boolean' ? r.well : null }]));
    const col = (key, ok = () => true) => rangeOf(own.filter((r) => r.values[key] !== undefined && ok(r)).map((r) => ({ scene: r.scene, value: r.values[key] })));
    const a = new Map(got.asked).get(name); const count = (how) => own.filter((r) => r.how === how).length;
    return {
      name: names.word(name), map, shots: own.length, of: Object.fromEntries(KEYS.map((k) => [k, col(k)])),
      stays: col('clip_5', (r) => r.stays), jumps: col('clip_5', (r) => !r.stays), again: col('clip_5', (r) => r.again), once: col('clip_5', (r) => !r.again), edge: col('clip_5', (r) => r.edge),
      cpu: num(middle(a.cpu)), cpu_most: a.cpu.length ? Math.max(...a.cpu) : null, first: num(middle(a.first)), not_asked: count('not_asked'), nothing: count('nothing'), not_well: own.filter((r) => r.well === false).length, failed: count('failed'), elsewhere: own.filter((r) => r.there === false).length, there: col('clip_5', (r) => r.there !== false), where: count('failed') || count('not_asked') ? names.places(a.where) : '',
    };
  });
  const seconds = got.seconds.map(([name, list]) => {
    const own = list.filter((r) => r.aside === aside); const ok = own.filter((r) => r.in_off !== null); const free = ok.filter((r) => r.free > 1);
    return { name: names.word(name), shots: own.length, none: own.length - ok.length, failed: own.filter((r) => r.failed).length, where: names.places(own.find((r) => r.failed)?.failed), choice: free.length,
      in_off: middle(free.map((r) => r.in_off)), out_off: middle(free.map((r) => r.out_off)), long_off: middle(free.map((r) => r.long_off)), half: mean(free.map((r) => (r.in_off <= 0.5 ? 1 : 0))), one: mean(free.map((r) => (r.in_off <= 1 ? 1 : 0))), same: rangeOf(free.map((r) => ({ scene: r.scene, value: r.same }))), map: new Map(free.map((r) => [r.shot, { scene: r.scene, values: { same: r.same } }])) };
  });
  return { ways, seconds, shots: ways[0]?.shots ?? 0, scenes: new Set(got.rows[0]?.[1].filter((r) => r.aside === aside).map((r) => r.scene)).size };
}
export function summary(got, names) {
  return { film: { ...numbers(got.film), lost: num(got.lost) }, has_fits: !!got.has_fits, open: sideOf(got, names, false), aside: sideOf(got, names, true), signs: got.signs ?? [] };
}

export function filmLines({ film: f }) {
  const k = f.known_of; const both = (x) => `${pct(x?.used)} and ${pct(x?.unused)}`;
  return [
    `The newest cut: ${f.pics} pictures, ${f.shots} of them measured (${f.left.no_clip} show no clip cut0 has, ${f.left.held} one that is held back, ${f.left.no_seconds} say no seconds); ${f.left.over} more lie over or under others and are not measured. ${f.clips} clips could stand anywhere, ${f.videos} of them film; ${f.timed} say when they were filmed; the cut uses ${f.used}.`,
    `Scenes by when they were filmed${f.gap_min ? ` (a pause of ${f.gap_min} minutes ends one)` : ' could not be told, so runs of 8 shots stand for them'}: ${f.scenes}. Held aside: ${f.aside} shots of ${f.aside_scenes} scenes; in ${f.seams} places of the cut one side meets the other.`,
    ...(f.lost ? [`UP TO ${f.lost} OF THE OTHER SHOTS WERE NOT WHERE THEY ARE IN THE CUT when a question was asked, so what stands beside a hole may be wrong.`] : []),
    `Of the shots, ${f.stays} have a neighbour of their own scene, ${f.again} show a clip the cut uses elsewhere too, ${f.joined} of those right beside it. The same moment is shown by ${f.moment.toFixed(1)} clips on average.`,
    `Of 100 clips the cut uses and of 100 it does not, so many are known from their own file and not from Final Cut alone: ${both(k.file)}; have a description: ${both(k.described)}; pictures ready for the search: ${both(k.pictures)}; the camera's movement: ${both(k.camera)}; a face: ${both(k.faces)}; words: ${both(k.speech)}. A wide gap there would tell of the cut by itself.${f.unknown ? ` ${f.unknown} records of a kind this measure does not know were left out.` : ''}`,
  ];
}

const isPlain = (w) => w.name === 'a guess' || plainNames.includes(w.name);
const best = (list, key) => list.filter((w) => w.of[key].mean !== null).sort((a, b) => b.of[key].mean - a.of[key].mean || b.of.clip_rr.mean - a.of.clip_rr.mean)[0] ?? null;
const apart = (a, b, key) => { const d = besideOf(a.map, b.map, key); return d.shots ? `${d.mean >= 0 ? '+' : ''}${pct(d.mean)} (${d.least === null ? 'one scene' : `${pct(d.least)} to ${pct(d.most)}`}), right alone ${d.only} against ${d.other}` : 'nothing in common'; };
// The places at which a way of asking gave an answer: one that broke, or that could not be asked, says nothing of how right it is.
const answered = (w) => ({ map: new Map([...w.map].filter(([, r]) => r.how !== 'failed' && r.how !== 'not_asked')) });
// Whether to believe it when it says that nothing there fits well.
function wellLines(x) {
  const l = [...x.map.values()]; const of = (well) => l.filter((r) => r.well === well); const [yes, no] = [of(true), of(false)];
  const hit = (list) => `${pct(mean(list.map((r) => r.values.shown_5)))} of 100`;
  return no.length ? [`Where fits said that nothing fits well (${no.length} of these places) the clip was shown in the first five ${hit(no)}, elsewhere ${hit(yes)}.`] : [`fits never said here that nothing fits well.`];
}
const sidesOf = (side) => {
  const fits = side.ways.find((w) => w.name === 'fits'); const today = best(side.ways.filter((w) => todayNames.includes(w.name)), 'clip_5');
  return { plain: best(side.ways.filter(isPlain), 'clip_5'), fits, today, lead: fits ?? today };
};
// What is read first: what is measured beside the best plain way.
export function firstLines(side) {
  const { plain, fits, today, lead } = side.shots ? sidesOf(side) : {}; const who = fits ? 'fits' : `the best of what cut0 has today ("${today?.name}")`;
  if (!lead || !plain) return [];
  // Where a plain way is better that comes first: somebody would do better without cut0.
  const said = [['clip_5', 'The very clip that was chosen, in the first five'], ...(fits ? [['shown_5', 'That clip or a piece it is another take of, in the first five'], ['moment_5', 'The same moment, in the first five']] : [])].map(([key, what]) => {
    const b = best(side.ways.filter(isPlain), key); const d = besideOf(lead.map, b.map, key); const sure = d.least !== null && (d.least > 0 || d.most < 0);
    return { worse: d.mean < 0, line: `${d.mean < 0 ? 'A PLAIN WAY IS BETTER. ' : ''}${what}: ${who} ${pct(lead.of[key].mean)} of 100, the best plain way ("${b.name}") ${pct(b.of[key].mean)}.${d.mean === 0 ? ' Alike.' : sure ? '' : ' The difference can be luck.'}${key === 'shown_5' && lead.of.clips_5.mean > 5 ? ` For that ${who} shows ${lead.of.clips_5.mean.toFixed(0)} clips; the plain way has it among its first 20 clips ${pct(b.of.clip_20.mean)} of 100.` : ''}` };
  });
  const broken = fits ? fits.failed + fits.not_asked : 0;
  return [...(broken ? [`FITS GAVE NO ANSWER at ${broken} of these ${fits.shots} places (it failed, or could not be asked). They count as not right in every number of it here.`] : []), ...said.sort((x, y) => y.worse - x.worse).map((x) => x.line)];
}
export function tableLines(side) {
  if (!side.shots) return ['No shot is on this side.'];
  const out = []; const { plain, fits, lead } = sidesOf(side);
  out.push(`Of 100, over ${side.shots} shots of ${side.scenes} scenes. In brackets where it would lie 19 times of 20 had other scenes been filmed.`, '');
  const w = Math.max(...side.ways.map((x) => x.name.length));
  // Of each column its head, what stands in it, and how wide it is.
  const cols = [
    ['the very clip: first', 6, (x) => pct(x.of.clip_1.mean)], ['in 5', 6, (x) => pct(x.of.clip_5.mean)], ['', 17, (x) => `(${pct(x.of.clip_5.least)} to ${pct(x.of.clip_5.most)})`], ['in 20', 7, (x) => pct(x.of.clip_20.mean)], ['1/place', 9, (x) => pct(x.of.clip_rr.mean)],
    ['| with takes: in 5', 8, (x) => pct(x.of.shown_5.mean)], ['clips seen', 11, (x) => (x.of.clips_5.mean === null ? '-' : x.of.clips_5.mean.toFixed(1))],
    ['| its seconds: first', 8, (x) => pct(x.of.seconds_1.mean)], ['in 5', 6, (x) => pct(x.of.seconds_5.mean)],
    ['| the moment: first', 8, (x) => pct(x.of.moment_1.mean)], ['in 5', 6, (x) => pct(x.of.moment_5.mean)], ['in 20', 6, (x) => pct(x.of.moment_20.mean)],
    ['| processor ms', 8, (x) => (x.cpu === null ? '-' : Math.round(x.cpu))], ['most', 6, (x) => (x.cpu_most === null ? '-' : Math.round(x.cpu_most))],
    ['| not asked', 8, (x) => x.not_asked || '.'], ['none', 6, (x) => x.nothing || '.'], ['not well', 9, (x) => x.not_well || '.'], ['failed', 7, (x) => x.failed || '.'],
  ];
  // The head stands over its columns in two lines: the group, then the column.
  const heads = cols.map(([h]) => (h.includes(': ') ? h.split(': ') : h.startsWith('| ') ? ['|', h.slice(2)] : ['', h]));
  const wide = cols.map(([, n], i) => Math.max(n, heads[i][1].length + 1, i && cols[i][0].startsWith('|') ? heads[i][1].length + 3 : 0));
  let top = ' '.repeat(w + 1); let at = w + 1;
  heads.forEach(([g], i) => { if (g) top = `${top.padEnd(at)}${g.startsWith('|') ? ` ${g}` : `  ${g}`}`; at += wide[i]; });
  out.push(top, `${' '.repeat(w + 1)}${heads.map(([, h], i) => pad(h, wide[i])).join('')}`);
  for (const x of side.ways) out.push(`${x.name.padEnd(w + 1)}${cols.map(([, , of], i) => pad(of(x), wide[i])).join('')}`);
  out.push('(clips seen: in the first five pieces with their takes; none: it said that nothing fits)');
  for (const x of side.ways) if (x.where) out.push(`${x.failed ? 'FAILED' : 'Could not be asked'}: ${x.name}${x.where}`);
  for (const x of side.ways) if (x.elsewhere) out.push(`${x.name}: in ${x.elsewhere} of ${x.shots} it answered for a place that is not where the shot was (another time, length or neighbour), as where a title or a gap lies beside the hole. Without those it has the very clip in the first five ${pct(x.there.mean)} of 100, with them ${pct(x.of.clip_5.mean)}.`);
  if (fits) out.push(...wellLines(fits));
  if (plain && lead) {
    const even = side.ways.find((x) => x.name === 'fits, all kinds alike'); const d = fits && even ? besideOf(fits.map, even.map, 'clip_5') : null;
    const luck = [0.1, 0.2, 0.3].map((share) => luckOf(plain.map, 'clip_5', share));
    if (luck[0]) out.push('', `Luck: two ways as good as each other that are right on different shots 1 time in 10, 2 in 10 or 3 in 10 lie up to ${luck.map((l) => pct(l.apart)).join(', ')} of 100 apart in the first five, 19 times of 20${luck[0].together > 1.05 ? ` (${luck[0].together.toFixed(1)} times what as many shots with no scenes in common would give)` : ''}.${d?.shots ? ` The two weighings of fits differ on ${pct((d.only + d.other) / d.shots)} of 100.` : ''} A smaller difference says nothing.`);
    out.push(`Against "${plain.name}", in the first five:`); for (const x of side.ways) if (x !== plain && x.name !== 'a guess') out.push(`  ${x.name.padEnd(w)}  ${apart(x, plain, 'clip_5')}`);
  }
  const without = side.ways.filter((x) => x.name.startsWith(WITHOUT));
  if (fits && without.length) { out.push('', 'What each kind brings: fits without it against fits. Less than 0: the kind helps.', `${' '.repeat(w)}  the same clip in 5                                     the same moment in 5`); for (const x of without) out.push(`  ${x.name.padEnd(w)}  ${apart(x, fits, 'clip_5').padEnd(52)}  ${apart(x, fits, 'moment_5')}    1/place ${apart(x, fits, 'clip_rr').split(' (')[0]}`); }
  const open = side.ways.find((x) => x.name === 'fits told to look away');
  if (fits && open) {
    const [a, b] = [answered(open), answered(fits)]; const d = besideOf(a.map, b.map, 'clip_5'); const some = d.shots < side.shots ? `, at the ${d.shots} of ${side.shots} places where both gave an answer` : '';
    out.push('', d.shots ? `Told to look away on the whole copy against the shot truly gone${some}: ${apart(a, b, 'clip_5')}. ${d.least > 0 ? 'THAT IS MORE THAN LUCK: something of the hidden shot is known.' : 'No sign of a leak.'}` : 'Told to look away on the whole copy it gave no answer that can be held against the other, so whether something leaks is not known.');
  }
  out.push('', 'In the first five, by the kind of place:', `${' '.repeat(w)}  beside its scene   another scene   clip used once   clip used again   first or last of a part`);
  for (const x of side.ways.filter((y) => !y.name.startsWith(WITHOUT))) out.push(`${x.name.padEnd(w)}  ${pad(pct(x.stays.mean), 16)} ${pad(pct(x.jumps.mean), 15)} ${pad(pct(x.once.mean), 16)} ${pad(pct(x.again.mean), 17)} ${pad(pct(x.edge.mean), 25)}`);
  return out;
}
const sec = (v) => (v === null || v === undefined ? '-' : v.toFixed(2));
export function secondsLines(side) {
  if (!side.seconds.length || !side.shots) return [];
  const w = Math.max(...side.seconds.map((x) => x.name.length)); const all = side.seconds.find((x) => x.name === 'a guess');
  const out = [`The second measure: the clip is known, its in and out are hidden. Over ${all?.choice ?? 0} shots that leave more than a second of their clip to choose from. The middle shot is so many seconds off:`,
    `${' '.repeat(w)}     in    out  length   in within 0.5 s   within 1 s   the same seconds (range)     none  failed`];
  for (const x of side.seconds) out.push(`${x.name.padEnd(w)}  ${pad(sec(x.in_off), 5)}  ${pad(sec(x.out_off), 5)}   ${pad(sec(x.long_off), 5)}   ${pad(x.name === 'a guess' ? '-' : pct(x.half), 15)}   ${pad(x.name === 'a guess' ? '-' : pct(x.one), 10)}   ${pad(pct(x.same.mean), 16)} ${`(${pct(x.same.least)} to ${pct(x.same.most)})`.padEnd(16)}${pad(x.none || '.', 5)}  ${pad(x.failed || '.', 6)}${x.where}`);
  // Two ways are asked about the same shots, so what one has more is known far closer than either number by itself.
  const base = side.seconds.find((x) => x.name === 'fits.seconds, told how long') ?? side.seconds.find((x) => x.name === "cut0: the clip's strongest moment");
  const more = (x, y) => { const d = besideOf(x.map, y.map, 'same'); return d.shots ? `${d.mean >= 0 ? '+' : ''}${pct(d.mean)} (${pct(d.least)} to ${pct(d.most)})` : '-'; };
  // Several pieces are held against as many guesses: that is what they are worth to somebody who looks at all of them.
  const named = (name) => side.seconds.find((z) => z.name === name); const even = (x) => { const y = named(BESIDE[x.name]?.guess); return y ? more(x, y) : ''; };
  if (all && base) { out.push('', `The same seconds, over the same shots, of 100 more than:${' '.repeat(Math.max(1, w - 48))}a guess                   ${base.name.padEnd(Math.max(30, base.name.length + 3))}as many guesses spread evenly`); for (const x of side.seconds) if (x !== all) out.push(`${x.name.padEnd(w)}  ${more(x, all).padEnd(24)}  ${(x === base ? '' : more(x, base)).padEnd(Math.max(30, base.name.length + 3))}${even(x)}`.trimEnd()); }
  const pairs = side.seconds.flatMap((x) => [['without what the rest of the cut teaches', 'without'], ['by the place alone, as before', 'before']].map(([says, k]) => [x, named(BESIDE[x.name]?.[k]), says])).filter(([, y]) => y);
  if (pairs.length) { out.push('', 'The same question over the same shots, of 100 more than:'); for (const [x, y, says] of pairs) out.push(`${x.name.padEnd(w)}  ${says.padEnd(42)} ${more(x, y)}`); }
  return out;
}
// The rank of what was taken by each sign alone, those that say most first.
export function signLines(signs) {
  if (!signs?.length) return [];
  const by = new Map(); for (const r of signs) { if (!/^[a-z_ ]{2,20}$/.test(r.sign)) continue; if (!by.has(r.sign)) by.set(r.sign, []); by.get(r.sign).push(r); }
  const rows = [...by].map(([sign, list]) => { const some = list.filter((r) => r.differs); return { sign, n: some.length, of: list.length, all: rangeOf(list.map((r) => ({ scene: r.scene, value: r.rank }))), some: rangeOf(some.map((r) => ({ scene: r.scene, value: r.rank }))) }; }).sort((a, b) => Math.abs((b.all.mean ?? 0.5) - 0.5) - Math.abs((a.all.mean ?? 0.5) - 0.5));
  const cell = (x) => (x.mean === null ? '-' : `${pct(x.mean)} (${pct(x.least)} to ${pct(x.most)})`);
  return ['By each sign alone: where the seconds that were taken stand among all seconds of the same length in their clip, 0 the least of it, 100 the most. 50: the sign says nothing of what is taken. A range that has 50 in it: it can be luck, and of so many signs one in twenty lies outside by luck.',
    `${'sign'.padEnd(14)}  over all shots              shots where it differs   over those`, ...rows.map((r) => `${r.sign.padEnd(14)}  ${cell(r.all).padEnd(26)}  ${pad(`${r.n} of ${r.of}`, 22)}   ${cell(r.some)}`)];
}
export const asideLines = (all) => ['Held aside: these numbers are for the lead alone. They are not given to who builds what is measured.', '', ...firstLines(all.aside), '', ...tableLines(all.aside), '', ...secondsLines(all.aside)];
