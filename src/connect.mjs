// Connecting an agent chat to cut0 in one paste. The line is Claude Code's own `claude mcp add`
// with the HTTP transport, the daemon's /mcp address, the lane's token as its bearer header and the
// local scope (Claude Code's per-user config for the folder it runs in, nothing written into it).
// cut0 connect prints it on the owner's terminal; the board gets it from the owner's own action:
//   connect     {project, scene?}: the owner names a work; cut0 picks the next free lane name
//               (chat-1, chat-2, ...), and after the signed event is written mints the lane's token
//               as cut0 connect --lane <name> --project <id> [--scene <id>] does, so the lane writes
//               only in that project (or scene). The finish answers once with {lane, line}: the
//               token is in that line alone, never in an event, a log or a later read.
//   disconnect  {lane}: revokes the lane's token, and the lanes minted under it, as cut0 disconnect.
import { Refusal, checkLane, isStr } from './refusal.mjs';
import { requestMeta } from './store.mjs';
import { workFor } from './scene-work.mjs';
import { checkRole, checkTitle } from './roles.mjs';

export const claudeAdd = (api, token) => `claude mcp add --transport http --scope local cut0 ${String(api).replace(/\/+$/, '')}/mcp --header "Authorization: Bearer ${token}"`;
export const CLAUDE_REMOVE = 'claude mcp remove --scope local cut0';
const CHAT = /^chat-(\d+)$/;

export function createConnect({ store, door, api, lead }) {
  const live = (t) => !t.revoked && !(t.expires && Date.parse(t.expires) <= Date.now());
  const connectLanes = store.db.prepare("SELECT json_extract(payload, '$.lane') AS lane FROM events WHERE kind = 'connect'");
  const hasConnectLane = store.db.prepare("SELECT 1 FROM events WHERE kind = 'connect' AND json_extract(payload, '$.lane') = ? LIMIT 1");
  // Monotonic reservation for in-flight connects so overlapping begins each get a distinct chat-<n>
  // name and finish cleanly in any order without mutating signed payloads or leaving orphan events.
  let reserved = 0;
  const nextLane = () => {
    let hi = reserved;
    for (const t of store.tokens()) { const m = CHAT.exec(t.lane); if (m) hi = Math.max(hi, Number(m[1])); }
    for (const r of connectLanes.all()) { const m = CHAT.exec(r.lane ?? ''); if (m) hi = Math.max(hi, Number(m[1])); }
    reserved = hi + 1;
    return reserved;
  };

  store.ownerOp('connect', (input, request) => {
    const { project, scene, thread, role, title, lane: askedLane } = input ?? {};
    if (!isStr(project)) throw new Refusal({ field: 'project', fix: 'name the project the chat works on.' });
    store.needProject(project);
    const work = workFor(store, project, { scene, thread });
    const cleanRole = role !== undefined && role !== null ? checkRole(role, 'role') : null;
    const cleanTitle = title !== undefined && title !== null ? checkTitle(title, 'title') : null;
    let lane;
    if (askedLane !== undefined && askedLane !== null) {
      lane = checkLane(askedLane, 'lane');
      if (lane === 'lead' || /^run-/.test(lane) || /^chat-\d+$/.test(lane)) {
        throw new Refusal({ field: 'lane', fix: `${lane} is reserved: omit lane to pick the next chat-<n>, or give another lane name.` }, 403);
      }
      if (store.tokens().some((t) => t.lane === lane && live(t))) {
        throw new Refusal({ field: 'lane', fix: `${lane} has a live token already: disconnect it first or pick another name.` }, 409);
      }
    } else {
      lane = `chat-${nextLane()}`;
    }
    return {
      kind: 'connect', project, ref: null, about: null, class: 'D',
      payload: {
        lane,
        ...(work?.scene ? { scene: work.scene } : {}),
        ...(work?.thread ? { thread: work.thread } : {}),
        ...(cleanRole ? { role: cleanRole } : {}),
        ...(cleanTitle ? { title: cleanTitle } : {}),
        request: requestMeta(request),
      },
      // One chat a touch, and check at write time that the reserved lane was not already taken.
      check: (before) => {
        if (before.some((d) => d.kind === 'connect')) throw new Refusal({ field: 'op', fix: 'connect one chat at a time.' });
        if (store.tokens().some((t) => t.lane === lane && live(t)) || (!askedLane && (store.tokens().some((t) => t.lane === lane) || hasConnectLane.get(lane)))) {
          throw new Refusal({ field: 'lane', fix: `${lane} was connected already: start connect again for the next chat name.` }, 409);
        }
      },
    };
  });
  store.ownerOp('disconnect', (input, request) => {
    const lane = checkLane(input?.lane);
    if (lane === 'lead' || /^run-/.test(lane)) throw new Refusal({ field: 'lane', fix: `${lane} is cut0's own: it is not a connected chat.` }, 403);
    if (!store.tokens().some((t) => t.lane === lane && live(t))) throw new Refusal({ field: 'lane', fix: `${lane} has no live token: it is not connected.` }, 404);
    return {
      kind: 'disconnect', project: null, ref: null, about: null, class: 'D', payload: { lane, request: requestMeta(request) },
      check: () => {
        if (!store.tokens().some((t) => t.lane === lane && live(t))) throw new Refusal({ field: 'lane', fix: `${lane} has no live token: it is already disconnected.` }, 409);
      },
    };
  });

  const readEvent = store.db.prepare('SELECT kind, project, payload FROM events WHERE id = ?');
  return {
    // After an owner action is written: mint or revoke for each connect or disconnect in it, and
    // give the line this once.
    written(list) {
      const out = {};
      for (const w of list) {
        const ev = readEvent.get(w.id);
        if (ev?.kind !== 'connect' && ev?.kind !== 'disconnect') continue;
        const p = JSON.parse(ev.payload);
        // A mint or revoke refused after the event (another chat took the name meanwhile) says why.
        try {
          if (ev.kind === 'connect') {
            const minted = door.mint(lead(), {
              lane: p.lane, project: ev.project,
              ...(p.scene ? { scene: p.scene } : {}),
              ...(p.thread ? { thread: p.thread } : {}),
              ...(p.role ? { role: p.role } : {}),
              ...(p.title ? { title: p.title } : {}),
              note: 'connected by the owner on the board',
            }, { allowChat: true });
            const url = `${String(api).replace(/\/+$/, '')}/mcp`;
            out.connect = {
              lane: p.lane, project: ev.project,
              ...(p.scene ? { scene: p.scene } : {}),
              ...(p.thread ? { thread: p.thread } : {}),
              ...(p.role ? { role: p.role } : {}),
              ...(p.title ? { title: p.title } : {}),
              line: claudeAdd(api, minted.token),
              mcp_json: { mcpServers: { cut0: { type: 'http', url, headers: { Authorization: `Bearer ${minted.token}` } } } },
            };
          } else {
            const r = door.revoke(lead(), { lane: p.lane });
            out.disconnect = { lane: p.lane, ended: r.ended, line: CLAUDE_REMOVE };
          }
        } catch (e) {
          if (!(e instanceof Refusal)) throw e;
          out[ev.kind] = { lane: p.lane, refused: e.problems.map((x) => x.fix).join(' ') };
        }
      }
      return out;
    },
  };
}
