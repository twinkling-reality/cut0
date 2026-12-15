// One call seen from both sides: a Claude Code session calling cut0's MCP tools is kept by the door
// (its lane's row, with the records it wrote) and by the connector (the session's row, with its
// turn and agent). The two rows are linked when the door row is for the same tool, falls between
// the call and its result in the transcript, and its arguments agree with the ones the connector
// kept. Each side was redacted its own way, so a value either side withheld is not compared, and a
// text the connector kept as a hash is compared by its hash.
import { sha256 } from '../redact.mjs';

// Slack on each side of the transcript's times, for the order in which the two were written.
export const SLACK_MS = 2000;

const withheldByDoor = (v) => v === '[withheld: path]' || v === '[token]' || (v && typeof v === 'object' && !Array.isArray(v) && v.class === 'N' && typeof v.withheld === 'string');
const withheldByConnector = (v) => v && typeof v === 'object' && !Array.isArray(v) && typeof v.withheld === 'string';
const redactedText = (s) => typeof s === 'string' && /\[secret\]|<path>|<file>/.test(s);

// Whether the door's stored arguments and the connector's kept ones can be the same call's.
export function agrees(door, kept, depth = 0) {
  if (depth > 8) return true;
  if (withheldByDoor(door)) return true;
  if (withheldByConnector(kept)) {
    if (kept.withheld === 'text' && typeof door === 'string') return sha256(door) === kept.sha256;
    return true;
  }
  if (typeof kept === 'string' && redactedText(kept)) return typeof door === 'string';
  if (Array.isArray(door) || Array.isArray(kept)) {
    if (!Array.isArray(door) || !Array.isArray(kept)) return false;
    if (kept.length && withheldByConnector(kept.at(-1)) && kept.at(-1).withheld === 'items') return door.length >= kept.length - 1 && kept.slice(0, -1).every((x, i) => agrees(door[i], x, depth + 1));
    return door.length === kept.length && door.every((x, i) => agrees(x, kept[i], depth + 1));
  }
  if (door && typeof door === 'object' && kept && typeof kept === 'object') {
    if (door.truncated === true) return true;
    const a = Object.keys(door).sort();
    const b = Object.keys(kept).sort();
    if (a.length !== b.length || a.some((k, i) => k !== b[i])) return false;
    return a.every((k) => agrees(door[k], kept[k], depth + 1));
  }
  return door === kept;
}
