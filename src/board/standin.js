//
let table;
export async function standInTable() {
  if (table !== undefined) return table;
  try {
    const r = await fetch('standin.json', { cache: 'no-store' });
    table = r.ok ? await r.json() : null;
  } catch { table = null; }
  return table;
}

export function standIn(read, t = table) {
  if (!t || !read?.film) return read;
  const copy = structuredClone(read);
  const byName = new Map();
  const walk = (n) => { if (n.name) byName.set(n.name, n); (n.children ?? []).forEach(walk); };
  walk(copy.film);
  for (const [name, part] of Object.entries(t.parts ?? {})) {
    const n = name === '(film)' ? copy.film : byName.get(name);
    if (!n) continue;
    n.choices = n.choices ?? [];
    if (part.versions?.length && !n.choices.some((c) => c.kind === 'versions' || String(c.id).startsWith('versions:'))) {
      const options = part.versions.map((v, i) => ({
        id: `standin:${n.id}:${i}`, label: v.label, line: v.line ?? null, by: { lane: 'standin', role: 'edit', name: 'Editor', mark: { shape: 3, colour: 2 } },
        branch: `standin:${n.id}:${i}`, parent: i ? `standin:${n.id}:${i - 1}` : null, duration_s: v.duration_s ?? null, steps: [],
        status: v.current ? 'picked' : 'open', direction: v.direction ?? null, current: v.current === true, standin: true,
        state: v.state ?? null, built_s: v.built_s ?? null, row: v.row ?? null, held: v.held ?? null,
        preview: null,
      }));
      n.choices.push({ id: `versions:${n.id}`, kind: 'versions', status: 'open', options, standin: true });
    }
    for (const [i, line] of (part.waits ?? []).entries()) n.choices.push({ id: `standin-wait:${n.id}:${i}`, kind: 'decision', status: 'open', question: line, options: [], standin: true });
  }
  if (t.route && !copy.route) copy.route = { ...t.route, stops: (t.route.stops ?? []).map((s) => ({ ...s, to: byName.get(s.to)?.id ?? null })) };
  return copy;
}
