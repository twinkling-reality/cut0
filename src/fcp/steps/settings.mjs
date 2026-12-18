// Inspector settings, speed/retime, audio/split/fades, effects/keyframes, markers, and residual diff text.

import { seconds, ratSeconds } from '../../time.mjs';
import {
  NOT_COVERED, MARKS, ROLE_NAMES, SAMPLING, CROP_TYPES, SPATIAL, UNREAD,
  MOST_LEFT, MOST_SPEED, plural, SCALED, effectName,
} from './meta.mjs';

export function createSettingsPass(S) {
  const {
    tc, srcTc, nFrames, fr, len, playheadTo, goto, near, named, ownEffect, shown, plain,
    W, want, before, after, markAfter, frameHeight, library,
    target, relook, here, now, asNew,
    changes, used, byId, others, edit, cannot, keyAt, volumeAt, partial,
  } = S;

  // A colour effect is a grade when it gives more than one shot its look: added to clips of two or more media.
  const graded = new Map();
  for (const c of changes) {
    if (c.step !== 'effect.added' || c.action !== 'c2pa.adjustedColor') continue;
    if (!graded.has(c.effect)) graded.set(c.effect, new Set());
    graded.get(c.effect).add(after.get(c.id)?.assets?.[0] ?? c.id);
  }

  // ---- 8. settings, one change at a time, where each item now is ----
  // A setting changed: the item's own settings are then unlike any other's (lookOf).
  function setting(c) {
    const was = used.has(c);
    settingOf(c);
    if (!was && W.has(c.id) && !['clip.disabled', 'clip.enabled', 'role.changed'].includes(c.step)) relook(c.id, { own: c.id });
  }
  function settingOf(c) {
    if (used.has(c)) return;
    const kind = c.kind;
    const n = now(c.id); const o = before.get(c.id);
    if ((n ?? o)?.kind === 'caption') { cannot(c, `${c.step} on a caption${c.tc ? ` at ${c.tc}` : ''}: cut0 does not turn caption changes into steps`); return; }
    if (MARKS[kind]) { if (!want.marks.has(c.id) && !W.marks.has(c.id)) used.add(c); else cannot(c, `a ${MARKS[kind]} change at ${c.tc} cut0 cannot follow`); return; }
    if (!n) { cannot(c, `${c.step} on a ${kind ?? 'item'}${c.tc ? ` at ${c.tc}` : ''}`); return; }
    if (!W.has(c.id)) { cannot(c, `${c.step} on ${named(n)}${c.tc ? ` at ${c.tc}` : ''}, which these steps do not keep. Check: add it so ${asNew(c.id)}.`); return; }
    if (c.step === 'unread.changed') { cannot(c, `${UNREAD[c.part] ?? c.part} of the ${n.kind} at ${tc(n.start)}, which cut0 does not read: match it to the new version`); return; }
    if (c.step === 'clip.disabled' || c.step === 'clip.enabled') {
      const on = c.step === 'clip.enabled';
      edit(`${on ? 'Enable' : 'Disable'} ${named(n)} at ${tc(n.start)}`, ['disable'], [{ do: `Select ${here(c.id)} and choose Clip > ${on ? 'Enable' : 'Disable'} (V).`, why: on ? 'to see and hear the clip again' : 'to keep the clip in place without seeing or hearing it',
        check: on ? 'the clip shows in colour and plays' : 'the clip is dimmed and does not play', panel: 'timeline', control: `Clip > ${on ? 'Enable' : 'Disable'}`, at: n.start, action: { op: 'set', target: target(c.id), enabled: on } }], c);
      relook(c.id, { off: !on });
      return;
    }
    if (c.step === 'role.changed') { roleStep(c, n); return; }
    if (c.step === 'clip.playsChanged') {
      const plays = { all: 'its video and audio', video: 'its video only', audio: 'its audio only' };
      cannot(c, `the clip at ${tc(n.start)} plays ${plays[c.to]} in the new version, and ${plays[c.from]} before: cut0 does not give the steps for that; make it play as the new version has it`);
      return;
    }
    if (c.step === 'volume.changed') { volumeStep(c, n); return; }
    if (c.step === 'audio.fadeChanged') { fadeStep(c, n); return; }
    if (c.step === 'audio.splitChanged') { splitStep(c, n); return; }
    if (c.step === 'title.textChanged') {
      edit(`Change the text of the title at ${tc(n.start)}`, ['title'], [{ do: `Select ${here(c.id)} and change its text in the viewer or in the Text inspector (cut0 does not read title text).`, why: 'the new version has other words in this title',
        check: 'the title shows the new words', panel: 'Text inspector', control: 'Text inspector', at: n.start }], c);
      return;
    }
    if (c.step === 'conform.changed') {
      const v = SPATIAL[c.to];
      if (!v) { cannot(c, `the spatial conform of the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(c.to)})`); return; }
      edit(`Set ${named(n)} to ${v}`, ['conform'], [{ do: `Select ${here(c.id)}; in the Video inspector (Command-4), under Spatial Conform, choose ${v} from the Type pop-up menu.`, why: 'to set how the clip fills the frame',
        check: `Spatial Conform Type reads ${v}`, panel: 'Video inspector', control: 'Video inspector > Spatial Conform > Type', value: v, at: n.start }], c);
      return;
    }
    if (c.step === 'rateConform.changed') {
      if ([c.from, c.to].some((x) => Array.isArray(x) && x.includes('scaled'))) { cannot(c, `the rate conform of the clip at ${tc(n.start)}: ${SCALED}`); return; }
      const v = Array.isArray(c.to) && c.to.length === 1 && /^[a-z-]+$/.test(c.to[0]) ? c.to[0] : c.to === null ? 'floor' : null;
      if (!v) { cannot(c, `the rate conform of the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(c.to)})`); return; }
      samplingStep(c, n, v, (list, label, pages) => edit(label, pages, list, c));
      return;
    }
    if (c.step === 'effect.added' && kind === 'transition') { transitionChanged(c, W.pointOf(c.id)); return; }
    if (c.step === 'effect.added' || c.step === 'effect.removed') { effectStep(c, o, n, c.step === 'effect.added'); return; }
    if (c.step === 'parameter.changed' && /retim/i.test(c.effect ?? '')) { speedStep(c, c.id); return; }
    if (c.step === 'parameter.changed') { paramStep(c, n); return; }
    cannot(c, `${c.step} on ${here(c.id)}. Check: ${asNew(c.id)}.`);
  }

  function samplingStep(c, n, value, done) {
    const name = SAMPLING[value];
    done([{ do: name ? `Select ${here(n.id)}; in the Video inspector (Command-4), under Rate Conform, choose ${name} from the Frame Sampling pop-up menu.`
      : `Select ${here(n.id)} and open the Video inspector (Command-4). ${NOT_COVERED} which of its Frame Sampling choices FCPXML writes as ${value}.`,
    why: 'to set how frames are made when the clip\'s rate differs from the project\'s', check: name ? `Frame Sampling reads ${name}` : `Frame Sampling is the choice FCPXML writes as ${value}`,
    panel: 'Video inspector', control: 'Video inspector > Rate Conform > Frame Sampling', ...(name ? { value: name } : {}), at: n.start }], `Set the frame sampling of ${named(n)}`, ['conform']);
  }

  // Speed: one item's time map, with the length it gives the clip.
  function speedStep(c, id) {
    const n = now(id);
    if (!n || library) { cannot(c, `the speed of ${n ? named(n) : 'an item'} at ${c.tc}${library ? ': cut0 does not read the speed of a clip from a library read' : ''}`); return; }
    const trimmed = others(c).find((x) => /\.trimmed$/.test(x.step) && before.get(x.id) && near(before.get(x.id).sourceIn, n.sourceIn));
    const go = goto(n.start);
    const what = here(id);
    const length = after.get(id).duration;
    const action = { op: 'speed', target: target(id), frames: nFrames(length) };
    const done = (list, label, pages) => { list[0].action = action; S.along(id, (t) => t.retime(id, length, after.get(id).item?._retime ?? null)); edit(label, pages, list, c, ...(trimmed ? [trimmed] : [])); };
    const to = c.to;
    if (c.param === 'Speed') {
      const speeds = to === 'default' ? [100] : 'values' in to ? to.values : [to.value];
      const times = to === 'default' || !('times' in to) ? [0] : to.times;
      if (speeds.some((v) => !Number.isFinite(Number(v)) || Math.abs(Number(v)) > MOST_SPEED)) { cannot(c, `the speed of ${what}: ${speeds.join('%, ')}% is not a speed Final Cut gives`); return; }
      const rate = (v) => `with Ripple selected, set Rate to ${Math.abs(v)}%, and press Return`;
      if (speeds.length === 1 && speeds[0] === -100) {
        done([{ do: `${go}, select ${what}, then click the Retime pop-up menu below the viewer and choose Reverse Clip.`, why: 'to play the clip backwards', check: 'the clip plays backwards; its retime bar shows the reverse', panel: 'Retime pop-up', control: 'Retime > Reverse Clip', at: n.start }],
          `Reverse ${named(n)}`, ['reverse']);
      } else if (speeds.length === 1) {
        const v = speeds[0];
        done([{ do: `${go}, select ${what}, then click the Retime pop-up menu below the viewer, choose Custom, select ${v < 0 ? 'Reverse' : 'Forward'} as the direction, ${rate(v)}.`,
          why: v < 0 ? `to play the clip backwards at ${-v}%` : v < 100 ? 'to slow the action down' : v > 100 ? 'to speed the action up' : 'to play the clip at normal speed',
          check: `the clip plays ${v < 0 ? 'backwards ' : ''}at ${Math.abs(v)}% and is ${len(length)} long`, panel: 'Retime pop-up', control: 'Retime > Custom', value: `${v}%`, at: n.start, technique: v > 0 && v < 100 ? 'slow-motion' : undefined }],
        v < 0 ? `Reverse ${named(n)} at ${-v}%` : `Play ${named(n)} at ${v}%`, v < 0 ? ['speed', 'reverse'] : ['speed']);
      } else if (speeds.length === 3 && speeds[1] === 0 && speeds[0] === 100 && speeds[2] === 100) {
        const at = n.start.add(seconds(times[1]));
        const held = seconds(times[2]).sub(seconds(times[1]));
        done([{ do: `${goto(at)}, select ${what}, then click the Retime pop-up menu below the viewer and choose Hold (Shift-H). In the retime editor, drag the end of the hold until it is ${len(held)} long.`,
          why: 'to stop the action on one frame', check: `the picture holds still from ${tc(at)} for ${fr(held)}`, panel: 'Retime pop-up', control: 'Retime > Hold', at, technique: 'freeze-frame' }],
        `Hold ${named(n)} at ${tc(at)}`, ['hold']);
      } else {
        const list = [{ do: `${go}, select ${what}, and choose Show Retime Editor from the Retime pop-up menu below the viewer (Command-R).`, why: 'to see the clip\'s speed segments', check: 'the retime editor shows above the clip', panel: 'Retime pop-up', control: 'Retime > Show Retime Editor', at: n.start }];
        for (const t of times.slice(1)) {
          const at = n.start.add(seconds(t));
          list.push({ do: `${goto(at)} and choose Blade Speed from the Retime pop-up menu (Shift-B).`, why: 'to start a new speed segment there', check: `a new speed segment starts at ${tc(at)}`, panel: 'Retime pop-up', control: 'Retime > Blade Speed', at });
        }
        speeds.forEach((v, i) => {
          const at = n.start.add(seconds(times[i]));
          list.push({ do: `Select the speed segment that starts at ${tc(at)}, choose Custom from the Retime pop-up menu, select ${v < 0 ? 'Reverse' : 'Forward'} as the direction, ${rate(v)}.`, why: `to play this part at ${v}%`, check: `the segment's bar reads ${v}%`, panel: 'Retime pop-up', control: 'Retime > Custom', value: `${v}%`, at,
            technique: v === 0 ? 'freeze-frame' : v > 0 && v < 100 ? 'slow-motion' : undefined });
        });
        // A speed transition makes the change between segments gradual: a ramp. Segments made by hand have none.
        const ramps = (x) => (x !== 'default' && Array.isArray(x?.interpolation) ? x.interpolation.includes('speed transition') : false);
        if (ramps(to) !== ramps(c.from)) {
          list.push({ do: `Select the clip and choose Speed Transitions from the Retime pop-up menu, so it is ${ramps(to) ? 'checked' : 'not checked'}${ramps(to) ? '; to make a transition longer or shorter, drag its edges in the retime editor (cut0 does not give its length)' : ''}.`,
            why: ramps(to) ? 'so each speed changes gradually into the next' : 'so each speed changes at once', check: ramps(to) ? 'shaded bars show on both sides of each border between segments' : 'no shaded bars show between the segments', panel: 'Retime pop-up', control: 'Retime > Speed Transitions', at: n.start,
            technique: ramps(to) && new Set(speeds).size > 1 ? 'speed-ramp' : undefined });
        }
        list.at(-1).check += `; the clip is ${len(length)} long`;
        done(list, `Change the speed within ${named(n)}`, ['ramp', 'speedTransitions', 'speed']);
      }
    } else if (c.param === 'Preserve Pitch') {
      edit(`Set Preserve Pitch on ${named(n)}`, ['speed'], [{ do: `${go}, select ${what}, and choose Preserve Pitch from the Retime pop-up menu below the viewer.`, why: to === 'default' ? 'so the sound keeps its pitch at the new speed' : 'so the pitch of the sound follows the speed', check: `Preserve Pitch is ${to === 'default' ? 'on' : 'off'} in the Retime pop-up menu`, panel: 'Retime pop-up', control: 'Retime > Preserve Pitch', at: n.start }], c);
    } else if (c.param === 'Frame Sampling') samplingStep(c, n, to === 'default' ? 'floor' : to.value, (list, label, pages) => edit(label, pages, list, c));
    else cannot(c, `the retime setting ${c.param} of the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(to)})`);
  }

  // Split edits: the sound starts before or runs on after the picture.
  function splitStep(c, n) {
    const from = c.from ?? { lead: 0, trail: 0 }; const to = c.to ?? { lead: 0, trail: 0 };
    const list = [{ do: `Select ${here(n.id)} and choose Clip > Expand Audio (Control-S).`, why: 'to show the sound apart from the picture, so its edges can move on their own', check: 'the clip\'s sound shows below its picture', panel: 'timeline', control: 'Clip > Expand Audio', at: n.start }];
    if (!near(from.lead ?? 0, to.lead ?? 0)) {
      const lead = seconds(to.lead ?? 0);
      list.push({ do: lead.n > 0n ? `Drag the start of the clip's audio left until it starts ${fr(lead)} before the picture, at ${tc(n.start.sub(lead))}.` : `Drag the start of the clip's audio to the start of its picture, at ${tc(n.start)}.`,
        why: lead.n > 0n ? 'so the next shot is heard before it is seen' : 'so the sound starts with the picture', check: `the sound starts at ${tc(n.start.sub(lead))}`, panel: 'timeline', control: 'Audio edge',
        value: lead.n > 0n ? `starts ${fr(lead)} before the picture` : 'starts with the picture', at: n.start.sub(lead), technique: lead.cmp(seconds(from.lead ?? 0)) > 0 ? 'j-cut' : undefined });
    }
    if (!near(from.trail ?? 0, to.trail ?? 0)) {
      const trail = seconds(to.trail ?? 0);
      list.push({ do: trail.n > 0n ? `Drag the end of the clip's audio right until it ends ${fr(trail)} after the picture, at ${tc(n.end.add(trail))}.` : `Drag the end of the clip's audio to the end of its picture, at ${tc(n.end)}.`,
        why: trail.n > 0n ? 'so the shot is still heard after the cut' : 'so the sound ends with the picture', check: `the sound ends at ${tc(n.end.add(trail))}`, panel: 'timeline', control: 'Audio edge',
        value: trail.n > 0n ? `ends ${fr(trail)} after the picture` : 'ends with the picture', at: n.end.add(trail), technique: trail.cmp(seconds(from.trail ?? 0)) > 0 ? 'l-cut' : undefined });
    }
    edit(`Split the sound of ${named(n)} from its picture`, ['split'], list, c);
  }

  // A transition replaced: its effect changed in place.
  function transitionChanged(c, at) {
    const n = { ...after.get(c.id), start: at };
    const gone = others(c).filter((x) => x.step === 'effect.removed');
    edit(`Change the transition at ${tc(at)} to ${plain(n, c.effect, 'transition')}`, ['transition'], [{
      do: `Open the Transitions browser (Control-Command-5), find ${shown(n, c.effect, 'transition')}, and drag it onto the transition at ${tc(at)}: it replaces it.`, why: `to join the two shots with ${plain(n, c.effect, 'transition')}`,
      check: `the transition at ${tc(at)} is ${plain(n, c.effect, 'transition')}`, panel: 'Transitions browser', control: 'Transitions browser', value: ownEffect(n, c.effect) ? undefined : c.effect, at, technique: transitionTechnique(c.effect, n), action: { op: 'set', target: null },
    }], c, ...gone);
  }
  // Fade: from or to black at the start or end of the film, so a dissolve or fade there; a dip and
  // a dissolve between two shots by their names. At the edge of a connected storyline it is over
  // the picture below, not black: none. A wipe or any other transition links none.
  function transitionTechnique(name, p) {
    if (ownEffect(p, name)) return undefined;
    if (p.edge) return !p.parent && /dissolve|fade/i.test(name ?? '') ? 'fade' : undefined;
    if (/fade to colou?r|dip/i.test(name ?? '')) return 'dip-to-color';
    if (/dissolve/i.test(name ?? '')) return 'dissolve';
    return undefined;
  }

  // Markers the new version does without go first, so no two are on one frame while they move.
  // A marker deleted where it is now.
  function deleteMarker(id, why) {
    const c = (byId.get(id) ?? []).find((y) => !used.has(y) && /\.removed$/.test(y.step));
    const at = W.markAt(id); const kind = MARKS[W.marks.get(id).item?.kind] ?? 'marker';
    W.deleteMark(id);
    edit(`Delete the ${kind} at ${tc(at)}`, ['markers', 'timecode'], [{ do: `${goto(at)}, then choose Mark > Markers > Delete Marker (Control-M).`, why, check: `no marker is at ${tc(at)}`, panel: 'timeline', control: 'Mark > Markers > Delete Marker', at, action: { op: 'deleteMarker', at: tc(at) } }], ...(c ? [c] : []));
  }
  // Before a trim that leaves an item from..to of its own time (from its start as it is), the
  // markers it takes off the item go, while each is still where the playhead finds it: a marker off
  // its item is at no time on it. One the new version keeps elsewhere is added there later.
  function keepMarks(id, from, to) {
    const x = W.get(id);
    for (const m of W.marksOn(id).map((k) => W.marks.get(k))) {
      const k = m.at.sub(x.own0);
      if (k.cmp(from) < 0 || k.cmp(to) >= 0) deleteMarker(m.id, 'the trim next takes its frame off the clip');
    }
  }
  function markerPass() {
    for (const id of [...W.marks.keys()]) if (!want.marks.has(id)) deleteMarker(id, 'the new version has no marker here');
    for (const [id, w] of want.marks) {
      const list = (byId.get(id) ?? []).filter((y) => !used.has(y));
      const mk = markAfter.get(id);
      const kind = MARKS[mk.kind] ?? 'marker';
      if (!W.has(w.on)) { for (const c of list) cannot(c, `a ${kind} at ${mk.tc} on an item the steps do not make`); if (!list.length) cannot({ step: `${mk.kind}.added`, id }, `a ${kind} at ${mk.tc} on an item the steps do not make`); continue; }
      const there = W.start(w.on).add(w.at.sub(W.get(w.on).own0));
      const added = list.find((y) => y.step === `${y.kind}.added`) ?? null;
      const moved = list.filter((y) => y.step === `${y.kind}.moved`);
      if (!W.marks.has(id)) addMarker(id, w.on, there, mk, added, ...moved);
      else if (W.marks.get(id).on !== w.on || !near(W.markAt(id), there)) moveMarker(id, w.on, there, kind, ...moved);
      else for (const c of moved) used.add(c);
      for (const c of (byId.get(id) ?? []).filter((y) => !used.has(y))) markerChange(c, there);
    }
  }
  function addMarker(id, on, there, mk, c, ...also) {
    const kind = MARKS[mk.kind] ?? 'marker';
    const extra = mk.kind === 'todo' ? ' Control-click the marker and make it a to-do item.' : mk.kind === 'chapter' ? ' Control-click the marker and make it a chapter marker.' : mk.kind === 'todo-done' ? ' Control-click the marker, make it a to-do item, and mark it completed.' : '';
    // the item is selected first, so the marker goes on it and not on a clip a step before left selected
    const action = { op: 'addMarker', at: tc(there), on: target(on) };
    const what = here(on);
    W.addMark(id, on, there, mk);
    edit(`Add a ${kind} at ${tc(there)}`, ['markers', 'markerEdit', 'timecode'], [{ do: `Select ${what}, then ${playheadTo(there)}, and choose Mark > Markers > Add Marker (M).${extra} Name it as you like (cut0 does not read marker text${Number.isInteger(mk.nameChars) ? `; the new version's has ${plural(mk.nameChars, 'character')}` : ''}).`,
      why: 'to mark this moment', check: `a ${kind} is at ${tc(there)}`, panel: 'timeline', control: 'Mark > Markers > Add Marker', at: there, action }], ...(c ? [c] : []), ...also);
  }
  function moveMarker(id, on, there, kind, ...also) {
    const at = W.markAt(id);
    const action = { op: 'moveMarker', at: tc(at), to: tc(there) };
    if (W.marks.get(id).on !== on) {
      // a marker goes with the item it is on: one that changes items is made again on the other
      const mk = markAfter.get(id);
      W.deleteMark(id);
      edit(`Delete the ${kind} at ${tc(at)}`, ['markers', 'timecode'], [{ do: `${goto(at)}, then choose Mark > Markers > Delete Marker (Control-M).`, why: 'the new version has it on another item', check: `no marker is at ${tc(at)}`, panel: 'timeline', control: 'Mark > Markers > Delete Marker', at, action: { op: 'deleteMarker', at: tc(at) } }]);
      addMarker(id, on, there, mk, null, ...also);
      return;
    }
    W.moveMark(id, on, there);
    edit(`Move the ${kind} to ${tc(there)}`, ['markerEdit'], [{ do: `Drag the ${kind} at ${tc(at)} to ${tc(there)} (or select it and press Control-Period or Control-Comma to move it a frame at a time).`, why: 'to mark the moment the new version marks', check: `the ${kind} is at ${tc(there)}`, panel: 'timeline', control: 'Drag the marker', at: there, action }], ...also);
  }
  function markerChange(c, at) {
    const kind = MARKS[c.kind] ?? 'marker';
    const verb = c.step.slice(c.step.indexOf('.') + 1);
    if (c.step === 'marker.kindChanged') {
      edit(`Make the marker at ${tc(at)} a ${MARKS[c.to] ?? c.to}`, ['markerEdit'], [{ do: `Control-click the marker at ${tc(at)} and make it a ${MARKS[c.to] ?? c.to}.`, why: 'the new version marks it so', check: `the marker at ${tc(at)} is a ${MARKS[c.to] ?? c.to}`, panel: 'timeline', control: 'Marker shortcut menu', at, action: { op: 'set', target: null } }], c);
      return;
    }
    if (verb !== 'textChanged' && verb !== 'resized') { used.add(c); return; }
    edit(`Change the ${kind} at ${tc(at)}`, ['markerEdit'], [{ do: `${NOT_COVERED} ${verb === 'textChanged' ? 'renaming a marker' : 'changing the length of a marker'} on the pages cut0 cites: change the ${kind} at ${tc(at)} as the new version has it (cut0 does not read marker text).`,
      why: 'the new version changed this marker', check: `the ${kind} at ${tc(at)} matches the new version`, panel: 'timeline', control: 'Marker', at, action: { op: 'set', target: null } }], c);
  }

  // A place where the steps leave the timeline unlike the new version, with how to check it.
  function leftText(d) {
    const n = after.get(d.id);
    const at = n ? tc(n.start) : null;
    const where = (x) => `${named(x)}${x.rel === 'connected' ? ` in lane ${x.lane}` : ''}`;
    const head = 'These steps leave the timeline unlike the new version';
    switch (d.what) {
      case 'order': {
        // the new version's order, from the first item out of place
        const first = d.want.findIndex((id, i) => d.got[i] !== id);
        const from = first < 0 ? [] : d.want.slice(first);
        const items = from.slice(0, MOST_LEFT).map((id) => { const p = after.get(id); return `${named(p)}${p.sourceIn !== null ? ` that opens on ${srcTc(p.sourceIn, p)}` : ''}, ${fr(want.duration(id))} (${W.has(id) ? `now at ${tc(W.start(id))}` : 'not there'})`; });
        const more = from.length > MOST_LEFT ? `; then ${plural(from.length - MOST_LEFT, 'more item')} in the new version's order` : '';
        // or, with the new version's items all in place, what the storyline still holds after them
        const rest = d.got.slice(d.want.length, d.want.length + MOST_LEFT).map((id) => here(id));
        const order = from.length ? `from ${tc(after.get(from[0]).start)} they go: ${items.join('; then ')}${more}`
          : `${d.want.length ? `after ${tc(want.end(d.want.at(-1)))}, ` : ''}it holds ${rest.join('; then ')}, which the new version does not play there`;
        return `${head}: the items of the ${d.id === null ? 'primary storyline' : `storyline at ${tc(after.get(d.id).start)}`} are not in the new version's order. Check: ${order}.`;
      }
      case 'missing': return `${head}: ${where(n)} at ${at} is not there. Check: add it so ${asNew(d.id)}.`;
      case 'extra': return `${head}: ${W.has(d.id) ? here(d.id) : 'an item'} is not in the new version. Check: delete it.`;
      case 'transition': {
        const t = want.trans.get(d.id); const name = effectName(t.item); const p = tc(want.pointOf(d.id));
        return `${head}: the transition at ${p} is not as the new version has it. Check: the edit point at ${p} has ${name ? shown(t, name, 'transition') : 'a transition'}, ${len(t.dur)} long.`;
      }
      case 'extra transition': { const p = tc(W.pointOf(d.id)); return `${head}: the transition at ${p} is not in the new version. Check: no transition is on the edit point at ${p}.`; }
      case 'marker': {
        const m = want.marks.get(d.id); const kind = MARKS[m.item?.kind] ?? 'marker'; const p = after.get(m.on); const to = tc(want.markAt(d.id));
        const now = W.marks.has(d.id) ? `, not at ${tc(W.markAt(d.id))}` : '';
        return `${head}: a ${kind} is not at ${to}, where the new version has it. Check: a ${kind} is at ${to}, on ${named(p)} at ${tc(p.start)}${now}.`;
      }
      case 'extra marker': { const kind = MARKS[W.marks.get(d.id).item?.kind] ?? 'marker'; const p = tc(W.markAt(d.id)); return `${head}: the ${kind} at ${p} is not in the new version. Check: no ${kind} is at ${p}.`; }
      default: return `${head}: ${where(n)} at ${at} differs in its ${{ media: 'media', source: 'source', length: 'length', start: 'start', connection: 'connection' }[d.what]}. Check: ${asNew(d.id)}.`;
    }
  }

  function roleStep(c, n) {
    const had = new Set(c.from ?? []);
    const list = (c.to ?? []).filter((r) => !had.has(r)).map((r) => {
      const [name, side] = ROLE_NAMES[r] ?? [`${r} (a role of your own; cut0 does not read its name)`, null];
      const menu = side === 'video' ? 'Modify > Assign Video Roles' : 'Modify > Assign Audio Roles';
      return { do: `Select ${here(n.id)} and choose ${menu} > ${name}${side ? '' : ' (or the video roles, if it is one)'}.`, why: 'so the clip sorts, exports and mixes with that role',
        check: `the Info inspector's Roles shows ${name}`, panel: 'timeline', control: menu, value: name, at: n.start, action: { op: 'set', target: target(n.id), role: ROLE_NAMES[r] ? r : null } };
    });
    if (list.length) edit(`Assign a role to ${named(n)}`, ['roles'], list, c);
    else used.add(c);
    relook(n.id, { roles: c.to ?? [] });
  }

  function volumeStep(c, n) {
    const to = c.to;
    const go = `Select ${here(n.id)}`;
    if (to && typeof to === 'object' && 'keyframes' in to) {
      if (library && n.sourceIn === null) { cannot(c, `the volume keyframes of the ${n.kind} at ${tc(n.start)}: cut0 does not know where its own time starts`); return; }
      // FCPXML gives the levels in dB; a library, as the gain it stores
      const db = Array.isArray(to.db);
      const vals = (db ? to.db : to.gain) ?? [];
      if (vals.some((v) => !Number.isFinite(Number(v)))) { cannot(c, `the volume keyframes of the ${n.kind} at ${tc(n.start)}: not every level is a number (${JSON.stringify(vals)})`); return; }
      const unit = db ? ' dB' : ' (gain as the library stores it)';
      partial(c, n, to, 'the volume');
      edit(`Animate the volume of ${named(n)}`, ['volumeKeys'], (to.times ?? []).map((t, i) => {
        const at = volumeAt(n, t);
        return { do: `${go}, Option-click its volume line at ${tc(at)} to add a keyframe, and drag the keyframe to ${vals[i]}${unit}.`, why: 'to change the level over time', check: `a keyframe at ${tc(at)} reads ${vals[i]}${unit}`, panel: 'timeline', control: 'Volume keyframe', value: `${vals[i]}${unit}`, at };
      }), c);
      return;
    }
    const db = to && typeof to === 'object' ? to.db : 0;
    if (db === '-inf' || (typeof db === 'number' && db <= -96)) {
      edit(`Silence ${named(n)}`, ['volume'], [{ do: `${go} and choose Modify > Adjust Volume > Silence (-∞).`, why: 'to drop its sound out entirely', check: 'its volume line is at the bottom', panel: 'timeline', control: 'Modify > Adjust Volume > Silence', at: n.start, technique: 'silence' }], c);
    } else if (typeof db === 'number') {
      edit(`Set the volume of ${named(n)} to ${db} dB`, ['volume'], [{ do: `${go}, open the Audio inspector (Command-4), and set Volume to ${db} dB (or choose Modify > Adjust Volume > Absolute (Control-Option-L), type ${db}, and press Return).`,
        why: 'to set how loud the clip plays', check: `Volume reads ${db} dB`, panel: 'Audio inspector', control: 'Audio inspector > Volume', value: `${db} dB`, at: n.start, action: { op: 'set', target: target(n.id), volume: db } }], c);
    } else cannot(c, `the volume of the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(to)})`);
  }

  function fadeStep(c, n) {
    const to = c.to ?? {};
    const from = c.from ?? {};
    if (Object.keys({ ...to, ...from }).some((k) => /Offset$/.test(k))) { cannot(c, `the audio fade handles of the clip at ${tc(n.start)} (as the library stores them: ${JSON.stringify(c.from)} to ${JSON.stringify(to)})`); return; }
    const list = [];
    for (const [k, word] of [['fadeIn', 'in'], ['fadeOut', 'out']]) {
      if (to[`${k}R`] === from[`${k}R`] && to[`${k}Type`] === from[`${k}Type`]) continue;
      const d = ratSeconds(to[`${k}R`] ?? 0);
      const type = to[`${k}Type`];
      const shape = type === 'linear' ? 'Linear' : null;
      const at = word === 'in' ? n.start : n.end;
      list.push({
        do: `Drag the fade-${word} handle at the ${word === 'in' ? 'start' : 'end'} of the clip's audio until the fade is ${fr(d)}${shape ? `, then Control-click the handle and choose ${shape}` : type ? `. ${NOT_COVERED} which fade shape FCPXML writes as ${type}` : ''}.`,
        why: `to fade the sound ${word} over ${fr(d)}`, check: `the fade ${word} is ${fr(d)} long`, panel: 'timeline', control: 'Fade handle', value: `fade ${word} ${fr(d)}${shape ? `, ${shape}` : ''}`, at,
      });
    }
    if (list.length) edit(`Fade the sound of ${named(n)}`, ['fades'], list, c);
    else used.add(c);
  }

  function inspectorOf(p, name) {
    if (p?.item?.template === name) return 'Title inspector';
    const e = (p?.item?.effects ?? []).find((x) => (x.name ?? x.id) === name);
    return String(e?.type ?? '').includes('audio') ? 'Audio inspector' : 'Video inspector';
  }
  function effectStep(c, o, n, added) {
    const name = c.effect;
    const p = added ? n : (o ?? n);
    const where = inspectorOf(p, name);
    const label = plain(p, name);
    if (!added) {
      edit(`Remove ${label} from ${named(n)}`, ['effectRemove'], [{ do: `Select ${here(n.id)}; in the ${where} (Command-4), select ${shown(p, name)} and press Delete.`, why: 'the new version does without this effect', check: `${label} is no longer in the ${where}`, panel: where, control: `${where} > ${label}`, at: n.start }], c);
      return;
    }
    const grade = c.action === 'c2pa.adjustedColor' && (graded.get(name)?.size ?? 0) > 1;
    const list = [{ do: `Open the Effects browser (Command-5), find ${shown(p, name)}, and drag it onto ${here(n.id)}.`, why: `to apply ${label} to the clip`, check: `${label} shows in the ${where}`, panel: 'Effects browser', control: 'Effects browser', value: ownEffect(p, name) ? undefined : name, at: n.start, technique: grade ? 'color-grade' : undefined }];
    for (const s of c.set ?? []) {
      if ('keyframes' in s) { partial(c, n, s, `${label} > ${s.param}`); list.push(...keyframeSteps(n, `${where} > ${label} > ${s.param}`, s, where)); continue; }
      if (/(^|\/)Enabled$/.test(s.param)) continue;
      list.push({ do: `In the ${where}, set ${label} > ${s.param} to ${s.value} (the value as cut0 read it; how Final Cut shows it is not documented).`, why: 'to match the new version\'s setting', check: `${s.param} reads ${s.value}`, panel: where, control: `${where} > ${label} > ${s.param}`, value: s.value, at: n.start });
    }
    edit(`Add ${label} to ${named(n)}`, ['effectAdd', 'effectAdjust'], list, c);
  }

  function keyframeSteps(n, control, p, panel, show = (v) => v) {
    return (p.times ?? []).map((t, i) => {
      const at = keyAt(n, t);
      return { do: `${goto(at)}, click the Keyframe button beside ${control.split(' > ').slice(1).join(' > ')} in the ${panel} (or press Option-K), and set it to ${show(p.values[i])}.`, why: 'to change the setting over time', check: `a keyframe at ${tc(at)} reads ${show(p.values[i])}`, panel, control, value: show(p.values[i]), at };
    });
  }

  // Transform, crop, compositing and effect settings, in the inspector's own names.
  function paramStep(c, n) {
    const e = c.effect; const p = c.param ?? '';
    const H = frameHeight;
    const pct = (v) => `${+(Number(v) * 100).toFixed(2)}%`;
    const px = (v) => (H ? `${+(Number(v) * H / 100).toFixed(2)} px` : null);
    const label = plain(n, e);
    let control; let show; let page;
    let numeric = true; // a setting whose values are numbers
    if (e === 'Transform') {
      const k = /Position\/(X|Y)$/.exec(p)?.[1] ? `Position ${/Position\/(X|Y)$/.exec(p)[1]}` : /Scale/.test(p) ? `Scale ${/(X|Y)$/.exec(p)?.[1] ?? '(All)'}` : /Rotation$/.test(p) ? 'Rotation' : /Anchor\/(X|Y)$/.exec(p) ? `Anchor ${/Anchor\/(X|Y)$/.exec(p)[1]}` : null;
      if (k && /^Scale (X|Y)$/.test(k)) {
        const other = others(c).find((x) => x.step === 'parameter.changed' && x.effect === 'Transform' && /Scale/.test(x.param ?? '') && x.param !== c.param && JSON.stringify(x.to) === JSON.stringify(c.to));
        if (other) { used.add(other); control = 'Video inspector > Transform > Scale (All)'; }
      }
      control ??= k ? `Video inspector > Transform > ${k}` : null;
      show = /Position|Anchor/.test(p) ? (H ? px : null) : /Scale/.test(p) ? pct : /Rotation$/.test(p) ? (v) => `${v}°` : null;
      page = 'transform';
    } else if (e === 'Crop') {
      const k = /Crop\/(Type|Left|Right|Top|Bottom)$/.exec(p)?.[1];
      control = k ? `Video inspector > Crop > ${k}` : null;
      show = k === 'Type' ? (v) => CROP_TYPES[v] ?? null : H ? px : null;
      numeric = k !== 'Type';
      page = 'crop';
    } else if (e === 'Compositing') {
      const k = /Opacity$/.test(p) ? 'Opacity' : /Blend Mode$/.test(p) ? 'Blend Mode' : null;
      control = k ? `Video inspector > Compositing > ${k}` : null;
      show = k === 'Opacity' ? pct : (v) => v;
      numeric = k === 'Opacity';
      page = 'effectAdjust';
    } else if (/^adjust-/.test(e ?? '')) {
      cannot(c, `the ${e} setting ${p} of the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(c.to)}): cut0 does not know the inspector control for it`);
      return;
    } else {
      const where = inspectorOf(n, e);
      control = `${where} > ${label} > ${p}`;
      show = (v) => v;
      numeric = false;
      page = 'effectAdjust';
    }
    if (!control || !show) { cannot(c, `${label} ${p} on the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(c.to)})`); return; }
    const panel = control.split(' > ')[0];
    const to = c.to;
    const values = to === 'default' ? [] : 'keyframes' in to ? to.values : [to.value];
    if (numeric && values.some((v) => v === null || v === '' || !Number.isFinite(Number(v)))) { cannot(c, `${label} ${p} on the clip at ${tc(n.start)}: not every value is a number (${JSON.stringify(c.to)})`); return; }
    if (/(^|\/)Enabled$/.test(p)) {
      const off = to !== 'default' && to?.value === '0';
      edit(`Turn ${off ? 'off' : 'on'} ${label} on ${named(n)}`, ['effectRemove'], [{ do: `Select ${here(n.id)}; in the ${panel}, ${off ? 'deselect' : 'select'} the checkbox beside ${label}.`, why: off ? 'to keep the effect but not use it' : 'to use the effect again',
        check: `${label} is ${off ? 'off' : 'on'}`, panel, control: `${panel} > ${label}`, at: n.start }], c);
      return;
    }
    if (to !== 'default' && 'keyframes' in to) {
      if (library && e === n.item?.template) { cannot(c, `the keyframes of ${label} > ${p} on the ${n.kind} at ${tc(n.start)}: cut0 does not know where a template's keyframes fall in a library read`); return; }
      partial(c, n, to, control.split(' > ').slice(1).join(' > '));
      const vals = to.values.map(Number);
      const rising = vals.every((v, i) => i === 0 || v >= vals[i - 1]) && vals.at(-1) > vals[0];
      const falling = vals.every((v, i) => i === 0 || v <= vals[i - 1]) && vals.at(-1) < vals[0];
      // Position and Anchor keyframe X and Y together, with one Keyframe button each.
      const xy = /(Position|Anchor)\/(X|Y)$/.exec(p);
      const mate = xy && others(c).find((x) => x.step === 'parameter.changed' && x.effect === 'Transform' && x.param === p.replace(/[XY]$/, xy[2] === 'X' ? 'Y' : 'X')
        && x.to !== 'default' && 'keyframes' in x.to && JSON.stringify(x.to.times) === JSON.stringify(to.times));
      if (mate) {
        used.add(mate);
        const [xs, ys] = xy[2] === 'X' ? [to.values, mate.to.values] : [mate.to.values, to.values];
        const both = `Video inspector > Transform > ${xy[1]}`;
        const list = keyframeSteps(n, both, { times: to.times, values: xs.map((v, i) => `X ${show(v)}, Y ${show(ys[i])}`) }, panel);
        edit(`Animate Transform > ${xy[1]} on ${named(n)}`, [page, 'keyframes'], list, c, mate);
        return;
      }
      const list = keyframeSteps(n, control, to, panel, (v) => show(v) ?? v);
      // a push-in or pull-back scales the picture evenly: Scale (All)
      if (control.endsWith('Scale (All)') && list.length) list.at(-1).technique = rising ? 'push-in' : falling ? 'pull-back' : undefined;
      edit(`Animate ${control.split(' > ').slice(1).join(' > ')} on ${named(n)}`, [page, 'keyframes'], list, c);
      return;
    }
    const v = to === 'default' ? null : to.value;
    const value = v === null ? 'its default' : (show(v) ?? String(v));
    // A punch-in: the shot just before is the same medium, and this one is scaled evenly closer than it.
    const prev = n.prev ? after.get(n.prev) : null;
    const scaleOf = (q) => { const x = (q.item?.adjusted ?? []).find((a) => a.effect === 'Transform')?.params?.find((y) => y.param === p); return !x ? 1 : 'value' in x ? Number(x.value) : null; };
    const punch = control.endsWith('Scale (All)') && v !== null && prev && prev.assets?.[0] && prev.assets[0] === n.assets?.[0] && near(prev.end, n.start) && scaleOf(prev) !== null && Number(v) > scaleOf(prev);
    edit(`Set ${control.split(' > ').slice(1).join(' > ')} of ${named(n)}`, [page], [{
      do: `Select ${here(n.id)}; in the ${panel} (Command-4), set ${control.split(' > ').slice(1).join(' > ')} to ${value}${page === 'effectAdjust' && e !== 'Compositing' ? ' (the value as cut0 read it; how Final Cut shows it is not documented)' : ''}.`,
      why: 'to match the new version\'s setting', check: `${control.split(' > ').at(-1)} reads ${value}`, panel, control, value, at: n.start, technique: punch ? 'punch-in' : undefined,
    }], c);
  }

  return {
    setting,
    speedStep,
    transitionChanged,
    transitionTechnique,
    keepMarks,
    markerPass,
    leftText,
  };
}
