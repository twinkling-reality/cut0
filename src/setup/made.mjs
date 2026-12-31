// What in a folder is an edit's own output and no footage: renders, exports, the pictures of an animation,
// contact sheets, rendered pieces, voice takes. An agent that has worked in a folder for days leaves
// thousands of them there, at any depth, and cut0 never asks to read them in (look.mjs). They are told by
// what they are called, by the version files that name them, and by what the files say about themselves: a
// camera names itself in what it took, and a program that renders does not.
import path from 'node:path';

const words = (name) => name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
const set = (s) => new Set(s.split(' '));

// Words that say it wherever a name begins or ends with them.
const SAYS = set('render renders rendered export exports exported output outputs');
// Words that say it when a name is made of nothing else: "out-v6", but not "out of town".
const ALONE = set('out dist build builds cut cuts version versions preview previews proxy proxies cache caches tmp temp scratch wip draft drafts comp comps composite composites frame frames '
  + 'thumb thumbs thumbnail thumbnails sheet sheets contactsheet contactsheets storyboard storyboards screenshot screenshots piece pieces segment segments seg segs chunk chunks '
  + 'generated gen texture textures overlay overlays debug compare comparison comparisons voice voices voiceover voiceovers vo narration tts venv vendor');
// Words that stand beside those and say nothing themselves.
const BESIDE = set('old new final finals test tests video videos movie movies clip clips picture pictures image images still stills contact review reviews take takes high low res hd hq lq uhd k fps all latest last first '
  + 'backup bak copy for and the of with no sound audio silent master');
const PLACES = /^(?:node_modules|site-packages|__pycache__)$/i;

// Whether a folder is called as one an edit writes into.
export function madeFolder(name) {
  if (PLACES.test(name)) return true;
  const w = words(name);
  if (!w.length) return false;
  if (SAYS.has(w[0]) || SAYS.has(w.at(-1))) return true;
  return w.some((x) => ALONE.has(x)) && w.every((x) => ALONE.has(x) || BESIDE.has(x) || x.length <= 2);
}
// Whether a file is: "quay-preview.mp4", "opening-v12b.mov", "render 3.mp4".
export function madeFile(file) {
  const name = path.parse(file).name;
  if (/(?:^|[-_ ])(?:preview|proxy|draft|final|comp|v\d+[a-z]?)$/i.test(name)) return true;
  const w = words(name);
  return !!w.length && (SAYS.has(w[0]) || SAYS.has(w.at(-1)));
}

// A photo that was edited on an iPhone lies as FullSizeRender in a folder called as the photo, or alone where only it was sent on: then it
// is the one copy there is, and no output. stems: the names of all files there, without their endings and in small letters.
export const editedAlone = (file, stems) => /^FullSizeRender\b/i.test(path.parse(file).name)
  && !file.split(path.sep).slice(0, -1).some((dir) => /\d/.test(dir) && stems.has(dir.toLowerCase().normalize('NFC')));

// Names that differ in their numbers alone are one run: "shot2_0001.png" is of "shot#_#.png".
export const runOf = (file) => path.basename(file).replace(/\d+/g, '#');
const LEAST_RUN = 3;
const LOOKS = 12;
export const spread = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]));

// The numbered pictures a program made, among pictures: frames of an animation, of a 3D program or taken
// out of a movie. They are one size and no camera is named in any of them; photographs are numbered too,
// and say what took them. says(file): what a picture says about itself (picture.mjs). Returns the files.
export function runsIn(pictures, says) {
  const runs = Map.groupBy(pictures, (f) => path.join(path.dirname(f), runOf(f)));
  const out = [];
  for (const files of runs.values()) {
    if (files.length < LEAST_RUN || !/\d/.test(path.basename(files[0]))) continue;
    const seen = spread(files, LOOKS).map(says);
    if (seen.every((p) => !p.camera && p.w && p.w === seen[0].w && p.h === seen[0].h)) out.push(...files);
  }
  return out;
}

// Why files of a folder are not read in with it, and how many of each: "2 made by an edit, 473 links to files elsewhere".
export const NOT_READ = { made: () => 'made by an edit', link: (k) => (k === 1 ? 'link to a file elsewhere' : 'links to files elsewhere'), hidden: () => 'in a folder with a dot in front of its name', cloud: () => 'in iCloud and not downloaded' };
export const outSaid = (out) => Object.entries(NOT_READ).filter(([k]) => out?.[k]).map(([k, say]) => `${out[k].toLocaleString('en-US')} ${say(out[k])}`).join(', ');
