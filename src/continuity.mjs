// Thin barrel preserving all public exports of src/continuity.mjs across modular checkers:
//   - src/continuity/context.mjs (constants, observation helpers, range formatting)
//   - src/continuity/duplicates.mjs (duplicate footage, adjacent same-moment, placeholders in done)
//   - src/continuity/transitions.mjs (flash frames, gaps, camera clashes, mid-word cuts, payoffs, faces)
//   - src/continuity/loudness.mjs (loudness jumps, unducked music, join level jumps)
//   - src/continuity/beat-sync.mjs (beat alignment, weak drop picks, song fades, mid-phrase cuts, song joins)
//   - src/continuity/plain-findings.mjs (continuityOf orchestrator, whole-film pinning, plain findings, routes)
export {
  DEFAULT_LOUDNESS_LU,
  checkLoudnessThreshold,
} from './continuity/context.mjs';

export {
  continuityOf,
  continuitySummary,
  checkRowsSteps,
  createStoryChecks,
  versionChecksFor,
  createContinuity,
} from './continuity/plain-findings.mjs';
