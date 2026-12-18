// Thin barrel preserving all public exports of src/graph.mjs across modular submodules:
//   - src/graph/schema.mjs (constants, triggers, views, validation helpers, glossary loader)
//   - src/graph/apply.mjs (deterministic event replay into SQLite views)
//   - src/graph/precedents.mjs (decisions, precedents, FTS search, standing resolution)
//   - src/graph/branches.mjs (scene version branches, version_states, version_hold)
//   - src/graph/records.mjs (concepts, links, steps, actions, guides, practice, reveals, graphStore)
export {
  GRAPH_KINDS,
  PRECEDENT_KINDS,
  RULING_STATUS,
  HELD,
  PRIVATE,
  MAX_COMPARED,
  REACH,
  PRECEDENT_STATUS,
  WORDS_KINDS,
  LINK_RELATIONS,
  PRACTICE_STATES,
  FADES,
  GRAPH_TRIGGERS,
  GRAPH_VIEWS,
  GRAPH_TABLES,
  terms,
  conceptsFromGlossary,
} from './graph/schema.mjs';

export { applyGraph } from './graph/apply.mjs';
export { graphStore } from './graph/records.mjs';
