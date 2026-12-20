// cut0 opening by itself on the film of a chat, where no page of it is open (offers.mjs): the address opens in
// the person's browser. Once for a film, then when a chat of that film runs cut0 use, not again and again for
// the same chat. The address is cut0's own, and no word of an agent's is in it.
import { runProgram } from '../doctor-probes.mjs';
import { ownScreen } from '../ingest/choose.mjs';

const OPEN = '/usr/bin/open';
// The program that opens it, or null where the Mac's screen is not the person's to look at.
export const forwardProgram = ({ named = null, ...at } = {}) => (named ? [...named] : ownScreen(at) ? [OPEN] : null);

export const createForward = ({ program = null, log = () => {} } = {}) => (url) => {
  if (!program) return;
  runProgram(program[0], [...program.slice(1), url], { timeoutMs: 10000 }).then((r) => { if (r.code !== 0) log(`cut0 could not open by itself (${r.missing ? 'no open' : `code ${r.code}`})`); }, () => {});
};
