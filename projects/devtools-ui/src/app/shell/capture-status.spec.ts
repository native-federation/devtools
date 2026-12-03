import {
  NO_ORCHESTRATOR_HOOK_REASON,
  ChannelsV1,
  FIXTURES,
  FixtureId,
  RuntimeSourceV1,
  SnapshotGenerationV1,
  SnapshotV1,
} from 'devtools-bridge';

import { deriveFederation } from '../shared/store/derivations';
import { EffectiveMap, MapMode } from '../shared/store/federation-model';
import { ingestSnapshot } from '../shared/store/ingest';
import { CaptureStatusSource, buildCaptureStatus } from './capture-status';

/** Captured source built through the real ingest → derive chain. */
function capturedSource(fixtureId: FixtureId): CaptureStatusSource {
  const model = ingestSnapshot(FIXTURES[fixtureId]);
  return {
    status: 'captured',
    channels: model.channels,
    mapMode: model.mapMode,
    effectiveMap: model.effectiveMap,
    generation: deriveFederation(model).generationBadge.generation,
    runtimeSource: model.provenance.runtimeSource,
    coverage: model.coverage,
  };
}

const AVAILABLE = { state: 'available' } as const;
const HEALTHY_CHANNELS: ChannelsV1 = {
  nativeFederationGlobals: AVAILABLE,
  domImportMaps: AVAILABLE,
  importShim: AVAILABLE,
};
const NON_EMPTY_MAP: EffectiveMap = {
  imports: { app: 'https://seeded.example/app.js' },
  scopes: {},
  integrity: {},
};
const EMPTY_MAP: EffectiveMap = { imports: {}, scopes: {}, integrity: {} };

const INFERRED_TOOLTIP =
  'Orchestrator generation inferred from the registry format (snapshot provenance)';
const REPORTED_TOOLTIP = 'Orchestrator version reported by the runtime (snapshot provenance)';
const INFERRED_V45 = { label: 'v4.5', tooltip: INFERRED_TOOLTIP };

const DESCRIPTOR_SOURCE: RuntimeSourceV1 = {
  storage: 'globalThis',
  namespace: '__NATIVE_FEDERATION__',
  orchestratorVersion: '4.7.0',
  otherNamespaces: [],
};

/** SEEDED captured source; overrides on top of a healthy shim-mode page. */
function seeded(
  overrides: Partial<{
    channels: ChannelsV1;
    mapMode: MapMode;
    effectiveMap: EffectiveMap;
    generation: SnapshotGenerationV1;
    runtimeSource: RuntimeSourceV1;
  }>,
): CaptureStatusSource {
  return {
    status: 'captured',
    channels: HEALTHY_CHANNELS,
    mapMode: 'shim',
    effectiveMap: NON_EMPTY_MAP,
    generation: 'v4.5',
    ...overrides,
  };
}

describe('buildCaptureStatus', () => {
  // T8-AC-03: healthy native mode — native tags parsed, shim map empty —
  // renders the Import Map channel quietly: no partial, no warning.
  it('keeps the whole strip quiet for the healthy native fixture', () => {
    const vm = buildCaptureStatus(capturedSource('dynamic-init-native'));
    expect(vm).toEqual({ noFederation: null, entries: [], generation: INFERRED_V45, source: null });
  });

  // Coverage: a readable registry that still lost data marks the runtime tabs partial.
  it('marks Packages and Remotes partial when the capture is incomplete', () => {
    const source = capturedSource('dynamic-init-native');
    if (source.status !== 'captured') throw new Error('expected a captured source');
    const vm = buildCaptureStatus({
      ...source,
      coverage: {
        ...source.coverage!,
        byRemote: new Map(
          [...source.coverage!.byRemote.keys()].map((name) => [name, 'incomplete']),
        ),
        incompleteScopes: ['ng21'],
        unlistedRemotes: 3,
      },
    });

    const tooltip = vm?.entries.find((entry) => entry.tab === 'Remotes')?.indicator;
    expect(vm?.entries.map((entry) => entry.tab)).toEqual(['Packages', 'Remotes', 'Diagnostics']);
    expect(tooltip).toEqual({
      kind: 'partial',
      tooltip: `capture incomplete: ${source.coverage!.remoteNames.length} remotes incomplete; share scopes incomplete: ng21; 3 remote keys could not be listed`,
    });
  });

  // Orchestrator 4.9+ stores a null cache-state after a failed write (guardWrites); writes after it
  // are not saved. In localStorage the null may come from another tab, so the note claims neither
  // a capture loss nor that this page runs from memory; only the coverage part is "incomplete".
  it('marks Packages and Remotes partial when the orchestrator could not save', () => {
    const snapshot = structuredClone(FIXTURES['synthetic-local-storage']) as SnapshotV1;
    snapshot.runtime!.cacheState = null;
    snapshot.runtime!.coverage = { remotes: { partial: ['mfe1'] } };
    const model = ingestSnapshot(snapshot);
    const vm = buildCaptureStatus({
      status: 'captured',
      channels: model.channels,
      mapMode: model.mapMode,
      effectiveMap: model.effectiveMap,
      generation: deriveFederation(model).generationBadge.generation,
      runtimeSource: model.provenance.runtimeSource,
      coverage: model.coverage,
      saveFailed: model.provenance.saveFailed,
    });

    expect(vm?.entries.find((entry) => entry.tab === 'Packages')?.indicator).toEqual({
      kind: 'partial',
      tooltip:
        'the orchestrator could not save to localStorage; the panel shows only what was saved; capture incomplete: 1 remote incomplete',
    });
  });

  // Older snapshots carry no coverage: the strip claims nothing about it.
  it('stays quiet when coverage is unknown', () => {
    const source = capturedSource('dynamic-init-native');
    if (source.status !== 'captured') throw new Error('expected a captured source');
    const vm = buildCaptureStatus({ ...source, coverage: { ...source.coverage!, known: false } });

    expect(vm?.entries).toEqual([]);
  });

  it('keeps the whole strip quiet for the healthy shim fixture', () => {
    const vm = buildCaptureStatus(capturedSource('dynamic-init-shim'));
    expect(vm).toEqual({ noFederation: null, entries: [], generation: INFERRED_V45, source: null });
  });

  // T8-AC-04 (SEEDED): shim tags present but the shim yielded nothing —
  // the loader that should execute the tags is unreadable.
  it('renders shim-mode partial with the verbatim reason when the shim is unavailable', () => {
    const vm = buildCaptureStatus(
      seeded({
        channels: {
          ...HEALTHY_CHANNELS,
          importShim: { state: 'unavailable', reason: 'window.importShim is not present' },
        },
      }),
    );
    expect(vm?.entries).toEqual([
      {
        tab: 'Import Map',
        indicator: { kind: 'partial', tooltip: 'window.importShim is not present' },
      },
      {
        tab: 'Diagnostics',
        indicator: {
          kind: 'partial',
          tooltip: 'import-map layer: window.importShim is not present',
        },
      },
    ]);
  });

  // T8-AC-04 (SEEDED): tags that merge to an empty map declare no
  // resolvable setup — ground truth beats channel availability.
  it('renders shim-mode partial when the tags merge to an empty map', () => {
    const vm = buildCaptureStatus(seeded({ effectiveMap: EMPTY_MAP }));
    expect(vm?.entries[0]).toEqual({
      tab: 'Import Map',
      indicator: {
        kind: 'partial',
        tooltip: 'import-map tags present but they merge to an empty map',
      },
    });
  });

  // SEEDED (documented deviation): the empty-merge rule applies in native
  // mode too — "tags parsed" alone no longer renders quietly.
  it('renders native-mode partial when the tags merge to an empty map', () => {
    const vm = buildCaptureStatus(seeded({ mapMode: 'native', effectiveMap: EMPTY_MAP }));
    expect(vm?.entries[0]?.tab).toBe('Import Map');
    expect(vm?.entries[0]?.indicator.kind).toBe('partial');
  });

  // T8-AC-04: no tags of either type → muted off dot.
  it('renders the muted off state when no tags of either type were observed', () => {
    const vm = buildCaptureStatus(seeded({ mapMode: 'none', effectiveMap: EMPTY_MAP }));
    expect(vm?.entries[0]).toEqual({
      tab: 'Import Map',
      indicator: { kind: 'off', tooltip: 'no import-map script tags observed' },
    });
  });

  // T8-AC-05: a not-recognized channel renders in warning tone with the
  // reason verbatim; the warning propagates into Diagnostics.
  it('renders not-recognized globals as warnings with the verbatim reason', () => {
    const vm = buildCaptureStatus(capturedSource('synthetic-not-recognized'));
    const reason =
      'the orchestrator holds no remotes or externals yet: initFederation is still running, failed, or had nothing to register';
    expect(vm?.entries).toEqual([
      { tab: 'Packages', indicator: { kind: 'warning', tooltip: reason } },
      { tab: 'Remotes', indicator: { kind: 'warning', tooltip: reason } },
      {
        tab: 'Diagnostics',
        indicator: { kind: 'warning', tooltip: `runtime layer: ${reason}` },
      },
    ]);
  });

  // T8-AC-06: while capturing and on capture error, no channel state is
  // claimed at all.
  it('claims nothing while capturing and on error', () => {
    expect(buildCaptureStatus({ status: 'capturing' })).toBeNull();
    expect(buildCaptureStatus({ status: 'error' })).toBeNull();
  });

  // T8-AC-07: identical nativeFederationGlobals state, differing only in
  // import-map evidence — the strips must be distinguishable.
  it('distinguishes missing-channel from empty-page', () => {
    const missingChannel = buildCaptureStatus(capturedSource('synthetic-missing-channel'));
    const emptyPage = buildCaptureStatus(capturedSource('synthetic-empty-page'));
    const globalsOff = {
      kind: 'off',
      tooltip: 'window.__NATIVE_FEDERATION__ is not defined',
    };

    // Native tags with content: Import Map quiet, Diagnostics partial
    // (runtime layer missing).
    expect(missingChannel?.entries).toEqual([
      { tab: 'Packages', indicator: globalsOff },
      { tab: 'Remotes', indicator: globalsOff },
      {
        tab: 'Diagnostics',
        indicator: {
          kind: 'partial',
          tooltip: 'runtime layer: window.__NATIVE_FEDERATION__ is not defined',
        },
      },
    ]);

    // No import-map evidence either: all tabs would be off — the strip
    // collapses to the single no-federation summary (channel reasons
    // joined verbatim in the tooltip).
    expect(emptyPage).toEqual({
      noFederation: {
        tooltip: `${NO_ORCHESTRATOR_HOOK_REASON}; no import-map script tags observed`,
      },
      entries: [],
      generation: null,
      source: null,
    });

    expect(missingChannel?.noFederation).toBeNull();
    expect(missingChannel).not.toEqual(emptyPage);
  });

  // T8-AC-08: the generation badge is provenance surfaced by the shell —
  // v4 live, v4.5 lab, and 'unknown' suppresses the badge.
  it('passes the generation badge through and suppresses unknown', () => {
    expect(buildCaptureStatus(capturedSource('frankenstein-live'))?.generation).toEqual({
      label: 'v4',
      tooltip: INFERRED_TOOLTIP,
    });
    expect(buildCaptureStatus(capturedSource('clean-skip'))?.generation).toEqual(INFERRED_V45);
    expect(buildCaptureStatus(capturedSource('synthetic-empty-page'))?.generation).toBeNull();
  });

  // The registry-format generation is the pre-4.7 inference; a version the
  // runtime reports in its storage descriptor replaces it on the badge.
  it('prefers the reported orchestrator version over the inferred generation', () => {
    expect(buildCaptureStatus(seeded({ runtimeSource: DESCRIPTOR_SOURCE }))?.generation).toEqual({
      label: '4.7.0',
      tooltip: REPORTED_TOOLTIP,
    });
    // Reported version without any participant: the badge no longer stays hidden.
    expect(buildCaptureStatus(capturedSource('synthetic-local-storage'))?.generation).toEqual({
      label: '4.7.0',
      tooltip: REPORTED_TOOLTIP,
    });
  });

  it('keeps a mixed registry format visible in the tooltip when the version wins', () => {
    const vm = buildCaptureStatus(
      seeded({ generation: 'mixed', runtimeSource: DESCRIPTOR_SOURCE }),
    );
    expect(vm?.generation).toEqual({
      label: '4.7.0',
      tooltip: `${REPORTED_TOOLTIP}; registry format is mixed across participants`,
    });
  });

  // Storage discovery: the default global renders quietly; any other
  // source is named.
  it('names a descriptor-discovered web storage and the uncaptured namespaces', () => {
    expect(buildCaptureStatus(capturedSource('synthetic-local-storage'))?.source).toEqual({
      label: 'localStorage',
      tooltip:
        'Runtime state read from localStorage (__NATIVE_FEDERATION__.*); ' +
        'other namespaces on this page, not captured: __ADMIN_NF__',
    });
  });

  it('names a custom globalThis namespace', () => {
    expect(buildCaptureStatus(capturedSource('synthetic-custom-namespace'))?.source).toEqual({
      label: '__MY_NF__',
      tooltip: 'Runtime state read from window.__MY_NF__',
    });
  });

  it('warns on custom storage adapters instead of a quiet n/a', () => {
    const vm = buildCaptureStatus(capturedSource('synthetic-custom-storage'));
    const reason = "custom storage adapters are not supported (namespace '__NATIVE_FEDERATION__')";
    expect(vm?.noFederation).toBeNull();
    expect(vm?.source).toBeNull();
    expect(vm?.entries).toContainEqual({
      tab: 'Packages',
      indicator: { kind: 'warning', tooltip: reason },
    });
  });
});
