import { ChannelStateV1, ChannelsV1, RuntimeSourceV1, SnapshotGenerationV1 } from 'devtools-bridge';

import type { CaptureCoverage } from '../shared/store/capture-coverage';
import { EffectiveMap, MapMode } from '../shared/store/federation-model';
import { countClaim, saveFailedNote, unlistedClaim } from '../shared/view-conventions';

export type StripTab = 'Packages' | 'Remotes' | 'Import Map';

/**
 * Non-quiet channel indicator of one tab. `available` never appears here —
 * it renders quietly (no indicator), so a fully healthy capture yields an
 * empty entry list. `off` is a normal state on non-federated pages, not an
 * error; `warning` marks a channel the collector did not recognize.
 */
export type StripIndicator =
  | { kind: 'off'; tooltip: string }
  | { kind: 'partial'; tooltip: string }
  | { kind: 'warning'; tooltip: string };

export interface StripEntry {
  tab: StripTab;
  indicator: StripIndicator;
}

export interface RuntimeSourceBadge {
  label: string;
  tooltip: string;
}

export interface VersionBadgeVm {
  /** The orchestrator version the hook reports (`4.7.0`, `dev`). */
  label: string;
  tooltip: string;
}

export interface CaptureStatusVm {
  /**
   * Single summary replacing all per-tab entries when no channel carries
   * any federation evidence (every tab would be off) — the normal state
   * on non-federated pages. Tooltip carries the channel reasons verbatim.
   */
  noFederation: { tooltip: string } | null;
  /** Non-quiet indicators in nav order; empty when every channel is healthy. */
  entries: StripEntry[];
  /** Orchestrator badge from snapshot provenance; null suppresses it. */
  version: VersionBadgeVm | null;
  /**
   * Where the runtime state was read from; null for the default
   * `window.__NATIVE_FEDERATION__`, which renders quietly.
   */
  source: RuntimeSourceBadge | null;
}

export type CaptureStatusSource =
  | { status: 'capturing' }
  | { status: 'error' }
  | {
      status: 'captured';
      channels: ChannelsV1;
      mapMode: MapMode;
      effectiveMap: EffectiveMap;
      /** Absent for snapshots from collectors before runtime-source discovery. */
      runtimeSource?: RuntimeSourceV1 | null;
      coverage?: CaptureCoverage;
      saveFailed?: boolean;
      unknownActionNote?: string | null;
      unreadFieldsNote?: string | null;
      generation?: SnapshotGenerationV1;
    };

/**
 * Pure strip view model over the captured evidence — the vm layer of
 * the three-layer data path (see `FederationStore`). Spec 4.6 mapping:
 * Packages and Remotes reflect `nativeFederationGlobals`; Import Map
 * aggregates `domImportMaps` + `importShim`. While capturing and on capture
 * error no channel state is claimed at all (`null`).
 *
 * Mode comes from observed tag types (`mapMode`), never from
 * populated-channel counts — an empty `importShim.getImportMap()` is the
 * healthy norm in native mode. The merged tag map is consulted as ground
 * truth on top: tags that merge to an empty map declare no resolvable
 * setup and render partial in both tag modes.
 */
export function buildCaptureStatus(source: CaptureStatusSource): CaptureStatusVm | null {
  if (source.status !== 'captured') {
    return null;
  }

  const runtimeSource = source.runtimeSource ?? null;
  const globals =
    globalsIndicator(source.channels.nativeFederationGlobals, runtimeSource) ??
    partialIndicator(
      source.saveFailed === true,
      runtimeSource,
      source.coverage,
      source.unknownActionNote ?? null,
    );
  const importMap = importMapIndicator(source.channels, source.mapMode, source.effectiveMap);
  const version = versionBadge(runtimeSource, source.generation, source.unreadFieldsNote ?? null);
  const sourceBadge = runtimeSourceBadge(runtimeSource);

  if (globals?.kind === 'off' && importMap?.kind === 'off') {
    return {
      noFederation: { tooltip: `${globals.tooltip}; ${importMap.tooltip}` },
      entries: [],
      version,
      source: sourceBadge,
    };
  }

  const entries: StripEntry[] = [];
  if (globals) {
    entries.push({ tab: 'Packages', indicator: globals }, { tab: 'Remotes', indicator: globals });
  }
  if (importMap) {
    entries.push({ tab: 'Import Map', indicator: importMap });
  }

  return { noFederation: null, entries, version, source: sourceBadge };
}

// A custom adapter is a federated page we cannot read, not a quiet "off".
function globalsIndicator(
  channel: ChannelStateV1,
  runtimeSource: RuntimeSourceV1 | null,
): StripIndicator | null {
  if (channel.state === 'unavailable' && runtimeSource?.storage === 'custom') {
    return { kind: 'warning', tooltip: channel.reason };
  }
  switch (channel.state) {
    case 'available':
      return null;
    case 'unavailable':
      return { kind: 'off', tooltip: channel.reason };
    case 'not-recognized':
      return { kind: 'warning', tooltip: channel.reason };
  }
}

// A failed save or an unknown action is not a capture loss, so their notes stay outside
// "capture incomplete:".
function partialIndicator(
  saveFailed: boolean,
  runtimeSource: RuntimeSourceV1 | null,
  coverage: CaptureCoverage | undefined,
  unknownActionNote: string | null,
): StripIndicator | null {
  const notes = [
    saveFailed ? saveFailedNote(runtimeSource) : null,
    coverageNote(coverage),
    unknownActionNote,
  ].filter((note) => note !== null);
  return notes.length === 0 ? null : { kind: 'partial', tooltip: notes.join('; ') };
}

// A readable registry can still be incomplete; unknown coverage (older snapshots) stays quiet.
function coverageNote(coverage: CaptureCoverage | undefined): string | null {
  if (coverage === undefined || !coverage.known) {
    return null;
  }
  const states = [...coverage.byRemote.values()];
  const count = (state: string) => states.filter((candidate) => candidate === state).length;
  const parts = [
    count('incomplete') > 0 ? `${countClaim(count('incomplete'), 'remote')} incomplete` : null,
    count('unregistered') > 0
      ? `${countClaim(count('unregistered'), 'remote')} not registered`
      : null,
    coverage.incompleteScopes.length > 0
      ? `share scopes incomplete: ${coverage.incompleteScopes.join(', ')}`
      : null,
    coverage.unlistedScopes > 0 ? unlistedClaim(coverage.unlistedScopes, 'share scope key') : null,
    coverage.unlistedRemotes > 0 ? unlistedClaim(coverage.unlistedRemotes, 'remote key') : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : `capture incomplete: ${parts.join('; ')}`;
}

// Orchestrator 4.7 keeps a web-storage cache an older orchestrator left (no cache-state stamp
// before 4.8), so its `file`-spelled participants can sit next to `entries`-spelled ones.
// Unread fields are informational: every orchestrator 4.10 registry carries `exposes[].chunks`.
function versionBadge(
  runtimeSource: RuntimeSourceV1 | null,
  generation: SnapshotGenerationV1 | undefined,
  unreadFieldsNote: string | null,
): VersionBadgeVm | null {
  const version = runtimeSource?.orchestratorVersion ?? null;
  return version === null
    ? null
    : {
        label: version,
        tooltip:
          'Orchestrator version reported by the runtime (snapshot provenance)' +
          (generation === 'mixed' ? '; registry format is mixed across participants' : '') +
          (unreadFieldsNote === null ? '' : `; ${unreadFieldsNote}`),
      };
}

const DEFAULT_NAMESPACE = '__NATIVE_FEDERATION__';

function runtimeSourceBadge(source: RuntimeSourceV1 | null): RuntimeSourceBadge | null {
  if (source === null || source.storage === 'custom') {
    return null;
  }
  const isDefault = source.storage === 'globalThis' && source.namespace === DEFAULT_NAMESPACE;
  if (isDefault && source.otherNamespaces.length === 0) {
    return null;
  }
  const where =
    source.storage === 'globalThis'
      ? `window.${source.namespace}`
      : `${source.storage} (${source.namespace}.*)`;
  const parts = [
    `Runtime state read from ${where}`,
    source.otherNamespaces.length > 0
      ? `other namespaces on this page, not captured: ${source.otherNamespaces.join(', ')}`
      : null,
  ];
  return {
    label: source.storage === 'globalThis' ? source.namespace : source.storage,
    tooltip: parts.filter((part) => part !== null).join('; '),
  };
}

function importMapIndicator(
  channels: ChannelsV1,
  mapMode: MapMode,
  effectiveMap: EffectiveMap,
): StripIndicator | null {
  const dom = channels.domImportMaps;
  if (dom.state === 'not-recognized') {
    return { kind: 'warning', tooltip: dom.reason };
  }
  if (dom.state === 'unavailable') {
    return { kind: 'off', tooltip: dom.reason };
  }
  if (mapMode === 'none') {
    return { kind: 'off', tooltip: 'no import-map script tags observed' };
  }
  if (isEmptyMap(effectiveMap)) {
    return { kind: 'partial', tooltip: 'import-map tags present but they merge to an empty map' };
  }
  if (mapMode === 'shim') {
    // Shim mode: the shim is the loader — tags nobody executes are broken.
    // In native mode the shim channel plays no role at all.
    const shim = channels.importShim;
    if (shim.state === 'not-recognized') {
      return { kind: 'warning', tooltip: shim.reason };
    }
    if (shim.state === 'unavailable') {
      return { kind: 'partial', tooltip: shim.reason };
    }
  }
  return null;
}

/** Integrity alone resolves nothing, so it does not count as content. */
function isEmptyMap(map: EffectiveMap): boolean {
  return (
    Object.keys(map.imports).length === 0 &&
    Object.values(map.scopes).every((scope) => Object.keys(scope).length === 0)
  );
}
