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

// Orchestrator 4.8 serves each strict tag from one build (`strictTagScopes`); 4.7 maps every record on
// its own. A missing or unreadable version ('dev') counts as current.
export function servesStrictTags(source: RuntimeSourceV1 | null | undefined): boolean {
  const version = valid(source?.orchestratorVersion ?? null);
  return version === null || !lt(version, '4.8.0-0');
}
