// A comment the owner leaves on a cut reaches the agent with where it was left: the cut, its clock, the part, the
// shot and what plays there, in the news of a turn, in board_inbox, in the notes and beside the cut.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { madeFilm, CLIPS, P } from './loop-made.mjs';
import { boardGet, mint, tool } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

const FPS = 25;
test('a comment on a cut is told with its time and its shot, wherever an agent reads it', async (t) => {
  const f = await madeFilm('comment-place', { parts: [], follow: false });
  t.after(() => f.d.stop());
  const v1 = path.join(f.root, 'film', 'film/v1');
  const own = path.join(v1, 'sent/cut-1');
  fs.mkdirSync(own, { recursive: true });
  let at = 0;
  const rows = [['boat', 1, 5], ['gull', 2, 6], ['net', 0, 2]].map(([n, from, to], i) => {
    const row = { kind: 'pic', row: String(i + 1), media: `${n}.mov`, file: `/made/${P}/${n}.mov`, src_in: from, src_out: to, rec_in: at, rec_out: at += (to - from) * FPS, lane: 0 };
    return EDIT_TABLE_COLUMNS.map((k) => row[k] ?? '').join('\t');
  });
  for (const dir of [v1, own]) fs.writeFileSync(path.join(dir, 'LAKE.tsv'), `${[EDIT_TABLE_COLUMNS.join('\t'), ...rows].join('\n')}\n`);
  fs.writeFileSync(path.join(v1, 'FILM.tsv'), `part\tfile\tframes\tstarts\nLake\trenders/Lake.mp4\t${at}\t0\n`);
  fs.writeFileSync(path.join(own, 'SENT.json'), JSON.stringify({ name: 'cut-1', told: 'First.', date: '2026-01-01T00:00:00.000Z', fps: FPS, total_frames: at, total_duration_s: at / FPS, parts: [{ name: 'Lake', frames: at, starts: 0 }] }));
  fs.writeFileSync(path.join(v1, 'LAST-SENT.txt'), 'renders/cut-1-phone.mp4\n');
  saveProjectFormat(f.d.store, DAEMON, P, { project_root: path.join(f.root, 'film'), manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt' });
  const chat = await f.chat();
  const brief = await f.hear(chat.token, 'session_brief', { session: 'one' });
  assert.match(brief, /The newest cut the person was sent is cut-1, 0:10 long, of one part: "Lake"\.(?: Not in it, and so not in the film now: [^\n]*\.)? Every cut: cut0:\/\/sent-films\/harbour\./i);

  const say = (text, origin) => f.owned('precedent', { kind: 'note', scope: 'item', text, origin });
  await say('this wall is not the lake', 'watch:cut-1:5.00');
  await say('and the net goes on', 'watch:cut-1:9.00');
  await say('the whole thing is too long', undefined);
  const news = await f.hear(chat.token, 'turn_news', { session: 'one' });
  assert.match(news, new RegExp(`the owner left a note at 0:05 of cut-1, on shot 2 of "LAKE", which plays 2 to 6 s of ${CLIPS.gull}\\. In their words: "this wall is not the lake"`, 'i'));
  assert.match(news, /the owner left a note\. In their words: "the whole thing is too long"/);
  // How a part is made another way is said once, with the first of them that is at a place of a cut.
  assert.match(news, /"this wall is not the lake" Where they want a part another way, `cut0 kit try \. --part <its name> --asked "<their words>"` in the film's folder makes it beside the one there is\./);
  assert.equal(news.split('kit try').length, 2);

  const box = (await f.ask(chat.token, 'board_inbox', { after: 0 })).items.filter((x) => x.type === 'precedent');
  assert.equal(box.length, 2, 'a comment on a cut is for whoever works on the film');
  const on = { cut: 'cut-1', at: '0:05', t_s: 5, part: box[0].written_on.part, shot: 2, row: '2', clip: { asset: CLIPS.gull, in_s: 2, out_s: 6 } };
  assert.deepEqual(box[0].written_on, on);

  const notes = (await f.ask(chat.token, 'read', { uri: `cut0://notes/${P}` }));
  const one = (notes.notes ?? notes.items).find((n) => /wall/.test(n.text));
  assert.deepEqual([one.time_anchored, one.written_on, one.pin.clip.asset], [true, on, CLIPS.gull]);
  assert.equal((notes.notes ?? notes.items).find((n) => /too long/.test(n.text)).time_anchored, false);
  const sent = await f.ask(chat.token, 'read', { uri: `cut0://sent-films/${P}` });
  assert.deepEqual(sent.films[0].verdicts.map((v) => [v.at, v.text]), [['0:05', 'this wall is not the lake'], ['0:09', 'and the net goes on']]);

  // Asked what is wrong with a sent cut, it has them there too, each at its time; and it is said that no version of
  // its part is known, so that what was not looked at is not taken for right.
  const wrong = await f.ask(chat.token, 'read', { uri: `cut0://problems/${P}/cut-1` });
  assert.deepEqual(wrong.problems.filter((x) => x.source === 'owner note').map((x) => [x.at_s, x.part, x.says]), [
    [5, 'Lake', 'The owner said, and nobody answered yet: "this wall is not the lake"'], [9, 'Lake', 'The owner said, and nobody answered yet: "and the net goes on"'], [undefined, undefined, 'The owner said, and nobody answered yet: "the whole thing is too long"'],
  ]);
  assert.match(wrong.checked.cut, /^in part: Lake, cut0 has not read its list as a version yet/);

  // What they say in a chat they connected is kept with nothing to press, and stands beside the cut with the rest.
  const told = await f.ask(chat.token, 'relay', { project: P, version: 'cut-1', verdicts: [{ text: 'love this shot', verdict: 'yes', t: '0:01' }, { text: 'too slow in all', verdict: 'note' }] });
  assert.deepEqual([told.recorded, told.say_back], [2, ['0:01: shot 1 in Lake, kept']]);
  const page = (await boardGet(f.d, `/api/board/film-cut?project=${P}`)).json.cut;
  assert.deepEqual(page.said.map((n) => [n.t, n.text]), [[null, 'too slow in all'], [1, 'love this shot'], [5, 'this wall is not the lake'], [9, 'and the net goes on']]);
  assert.deepEqual(page.kept.map((k) => k.shot), [1]);
  assert.deepEqual((await f.ask(chat.token, 'read', { uri: `cut0://sent-films/${P}` })).films[0].verdicts.map((v) => [v.at, v.text]), [['0:05', 'this wall is not the lake'], ['0:09', 'and the net goes on'], ['0:01', 'love this shot'], [undefined, 'too slow in all']]);
  // Whoever cuts next has the shot among those to keep, as if they had pressed for it.
  const keep = (await f.ask(chat.token, 'brief', { project: P })).kept_shots;
  assert.deepEqual(keep.map((k) => [k.clip, k.in_s, k.out_s, k.text]), [[CLIPS.boat, 1, 5, 'love this shot']]);
  assert.match(keep[0].line, /^Keep: .*1 to 5 s of .*They said so in the chat\.$/);
  // It is not for them to answer a question in his name, nor for a helper that no person connected.
  const refused = async (token, args) => { const r = await tool(f.d, token, 'relay', args); assert.equal(r.status, 403, r.text); };
  await refused(chat.token, { project: P, text: 'yes, do it' });
  await refused(await mint(f.d, 'helper-9', ['read', 'propose', 'post']), { project: P, verdicts: [{ text: 'love it', verdict: 'yes' }] });

  // A clip held back from agents is not named, and the comment is still told.
  await f.owned('hold', { asset: CLIPS.boat, hold: true });
  assert.deepEqual((await f.ask(chat.token, 'brief', { project: P })).kept_shots, []);
  await f.owned('hold', { asset: CLIPS.net, hold: true });
  await say('hold this longer', 'watch:cut-1:9.00');
  const after = await f.hear(chat.token, 'turn_news', { session: 'one' });
  assert.match(after, /at 0:09 of cut-1, on shot 3 of "LAKE"\. In their words: "hold this longer"/i);
  assert.ok(!JSON.stringify(await f.ask(chat.token, 'board_inbox', { after: 0 })).includes(CLIPS.net));
});

test('credits cut from the list of the outtakes: the outtakes are not said to be out of the film, and an earlier try is', async (t) => {
  const f = await madeFilm('credits-over', { parts: ['Outtakes', 'Old try'], follow: false });
  t.after(() => f.d.stop());
  const v1 = path.join(f.root, 'film', 'film/v1');
  const own = path.join(v1, 'sent/cut-1');
  fs.mkdirSync(own, { recursive: true });
  const row = { kind: 'pic', row: '1', media: 'boat.mov', file: `/made/${P}/boat.mov`, src_in: 1, src_out: 5, rec_in: 0, rec_out: 4 * FPS, lane: 0 };
  for (const dir of [v1, own]) fs.writeFileSync(path.join(dir, 'OUTTAKES.tsv'), `${EDIT_TABLE_COLUMNS.join('\t')}\n${EDIT_TABLE_COLUMNS.map((k) => row[k] ?? '').join('\t')}\n`);
  fs.writeFileSync(path.join(v1, 'FILM.tsv'), `part\tfile\tframes\tstarts\nCredits\trenders/Credits.mp4\t${4 * FPS}\t0\n`);
  fs.writeFileSync(path.join(own, 'SENT.json'), JSON.stringify({ name: 'cut-1', told: 'First.', date: '2026-01-01T00:00:00.000Z', fps: FPS, total_frames: 4 * FPS, total_duration_s: 4, parts: [{ name: 'Credits', frames: 4 * FPS, starts: 0 }] }));
  fs.writeFileSync(path.join(v1, 'LAST-SENT.txt'), 'renders/cut-1-phone.mp4\n');
  saveProjectFormat(f.d.store, DAEMON, P, { project_root: path.join(f.root, 'film'), manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt' });
  const brief = await f.hear((await f.chat()).token, 'session_brief', { session: 'one' });
  assert.match(brief, /of one part: "Credits"\. Not in it, and so not in the film now: "Old try"\. /);
});
