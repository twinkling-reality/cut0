// When cut0 keeps a chat's key in its file (connection.mjs), and when the file goes. A key is made for
// the line the owner pastes and cut0 keeps none; it has it in memory for a day, so that the owner can turn
// the chat's hooks on with the second half of that line, without the key in it twice. Only then is it
// written. A new key of a chat whose hooks are on takes the old one's place; a key that has ended goes, and
// with it what was put in the settings of another program than Claude Code for it (setup/programs.mjs), which
// comes back when that chat is connected again.
import { Refusal } from '../refusal.mjs';
import { NotThere, dropKey, foldersOf, keptKeys, readKey, writeKey } from './connection.mjs';
import { endLine } from './lines.mjs';
import { restore, withdraw } from '../setup/programs.mjs';

const KEEP_MS = 24 * 3600000;
const MOST = 200;

// home: whose settings a program that has none for a folder keeps.
export function createChatKeys({ store, keyDir, api, home, log = () => {}, now = () => Date.now() }) {
  const fresh = new Map();   // lane -> { token, until }
  const live = (token) => !!store.tokenFor(token);

  return {
    // A key was made for a chat.
    made(lane, token) {
      fresh.delete(lane);
      fresh.set(lane, { token, until: now() + KEEP_MS });
      for (const [l, x] of fresh) if (fresh.size > MOST || x.until < now()) fresh.delete(l);
      if (!foldersOf(keyDir, lane).length) return;
      try { writeKey(keyDir, { lane, api, token }); } catch (e) { dropKey(keyDir, lane); log(`agent-loop: the key of ${lane} was not kept, so its hooks say nothing: ${e.message}`); return; }
      try { restore({ lane, keyDir, home, end: endLine }); } catch (e) { log(`agent-loop: the lines of ${lane} were not put back in its program's settings: ${e.message}`); }
    },
    // The owner said yes to the chat's hooks, with the lead's key, from the command line.
    keep(ctx, { lane } = {}) {
      if (ctx?.lane !== 'lead') throw new Refusal({ field: 'token', fix: 'a chat\'s key is kept by the owner\'s own command alone (cut0 hooks add).' }, 403);
      const has = readKey(keyDir, lane);
      const x = fresh.get(lane);
      const token = x && x.until >= now() && live(x.token) ? x.token : has && live(has.token) ? has.token : null;
      if (!token) throw new Refusal({ field: 'lane', fix: `cut0 has no key of ${typeof lane === 'string' ? lane.slice(0, 80) : 'that chat'} at hand: it keeps none until its hooks are on. Connect the chat again in cut0 and paste the line it gives.` }, 409);
      try { writeKey(keyDir, { lane, api, token }); } catch (e) { if (e instanceof NotThere) throw new Refusal({ field: 'lane', fix: e.message }, 409); throw e; }
      return { lane, kept: true, line: `cut0 keeps the key of ${lane} for its hooks.` };
    },
    // The key itself, for the proof the chat's commands ask for before they send it (lead-door.mjs): the
    // log has its hash alone, which must not answer. Null when its hooks are off or it has ended.
    keyOf(lane) { const c = readKey(keyDir, lane); return c && live(c.token) ? c.token : null; },
    // Keys ended: their files go, those of lanes ended with them too.
    ended() {
      for (const [l, x] of fresh) if (!live(x.token)) fresh.delete(l);
      for (const { lane, token } of keptKeys(keyDir)) {
        if (live(token)) continue;
        try { const { left } = withdraw({ lane, keyDir, home }); if (left.length) log(`agent-loop: the lines of ${lane} are still in ${left.join(', ')}: they could not be taken out as they stand there.`); } catch (e) { log(`agent-loop: the lines of ${lane} were not taken out: ${e.message}`); }
        dropKey(keyDir, lane);
      }
    },
  };
}
