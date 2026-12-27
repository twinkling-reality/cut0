// How to work with cut0, as an agent reads it: the short page first (skills/cut0/SKILL.md, cut0://skill), and one part of the
// rest at a time (skills/cut0/PARTS.md, cut0://skill/<part>), so that nobody reads all of it to look one thing up.
import fs from 'node:fs';

const SKILL_FILE = new URL('../skills/cut0/SKILL.md', import.meta.url);
const PARTS_FILE = new URL('../skills/cut0/PARTS.md', import.meta.url);
const nameOf = (heading) => heading.toLowerCase().replace(/\(.*\)/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Map: a part's name in an address -> { heading, text }.
const parts = () => new Map(fs.readFileSync(PARTS_FILE, 'utf8').split(/^(?=## )/m).slice(1).map((text) => { const heading = text.slice(3, text.indexOf('\n')).replace(/`/g, '').trim(); return [nameOf(heading), { heading, text }]; }));

// The text at an address of it, or null where it has no such part. name: null for the short page, 'parts' for a list of them.
export function skillText(name = null) {
  if (name === null) return fs.readFileSync(SKILL_FILE, 'utf8');
  const all = parts(); if (name === 'parts') return `${[...all].map(([k, p]) => `- cut0://skill/${k}: ${p.heading}`).join('\n')}\n`;
  return all.get(name)?.text ?? null;
}
export const skillParts = () => [...parts().keys()];
