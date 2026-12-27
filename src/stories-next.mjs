// One line for an agent that is about to order a film whose footage was looked at: where the ways to tell it stand, and the command
// for the next step. Said by `cut0 kit begin`, `cut0 kit footage` and `cut0 kit look`, and by the tool that looks.
import { lookedAt } from './happenings.mjs';
import { byPerson, chosenOf, standsAs, storyRows, whoIn } from './stories.mjs';
import { word } from './kit/command-words.mjs';

const FEWEST = 6; // happenings: what is smaller has hardly two orders that differ

// happenings: as this reader may know them; dir: the film's folder, where the agent has a shell, else null; first: on the page a film begins with. A line, or null.
export function waysLine(store, project, reader, happenings, dir = null, first = false) {
  const how = dir === null ? `cut0://stories/${project}/how` : `cut0 kit stories ${word(dir)}`; const rows = storyRows(store, project, reader); const chosen = rows.find((r) => r.id === chosenOf(store, project, reader, rows)?.story);
  if (chosen) return `They chose how the film is told: ${JSON.stringify(whoIn(store, project, reader)(standsAs(chosen).name))} (${chosen.id}). ${dir === null ? `cut0://stories/${project}/${chosen.id} has it.` : `cut0 kit lay ${word(dir)} --story --make lays it; cut0 kit stories ${word(dir)} chosen > story.txt gives its lines first, to put more shots into its parts.`}`;
  const theirs = rows.filter(byPerson).length;
  if (rows.length) return `${rows.length} ${rows.length === 1 ? 'way' : 'ways'} to tell the film ${rows.length === 1 ? 'stands' : 'stand'} on their Story page${theirs ? ` (${theirs} of their own)` : ''} and none is chosen: ask which is theirs before you order the film.`;
  const looked = happenings.filter((h) => lookedAt(h) && h.held !== 'held').length; const all = happenings.filter((h) => h.held !== 'held').length;
  if (all < FEWEST) return null;
  if (looked < FEWEST || looked * 2 < all) return first ? `Then ${how}: ways to tell it, for them to choose from.` : null;
  return `Before you order it: ${how} gives what they kept and turned down, by what happened, and the questions that find an order of this film. Offer two or three; they choose on their Story page.`;
}
