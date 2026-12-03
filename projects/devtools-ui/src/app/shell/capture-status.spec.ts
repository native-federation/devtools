import {
  NO_ORCHESTRATOR_HOOK_REASON,
  ChannelsV1,
  FIXTURES,
  FixtureId,
  RuntimeSourceV1,
  SnapshotGenerationV1,
  SnapshotV1,
} from 'devtools-bridge';

import { EffectiveMap, MapMode } from '../shared/store/federation-model';
import { ingestSnapshot } from '../shared/store/ingest';
import { unknownActionNote, unreadFieldsNote } from '../shared/view-conventions';
import { CaptureStatusSource, buildCaptureStatus } from './capture-status';

/** Captured source built through the real ingest. */
function capturedSource(fixtureId: FixtureId): CaptureStatusSource {
  const model = ingestSnapshot(FIXTURES[fixtureId]);
  return {
    status: 'captured',
    channels: model.channels,
    mapMode: model.mapMode,
    effectiveMap: model.effectiveMap,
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

const REPORTED_TOOLTIP = 'Orchestrator version reported by the runtime (snapshot provenance)';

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
    runtimeSource: RuntimeSourceV1;
    generation: SnapshotGenerationV1;
  }>,
): CaptureStatusSource {
  return {
    status: 'captured',
    channels: HEALTHY_CHANNELS,
    mapMode: 'shim',
    effectiveMap: NON_EMPTY_MAP,
    ...overrides,
  };
}

describe('buildCaptureStatus', () => {
  // T8-AC-03: healthy native mode — native tags parsed, shim map empty —
  // renders the Import Map channel quietly: no partial, no warning.
  it('keeps the whole strip quiet for the healthy native fixture', () => {
    const vm = buildCaptureStatus(capturedSource('dynamic-init-native'));
    expect(vm).toEqual({ entries: [], version: null, source: null });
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
        unlistedScopes: 1,
        unlistedRemotes: 3,
      },
    });

    const tooltip = vm?.entries.find((entry) => entry.tab === 'Remotes')?.indicator;
    expect(vm?.entries.map((entry) => entry.tab)).toEqual(['Packages', 'Remotes']);
    expect(tooltip).toEqual({
      kind: 'partial',
      tooltip: `capture incomplete: ${source.coverage!.remoteNames.length} remotes incomplete; share scopes incomplete: ng21; 1 share scope key could not be listed; 3 remote keys could not be listed`,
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

  // A newer orchestrator may store an action the derivation rules do not cover; the raw value is
  // kept, so the strip names it verbatim.
  describe('unknown registry actions', () => {
    // frankenstein-live with the first version records' actions replaced in order.
    function withActions(actions: string[]): SnapshotV1 {
      const snapshot = structuredClone(FIXTURES['frankenstein-live']) as SnapshotV1;
      const versions = Object.values(snapshot.runtime!.sharedExternals).flatMap((scope) =>
        Object.values(scope).flatMap((external) => external.versions),
      );
      actions.forEach((action, index) => (versions[index].action = action));
      return snapshot;
    }

    function packagesIndicatorOf(snapshot: SnapshotV1) {
      const model = ingestSnapshot(snapshot);
      return buildCaptureStatus({
        status: 'captured',
        channels: model.channels,
        mapMode: model.mapMode,
        effectiveMap: model.effectiveMap,
        runtimeSource: model.provenance.runtimeSource,
        coverage: model.coverage,
        unknownActionNote: unknownActionNote(model),
      })?.entries.find((entry) => entry.tab === 'Packages')?.indicator;
    }

    it('names an unknown action on Packages and Remotes', () => {
      expect(packagesIndicatorOf(withActions(['merge']))).toEqual({
        kind: 'partial',
        tooltip: '1 registry record has an action this panel does not know: "merge"',
      });
    });

    it('counts records and names at most three distinct actions', () => {
      expect(
        packagesIndicatorOf(withActions(['merge', 'merge', 'future-action', 'x', 'y', 'z'])),
      ).toEqual({
        kind: 'partial',
        tooltip:
          '6 registry records have actions this panel does not know: "merge", "future-action", "x" and 2 more',
      });
    });

    it('cuts a long action to 40 characters', () => {
      expect(packagesIndicatorOf(withActions(['a'.repeat(50)]))?.tooltip).toBe(
        `1 registry record has an action this panel does not know: "${'a'.repeat(40)}…"`,
      );
    });

    it('escapes a quote inside an action', () => {
      expect(packagesIndicatorOf(withActions(['say "hi"']))?.tooltip).toBe(
        '1 registry record has an action this panel does not know: "say \\"hi\\""',
      );
    });

    it('stays quiet when every action is known', () => {
      expect(unknownActionNote(ingestSnapshot(withActions(['share', 'skip', 'scope'])))).toBeNull();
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
    expect(vm).toEqual({ entries: [], version: null, source: null });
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
  // reason verbatim.
  it('renders not-recognized globals as warnings with the verbatim reason', () => {
    const vm = buildCaptureStatus(capturedSource('synthetic-not-recognized'));
    const reason =
      'the orchestrator holds no remotes or externals yet: initFederation is still running, failed, or had nothing to register';
    expect(vm?.entries).toEqual([
      { tab: 'Packages', indicator: { kind: 'warning', tooltip: reason } },
      { tab: 'Remotes', indicator: { kind: 'warning', tooltip: reason } },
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

    // Native tags with content: Import Map quiet.
    expect(missingChannel?.entries).toEqual([
      { tab: 'Packages', indicator: globalsOff },
      { tab: 'Remotes', indicator: globalsOff },
    ]);

    // No import-map evidence either: every tab is n/a with its own reason. A federated page gets
    // here too (registry not readable yet, failed save), so the strip claims no "no federation".
    const hookOff = { kind: 'off', tooltip: NO_ORCHESTRATOR_HOOK_REASON };
    expect(emptyPage).toEqual({
      entries: [
        { tab: 'Packages', indicator: hookOff },
        { tab: 'Remotes', indicator: hookOff },
        {
          tab: 'Import Map',
          indicator: { kind: 'off', tooltip: 'no import-map script tags observed' },
        },
      ],
      version: null,
      source: null,
    });

    expect(missingChannel).not.toEqual(emptyPage);
  });

  // The hook reports the version from 4.7 on (the orchestrator's build constant, else 'dev'); the
  // test corpus's pre-4.7 captures get a version-less hook, so their badge stays hidden.
  it('shows no badge without a reported version', () => {
    expect(buildCaptureStatus(capturedSource('frankenstein-live'))?.version).toBeNull();
    expect(buildCaptureStatus(capturedSource('clean-skip'))?.version).toBeNull();
    expect(buildCaptureStatus(capturedSource('synthetic-empty-page'))?.version).toBeNull();
  });

  it('shows the orchestrator version the runtime reports', () => {
    expect(buildCaptureStatus(seeded({ runtimeSource: DESCRIPTOR_SOURCE }))?.version).toEqual({
      label: '4.7.0',
      tooltip: REPORTED_TOOLTIP,
    });
    // Reported version without any participant: the badge no longer stays hidden.
    expect(buildCaptureStatus(capturedSource('synthetic-local-storage'))?.version).toEqual({
      label: '4.7.0',
      tooltip: REPORTED_TOOLTIP,
    });
  });

  it('keeps a mixed registry format visible in the tooltip', () => {
    const vm = buildCaptureStatus(
      seeded({ generation: 'mixed', runtimeSource: DESCRIPTOR_SOURCE }),
    );
    expect(vm?.version).toEqual({
      label: '4.7.0',
      tooltip: `${REPORTED_TOOLTIP}; registry format is mixed across participants`,
    });
  });

  // Every orchestrator 4.10 registry carries fields this build does not read (`exposes[].chunks`),
  // so the note is informational and sits on the version badge, not on a tab's partial badge.
  describe('unread registry fields', () => {
    function withUnread(coverage: NonNullable<SnapshotV1['runtime']>['coverage']): SnapshotV1 {
      const snapshot = structuredClone(FIXTURES['frankenstein-live']) as SnapshotV1;
      snapshot.runtimeSource = DESCRIPTOR_SOURCE;
      snapshot.runtime!.coverage = coverage;
      return snapshot;
    }

    function statusOf(snapshot: SnapshotV1) {
      const model = ingestSnapshot(snapshot);
      return buildCaptureStatus({
        status: 'captured',
        channels: model.channels,
        mapMode: model.mapMode,
        effectiveMap: model.effectiveMap,
        runtimeSource: model.provenance.runtimeSource,
        coverage: model.coverage,
        unreadFieldsNote: unreadFieldsNote(model),
      });
    }

    it('names them on the version badge and leaves the tabs quiet', () => {
      const vm = statusOf(
        withUnread({
          remotes: { partial: [], unread: ['chunks'] },
          'shared-externals': { partial: [], unread: ['dev', 'preload'] },
        }),
      );
      expect(vm?.entries).toEqual([]);
      expect(vm?.version?.tooltip).toBe(
        `${REPORTED_TOOLTIP}; the orchestrator wrote 3 fields this panel does not read: "chunks", "dev", "preload"`,
      );
    });

    it('names at most three', () => {
      const vm = statusOf(
        withUnread({ remotes: { partial: [], unread: ['a', 'b', 'c', 'd', 'e'] } }),
      );
      expect(vm?.version?.tooltip).toBe(
        `${REPORTED_TOOLTIP}; the orchestrator wrote 5 fields this panel does not read: "a", "b", "c" and 2 more`,
      );
    });

    it('says "at least" when the collector stopped looking', () => {
      const unread = Array.from({ length: 16 }, (_, index) => `field${index}`);
      const vm = statusOf(withUnread({ remotes: { partial: [], unread, unreadTruncated: true } }));
      expect(vm?.version?.tooltip).toBe(
        `${REPORTED_TOOLTIP}; the orchestrator wrote at least 16 fields this panel does not read: "field0", "field1", "field10" and 13 more`,
      );
    });

    it('says when the collector stopped before finding any', () => {
      const vm = statusOf(
        withUnread({ 'shared-externals': { partial: [], unreadTruncated: true } }),
      );
      expect(vm?.entries).toEqual([]);
      expect(vm?.version?.tooltip).toBe(
        `${REPORTED_TOOLTIP}; this panel did not check every registry field for ones it does not read`,
      );
    });

    it('adds nothing when every field is read', () => {
      expect(statusOf(withUnread({}))?.version?.tooltip).toBe(REPORTED_TOOLTIP);
    });
  });

  it("shows a 'dev' build's version as reported", () => {
    const dev = { ...DESCRIPTOR_SOURCE, orchestratorVersion: 'dev' };
    expect(buildCaptureStatus(seeded({ runtimeSource: dev }))?.version).toEqual({
      label: 'dev',
      tooltip: REPORTED_TOOLTIP,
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
    expect(vm?.source).toBeNull();
    expect(vm?.entries).toContainEqual({
      tab: 'Packages',
      indicator: { kind: 'warning', tooltip: reason },
    });
  });
});
