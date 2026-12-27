// Read-only Markdown view builders extracted from src/door-graph.mjs (brief, bible, precedents, decisions, glossary).
import { FILM } from '../scenes.mjs';

export function createMarkdownViews({
  store,
  guard,
  brief,
  precedentsOf,
  decisionView,
  conceptView,
  bibleOf,
  notShared,
  headOf,
  HEAD,
  mdPrecedent,
  one,
  short,
}) {
  const verdictLine = (v) => (!v ? '' : v.withheld ? '. The owner gave a verdict, withheld here'
    : `. Owner: ${[v.turned_down ? `turned down (${v.status})` : v.status, v.text ? `"${one(short(v.text, 300))}"` : null, v.changed_since?.line].filter(Boolean).join(', ')}`);

  return {
    brief(project) {
      const b = guard(brief({ project }));
      return [
        `# ${one(b.project.title)}`, '', ...headOf(b.not_shared), '', '## Standing precedents', '',
        ...(b.standing.length ? b.standing.map((p) => `- **${p.id}** ${one(p.line)}`) : ['None yet.']), ...(b.standing_left_out ? ['', one(b.standing_left_out.line)] : []), '',
        ...(b.kept_shots.length || b.locked_parts.length || b.not_to_touch ? ['## Kept by the owner', '', ...[...b.not_to_touch ?? [], ...b.locked_parts, ...b.kept_shots].map((x) => `- **${x.id}** ${one(x.line)}`), ''] : []),
        ...(b.open_asks.length ? ['## The owner asks', '', ...b.open_asks.map((x) => `- **${x.id}** ${one(x.line)}`), ''] : []),
        '## Open decisions', '',
        ...(b.open_decisions.length ? b.open_decisions.map((d) => `- **${d.id}** ${one(d.question)} (${d.options.map((o) => `${o.id}: ${one(o.label)}${o.recommended === true ? ', recommended' : ''}`).join('; ')})`) : ['None.']), '',
        '## Scenes', '',
        ...(b.scenes.length ? b.scenes.map((x) => `- ${one(x.name)} (\`${x.id}\`, \`${x.key}\`)`) : ['None named yet.']), '',
        '## Versions', '',
        ...(b.branches.length ? b.branches.map((x) => `- **${x.id}** ${one(x.label)}, ${x.scene}, ${x.duration_s === null || x.duration_s === undefined ? 'unbuilt' : `${x.duration_s} s`}${x.parent ? `, from ${x.parent}` : ''}${verdictLine(x.verdict)}`) : ['None yet.']), '',
        '## Where this work sits', '', one(b.levels.line), '',
        ...(b.levels.arcs.length ? b.levels.arcs.map((x) => `- Arc **${x.id}** (identity): "${one(x.destination)}"`) : []),
        ...b.levels.checks.filter((x) => !x.overridden_here).map((x) => `- Rule **${x.id}** (${x.level}), measured: ${one(x.text ?? x.says)}`),
        ...b.levels.open_setups.map((x) => `- Open setup **${x.id}** (work ${x.project}): ${one(x.promise)}`),
        ...b.levels.conflicts.map((x) => `- Conflict: ${one(x.line)}`),
        ...b.levels.overrides.map((x) => `- Override **${x.id}** sets aside ${x.rule} here${x.reason ? `: "${one(x.reason)}"` : '. Why is withheld here'}`), '',
        '## Continuity', '',
        `Duplicate footage: ${b.continuity.duplicate_footage}, flash frames: ${b.continuity.flash_frames}, gaps: ${b.continuity.gaps}, loudness jumps: ${b.continuity.loudness_jumps}. `
          + (b.continuity.beat_sync.available
            ? `Beat sync: ${b.continuity.beat_sync.aligned}/${b.continuity.beat_sync.total} cuts aligned${b.continuity.beat_sync.share !== null ? ` (${Math.round(b.continuity.beat_sync.share * 100)}%)` : ''}, ${b.continuity.beat_sync.off_beat} off-beat.`
            : 'Beat sync: unavailable.'), '',
      ].join('\n');
    },
    // The identity's bible: everything recorded at its level, read only.
    bible(project) {
      const at = store.placementOf(project);
      return at ? bibleOf(at.identity) : ['# Bible', '', HEAD, '', `Work ${project} is in no identity yet.`, ''].join('\n');
    },
    precedents(project) {
      const v = guard(precedentsOf(project));
      const byScene = new Map();
      for (const p of v.precedents) {
        const k = p.scene ?? FILM;
        if (!byScene.has(k)) byScene.set(k, []);
        byScene.get(k).push(p);
      }
      const out = [`# Precedents: ${project}`, '', ...headOf(notShared(['records'], project)), '', 'Each line keeps the owner\'s scope: one item, a kind of item, or a standing rule. Superseded and reversed ones come after what replaced them.', ''];
      for (const [k, list] of byScene) out.push(`## ${k}`, '', ...list.map(mdPrecedent), '');
      if (!v.precedents.length) out.push('None yet.', '');
      return out.join('\n');
    },
    decisions(project) {
      const list = guard(store.listDecisions({ project }).map(decisionView).filter(Boolean));
      const out = [`# Decisions: ${project}`, '', ...headOf(notShared(['records'], project)), ''];
      for (const d of list) {
        out.push(`## ${d.id}: ${one(d.question)}`, '', `Status: ${d.status}${d.scene ? `. Scene: ${d.scene}` : ''}${d.topics?.length ? `. Topics: ${d.topics.join(', ')}` : ''}.`, '');
        for (const o of d.options) out.push(`- ${o.id}: ${one(o.label)}${o.recommended === true ? ' (recommended)' : ''}`);
        if (d.context) out.push('', one(d.context));
        out.push('');
      }
      if (!list.length) out.push('None yet.', '');
      return out.join('\n');
    },
    glossary() {
      const list = guard(store.listConcepts().map(conceptView));
      const out = ['# Glossary', '', HEAD, ''];
      for (const c of list) {
        out.push(`## ${one(c.prefLabel)}`, '');
        if (c.altLabel?.length) out.push(`Also: ${c.altLabel.map(one).join(', ')}.`, '');
        out.push(one(c.definition), '');
        if (c.scopeNote) out.push(one(c.scopeNote), '');
        for (const a of c.app_steps ?? []) {
          out.push(`${a.app}${a.version ? ` ${a.version}` : ''}:`, '', ...a.steps.map((s, i) => `${i + 1}. ${one(s)}`), '');
        }
        if (c.broader?.length || c.related?.length) out.push(`See: ${[...(c.broader ?? []), ...(c.related ?? [])].join(', ')}.`, '');
        if (c.sources?.length) out.push(`Sources: ${c.sources.join(' ')}`, '');
      }
      return out.join('\n');
    },
  };
}
