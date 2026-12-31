// Daemon /api/owner/* routes and live board SSE stream (/api/owner/stream, /api/board/events).
import { Refusal, checkProjectId, isStr, unknownFields } from '../refusal.mjs';
import { ALL_FILMS } from '../records.mjs';
import { sendJson } from '../media.mjs';
import { heldSince, holdsNow } from '../held-copies.mjs';
import { readJson } from './http-utils.mjs';

export function createOwnerRoutes({
  store, ingest, runner, batches, listener, deliver, chooser, finder, ownerIngest,
  passkeys, connect, offers, every, profiles, resolve, versionResults, ownerRules,
  happenings, clocks, storyWays, syncKeepAwake, assetCard, footage, ownerText,
  fromBoard, notBoard, hasSession, noSession, meta, boardOrigin, stream,
}) {
  async function route(req, res, p, url, origin) {
    if (p === '/api/owner/stream' || p === '/api/board/events') {
      if (req.method !== 'GET') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
      // A same-origin GET carries no Origin (Fetch); any other origin is refused.
      if (!fromBoard(req) || (origin !== undefined && origin !== boardOrigin)) { notBoard(res); return true; }
      if (!hasSession(req)) { noSession(res); return true; }
      stream.serve(req, res);
      return true;
    }

    if (!p.startsWith('/api/owner/')) return false;
    if (req.method !== 'POST') { sendJson(res, 405, { error: 'method not allowed' }); return true; }
    // The exact origin: a page on another localhost port is another origin.
    if (!fromBoard(req) || origin !== boardOrigin) {
      sendJson(res, 403, { error: 'owner only', line: `The owner's answers, verdicts and words are accepted only from the board page at ${boardOrigin}. Agents read them with board_inbox; they cannot write them.` });
      return true;
    }
    if (!hasSession(req)) { noSession(res); return true; }

    // A picture to look up (frame-lookup.mjs), sent as its own bytes or as JSON; nothing is written.
    if (p === '/api/owner/frame-lookup') {
      sendJson(res, 200, await ingest.frames.forOwner(req, url.searchParams, { card: assetCard, footage }));
      return true;
    }
    const body = ownerText(await readJson(req));
    const what = p.slice('/api/owner/'.length);
    const ran = await runner.owner(what, body, meta(req)) ?? await listener.owner(what, body, meta(req)) ?? await deliver.owner(what, body);
    if (ran) { sendJson(res, ran.status, ran.body); return true; }

    // A folder chosen in the Mac's own window, and what is in it before it is added: neither writes.
    if (what === 'choose-folder') { await chooser.serve(res, body); return true; }
    if (what === 'show-in-finder') { sendJson(res, 200, await finder.show(body)); return true; }
    if (what === 'count-folder') { sendJson(res, 200, await ownerIngest.look(body)); return true; }
    // What would leave the film with a folder taken out: it changes nothing.
    if (what === 'leaving') { sendJson(res, 200, ownerIngest.leaving(body)); return true; }

    // What failed in a folder tried again, once what stopped it is put right (ingest/again.mjs).
    // It writes nothing of the owner's: only jobs that failed are queued.
    if (what === 'try-again') {
      const bad = unknownFields(body ?? {}, ['project', 'folder', 'why'], { what: 'trying again' });
      if (bad.length) throw new Refusal(bad);
      checkProjectId(body?.project, 'project');
      if (!isStr(body.folder)) throw new Refusal({ field: 'folder', fix: 'folder is the path of one folder of footage of this project, as the folders read gives it.' });
      const { said, ...r } = await ingest.tryAgain(body.project, { folder: body.folder, why: body.why ?? null });
      sendJson(res, 201, { ...r, line: said, progress: ownerIngest.progress(body.project, body.folder) });
      return true;
    }

    if (what === 'reanalyse') {
      checkProjectId(body?.project, 'project');
      store.needProject(body.project);
      const assets = body.assets === undefined || body.assets === null ? null : (Array.isArray(body.assets) ? body.assets : [body.assets]);
      if (assets && (!assets.length || assets.length > 2000 || !assets.every((id) => typeof id === 'string' && /^a[0-9a-f]{16}$/.test(id)))) {
        throw new Refusal({ field: 'assets', fix: 'assets is a list of 1 to 2000 asset ids.' });
      }
      if (body.stop === true && body.layer === 'vlm' && body.backend === 'cloud') { sendJson(res, 201, { project: body.project, layer: 'vlm', stopped: ingest.stopCloud(body.project) }); return true; }
      const r = ingest.reanalyseLayer(body.project, body.layer, {
        assets,
        downstream: body.downstream === true,
        ...(body.backend !== undefined ? { backend: body.backend } : {}),
        ...(body.pass !== undefined ? { pass: body.pass } : {}),
        ...(body.cap_usd !== undefined ? { cap_usd: body.cap_usd } : {}),
        ...(body.local_server_url !== undefined ? { local_server_url: body.local_server_url } : {}),
        ...(body.max_frames !== undefined ? { max_frames: body.max_frames } : {}),
        ...(body.concurrency !== undefined ? { concurrency: body.concurrency } : {}),
        ...(body.force !== undefined ? { force: body.force === true } : {}),
        ...(body.again !== undefined ? { again: body.again === true } : {}),
        ...(Array.isArray(body.items) ? { items: body.items } : {}),
      });
      sendJson(res, 201, {
        ...r,
        line: `Queued non-destructive ${r.layer} re-run for ${r.queued} asset${r.queued === 1 ? '' : 's'} in ${body.project}; previous runs stay intact for comparison.`,
      });
      return true;
    }

    // Begin builds the owner's events and a challenge over them; finish writes them.
    if (what === 'begin') { sendJson(res, 200, passkeys.begun(store.ownerBegin(body.ops ?? body, meta(req)))); return true; }
    if (what === 'finish') {
      const held = holdsNow(store);
      const written = store.ownerFinish(body, passkeys.proof(body));
      // Applied at once, before anything waits, so that the same act from another window finds it done.
      const ran = runner.written(written);
      ran.catch(() => { /* answered below */ });
      const holdActions = [];
      const released = new Set();
      for (const ev of body.events) {
        if (ev.kind === 'version_hold') {
          const p = ev.payload ?? {};
          holdActions.push({
            action: p.action, project: ev.project, branch: p.branch, cleared: true,
            to: p.to ?? null, held_was: p.held_was ?? null,
            ...(p.option !== undefined ? { option: p.option, option_label: p.option_label ?? null } : {}),
            ...(p.text !== undefined ? { text: p.text } : {}),
          });
          continue;
        }
        if (ev.kind === 'setting') {
          syncKeepAwake();
          if (ev.payload?.name === 'vision.faces' && ev.payload?.value === true) {
            const projects = (!ev.project || ev.project === ALL_FILMS) ? store.listProjects().map((p) => p.id) : [ev.project];
            for (const proj of projects) if (store.settingOf(proj, 'vision.faces') === true) ingest.backfillFaces(proj);
          }
          if (ev.payload?.name === 'look.here' && ev.payload?.value === true) {
            const projects = (!ev.project || ev.project === ALL_FILMS) ? store.listProjects().map((p) => p.id) : [ev.project];
            for (const proj of projects) if (store.settingOf(proj, 'look.here') === true) ingest.lookHere(proj);
          }
          // Turned off, what was started ends with it: turned on again it starts nothing.
          if (ev.payload?.name === 'vlm.cloud') {
            const projects = (!ev.project || ev.project === ALL_FILMS) ? store.listProjects().map((p) => p.id) : [ev.project];
            for (const proj of projects) if (store.settingOf(proj, 'vlm.cloud') !== true) ingest.stopCloud(proj);
          }
          continue;
        }
        // A release by path frees each file recorded at that path; the files of a clip are named one by one.
        if (ev.kind === 'hold' && ev.payload.release) for (const id of ev.payload.asset ? [ev.payload.asset] : store.assetsAt(ev.payload.path)) released.add(id);
      }
      for (const id of released) ingest.holdChanged(id, { released: true });
      for (const id of heldSince(store, held)) if (!released.has(id)) ingest.holdChanged(id);
      const holdExtra = holdActions.length ? { hold: holdActions[0], ...(holdActions.length > 1 ? { holds: holdActions } : {}) } : {};
      // The film one yes makes comes before what is done in it.
      offers.making(written);
      const out = { ...passkeys.written(written), ...connect.written(written), ...(await ownerIngest.written(written)), ...(await ran), ...(await batches.written(written)), ...listener.written(written), ...resolve.written(written), ...versionResults.written(written), ...ownerRules.written(written), ...(await clocks.written(written)), ...happenings.written(written), ...storyWays.written(written) };
      Object.assign(out, every.written(written), offers.written(written, out), profiles.written(written));
      sendJson(res, 201, { events: written.map((ev) => ({ id: ev.id, ref: ev.ref, time: ev.time })), id: written[0].id, ref: written[0].ref, time: written[0].time, ...holdExtra, ...out });
      return true;
    }

    // Enrolment, one more passkey with a ticket, or one with a recovery code.
    const enrol = what.startsWith('passkey/') ? passkeys.route(what.slice('passkey/'.length), body, meta(req)) : null;
    if (enrol) { sendJson(res, enrol.status, enrol.body); return true; }
    sendJson(res, 404, { error: 'not found', line: 'Owner actions go through /api/owner/begin, then /api/owner/finish; passkeys through /api/owner/passkey/begin, then /finish.' });
    return true;
  }

  return { route };
}
