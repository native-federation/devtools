import { FIXTURES, type SnapshotV1 } from 'devtools-bridge';

import { panelBlock } from './panel-block';

function withRegistry(channel: SnapshotV1['channels']['nativeFederationGlobals']): SnapshotV1 {
  const snapshot: SnapshotV1 = structuredClone(FIXTURES['synthetic-empty-page']);
  snapshot.channels.nativeFederationGlobals = channel;
  return snapshot;
}

describe('panelBlock', () => {
  it('disables the panel when the page publishes no orchestrator hook', () => {
    expect(panelBlock(FIXTURES['synthetic-empty-page'])).toEqual({ kind: 'disabled' });
  });

  // A hook naming an unknown storage type, a failed capture, or an export from an
  // older collector also lacks a runtime source, but did not lack the hook: the
  // views stay and show the channel reason.
  it.each([
    { state: 'not-recognized', reason: "orchestrator reports unknown storage type 'indexedDB'" },
    { state: 'unavailable', reason: 'probe result unavailable' },
  ] as const)('keeps the views for "$reason"', (channel) => {
    expect(panelBlock(withRegistry(channel))).toBeNull();
  });

  it('keeps the views for a hooked v4 orchestrator, also without a version', () => {
    expect(panelBlock(FIXTURES['pool-showcase'])).toBeNull();
    expect(panelBlock(FIXTURES['frankenstein-live'])).toBeNull();
  });

  it('blocks an orchestrator newer than v4', () => {
    const snapshot = structuredClone(FIXTURES['pool-showcase']);
    snapshot.runtimeSource!.orchestratorVersion = '5.1.0';
    expect(panelBlock(snapshot)).toEqual({ kind: 'too-new', version: '5.1.0' });
  });
});
