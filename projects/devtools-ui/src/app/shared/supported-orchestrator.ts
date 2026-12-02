import type { RuntimeSourceV1 } from 'devtools-bridge';

export const SUPPORTED_ORCHESTRATOR_MAJOR = 4;

// Returns the version when the panel can't read this orchestrator's registry. No version
// (no descriptor: orchestrator < 4.7, or an older snapshot) counts as supported.
export function unsupportedOrchestratorVersion(
  source: RuntimeSourceV1 | null | undefined,
): string | null {
  const version = source?.orchestratorVersion ?? null;
  if (version === null) return null;
  const major = /^v?(\d+)(?:[.+-]|$)/.exec(version)?.[1];
  return major !== undefined && Number(major) <= SUPPORTED_ORCHESTRATOR_MAJOR ? null : version;
}
