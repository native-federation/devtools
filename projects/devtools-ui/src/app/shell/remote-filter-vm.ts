import { type CoverageChipVm, coverageChipOf } from '../shared/coverage-chip';
import type { CaptureCoverage, RemoteCoverage } from '../shared/store/capture-coverage';
import { isRemoteShown } from '../shared/store/remote-filter-store';
import { countClaim, participantDisplay } from '../shared/view-conventions';

export interface RemoteFilterRowVm {
  name: string;
  label: string;
  shown: boolean;
  /** Null when the remote was captured completely. */
  coverage: CoverageChipVm | null;
}

export interface RemoteFilterVm {
  /** `k of N shown`, N counting every listed remote. */
  summary: string;
  filtering: boolean;
  rows: RemoteFilterRowVm[];
  /** Names of the rows the search matches — the "Only matching" payload. */
  matchingNames: string[];
  /** Null when every remote the registry holds is listed. */
  unlistedNote: string | null;
}

export function buildRemoteFilterVm(
  coverage: CaptureCoverage,
  hidden: ReadonlySet<string>,
  query: string,
): RemoteFilterVm {
  const needle = query.trim().toLowerCase();
  const rows = coverage.remoteNames
    .map((name) => rowOf(name, coverage.byRemote.get(name) ?? 'unknown', hidden))
    .filter((row) => needle === '' || matches(row, needle));
  const total = coverage.remoteNames.length;
  const shown = coverage.remoteNames.filter((name) => isRemoteShown(name, hidden)).length;
  return {
    summary: `${shown} of ${total} shown`,
    filtering: shown < total,
    rows,
    matchingNames: rows.map((row) => row.name),
    unlistedNote:
      coverage.unlistedRemotes === 0
        ? null
        : `${countClaim(coverage.unlistedRemotes, 'more remote')} in the registry, not listed`,
  };
}

function rowOf(
  name: string,
  state: RemoteCoverage,
  hidden: ReadonlySet<string>,
): RemoteFilterRowVm {
  return {
    name,
    label: participantDisplay(name),
    shown: isRemoteShown(name, hidden),
    coverage: coverageChipOf(state),
  };
}

function matches(row: RemoteFilterRowVm, needle: string): boolean {
  return row.name.toLowerCase().includes(needle) || row.label.toLowerCase().includes(needle);
}
