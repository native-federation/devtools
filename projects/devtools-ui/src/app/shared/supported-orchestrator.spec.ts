import type { RuntimeSourceV1 } from 'devtools-bridge';

import { orchestratorBefore, unsupportedOrchestratorVersion } from './supported-orchestrator';

function source(orchestratorVersion: string | null): RuntimeSourceV1 {
  return {
    storage: 'globalThis',
    namespace: '__NATIVE_FEDERATION__',
    orchestratorVersion,
    otherNamespaces: [],
  };
}

describe('unsupportedOrchestratorVersion', () => {
  // No descriptor (orchestrator < 4.7) or a snapshot from an older collector:
  // nothing claims a newer orchestrator, so the panel stays open.
  it('accepts a missing version', () => {
    expect(unsupportedOrchestratorVersion(undefined)).toBeNull();
    expect(unsupportedOrchestratorVersion(null)).toBeNull();
    expect(unsupportedOrchestratorVersion(source(null))).toBeNull();
  });

  it.each(['4.7.0', '4.10.0', '4.11.0-next.2', '3.0.0', 'v4', '4'])('accepts %s', (version) => {
    expect(unsupportedOrchestratorVersion(source(version))).toBeNull();
  });

  // Orchestrator bundles built without build.js report 'dev' (publish-storage-info.ts since
  // v4.7.0); it names no release, so nothing claims a newer orchestrator.
  it('accepts dev', () => {
    expect(unsupportedOrchestratorVersion(source('dev'))).toBeNull();
  });

  // Supported means "up to v4": a newer major, or a token without a readable
  // major, is too new for this devtools.
  it.each(['5.0.0', '5.0.0-next.0', 'v5', '10.1.0', '40.0.0', 'next'])('rejects %s', (version) => {
    expect(unsupportedOrchestratorVersion(source(version))).toBe(version);
  });
});

describe('orchestratorBefore', () => {
  // Without a readable version the panel assumes current; a 4.8 prerelease already has 4.8's rules.
  it.each([
    null,
    undefined,
    'dev',
    'next',
    '4.8.0',
    '4.8.0-next.1',
    '4.8.0-rc.1',
    '4.10.2',
    'v4.9.0',
  ])('%s is not before 4.8.0', (version) => {
    expect(orchestratorBefore(version, '4.8.0')).toBe(false);
  });

  it.each(['4.7.0', '4.7.3', 'v4.7.0', '4.7.0-rc.1'])('%s is before 4.8.0', (version) => {
    expect(orchestratorBefore(version, '4.8.0')).toBe(true);
  });
});
