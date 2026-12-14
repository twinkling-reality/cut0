// The board page's start: trade the one-time code in the link for the owner's session, keep it in
// memory only (a reload needs a fresh link), then list projects and open decisions. Text from the
// daemon is set with textContent, never parsed as HTML.
const main = document.getElementById('board');
const el = (tag, text) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  return e;
};
const say = (text) => main.replaceChildren(el('p', text));

async function start() {
  const code = new URLSearchParams(location.hash.slice(1)).get('code');
  history.replaceState(null, '', location.pathname);
  if (!code) return say('Open the board with the link cut0 printed when it started. cut0 board-link prints a fresh one.');
  const r = await fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  if (!r.ok) return say('That link was used already. Open the newest one: cut0 board-link prints it.');
  const { session } = await r.json();
  const s = await fetch('/api/board/state', { headers: { 'x-cut0-session': session } });
  if (!s.ok) return say('The board could not be read.');
  const state = await s.json();
  const projects = el('ul');
  for (const p of state.projects) {
    const counts = Object.entries(p.assets).map(([k, v]) => `${v} ${k}`).join(', ') || 'no assets yet';
    projects.append(el('li', `${p.title} (${p.id}): ${counts}`));
  }
  if (!state.projects.length) projects.append(el('li', 'No projects yet.'));
  const queue = el('ul');
  for (const d of state.queue) queue.append(el('li', `${d.title} (${d.lane}, ${d.id})${d.status === 'relayed' ? ': relayed, confirm or correct' : ''}`));
  if (!state.queue.length) queue.append(el('li', 'None.'));
  main.replaceChildren(el('h2', 'Projects'), projects, el('h2', 'Open decisions'), queue);
}
start().catch(() => say('The board could not be opened.'));
