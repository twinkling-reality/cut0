// Brand & Identity group for Settings (src/board/settings.js):
// brand/identity placement, channel/outlet, brand arc, series, open setups, and lookbook references.
// Built strictly from existing Settings row/choice/text shapes so it matches every cut0 token and key rule.
const SLUG_RE = /[^a-z0-9]+/g;
export const slugOf = (text) => String(text ?? '').toLowerCase().trim().replace(SLUG_RE, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'brand';

function parseOutlet(text) {
  const m = /^(.+?)\s*\(([^)]+)\)\s*$/.exec(String(text ?? '').trim());
  const title = (m ? m[1] : String(text ?? '')).trim();
  const platform = slugOf(m ? m[2] : 'youtube');
  return { title, platform, id: `${slugOf(title)}-${platform}`.slice(0, 64) };
}

function parseReference(text) {
  const s = String(text ?? '').trim();
  const m = /^(https?:\/\/\S+)(?:\s+-\s+|\s+)(.+)$/.exec(s);
  if (m) return { url: m[1], reason: m[2].trim() };
  return { url: s, reason: s };
}

export function identityGroup(S, { plural }) {
  const lv = S.d.levels;
  const allIds = S.d.identities?.identities ?? [];
  const waiting = !lv && !S.failed.has('levels');
  const failed = S.failed.has('levels');
  const none = waiting ? '' : failed ? 'Could not be read' : null;
  const curId = lv?.identity ?? null;
  const curOutlet = lv?.outlet ?? null;
  const curArc = lv?.arcs?.[0] ?? null;
  const idRecord = curId ? allIds.find((x) => x.identity?.id === curId.id) : null;
  const outlets = idRecord?.outlets ?? [];
  const series = lv?.series ?? [];
  const setups = lv?.open_setups ?? [];
  const refs = [...(lv?.references?.identity ?? []), ...(lv?.references?.work ?? [])];
  const again = ['levels', 'identities', 'state'];

  const rows = [];

  // 1. Brand / Identity selector (when identities exist)
  if (allIds.length) {
    rows.push({
      key: 'id:brand',
      name: 'Brand',
      value: curId ? curId.title : (none ?? 'None yet'),
      absent: !curId,
      facts: curId?.about ? [['About', curId.about]] : [],
      change: {
        kind: 'choice',
        options: allIds.map((x) => ({ v: x.identity.id, label: x.identity.title, now: curId?.id === x.identity.id, op: (v) => ({ op: 'place', project: S.project, identity: v }), again })),
        now: curId?.id ?? null,
        op: (v) => ({ op: 'place', project: S.project, identity: v }),
        again,
      },
    });
  } else if (!curId) {
    rows.push({
      key: 'id:brand',
      name: 'Brand',
      value: none ?? 'None yet',
      absent: true,
    });
  }

  // 2. Create a new brand and place this film in it in two sequential acts.
  rows.push({
    key: 'id:new-brand',
    name: 'New Brand',
    value: '',
    absent: true,
    change: {
      kind: 'text',
      text: '',
      hint: true,
      max: 120,
      label: 'Create',
      run: async (raw, api) => {
        const title = String(raw ?? '').trim();
        if (!title) throw Object.assign(new Error(), { line: 'Type a brand name.' });
        const id = slugOf(title);
        if (!allIds.some((x) => x.identity?.id === id)) {
          await api.act([{ op: 'identity', id, title }]);
        }
        await api.act([{ op: 'place', project: S.project, identity: id }]);
      },
      again,
    },
  });

  if (curId) {
    // 3. Outlet / channel picker
    if (outlets.length) {
      rows.push({
        key: 'id:outlet',
        name: 'Channel',
        value: curOutlet ? `${curOutlet.title} (${curOutlet.platform})` : 'None yet',
        absent: !curOutlet,
        facts: curOutlet?.facts?.length ? curOutlet.facts.slice(0, 4).map((f) => ['Platform fact', f.text]) : [],
        change: {
          kind: 'choice',
          options: outlets.map((o) => ({ v: o.id, label: `${o.title} (${o.platform})`, now: curOutlet?.id === o.id, op: (v) => ({ op: 'place', project: S.project, identity: curId.id, outlet: v }), again })),
          now: curOutlet?.id ?? null,
          op: (v) => ({ op: 'place', project: S.project, identity: curId.id, outlet: v }),
          again,
        },
      });
    } else {
      rows.push({ key: 'id:outlet', name: 'Channel', value: 'None yet', absent: true });
    }

    // 4. Add a new channel and place this film on it
    rows.push({
      key: 'id:new-outlet',
      name: 'New Channel',
      value: '',
      absent: true,
      sentence: 'Type a name and optional platform in brackets, like Harbor YT (youtube).',
      change: {
        kind: 'text',
        text: '',
        hint: true,
        max: 120,
        label: 'Add',
        run: async (raw, api) => {
          const { title, platform, id } = parseOutlet(raw);
          if (!title) throw Object.assign(new Error(), { line: 'Type a channel name.' });
          if (!outlets.some((o) => o.id === id)) {
            await api.act([{ op: 'outlet', id, identity: curId.id, platform, title }]);
          }
          await api.act([{ op: 'place', project: S.project, identity: curId.id, outlet: id }]);
        },
        again,
      },
    });

    // 5. Standing brand arc
    rows.push({
      key: 'id:arc',
      name: 'Brand arc',
      value: curArc ? curArc.destination : 'None yet',
      absent: !curArc,
      valueGives: true,
      change: {
        kind: 'text',
        text: curArc?.destination ?? '',
        max: 400,
        label: 'Save',
        op: (destination) => ({
          op: 'arc',
          identity: curId.id,
          destination,
          words_kind: 'verbatim',
          ...(curArc ? { supersedes: curArc.id } : {}),
        }),
        again,
      },
    });

    // 6. Standing series
    rows.push({
      key: 'id:series',
      name: 'Series',
      value: series.length ? plural(series.length, 'series', 'series') : 'None yet',
      absent: !series.length,
      facts: series.slice(0, 6).map((s) => [s.title, s.about ?? 'Standing']),
    });
    rows.push({
      key: 'id:new-series',
      name: 'New Series',
      value: '',
      absent: true,
      change: {
        kind: 'text',
        text: '',
        hint: true,
        max: 120,
        label: 'Add',
        op: (title) => ({
          op: 'series',
          identity: curId.id,
          title,
          ...(curOutlet ? { outlet: curOutlet.id } : {}),
        }),
        again,
      },
    });

    // 7. Open setups waiting for a payoff across this identity
    rows.push({
      key: 'id:setups',
      name: 'Open Setups',
      value: setups.length ? String(setups.length) : 'None',
      absent: !setups.length,
      facts: setups.slice(0, 6).map((s) => [s.project && s.project !== S.project ? s.project : 'This Film', s.promise]),
    });

    // 8. Lookbook references
    rows.push({
      key: 'id:lookbook',
      name: 'Lookbook',
      value: refs.length ? plural(refs.length, 'reference') : 'None yet',
      absent: !refs.length,
      facts: refs.slice(0, 6).map((r) => [r.level === 'identity' ? 'Brand' : 'This Film', r.reason ?? r.url ?? r.uses ?? '']),
    });
    rows.push({
      key: 'id:new-ref',
      name: 'New lookbook URL',
      value: '',
      absent: true,
      sentence: 'Paste an http or https address, optionally followed by a dash and why it fits.',
      change: {
        kind: 'text',
        text: '',
        hint: true,
        max: 400,
        label: 'Add',
        op: (raw) => {
          const { url, reason } = parseReference(raw);
          return { op: 'reference', level: 'identity', identity: curId.id, url, reason, ai_made: false };
        },
        again,
      },
    });
  }

  return { key: 'identity', title: 'Identity', parts: [{ key: 'identity', rows }] };
}
