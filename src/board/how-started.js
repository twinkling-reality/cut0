// How the cut0 of this page was started, as it said while it ran (GET /api/session/status) and as this
// browser keeps it: what there is to do once nothing answers is then said for this one, and not for any.
import { PAGES } from './page-words.js';

const KEPT = 'cut0.started';
// Whatever else runs on this address while cut0 does not can write here too. A line is shown to be run in
// Terminal only where it is the one that starts cut0 and nothing besides: no second command fits into it.
const WORD = "(?:[\\w@%+=:,./-]+|'[^'\\n]+')";
const LINE = new RegExp(`^(?:CUT0_PORT=\\d{1,5} )?(?:CUT0_DATA=${WORD} )?zsh ${WORD} start(?: --keys ${WORD})?$`);
// How long a service is waited for before the line is given: launchd starts it again after a crash, and not
// after somebody stopped it.
const BY_ITSELF_MS = 60000;

export function keepStarted(s) {
  if (!s?.started) return;
  try { localStorage.setItem(KEPT, JSON.stringify(s.started)); } catch { /* it is said for any cut0 */ }
}
// The line and what is copied, once nothing has answered for ms.
export function startAgain(ms) {
  const p = PAGES.stopped;
  let was = null;
  try { was = JSON.parse(localStorage.getItem(KEPT)); } catch { /* as if nothing were known */ }
  if (was?.how === 'service' && ms < BY_ITSELF_MS) return { line: p.service };
  if (['service', 'hand'].includes(was?.how) && LINE.test(was.line)) return { line: p.hand, copy: was.line };
  return { line: p.line };
}
