import type { RuntimeSourceV1 } from 'devtools-bridge';
import lt from 'semver/functions/lt';
import valid from 'semver/functions/valid';

export const SUPPORTED_ORCHESTRATOR_MAJOR = 4;

// Returns the version when the panel can't read this orchestrator's registry. A descriptor
// entry without a version counts as supported, and so does 'dev': the orchestrator reports it
// when its bundle was built without build.js, so it names no release.
export function unsupportedOrchestratorVersion(
  source: RuntimeSourceV1 | null | undefined,
): string | null {
  const version = source?.orchestratorVersion ?? null;
  if (version === null || version === 'dev') return null;
  const major = /^v?(\d+)(?:[.+-]|$)/.exec(version)?.[1];
  return major !== undefined && Number(major) <= SUPPORTED_ORCHESTRATOR_MAJOR ? null : version;
}

// A missing or unparseable version ('dev') counts as current; a prerelease of `release` does not
// count as before it.
export function orchestratorBefore(reported: string | null | undefined, release: string): boolean {
  const version = valid(reported ?? null);
  return version !== null && lt(version, `${release}-0`);
}
