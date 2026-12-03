/**
 * Hard caps for everything the collector copies out of an inspected page.
 * Ported from the research collector (constants.js) and trimmed to the
 * passive Phase-1 surface: HAR, artifact, recording, and session limits
 * are dropped, and so is the unused override-clamping helper — the
 * defaults are the limits.
 */
export const DEFAULT_LIMITS = Object.freeze({
  maxDepth: 12,
  maxEntries: 16384,
  maxObjectKeys: 4096,
  maxArrayItems: 4096,
  maxStringLength: 4096,
  maxErrorDetailLength: 512,
  maxErrors: 128,
  maxImportMaps: 32,
  maxUrlLength: 4096,
});

export type CollectorLimits = typeof DEFAULT_LIMITS;

/** Version stamp the mapper writes into `SnapshotV1.capture.collectorVersion`. */
export const COLLECTOR_VERSION = 'nf-devtools-collector/11';

// The panel disables itself on exactly this reason (devtools-ui panel-block.ts).
export const NO_ORCHESTRATOR_HOOK_REASON =
  'window.__NF_ORCHESTRATOR__ is not defined (published by orchestrator 4.7+)';

export const SHIM_NOT_READ_WITHOUT_HOOK_REASON =
  'importShim is not read without the __NF_ORCHESTRATOR__ hook';

export const UNREADABLE_ORCHESTRATOR_HOOK_REASON =
  'window.__NF_ORCHESTRATOR__ lists no readable storage entry';
