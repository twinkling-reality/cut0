// The words of a question that nothing in the film is described, recognised or said with, looked for in the pictures
// themselves, where the files for that are on this Mac (src/visual-search.mjs). How near a picture must be to words to
// show the thing, nobody knows beforehand: what counts is how far it stands out of this film's own pictures. So it is
// never said that the thing is there. A shot whose picture stands out comes before those as good without it, and the
// answer says that its picture is all there is to go by.
//
// To look words up takes a program some seconds, and an answer is made at once: what it lacked is asked for beside
// it (`wanting`), and the answer is made again when it is there (`withPictureWords`), or stays as it was.
import { defaultSiglipModelsDir, encodeVisualQuery, keptVector, searchVisualEmbeddings } from '../visual-search.mjs';
import { mergeSpans } from './common.mjs';
import { openGate } from '../heavy/gate.mjs';

// So far over the middle of all the film's pictures, in times that they lie apart from it, and so far for the most.
const OUT = 4;
const FAR = 8;
// Fewer pictures than this tell no middle; so many clips stand out at most.
const ENOUGH = 100;
const CLIPS = 12;
// So long is waited for words to be looked up, and so long not tried again after it failed.
const WAIT_MS = 6000;
const REST_MS = 300000;

const WANTED = Symbol('words to look up for the pictures');
const keyOf = (dir, word) => `${dir}\u0000${word.toLowerCase()}`;
const under = new Set();
const failed = new Map();

// What askedOf asks: word -> Map of a clip to { s, spans }, those whose pictures stand out for it; null while the word is
// not looked up, and then it is in `wanted`.
export function picturesLike(store, project, reader, { dataDir, asset = null, wanted }) {
  const modelsDir = defaultSiglipModelsDir(dataDir);
  const memo = new Map();
  return (word) => {
    if (memo.has(word)) return memo.get(word);
    const vec = keptVector(word, { modelsDir });
    if (!vec) { wanted.add(word); memo.set(word, null); return null; }
    const { topFrames, count, mean, apart } = searchVisualEmbeddings(store, project, vec, { reader, asset, limit: 50 });
    const out = new Map();
    if (count >= ENOUGH && apart > 0) {
      for (const f of topFrames) {
        const far = (f.score - mean) / apart;
        if (far < OUT || (!out.has(f.asset) && out.size >= CLIPS)) continue;
        const at = out.get(f.asset) ?? { s: Math.min(1, 0.4 + (0.6 * (far - OUT)) / (FAR - OUT)), spans: [] };
        at.spans.push([Math.max(0, f.t - 0.5), f.t + 0.5]);
        out.set(f.asset, at);
      }
      for (const at of out.values()) at.spans = mergeSpans(at.spans, 1.5);
    }
    memo.set(word, out);
    return out;
  };
}

// Where what is written of two happenings fits a question about as well, the pictures say which is meant: a game of cards looks like one, and
// a health card does not. lines: as findLines gives them, whose score is raised here by how far a picture of the clip stands out for the whole
// question. Nothing is looked up where one of them is clearly first, and nothing is found by this alone.
const TIE = 0.15;
export function tellApart(store, project, reader, lines, text, { dataDir, wanted }) {
  const [top] = lines; const close = top ? lines.filter((x) => x.looked === top.looked && top.score - x.score <= TIE) : [];
  if (new Set(close.map((x) => x.h.id)).size < 2 || !String(text ?? '').trim()) return;
  const vec = keptVector(text, { modelsDir: defaultSiglipModelsDir(dataDir) }); if (!vec) { wanted.add(text); return; }
  const { hitsByAsset, count, mean, apart } = searchVisualEmbeddings(store, project, vec, { reader }); if (count < ENOUGH || !(apart > 0)) return;
  for (const x of close) { const far = ((hitsByAsset.get(x.asset)?.bestScore ?? mean) - mean) / apart; x.score += TIE * Math.max(0, Math.min(1, (far - OUT / 2) / (FAR - OUT / 2))); }
}

export const wanting = (res, wanted) => (wanted.size ? Object.defineProperty(res, WANTED, { value: [...wanted] }) : res);
// Those of them that are not on their way already, and did not fail a moment ago.
export function wantedOf(res, { dataDir }) {
  const modelsDir = defaultSiglipModelsDir(dataDir);
  return (res?.[WANTED] ?? []).filter((word) => { const key = keyOf(modelsDir, word); return !under.has(key) && !(Date.now() - (failed.get(key) ?? -Infinity) < REST_MS); });
}

// The words looked up; true where they came in time.
export function lookUp(words, { dataDir, heavy = null, waitMs = WAIT_MS }) {
  const modelsDir = defaultSiglipModelsDir(dataDir);
  const gate = heavy ?? openGate;
  const all = Promise.all(words.map(async (word) => {
    const key = keyOf(modelsDir, word);
    under.add(key);
    try { await gate.answer({ kind: 'finding pictures by words' }, () => encodeVisualQuery(word, { modelsDir })); failed.delete(key); return true; } catch { failed.set(key, Date.now()); return false; } finally { under.delete(key); }
  })).then((list) => list.some(Boolean));
  let timer = null;
  return Promise.race([all, new Promise((done) => { timer = setTimeout(done, waitMs, false); })]).finally(() => clearTimeout(timer));
}
// run(): the answer, `raw` what queryFootage gave for it. Made again when words it lacked came in time; where there were
// none it is given as it is, at once.
export function withPictureWords(run, { raw = null, ...opts }) {
  const res = run();
  const words = wantedOf(raw ? raw() : res, opts);
  return words.length ? lookUp(words, opts).then((came) => (came ? run() : res)) : res;
}
