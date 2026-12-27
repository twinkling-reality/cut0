// Whether a line somebody speaks asks that something stays out of the video, told from the line alone, in the languages
// this Mac's recogniser writes. A request that is missed gets into a film by mistake, and one that is none costs the
// person a question: both are counted here, on sentences made up before the rules and after them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asksToStayOut } from '../src/asks-out-words.mjs';
import { FIRST, SECOND, THIRD } from './asks-out-sentences.mjs';

const all = (kind) => [FIRST, SECOND, THIRD].flatMap((set) => Object.entries(set[kind]).flatMap(([language, list]) => list.map((text) => ({ language, text }))));
// What is known to be missed: it hints at it, and says no such thing.
const HINTS = new Set(['We can cut this later, right?', 'Das ist nur für uns, ja?', 'You will cut that, yes?', 'If this ends up on YouTube I will kill you.', 'Do not keep this one, okay?', 'You never saw this, and neither did the camera.']);

test('a request that something stays out of the video is found, in every language it may be written in', () => {
  const asks = all('asks'); assert.ok(asks.length > 200);
  assert.deepEqual(asks.filter((x) => !asksToStayOut(x.text)).map((x) => x.text).sort(), [...HINTS].sort());
  assert.equal(new Set(asks.map((x) => x.language)).size, 9);
});

test('and what only sounds like it is none, sentence by sentence and two after each other', () => {
  const harmless = all('harmless'); assert.ok(harmless.filter((x) => x.language === 'en').length >= 80 && harmless.length > 250);
  assert.deepEqual(harmless.filter((x) => asksToStayOut(x.text)).map((x) => `${x.language}: ${x.text}`), []);
  const pairs = harmless.slice(1).map((x, i) => [harmless[i], x]).filter(([a, b]) => a.language === b.language).map(([a, b]) => `${a.text} ${b.text}`);
  assert.deepEqual(pairs.filter(asksToStayOut), []);
});

test('"film me" that was written as a word that sounds the same is still a request', () => {
  for (const text of ['Could you please not fill me while I', "Don't fill me. I look terrible.", 'No, seriously, stop feeling me.', 'Stop filling us at the table.']) assert.ok(asksToStayOut(text), text);
  for (const text of ["Don't fill me in yet.", "Please don't fill me up with cake.", 'You never fill me with doubt.', 'Stop filling the bucket.', "Don't fill me a plate, I already ate.", "Don't fill me another glass.", "Please don't fill us too much wine.", 'Stop filling me that glass, grandpa.', 'Do not feel bad.', "I don't feel this."]) assert.equal(asksToStayOut(text), false, text);
});
test('however the recogniser writes its marks, and nothing for no words', () => {
  for (const text of ['don\u2019t put this in the video', 'DO NOT FILM ME', '  Stop   filming ', '\u201cTurn it off.\u201d', 'So, um, do not put that part in the video, okay?', 'Well, that was that. Delete it, please.']) assert.ok(asksToStayOut(text), text);
  for (const text of ['', null, undefined, '...', 42, 'okay']) assert.equal(asksToStayOut(text), false);
  // A long line takes no longer than its length.
  const from = performance.now(); assert.equal(asksToStayOut('do not put the kite and the string and the bag '.repeat(400)), false); assert.ok(performance.now() - from < 1500);
});

// A recogniser wrote "Nobody at home will delete this" where somebody had said "believe", and the clip was held for a clip that is to stay out.
test('what nobody will do is asked of nobody', () => {
  for (const text of ['Nobody at home will delete this.', 'No one would ever delete that', 'nobody here is allowed to erase this', 'No-one in the family could cut this out.']) assert.equal(asksToStayOut(text), false, text);
  for (const text of ['Nobody move, delete this', 'nobody wants to see this delete it please', 'Nobody laughs. Could you delete that?', 'Nobody can see this', 'Somebody should delete this.', 'You can delete this.']) assert.ok(asksToStayOut(text), text);
});
