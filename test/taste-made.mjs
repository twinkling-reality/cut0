// Six made-up rules for a made-up film about a bakery, one for each taste measure, as a lane suggests
// them. The film the taste tests make breaks every one of them but the action's.
export const SAID = 'a made-up note about the bakery film';
export const MADE_RULES = [
  { measure: 'person.run', max: 1, quote: 'After the baker somebody else, every time.' },
  { measure: 'look.posed', window_s: 6, words: ['posed', 'waving at the lens'], quote: 'Nobody waves at the lens while the trumpet plays.' },
  { measure: 'hold.payoff', max: 3.5, payoff_score: 50, quote: 'The dough may rest three and a half seconds, then something has to happen.' },
  { measure: 'action.cut', payoff_margin_s: 1.5, setup_margin_s: 0.5, min_score: 70, quote: 'Show the tray going in and the tray coming out.' },
  { measure: 'scenery.reveal', max: 2, quote: 'The empty shop twice at most, then customers.' },
  { measure: 'person.introduced', min_shots: 5, quote: 'The whole morning shift is seen.' },
].map((p) => ({ ...p, said: SAID }));

// Record them through the store, as a lane's propose would. Returns { ids, refused }.
export function suggestMade(store, project, lane) {
  const env = { actor: lane, type: 'agent', tool: 'taste-made', version: '1' };
  const ids = [];
  const refused = [];
  for (const p of MADE_RULES) {
    try { ids.push(store.addLevel(env, 'check_proposal', { ...p, project }).id); } catch (e) { refused.push({ measure: p.measure, problems: e.problems ?? [{ fix: e.message }] }); }
  }
  return { ids, refused };
}
