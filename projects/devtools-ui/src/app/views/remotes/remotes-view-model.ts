/**
 * Remotes view model — the per-remote perspective (spec 4.2): what is the
 * state of this remote? The detail is the transposed projection — all
 * packages from one participant's point of view; a package's full
 * negotiation is deliberately NOT repeated here (one click away via the
 * package link). Inputs are the store model's canonical read surface plus
 * caller-owned UI state; the output is render-ready only: templates
 * consume these rows, never store types (XC-06).
 *
 * This file is the FACADE: the left list and the public surface. The
 * detail half lives beside it (`remotes-detail-vm.ts`). Views import from
 * here only.
 */
import { type CoverageChipVm, coverageChipOf } from '../../shared/coverage-chip';
import type { TreeTableRow } from '../../shared/kit/tree-table';
import type { FederationModel } from '../../shared/store/federation-model';
import { isRemoteShown } from '../../shared/store/remote-filter-store';
import {
  buildCanonicalIndexes,
  countClaim,
  isHostRemote,
  registryChannelNote,
} from '../../shared/view-conventions';
import { RemoteDetailVm, buildRemoteDetail } from './remotes-detail-vm';
import { KIND_LABELS, RunsKind, buildRuns } from './remotes-runs-vm';

export type {
  AnnotationVm,
  ExposeVm,
  RelationConsumerVm,
  RemoteChunkRowVm,
  RemoteChunkSectionVm,
  RemoteDetailVm,
  ScopedClaimVm,
  ScopedPackageVm,
} from './remotes-detail-vm';
export type {
  RemoteRefVm,
  RunsEntrypointVm,
  RunsKind,
  RunsRowVm,
  RunsTallyVm,
  RunsVm,
} from './remotes-runs-vm';

/** Caller-owned UI state — selection lives in the view. */
export interface RemotesUiState {
  /** Verbatim remote name, seeded from the `select` query param. */
  selectedName: string | null;
  /** Remotes hidden by the app-wide remote filter; absent hides none. */
  hidden?: ReadonlySet<string>;
}

/** One remote of the left list, model order. */
export interface RemoteRowVm {
  kind: 'remote';
  /** Verbatim remote name — selection and select payloads match it. */
  name: string;
  host: boolean;
  /** Declarations out of range or resolving nowhere (`1 out of range`); usually empty. */
  marks: { kind: RunsKind; label: string }[];
  /** Distinct remotes running one of its builds; null when none does. */
  serves: { label: string; note: string } | null;
  /** What the capture lost of this remote; null when nothing. */
  coverage: CoverageChipVm | null;
}

export interface RemotesVm {
  remoteCount: number;
  rows: TreeTableRow<RemoteRowVm>[];
  detail: RemoteDetailVm | null;
  /** Shown in place of the detail when the selected name has no captured registration. */
  detailNote: string | null;
  /** Capture-boundary statement — what this list cannot enumerate. */
  boundaryNote: string;
  /** Honest empty note; null while the list has rows. */
  emptyNote: string | null;
}

/**
 * A remote without any registry trace is indistinguishable from an absent
 * one in passive capture data, so the claim is a capture boundary, never an
 * error (spec 2.3). A remote whose remoteEntry failed to fetch is the common case.
 */
export const REMOTES_BOUNDARY_NOTE =
  'a remote whose remoteEntry failed to load, or any other remote without a registry trace in this capture, cannot appear here — this list cannot enumerate what the capture cannot see';

export function buildRemotesVm(model: FederationModel, ui: RemotesUiState): RemotesVm {
  const indexes = buildCanonicalIndexes(model);
  const hidden = ui.hidden ?? new Set<string>();
  const coverageOf = (name: string) =>
    coverageChipOf(model.coverage.byRemote.get(name) ?? 'unknown');
  const registered: TreeTableRow<RemoteRowVm>[] = model.remotes.map((remote) => {
    const runs = buildRuns(remote, model, indexes);
    const counts = new Map<RunsKind, number>();
    for (const row of runs.rows) counts.set(row.kind, (counts.get(row.kind) ?? 0) + 1);
    // Only problems: own-copy and subpool rows are the Runs table's job.
    const marks = (['unresolved', 'off'] as RunsKind[])
      .filter((kind) => counts.has(kind))
      .map((kind) => ({ kind, label: `${counts.get(kind)} ${KIND_LABELS[kind]}` }));
    const served = [...new Set(runs.rows.flatMap((row) => row.servedTo.map((ref) => ref.name)))];
    return {
      id: remote.name,
      depth: 0,
      expandable: false,
      expanded: false,
      payload: {
        kind: 'remote' as const,
        name: remote.name,
        host: remote.isHost,
        marks,
        serves:
          served.length === 0
            ? null
            : {
                label: `serves ${served.length}`,
                note: `${countClaim(served.length, 'remote')} ${served.length === 1 ? 'runs' : 'run'} one of its builds: ${served.join(', ')}`,
              },
        coverage: coverageOf(remote.name),
      },
    };
  });
  const registeredNames = new Set(model.remotes.map((remote) => remote.name));
  const unregistered = model.coverage.remoteNames
    .filter((name) => !registeredNames.has(name))
    .map((name) => unregisteredRow(name, coverageOf(name)));
  const all = [...registered, ...unregistered];
  const rows = all.filter((row) => isRemoteShown(row.payload.name, hidden));

  const detail = buildRemoteDetail(model, indexes, ui.selectedName);
  const selectedUnregistered =
    detail === null &&
    ui.selectedName !== null &&
    unregistered.some((row) => row.payload.name === ui.selectedName);

  return {
    remoteCount: model.remotes.length,
    rows,
    detail,
    detailNote: selectedUnregistered ? coverageChipOf('unregistered')!.tooltip : null,
    boundaryNote: REMOTES_BOUNDARY_NOTE,
    emptyNote:
      all.length === 0
        ? (registryChannelNote(model) ?? 'no remotes in this capture')
        : rows.length === 0
          ? 'every remote is hidden by the remote filter'
          : null,
  };
}

// A name the registry lists without a captured registration: no runs to report, only its coverage.
function unregisteredRow(name: string, coverage: CoverageChipVm | null): TreeTableRow<RemoteRowVm> {
  return {
    id: name,
    depth: 0,
    expandable: false,
    expanded: false,
    payload: { kind: 'remote', name, host: isHostRemote(name), marks: [], serves: null, coverage },
  };
}
