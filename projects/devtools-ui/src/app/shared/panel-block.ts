import { NO_ORCHESTRATOR_HOOK_REASON, type SnapshotV1 } from 'devtools-bridge';

import { unsupportedOrchestratorVersion } from './supported-orchestrator';

export type PanelBlock =
  | { kind: 'disabled' }
  | { kind: 'too-new'; version: string }
  | { kind: 'uninterpretable'; message: string };

// The registry is read only through the orchestrator's __NF_ORCHESTRATOR__ hook (4.7+).
// Other unreadable registries keep the views, which show the channel reason.
export function panelBlock(snapshot: SnapshotV1): PanelBlock | null {
  const channel = snapshot.channels.nativeFederationGlobals;
  if (channel.state === 'unavailable' && channel.reason === NO_ORCHESTRATOR_HOOK_REASON) {
    return { kind: 'disabled' };
  }
  const version = unsupportedOrchestratorVersion(snapshot.runtimeSource);
  return version === null ? null : { kind: 'too-new', version };
}
