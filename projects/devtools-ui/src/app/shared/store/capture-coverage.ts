import { NF_HOST, type RuntimeRepositoriesV1 } from 'devtools-bridge';

/**
 * - `complete`: nothing of this remote was lost.
 * - `incomplete`: some of its data was not captured (a limit, or an unreadable value).
 * - `unregistered`: its name is known, its registration was not captured.
 * - `unknown`: the snapshot predates coverage reporting.
 */
export type RemoteCoverage = 'complete' | 'incomplete' | 'unregistered' | 'unknown';

export interface CaptureCoverage {
  /** Every remote name the capture lists, the host first, then sorted. */
  remoteNames: string[];
  byRemote: ReadonlyMap<string, RemoteCoverage>;
  /** Share scopes of shared-externals with data that was not captured. */
  incompleteScopes: string[];
  /** Share-scope keys of shared-externals that could not be listed (key cap or unsafe names). */
  unlistedScopes: number;
  /** The most remote keys one repository could not list (key cap or unsafe names). */
  unlistedRemotes: number;
  /** Record fields the orchestrator wrote that the collector does not read, sorted. */
  unreadFields: string[];
  /** The collector stopped looking in some repository, so there may be more. */
  unreadFieldsTruncated: boolean;
  /** False for snapshots without coverage (collector/5 and older). */
  known: boolean;
}

const REMOTE_KEYED = ['remotes', 'shared-chunks', 'scoped-externals'] as const;

export function deriveCaptureCoverage(runtime: RuntimeRepositoriesV1 | null): CaptureCoverage {
  const remoteNames = remoteNamesOf(runtime);
  const coverage = runtime?.coverage;
  if (runtime === null || coverage === undefined) {
    return {
      remoteNames,
      byRemote: new Map(remoteNames.map((name) => [name, 'unknown'])),
      incompleteScopes: [],
      unlistedScopes: 0,
      unlistedRemotes: 0,
      unreadFields: [],
      unreadFieldsTruncated: false,
      known: false,
    };
  }
  const incomplete = new Set(REMOTE_KEYED.flatMap((key) => coverage[key]?.partial ?? []));
  const coverageOf = (name: string): RemoteCoverage =>
    incomplete.has(name)
      ? 'incomplete'
      : !Object.hasOwn(runtime.remotes, name)
        ? 'unregistered'
        : 'complete';
  return {
    remoteNames,
    byRemote: new Map(remoteNames.map((name) => [name, coverageOf(name)])),
    incompleteScopes: coverage['shared-externals']?.partial ?? [],
    unlistedScopes: coverage['shared-externals']?.unlisted ?? 0,
    unlistedRemotes: Math.max(0, ...REMOTE_KEYED.map((key) => coverage[key]?.unlisted ?? 0)),
    unreadFields: [
      ...new Set(Object.values(coverage).flatMap((entry) => entry?.unread ?? [])),
    ].sort(),
    unreadFieldsTruncated: Object.values(coverage).some((entry) => entry?.unreadTruncated === true),
    known: true,
  };
}

// Older snapshots carry no `remoteNames`; the keys of the remote-keyed repositories stand in.
function remoteNamesOf(runtime: RuntimeRepositoriesV1 | null): string[] {
  if (runtime === null) {
    return [];
  }
  const names =
    runtime.remoteNames ??
    [runtime.remotes, runtime.sharedChunks, runtime.scopedExternals].flatMap(Object.keys);
  return [...new Set(names)].sort(hostFirst);
}

function hostFirst(a: string, b: string): number {
  if (a === NF_HOST || b === NF_HOST) {
    return a === NF_HOST ? (b === NF_HOST ? 0 : -1) : 1;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}
