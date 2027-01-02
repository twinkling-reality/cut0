// Where a Claude Code folder is on this Mac. Claude Code names the folder it keeps for a working
// folder by that folder's path with every character that is not a letter or a digit made a dash,
// which cannot be turned back into the path. The connector learns the path instead from the cwd
// Claude Code writes on the session lines of a folder the owner turned on (connector.mjs), and
// keeps the newest one in its state. The path is class N: it is given to no read, no agent and no
// refusal. The board is told only whether one is known (has_path).
//
// The connector gives two answers as its `places`: placeOf(name) (the path kept for a folder, or
// null) and names() (the folders its read lists). The daemon hands them to the work folder
// follower, which asks them when the owner follows a folder by its Claude Code name.
import os from 'node:os';
import path from 'node:path';

// Where Claude Code keeps the records of its chats.
export const defaultRoot = (env = process.env) => (typeof env?.CLAUDE_CONFIG_DIR === 'string' && env.CLAUDE_CONFIG_DIR.trim()
  ? path.join(path.resolve(env.CLAUDE_CONFIG_DIR.trim()), 'projects')
  : path.join(os.homedir(), '.claude', 'projects'));

// The longest path kept as a folder's place: the longest a work folder switch takes.
export const PLACE_MAX = 1024;

// The name Claude Code gives the folder of a working folder: each character that is not a letter
// or a digit becomes a dash.
export const folderNameOf = (dir) => String(dir).replace(/[^a-zA-Z0-9]/g, '-');

// A path that may be kept as a folder's place: absolute, in its plain form, of a length a switch takes.
export const isPlace = (p) => typeof p === 'string' && p.length > 0 && p.length <= PLACE_MAX && !p.includes('\0') && path.isAbsolute(p) && path.resolve(p) === p;

// The place kept for a name, only when its dashed form is that name: a path that does not dash to
// a name is never used for it.
export const placeFor = (name, place) => (typeof name === 'string' && isPlace(place) && folderNameOf(place) === name ? place : null);
