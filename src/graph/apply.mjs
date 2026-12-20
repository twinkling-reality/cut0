// Deterministic SQLite view projection for all story graph event kinds.
import { precedentLevel } from '../levels.mjs';
import { FILM, leaveScene, placeScene, sceneGiven } from '../scenes.mjs';
import { RULINGS, json, terms, branchLabels } from './schema.mjs';
import { applyWithdrawal, takesBack } from './withdraw.mjs';

export function applyGraph(ctx, ev, p) {
  const { db, index } = ctx;
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  // A version or a step is found by what it shows in the main index, and with its reasons in its own
  // one, searched only where the reader may read them (door-graph.mjs).
  const indexReasons = (text, ref, type, asset) => run('INSERT INTO reason_search (text, ref, type, project, class, asset) VALUES (?, ?, ?, ?, ?, ?)',
    text.slice(0, 20000), ref, type, ev.project ?? '', ev.class, asset);
  if (ev.kind === 'decision' && takesBack(p)) { applyWithdrawal(db, ev, p); return true; }
  // The scene a record names, made when it names a new one (scenes.mjs), and the words of its key.
  const scene = ['decision', 'precedent', 'branch'].includes(ev.kind) ? placeScene(db, ev.project, ev, sceneGiven(p)) : null;
  const sceneWords = scene ? (get('SELECT key FROM scenes WHERE project = ? AND id = ?', ev.project, scene)?.key ?? '').replace(/-/g, ' ') : '';
  const ftsPrecedent = (rowid, f) => run('INSERT INTO precedent_search (rowid, words, question, options, pick, rejected, context, scene, topics) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    rowid, f.words ?? '', f.question ?? '', f.options ?? '', f.pick ?? '', f.rejected ?? '', f.context ?? '', sceneWords, (f.topics ?? []).join(' '));
  switch (ev.kind) {
    case 'decision': {
      // The one it asks again: the one that waits, or the one that was taken back last.
      const old = get(`SELECT id, event FROM decisions WHERE project = ? AND choice = ?
        AND (superseded_by IS NULL OR superseded_by = json_extract(data, '$.withdrawn.ref')) ORDER BY event DESC LIMIT 1`, ev.project, p.choice);
      run('INSERT INTO decisions (id, event, time, project, author, choice, scene, class, superseded_by, src, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)',
        ev.ref, ev.id, ev.time, ev.project, ev.actor, p.choice, scene, ev.class, p.src ?? null, JSON.stringify(p));
      p.options.forEach((o, n) => run('INSERT INTO options (decision, n, id, choice, label, data) VALUES (?, ?, ?, ?, ?, ?)', ev.ref, n, o.id, p.choice, o.label, JSON.stringify(o)));
      if (old) {
        run('UPDATE decisions SET superseded_by = ? WHERE id = ?', ev.ref, old.id);
        run('DELETE FROM precedent_search WHERE rowid = ?', old.event);
      }
      // An open decision is searchable until the owner rules on it.
      ftsPrecedent(ev.id, { question: p.question, options: p.options.map((o) => o.label).join(' | '), context: p.context, topics: p.topics });
      index(`${p.question}\n${p.options.map((o) => o.label).join('\n')}\n${p.context ?? ''}`, ev.ref, 'decision', ev.project, ev.class, null);
      break;
    }
    case 'precedent': {
      const status = p.kind === 'question' ? 'open' : 'standing';
      run(`INSERT INTO precedents (id, event, time, project, author, kind, decision, scene, topics, scope, status, superseded_by, class, src, data)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`, ev.ref, ev.id, ev.time, ev.project, ev.actor, p.kind, p.decision ?? null, scene,
      JSON.stringify(p.topics ?? []), p.scope, status, ev.class, p.src ?? null, JSON.stringify(p));
      for (const id of p.supersedes ?? []) {
        run('UPDATE precedents SET status = ?, superseded_by = ? WHERE id = ?', p.kind === 'reversal' ? 'reversed' : 'superseded', ev.ref, id);
      }
      // The owner took back his drop of a rule (owner-rules.mjs): a reversal of that reversal, naming
      // what stands again.
      for (const id of p.gives_back ?? []) run("UPDATE precedents SET status = 'standing', superseded_by = NULL WHERE id = ? AND status = 'reversed'", id);
      let d = null;
      if (p.decision) {
        const row = get('SELECT * FROM decisions WHERE id = ?', p.decision);
        d = row ? JSON.parse(row.data) : null;
        if (RULINGS.has(p.kind)) {
          run(`UPDATE precedents SET status = 'superseded', superseded_by = ? WHERE decision = ? AND id <> ? AND status IN ('standing', 'open')
            AND kind IN ('pick', 'rejection', 'delegation')`, ev.ref, p.decision, ev.ref);
          if (row) run('DELETE FROM precedent_search WHERE rowid = ?', row.event);
        }
      }
      const versions = branchLabels(db, p.branches);
      if (versions && RULINGS.has(p.kind)) {
        run(`UPDATE precedents SET status = 'superseded', superseded_by = ? WHERE project = ? AND scene IS ? AND decision IS NULL AND id <> ? AND status IN ('standing', 'open')
          AND kind IN ('pick', 'rejection', 'delegation') AND json_extract(data, '$.branches') IS NOT NULL`, ev.ref, ev.project, scene, ev.ref);
      }
      const label = (id) => d?.options.find((o) => o.id === id)?.label ?? versions?.get(id) ?? id;
      ftsPrecedent(ev.id, {
        words: [p.text, ...(p.feeling ?? []), ...(p.source ?? []).map((s) => s.quote)].filter(Boolean).join('\n'),
        question: d?.question ?? p.question, options: (d ? d.options.map((o) => o.label) : versions ? [...versions.values()] : p.options ?? []).join(' | '),
        pick: p.pick ? label(p.pick) : '', rejected: (p.rejected ?? []).map((r) => `${label(r.option)} ${r.reason ?? ''}`).join(' | ') + (p.kind_of ? ` ${p.kind_of}` : ''),
        context: p.context, topics: p.topics,
      });
      index([p.text, d?.question ?? p.question, p.pick ? label(p.pick) : null, p.kind_of, p.context].filter(Boolean).join('\n'), ev.ref, 'precedent', ev.project, ev.class, null);
      break;
    }
    case 'branch':
      run('INSERT INTO branches (id, event, time, project, author, scene, label, parent, class, src, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ev.ref, ev.id, ev.time, ev.project, ev.actor, scene ?? FILM, p.label, p.parent ?? null, ev.class, p.src ?? null, JSON.stringify(p));
      if (p.state !== undefined || p.built_s !== undefined || p.row !== undefined || p.held !== undefined || p.held_options !== undefined || p.held_about !== undefined || p.date !== undefined || p.verdict !== undefined || p.export !== undefined) {
        const rowVal = p.row ?? null;
        const heldVal = p.held ?? null;
        const heldOpts = heldVal !== null && Array.isArray(p.held_options) ? JSON.stringify(p.held_options) : null;
        const verdictObj = p.verdict ? {
          status: p.verdict.status ?? null, text: p.verdict.text ?? null,
          by: ev.actor, verified: ev.actor_type === 'owner', at: ev.time, event: ev.id,
        } : null;
        const exportClass = p.export ? (p.export.file ? 'N' : ev.class) : null;
        run(`INSERT OR REPLACE INTO branch_states (branch, project, state, built_s, row, held, held_options, held_by, held_time, hold_response, declined_event, row_class, held_class, state_class, author, owner_event, event, time, version_date, verdict, verdict_class, verdict_owner_event, export_ref, export_class, held_about)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ev.ref, ev.project, p.state ?? null, p.built_s ?? null, rowVal, heldVal, heldOpts,
        heldVal !== null ? ev.actor : null, heldVal !== null ? ev.time : null,
        rowVal === null ? null : ev.class, heldVal === null ? null : ev.class, ev.class, ev.actor, ev.id, ev.time,
        p.date ?? null, verdictObj ? JSON.stringify(verdictObj) : null, verdictObj ? ev.class : null,
        verdictObj && ev.actor_type === 'owner' ? ev.id : null,
        p.export ? JSON.stringify(p.export) : null, exportClass, heldVal !== null && p.held_about?.length ? JSON.stringify(p.held_about) : null);
      }
      index(`${p.label}\n${p.direction ?? ''}\n${sceneWords}`, ev.ref, 'branch', ev.project, ev.class, p.ranges[0]?.asset ?? null);
      indexReasons(`${p.label}\n${sceneWords}\n${p.rationale ?? ''}\n${p.why && p.why !== p.rationale ? p.why : ''}`, ev.ref, 'branch', p.ranges[0]?.asset ?? null);
      break;
    case 'version_state': {
      // A reason given after its version was saved stands where one given with it would have. One that is
      // more private than its version does not: whoever reads the version would read it.
      const b = p.why !== undefined ? get('SELECT data, scene, project, class FROM branches WHERE id = ?', p.branch) : null;
      if (b && (ev.class === 'D' || b.class !== 'D')) {
        const data = { ...json(b.data), why: p.why, rationale: p.why };
        run('UPDATE branches SET data = ? WHERE id = ?', JSON.stringify(data), p.branch);
        run("DELETE FROM reason_search WHERE ref = ? AND type = 'branch'", p.branch);
        const key = get('SELECT key FROM scenes WHERE project = ? AND id = ?', b.project, b.scene)?.key ?? '';
        indexReasons(`${data.label}\n${key.replace(/-/g, ' ')}\n${p.why}`, p.branch, 'branch', data.ranges?.[0]?.asset ?? null);
      }
      if (b && Object.keys(p).every((k) => k === 'branch' || k === 'why')) break;
      const cur = get('SELECT * FROM branch_states WHERE branch = ?', p.branch);
      const brow = cur ? null : get('SELECT data, class, author, time, event FROM branches WHERE id = ?', p.branch);
      const bdata = brow ? json(brow.data) ?? {} : {};
      const state = Object.hasOwn(p, 'state') ? p.state : (cur ? cur.state : (bdata.state ?? null));
      const built_s = Object.hasOwn(p, 'built_s') ? p.built_s : (cur ? cur.built_s : (bdata.built_s ?? null));
      const rowVal = Object.hasOwn(p, 'row') ? p.row : (cur ? cur.row : (bdata.row ?? null));
      const heldTouched = Object.hasOwn(p, 'held');
      const heldVal = heldTouched ? p.held : (cur ? cur.held : (bdata.held ?? null));
      let heldOpts = cur ? cur.held_options : (bdata.held !== undefined && Array.isArray(bdata.held_options) ? JSON.stringify(bdata.held_options) : null);
      let heldBy = cur ? cur.held_by : (bdata.held ? (brow?.author ?? null) : null);
      let heldTime = cur ? cur.held_time : (bdata.held ? (brow?.time ?? null) : null);
      let holdResponse = cur?.hold_response ?? null;
      if (heldTouched) {
        if (p.held === null) {
          heldOpts = null;
          heldBy = null;
          heldTime = null;
        } else {
          heldBy = ev.actor;
          heldTime = ev.time;
          holdResponse = null;
          heldOpts = Object.hasOwn(p, 'held_options')
            ? (p.held_options ? JSON.stringify(p.held_options) : null)
            : (cur?.held === p.held ? (cur?.held_options ?? null) : null);
        }
      } else if (Object.hasOwn(p, 'held_options')) {
        heldOpts = heldVal !== null && p.held_options ? JSON.stringify(p.held_options) : null;
      }
      // What the question is about goes with its hold: a new reason without one leaves the old one's behind.
      const aboutJson = (list) => (list?.length ? JSON.stringify(list) : null);
      const heldAbout = heldVal === null ? null : Object.hasOwn(p, 'held_about') ? aboutJson(p.held_about)
        : heldTouched && cur?.held !== p.held ? null : cur ? cur.held_about ?? null : aboutJson(bdata.held_about);
      const rowClass = Object.hasOwn(p, 'row') ? (p.row === null ? null : ev.class) : (cur?.row_class ?? null);
      const heldClass = heldTouched ? (p.held === null ? null : ev.class) : (cur?.held_class ?? null);
      const stateClass = ev.class === 'P' ? 'P' : (cur?.state_class ?? brow?.class ?? 'D');
      const ownerEvent = ev.actor === 'owner' ? ev.id : (cur?.owner_event ?? null);
      const versionDate = Object.hasOwn(p, 'date') ? p.date : (cur ? cur.version_date : (bdata.date ?? null));
      const verdictTouched = Object.hasOwn(p, 'verdict');
      const verdictVal = verdictTouched
        ? (p.verdict === null ? null : JSON.stringify({ status: p.verdict.status ?? null, text: p.verdict.text ?? null, by: ev.actor, verified: ev.actor_type === 'owner', at: ev.time, event: ev.id }))
        : (cur ? cur.verdict : (bdata.verdict ? JSON.stringify({ status: bdata.verdict.status ?? null, text: bdata.verdict.text ?? null, by: brow?.author ?? 'owner', verified: brow?.author === 'owner', at: brow?.time ?? ev.time, event: brow?.event ?? ev.id }) : null));
      const verdictClass = verdictTouched ? (p.verdict === null ? null : ev.class) : (cur?.verdict_class ?? (verdictVal ? (brow?.class ?? 'D') : null));
      const verdictOwnerEvent = verdictTouched
        ? (ev.actor_type === 'owner' ? (p.verdict === null ? null : ev.id) : (cur?.verdict_owner_event ?? null))
        : (cur?.verdict_owner_event ?? null);
      const exportTouched = Object.hasOwn(p, 'export');
      const exportRef = exportTouched
        ? (p.export === null ? null : JSON.stringify(p.export))
        : (cur ? cur.export_ref : (bdata.export ? JSON.stringify(bdata.export) : null));
      const exportClass = exportTouched
        ? (p.export === null ? null : (p.export.file ? 'N' : ev.class))
        : (cur?.export_class ?? (bdata.export ? (bdata.export.file ? 'N' : (brow?.class ?? 'D')) : null));
      run(`INSERT OR REPLACE INTO branch_states (branch, project, state, built_s, row, held, held_options, held_by, held_time, hold_response, declined_event, row_class, held_class, state_class, author, owner_event, event, time, version_date, verdict, verdict_class, verdict_owner_event, export_ref, export_class, held_about)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      p.branch, ev.project, state, built_s, rowVal, heldVal, heldOpts, heldBy, heldTime, holdResponse, cur?.declined_event ?? null,
      rowClass, heldClass, stateClass, ev.actor, ownerEvent, ev.id, ev.time,
      versionDate, verdictVal, verdictClass, verdictOwnerEvent, exportRef, exportClass, heldAbout);
      if (p.moved_to) leaveScene(db, ev, get('SELECT scene FROM branches WHERE id = ?', p.branch)?.scene, p.moved_to);
      break;
    }
    case 'version_hold': {
      const cur = get('SELECT * FROM branch_states WHERE branch = ?', p.branch);
      const response = {
        action: p.action, event: ev.id, time: ev.time, class: ev.class,
        held_was: p.held_was ?? cur?.held ?? null,
        to: p.to ?? null,
        ...(p.option !== undefined ? { option: p.option, option_label: p.option_label ?? null } : {}),
        ...(p.text !== undefined ? { text: p.text } : {}),
      };
      const ownerEvent = p.action === 'decline' ? ev.id : (cur?.owner_event ?? null);
      const declinedEvent = p.action === 'decline' ? ev.id : (cur?.declined_event ?? null);
      const stateClass = ev.class === 'P' ? 'P' : (cur?.state_class ?? 'D');
      run(`INSERT OR REPLACE INTO branch_states (branch, project, state, built_s, row, held, held_options, held_by, held_time, hold_response, declined_event, row_class, held_class, state_class, author, owner_event, event, time, version_date, verdict, verdict_class, verdict_owner_event, export_ref, export_class, held_about)
        VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      p.branch, ev.project, cur?.state ?? null, cur?.built_s ?? null, cur?.row ?? null,
      JSON.stringify(response), declinedEvent, cur?.row_class ?? null, stateClass, ev.actor, ownerEvent, ev.id, ev.time,
      cur?.version_date ?? null, cur?.verdict ?? null, cur?.verdict_class ?? null, cur?.verdict_owner_event ?? null,
      cur?.export_ref ?? null, cur?.export_class ?? null);
      if (p.text || p.option_label) {
        index([p.text, p.option_label, p.held_was].filter(Boolean).join('\n'), p.branch, 'version_hold', ev.project, ev.class, null);
      }
      break;
    }
    case 'concept': {
      run('INSERT OR REPLACE INTO concepts (id, event, time, author, label, digest, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
        p.id, ev.id, ev.time, ev.actor, p.prefLabel, p.digest, JSON.stringify(p));
      // One search row per concept: the newest version's words replace the older.
      db.prepare("DELETE FROM search WHERE type = 'concept' AND ref = ?").run(p.id);
      index([p.prefLabel, ...(p.altLabel ?? []), p.definition, p.scopeNote, ...(p.feels_like ?? []).map((f) => f.word)].filter(Boolean).join('\n'), p.id, 'concept', '', 'D', null);
      break;
    }
    case 'concept_link':
      if (p.retracts) run('UPDATE concept_links SET retracted_by = ? WHERE id = ?', ev.ref, p.retracts);
      else {
        run('INSERT INTO concept_links (id, event, time, project, author, actor_type, from_uri, concept, relation, retracted_by, class, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)',
          ev.ref, ev.id, ev.time, ev.project, ev.actor, ev.actor_type, p.from, p.to, p.relation, ev.class, JSON.stringify(p));
      }
      break;
    case 'step':
      run('INSERT INTO steps (id, event, time, project, author, decision, branch, technique, class, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ev.ref, ev.id, ev.time, ev.project, ev.actor, p.decision ?? null, p.branch ?? null, p.technique ?? null, ev.class, JSON.stringify(p));
      index([p.do, p.check].filter(Boolean).join('\n'), ev.ref, 'step', ev.project, ev.class, null);
      indexReasons([p.do, p.why, p.check].filter(Boolean).join('\n'), ev.ref, 'step', null);
      break;
    case 'action':
      run('INSERT OR IGNORE INTO actions (id, event, time, project, author, run, seq, step, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ev.ref, ev.id, ev.time, ev.project, ev.actor, p.run, p.seq, p.step ?? null, JSON.stringify(p));
      break;
    case 'guide':
      run('INSERT INTO guides (id, event, time, project, author, title, supersedes, superseded_by, class, data) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)',
        ev.ref, ev.id, ev.time, ev.project, ev.actor, p.title, p.supersedes ?? null, ev.class, JSON.stringify(p));
      if (p.supersedes) run('UPDATE guides SET superseded_by = ? WHERE id = ?', ev.ref, p.supersedes);
      index(`${p.title}\n${p.goal}\n${p.why}\n${p.subgoals.map((s) => `${s.label} ${s.steps.map((x) => x.do).join(' ')}`).join('\n')}`, ev.ref, 'guide', ev.project, ev.class, null);
      break;
    case 'practice':
      run('INSERT INTO practice (event, time, project, author, guide, step, state, fade, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ev.id, ev.time, ev.project, ev.actor, p.guide, p.step, p.state, p.fade ?? null, JSON.stringify(p));
      break;
    // The owner looked at a choice's reasons before picking (reasons.mjs).
    case 'reveal':
      run('INSERT INTO reveals (event, time, project, choice, options, branches) VALUES (?, ?, ?, ?, ?, ?)', ev.id, ev.time, ev.project, p.choice, JSON.stringify(p.options), JSON.stringify(p.branches ?? []));
      break;
    default:
      return false;
  }
  return true;
}
