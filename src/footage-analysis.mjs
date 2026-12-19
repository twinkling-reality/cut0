// Thin barrel preserving all public exports of src/footage-analysis.mjs across modular submodules:
//   - src/footage/common.mjs (shared constants, span math, reader gates, run metadata index)
//   - src/footage/derived-vision.mjs (vision labels, camera motion, quality, shot changes, framing, VLM facts)
//   - src/footage/derived-audio.mjs (motion YDIF, loudness, speech/silence, sound events, audio-sync DSP)
//   - src/footage/profile-cache.mjs (incremental per-asset clip profile cache)
//   - src/footage/filters.mjs (analyzer inventory/run diff and query parser/filter helpers)
//   - src/footage/query.mjs (compound multi-layer footage search and board views)
export {
  DERIVED_ANALYZER_VERSION,
  loadRunsIndex,
  analyzerMetaOfRun,
} from './footage/common.mjs';

export {
  deriveVisionLabelFacts,
  deriveCameraMotionFacts,
  deriveVisualQualityFacts,
  deriveShotChangeFacts,
  deriveShotFramingFacts,
  deriveVlmShotFacts,
} from './footage/derived-vision.mjs';

export {
  deriveMotionFacts,
  deriveLoudnessFacts,
  deriveSpeechSilenceFacts,
  deriveSoundEventFacts,
  AUDIO_SYNC_ANALYZER,
  buildAudioEnvelope,
  correlateAudioEnvelopes,
} from './footage/derived-audio.mjs';

export {
  profileCacheStats,
  projectClipProfiles,
} from './footage/profile-cache.mjs';

export {
  detectTakeGroups,
  measureConceptLinks,
} from './footage/multicam-sync.mjs';

export {
  parseAnalyzersQuery,
  analyzersOfProject,
  parseFootageQuery,
} from './footage/filters.mjs';

export {
  footageLooked,
  queryFootage,
  queryFootageAsync,
  createFootageViews,
} from './footage/query.mjs';
