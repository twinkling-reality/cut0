// Stories nobody thought of: made at random over the clips of the boat film, each laid and then changed once. Whatever is asked, the
// list has to be one that can be played, and what could not be had has to be said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEAT, CLIPS, FIRST, LINES, P, SONG, boatFilm, idOf } from './lay-made.mjs';
import { parseEditTableTsv } from '../src/edit-table-parse.mjs';
import { layTold } from '../src/kit/lay.mjs';

const FPS = 25; const names = Object.keys(CLIPS).filter((n) => n !== 'held'); const clipOf = new Map(Object.entries(CLIPS).map(([, c]) => [idOf(c.n), c])); const song = idOf(SONG.n);
// The same numbers at every run.
function dice(seed) { let x = seed * 7919 + 1; const n = (k) => { x = (x * 16807) % 2147483647; return x % k; }; return { n, pick: (list) => list[n(list.length)] }; }
function shotOf({ n, pick }) {
  const name = pick(names); const c = CLIPS[name]; const d = c.seconds; let text = idOf(c.n); const of = n(10); const from = n(Math.max(1, d - 2));
  if (of < 3) text += `, ${from}-${Math.min(d, from + 2 + n(6))}`; else if (of < 4) text += `, from ${from}`; else if (of < 5) text += `, to ${Math.min(d, from + 2)}`; else if (of < 7 && c.says && !c.hold) text += `, "${pick(c.says).text}"`;
  return text + pick(['', '', '', '', ', long', ', short', `, ${2 + n(5)} s`, `, ${1 + n(3)} bars`, ', hear', ', early 0.5 s', ', runs on 0.6 s', ', slow motion', ', dissolve', ', fade', ', starts on stop', ', starts on big', ', ends on drop', ', starts on lift']);
}
function storyOf(d) {
  const long = 15 + d.n(45); const lines = ['film 25 fps']; const sung = d.n(4) > 0; const parts = d.n(2) > 0; if (sung) lines.push(`song ${song}${d.n(3) ? `, ${long} s` : ''}${d.n(4) ? '' : `, big at ${Math.round(long * 0.6)} s`}`);
  for (let i = 0; i < 3 + d.n(12); i++) { if (parts && (!i || !d.n(5))) lines.push('', `# Part ${i}`); lines.push(shotOf(d)); }
  return lines.join('\n');
}
// The rows of all parts in frames of the film.
function filmOf(lists, before = new Map()) {
  let at = 0; const pics = []; const sounds = []; const stops = new Set();
  for (const p of lists) { for (const m of (p.text ?? before.get(p.part)).matchAll(/^# said (\S+) .* on (?:stop|drop)/gm)) stops.add(m[1]); for (const r of parseEditTableTsv(p.text ?? before.get(p.part)).rows) (r.kind === 'snd' ? sounds : pics).push({ ...r, a: at + r.rec_in, b: at + r.rec_out }); at += p.frames; }
  return { pics: pics.sort((x, y) => x.a - y.a), sounds, stops, frames: at };
}
function look({ pics, sounds, frames }, out, say) {
  const said = out.line; let at = 0; const speed = (r) => (r.speed || 100) / 100;
  for (const r of pics) {
    assert.equal(r.a, at, `${say}\n${r.row} begins at frame ${r.a}, and the one before ends at ${at}`); at = r.b; const c = clipOf.get(r.media); if (r.kind !== 'pic') continue;
    assert.ok(r.b - r.a >= 0.45 * FPS, `${say}\n${r.row} is ${r.b - r.a} frames`); assert.ok(Number.isFinite(r.src_in) && r.src_in >= 0, `${say}\n${r.row} from ${r.src_in}`);
    assert.ok(Math.abs((r.src_out - r.src_in) / speed(r) - (r.b - r.a) / FPS) < 0.05, `${say}\n${r.row}: ${r.src_in} to ${r.src_out} in ${r.b - r.a} frames`);
    assert.ok(r.src_out <= c.seconds + 0.05 || /last picture stands/.test(said), `${say}\n${r.row} plays to ${r.src_out} of ${c.seconds}`);
  }
  assert.equal(at, frames, `${say}\nthe pictures end with the film`);
  // Nothing of what the person keeps back is seen or heard, not a picture of it.
  for (const r of [...pics, ...sounds]) for (const [x, y] of [clipOf.get(r.media)?.hold ?? []].flat()) assert.ok(r.src_out <= x + 0.001 || r.src_in >= y - 0.001, `${say}\n${r.row} has ${r.src_in} to ${r.src_out}, and ${x} to ${y} is kept back`);
  const goesOn = (r, t) => sounds.some((x) => x !== r && x.media === r.media && (t === r.src_out ? x.a === r.b && Math.abs(x.src_in - t) < 0.05 : x.b === r.a && Math.abs(x.src_out - t) < 0.05));
  // The own sound of a picture goes on at the speed it was recorded at.
  const own = pics.filter((r) => r.kind === 'pic' && r.level_db !== 'mute').map((r) => ({ ...r, src_out: r.src_in + (r.b - r.a) / FPS }));
  for (const r of [...sounds.filter((x) => x.role !== 'music'), ...own]) for (const [a, b, w] of (clipOf.get(r.media).hold ? [] : clipOf.get(r.media).says ?? []).flatMap((l) => l.words)) for (const t of [r.src_in, r.src_out]) assert.ok(t < a + 0.06 || t > b - 0.06 || goesOn(r, t) || /its voice does|a word is cut at/.test(said), `${say}\n${r.row} cuts "${w}" at ${t}`);
}
// By how many frames each cut is off the beat, but for those that were to be on a stop, which is on none.
const onBeats = ({ pics, sounds, stops }) => { const m = sounds.filter((r) => r.role === 'music'); return pics.slice(1).flatMap((r, i) => { if (stops.has(r.row) || stops.has(pics[i].row)) return []; const s = m.find((x) => r.a >= x.a && r.a <= x.b); if (!s) return []; const t = (s.src_in + (r.a - s.a) / FPS - FIRST) / BEAT; return [Math.abs(t - Math.round(t)) * BEAT * FPS]; }); };

test('any story gives a list that can be played, on the beat, with no word cut and no picture that stands still unsaid, and so does any change of it', async (t) => {
  const f = boatFilm(t); const lay = (story, lists) => layTold({ store: f.store, project: P, root: '/', story, lists }); let laid = 0; let off = 0; let cuts = 0;
  for (let seed = 1; seed <= 140; seed++) {
    const d = dice(seed); const story = storyOf(d); const say = `story ${seed}:\n${story}`; const out = await lay(story).catch((e) => { assert.fail(`${say}\n${e.stack}`); }); const film = filmOf(out.lists); look(film, out, say); laid++;
    const by = onBeats(film); cuts += by.length; off += by.filter((x) => x > 1.6).length;
    // One change: it holds for that too, and every other picture is the one it was.
    const ids = film.pics.filter((r) => r.kind === 'pic').map((r) => r.row); const id = d.pick(ids); const to = d.pick(ids.filter((x) => x !== id)); const change = d.pick([`${id}: ${2 + d.n(4)} s`, `drop ${id}`, `after ${id}: ${shotOf(d)}`, `${id}: ${shotOf(d)}`, `move ${id} after ${to}`, `move ${id} before ${to}`]);
    const texts = new Map(out.lists.map((l) => [l.part, l.text])); const next = await lay(change, out.lists.map((l) => ({ part: l.part, text: l.text }))).catch((e) => { assert.fail(`${say}\n${change}\n${e.stack}`); }); const now = filmOf(next.lists, texts); look(now, { line: `${next.line}\n${out.line}` }, `${say}\nthen ${change}`);
    const what = (r) => [r.media, r.src_in, r.src_out, r.b - r.a, r.speed, r.scale, r.pos_x, r.pos_y, r.level_db].join(' '); const was = new Map(film.pics.map((r) => [r.row, what(r)])); for (const r of now.pics) if (r.row !== id && was.has(r.row)) assert.equal(what(r), was.get(r.row), `${say}\nthen ${change}\n${r.row}`);
    const then = onBeats(now); cuts += then.length; off += then.filter((x) => x > 1.6).length;
  }
  assert.equal(laid, 140); assert.ok(cuts > 800 && off <= cuts * 0.01, `${off} of ${cuts} cuts are off the beat`);
});
