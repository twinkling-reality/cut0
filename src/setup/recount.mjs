// While a question waits for the person, files may still be arriving in its folder: a card that says 1 photo is a yes to something else
// than the thousand that are there by then. cut0 itself reads nothing in a folder before the yes, so the command that waits for it,
// which the agent runs there, looks again: how many names there are once a minute, and at the files only where that is another number.
import fs from 'node:fs';
import { lookIn } from './look.mjs';

export const COUNT_MS = 60000;
const names = (folder) => { try { return fs.readdirSync(folder, { recursive: true }).length; } catch { return null; } };

// post(body): puts the question again as it stands. Gives a function to call as often as one likes: true where it was counted anew.
export function recounter(folder, post, { skip = [], everyMs = COUNT_MS } = {}) {
  let last = null; let next = Date.now() + everyMs;
  return async () => {
    if (Date.now() < next) return false;
    next = Date.now() + everyMs; const n = names(folder); if (n === null || n === last) return false;
    const { footage } = await lookIn(folder, { skip }); await post({ folder, counts: true, footage }); last = n; return true;
  };
}
