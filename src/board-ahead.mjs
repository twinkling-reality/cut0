// The page's modules name each other, file by file, so a browser learns of the last of them only after a dozen answers
// in a row, each of which waits its turn on a cut0 that is busy. The page names them all at once instead
// (<link rel="modulepreload">), read out of the files themselves, so nothing is to be kept up by hand.
import fs from 'node:fs';
import path from 'node:path';

const NAMES = /^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"](\.\/[^'"]+)['"]|^\s*import\s*['"](\.\/[^'"]+)['"]/gm;

// file(rel): the path of a file of the page, or null where it is none. -> (html) => html with the modules named.
export function aheadIn(file) {
  const read = new Map(); // rel -> { mark, names }
  const namesIn = (rel) => {
    const real = file(rel);
    if (!real) return null;
    const { mtimeMs, size } = fs.statSync(real);
    const mark = `${mtimeMs} ${size}`;
    let had = read.get(rel);
    if (had?.mark !== mark) {
      const names = [...fs.readFileSync(real, 'utf8').matchAll(NAMES)].map((m) => path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1] ?? m[2])));
      read.set(rel, had = { mark, names });
    }
    return had.names;
  };
  return (html) => {
    const first = /<script type="module" src="\/([^"]+)"><\/script>\n/.exec(html);
    if (!first) return html;
    const all = new Set([first[1]]);
    try {
      for (const rel of all) for (const name of namesIn(rel) ?? []) if (file(name)) all.add(name);
    } catch { return html; } // one that is just being written: the page finds them by itself, as ever
    all.delete(first[1]);
    return html.replace(first[0], () => `${first[0]}${[...all].map((x) => `<link rel="modulepreload" href="/${x}">\n`).join('')}`);
  };
}
