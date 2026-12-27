// What two lists of one part differ in beyond which shots they show (src/list-differs.mjs), and the words for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EDIT_TABLE_COLUMNS, parseEditTableTsv } from '../src/edit-table-parse.mjs';
import { differsIn } from '../src/kit/try.mjs';
import { mixAgainst, mixOf, sameMix } from '../src/list-differs.mjs';
import { compareProblems, soundSaid } from '../src/work-folders/compare.mjs';

const list = (rows) => `${[EDIT_TABLE_COLUMNS.join('\t'), ...rows.map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? '').join('\t'))].join('\n')}\n`;
const shot = (n, clip, from, at, more = {}) => ({ kind: 'pic', row: `V${n}`, file: `Footage/${clip}.MOV`, src_in: from, src_out: from + 4, rec_in: at, rec_out: at + 96, lane: 0, level_db: -12, trans_out: 'cut', role: 'video', ...more });
const song = (more = {}) => ({ kind: 'snd', row: 'A1', file: 'song.m4a', src_in: 30, src_out: 38, rec_in: 0, rec_out: 192, lane: -1, level_db: 3, role: 'music', ...more });
const was = [shot(1, 'IMG_1', 5, 0), shot(2, 'IMG_2', 5, 96), song()];
const with_ = (n, more) => was.map((r, i) => (i === n ? { ...r, ...more } : r));
const words = (now) => differsIn(list(now), list(was), 24).words;
const mix = (rows) => mixOf(parseEditTableTsv(list(rows)).rows, 24);

test('a part that shows the same shots and sounds another way says how, in words a person hears', () => {
  assert.equal(words(was), null, 'nothing differs, nothing is said');
  assert.equal(words(with_(2, { level_db: -3 })), 'Same shots, music quieter');
  assert.equal(words(with_(2, { level_db: 2 })), 'Same shots, music a touch quieter');
  assert.equal(words(with_(2, { level_db: -9 })), 'Same shots, music much quieter');
  assert.equal(words(with_(2, { level_db: 3, fade_out: 96 })), 'Same shots, music fades out at the end');
  assert.equal(words(with_(2, { src_in: 60, src_out: 68 })), 'Same shots, another place in the song');
  assert.equal(words(with_(2, { file: 'other.m4a' })), 'Same shots, another song');
  assert.equal(words(was.slice(0, 2)), 'Same shots, no music');
  assert.equal(words(with_(2, { src_in: 32, rec_in: 48 })), 'Same shots, music from 0:02', 'the same place of the song, coming in later');
  assert.equal(words([...with_(0, { level_db: -6 }).slice(0, 1), { ...was[1], level_db: -6 }, was[2]]), 'Same shots, clips louder');
  assert.equal(words([{ ...was[0], level_db: -18 }, { ...was[1], level_db: -18 }, { ...was[2], level_db: -3 }]), 'Same shots, quieter', 'all of it by as much is said once');
  assert.equal(words(with_(0, { level_db: -96 })), 'Same shots, 1 shot without its own sound');
  assert.equal(words(with_(1, { scale: 140 })), 'Same shots, 1 shot shown another way');
});

test('what is seen and what is heard are both said of a version that changes both', () => {
  const now = [shot(1, 'IMG_1', 5, 0), shot(2, 'IMG_9', 1, 96), song({ level_db: -5 })];
  assert.equal(words(now), '1 shot replaced, music much quieter');
  const short = [shot(1, 'IMG_1', 5, 0), song({ src_out: 34, rec_out: 96 })];
  assert.equal(words(short), '1 shot fewer, 4 s shorter');
});

test('the level of a song that is turned down along the way counts over its whole length', () => {
  const down = mixAgainst(mix(with_(2, { level_db: 0, keys: '0:0;192:-12' })), mix(with_(2, { level_db: 0 })));
  assert.equal(down.music_db, -6);
  // The marks count by the part: this one starts at frame 48 of it, and goes down from there.
  const late = (more) => mix(with_(2, { rec_in: 48, level_db: 0, ...more }));
  assert.equal(mixAgainst(late({ keys: '48:0;192:-12' }), late({})).music_db, -6);
  assert.equal(mixAgainst(late({ keys: '0:-12;48:0' }), late({})).music_db ?? 0, 0, 'what is before it is not heard');
  assert.equal(sameMix(mix(was), mix(with_(2, { level_db: 3.3 }))), true, 'a third of a decibel is no difference');
  assert.equal(sameMix(mix(was), mix(with_(2, { level_db: 1 }))), false);
  assert.deepEqual(mixAgainst(null, mix(was)), { music: null, music_db: null, fades_s: null, clips_db: null, unheard: 0, look: 0 }, 'one that is not known says nothing');
});

test('where the lists say that the sound differs, only what changed in the picture as well is not said', () => {
  const pair = (id, ...by) => ({ id, new: [0, 2], old: [0, 2], verdict: by.length ? 'changed_not_said' : 'as_said', length_changed: false, stretches: by.map((b) => ({ new: [0, 1], old: [0, 1], by: [b] })) });
  const r = { status: 'done', changed_not_said: 2, pairs: [pair('shot 1', 'sound'), pair('shot 2', 'sound', 'picture'), pair('shot 3')] };
  const names = { now: 'Ending quieter', before: 'Ending v1' };
  assert.match(compareProblems(names, r)[0].reason, /shot 1 changed and the file does not say so.*and 1 more/);
  const said = soundSaid(r);
  assert.deepEqual([said.changed_not_said, said.pairs.map((p) => p.verdict)], [1, ['as_said', 'changed_not_said', 'as_said']]);
  assert.match(compareProblems(names, said)[0].reason, /shot 2 changed and the file does not say so/);
});
