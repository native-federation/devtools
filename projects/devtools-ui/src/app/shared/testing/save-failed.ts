import { FIXTURES, type SnapshotV1 } from 'devtools-bridge';

export const SAVE_FAILED_NOTE =
  'the orchestrator could not save to localStorage; the panel shows only what was saved';

// Orchestrator 4.9+ stores a null cache-state after a failed write. `partial` is shaped like lab
// capture s38a (localStorage full): only `remotes` was saved, the channel is still available.
// Without it the whole registry was saved before the failure (x-save-failed).
export function saveFailedSnapshot(options: { partial: boolean }): SnapshotV1 {
  const snapshot = structuredClone(FIXTURES['frankenstein-live']) as SnapshotV1;
  snapshot.runtimeSource = { ...snapshot.runtimeSource!, storage: 'localStorage' };
  const runtime = snapshot.runtime!;
  runtime.cacheState = null;
  if (options.partial) {
    runtime.sharedExternals = {};
    runtime.scopedExternals = {};
    runtime.sharedChunks = {};
  }
  return snapshot;
}
