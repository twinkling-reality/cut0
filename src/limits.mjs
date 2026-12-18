// The limits an agent meets when it proposes, stated once. The server checks these and the
// door's tool schemas are built from the same numbers, so a client that honours the schema never
// stops short of what the server takes. docs/reference/limits.md states them; read("cut0://limits")
// returns them.
import { MOST_EDITS, MOST_RANGES } from './fcp/export.mjs';

// One list of media in a proposal: a version's ranges (branches[].ranges) or a decision option's
// media (decisions[].options[].media). Overlapping ranges in one clip are allowed.
export const MOST_MEDIA_ITEMS = 2000;

export function limitsRead() {
  return {
    uri: 'cut0://limits',
    propose: {
      branch_ranges: MOST_MEDIA_ITEMS,
      option_media: MOST_MEDIA_ITEMS,
      overlapping_ranges_in_one_clip: 'allowed',
    },
    export_fcpxml: { ranges: MOST_RANGES, edits_over_a_base: MOST_EDITS },
    line: `A version carries at most ${MOST_MEDIA_ITEMS} ranges and a decision option at most ${MOST_MEDIA_ITEMS} media; ranges may overlap in one clip. One export carries at most ${MOST_RANGES} ranges, or ${MOST_EDITS} edits over a base.`,
  };
}
