// What a person said in a chat, for a record that agents read. It stays as they said it, with a file they name in it ("Yes,
// that is it, as final.mp4"). Two things alone are taken out. Of a path, the folders: they say where things lie on this Mac,
// and whose it is. Of a clip of the film, the ending of its name: with it the name is one that cut0 tells no agent, and all
// they said would be held back with it (door-filter.mjs).
import path from 'node:path';
import { Refusal } from './refusal.mjs';
import { hasFolders, nameEnds } from './door-filter.mjs';
import { versionShotsOf } from './version-shots.mjs';

// The most words the name of a file is taken to have, looking back from its ending.
const WORDS = 8;
const FOLDERS = 'this has a path in it, and its folders say where things lie on this Mac. Leave the folders out and send the rest again as they said it: the name of the file itself may stay.';

// A path in one word that ends in the name of a file is that name. One that goes on over a space may end anywhere.
const withoutFolders = (text) => text.split(/(\s+)/).map((w) => {
  const [, open, inner, shut] = /^(["'(\u201c\u2018]*)(.*?)(["')\u201d\u2019.,;:!?]*)$/s.exec(w);
  return /[/\\]/.test(inner) && !/^https?:/i.test(inner) && nameEnds(inner).at(-1) === inner.length ? `${open}${path.win32.basename(inner)}${shut}` : w;
}).join('');

// field: where it stands in what was sent, for the refusal. isClip(name): whether that is a clip that is held back from nobody.
export function theirWords(text, field, isClip = () => false) {
  if (typeof text !== 'string') return text;
  let s = withoutFolders(text);
  if (hasFolders(s)) throw new Refusal({ field, fix: FOLDERS });
  for (const end of nameEnds(s).reverse()) {
    const starts = [...s.slice(0, end).matchAll(/(?<![^\s"'(\u201c\u2018])\S/g)].slice(-WORDS).map((m) => m.index);
    const from = starts.find((i) => isClip(s.slice(i, end)));
    if (from !== undefined) s = s.slice(0, end - path.extname(s.slice(from, end)).length) + s.slice(end);
  }
  return s;
}

// The isClip of a film. Words of no film, or of one that is not there, name no clip: what takes them says what is missing.
export function clipsOfFilm(store, project) {
  if (typeof project !== 'string') return () => false;
  const plays = versionShotsOf(store);
  return (name) => { const hits = plays.clipsCalled(project, name); return hits.length > 0 && hits.every((c) => store.heldOf(c.asset) !== true && store.heldOf(c.own) !== true); };
}
