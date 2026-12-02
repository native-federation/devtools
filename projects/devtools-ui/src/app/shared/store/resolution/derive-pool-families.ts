import { acceptsTag } from '../semver-range';
import type { TagPool } from './grouping-model';
import type { CanonicalRegistryEvidence, VersionRegistration } from './model';
import { packageRuleOf, type PackageOf } from './package-rule';
import type {
  PoolBuildBand,
  PoolConsumer,
  PoolFamily,
  PoolFamilyMember,
  PoolLens,
  PoolLensCell,
  PoolMiss,
  PoolPlacement,
  PoolRangeRejection,
  PoolStatusCell,
  PoolStatusMatrix,
  PoolStatusRow,
  PoolSurfaceEntry,
  PoolVerdict,
} from './pool-family-model';

interface MemberRow {
  remote: string;
  member: string;
  tag: string;
  requiredVersion: string;
  strictVersion: boolean;
  action: VersionRegistration['action'];
  poolTag: string | null;
  servedBy: string | null;
  poolCause: string | null;
  specifiers: string[];
}

// Specifier → tag, where an unlisted entrypoint is pinned by its package's tag (the orchestrator's
// `SpecifierTags.pinnedTag`).
class SpecifierTags extends Map<string, string> {
  private readonly packages = new Map<string, string>();

  constructor(private readonly packageOf: PackageOf) {
    super();
  }

  override set(specifier: string, tag: string): this {
    super.set(specifier, tag);
    const pkg = this.packageOf(specifier);
    if (pkg === specifier || !this.packages.has(pkg)) this.packages.set(pkg, tag);
    return this;
  }

  pinnedTag(specifier: string): string | undefined {
    return this.get(specifier) ?? this.packages.get(this.packageOf(specifier));
  }
}

/**
 * Family view of every tag pool. Where each remote runs is read off the rows pooling wrote back
 * (orchestrator 4.8 `pooling/records.ts`); why is recomputed against what the global map serves,
 * following `pooling/election.ts` `missOf` and `pooling/rules.ts`. See docs/resolution-data-model.md.
 */
export function derivePoolFamilies(
  evidence: CanonicalRegistryEvidence,
  tagPools: readonly TagPool[],
  hostRemote: string,
  undecidedScopes: readonly string[] = [],
): PoolFamily[] {
  const externalById = new Map(evidence.sharedExternals.map((e) => [e.id, e]));
  const registrationById = new Map(evidence.versionRegistrations.map((r) => [r.id, r]));
  const declarationById = new Map(evidence.participantDeclarations.map((d) => [d.id, d]));
  const candidateById = new Map(evidence.entrypointCandidates.map((c) => [c.id, c]));
  const packageRule = packageRuleOf(evidence);

  return tagPools.map((pool) => {
    const packageOf = packageRule(pool.shareScope);
    const externals = pool.sharedExternalIds.map((id) => externalById.get(id)!);
    const rowsByMember = new Map<string, MemberRow[]>();
    const surface: PoolSurfaceEntry[] = [];
    for (const external of externals) {
      const member = external.packageName;
      const rows: MemberRow[] = [];
      rowsByMember.set(member, rows);
      const registrations = external.versionRegistrationIds.map((id) => registrationById.get(id)!);
      for (const registration of registrations) {
        for (const declaration of registration.participantDeclarationIds.map((id) =>
          declarationById.get(id)!,
        )) {
          // A build ships a package at one tag: rows at a later tag than its first are dropped,
          // same-tag split records kept (orchestrator `pooling/builds.ts` `rowsByRemote`).
          const first = rows.find((row) => row.remote === declaration.participant);
          if (first !== undefined && first.tag !== registration.tag) continue;
          rows.push({
            remote: declaration.participant,
            member,
            tag: registration.tag,
            requiredVersion: declaration.requiredVersion,
            strictVersion: declaration.strictVersion,
            action: registration.action,
            poolTag: declaration.pool?.trim() || null,
            servedBy: declaration.servedBy,
            poolCause: declaration.poolCause,
            specifiers: declaration.entrypointCandidateIds.map(
              (id) => candidateById.get(id)!.specifier,
            ),
          });
        }
      }
      // The global map serves the serving build's copy at its `share` tag (4.8 `servingBuild`),
      // else the first participant of the `share` row. Read off that row, not `rows`, where the
      // build's first row may sit at another tag (orchestrator `externals/claims.ts` `claimTable`).
      const shared = registrations.find((r) => r.action === 'share');
      if (shared === undefined) continue;
      const sharedDeclarations = shared.participantDeclarationIds.map((id) =>
        declarationById.get(id)!,
      );
      const participants = sharedDeclarations.map((declaration) => declaration.participant);
      const build =
        external.servingBuild !== null && participants.includes(external.servingBuild)
          ? external.servingBuild
          : participants[0];
      for (const declaration of sharedDeclarations)
        if (declaration.participant === build)
          for (const id of declaration.entrypointCandidateIds)
            surface.push({
              specifier: candidateById.get(id)!.specifier,
              member,
              tag: shared.tag,
              build,
            });
    }

    const surfaceTags = new SpecifierTags(packageOf);
    for (const entry of surface)
      if (!surfaceTags.has(entry.specifier)) surfaceTags.set(entry.specifier, entry.tag);
    const memberSurface = new Map<string, { tag: string; build: string }>();
    for (const entry of surface)
      if (!memberSurface.has(entry.member)) memberSurface.set(entry.member, entry);

    const memberRowsOf = (remote: string, member: string) =>
      (rowsByMember.get(member) ?? []).filter((row) => row.remote === remote);
    const rowsOf = (remote: string) =>
      pool.members.flatMap((member) => memberRowsOf(remote, member));
    const builds = pool.remotes.map((remote) => {
      const tags = new SpecifierTags(packageOf);
      for (const row of rowsOf(remote))
        for (const specifier of row.specifiers)
          if (!tags.has(specifier)) tags.set(specifier, row.tag);
      return tags;
    });

    const members: PoolFamilyMember[] = pool.members.map((packageName) => {
      const rows = rowsByMember.get(packageName) ?? [];
      const owner = packageOf(packageName);
      return {
        packageName,
        followsPackage:
          rows.every((row) => row.poolTag === null) &&
          owner !== packageName &&
          pool.members.includes(owner)
            ? owner
            : null,
        unshared: !memberSurface.has(packageName) && !rows.some((row) => row.servedBy !== null),
        scopedRemotes: [
          ...new Set(rows.filter((row) => row.action === 'scope').map((row) => row.remote)),
        ].sort(compareText),
      };
    });

    const lenses = pool.remotes.flatMap((owner, index) =>
      rowsOf(owner).length === 0
        ? []
        : [lensOf(owner, builds[index], pool.remotes, pool.members, rowsOf)],
    );
    const lensOfOwner = new Map(lenses.map((lens) => [lens.owner, lens]));
    const subpoolOwners = [
      ...new Set(
        pool.remotes.flatMap((remote) => rowsOf(remote).flatMap((row) => row.servedBy ?? [])),
      ),
    ].filter((owner) => pool.remotes.includes(owner));
    const consumers: PoolConsumer[] = pool.remotes.map((remote) => {
      const rows = rowsOf(remote);
      const placement = placementOf(rows);
      const miss = missOf(rows, surfaceTags, builds);
      const storedCauses = [...new Set(rows.flatMap((row) => row.poolCause ?? []))];
      const storedCause = storedCauses.length === 1 ? storedCauses[0] : null;
      return {
        remote,
        host: remote === hostRemote,
        placement,
        miss,
        storedCause,
        consistent: consistentOf(remote, placement, miss, storedCause),
        servingBuilds: Object.fromEntries(
          rows.map((row) => [
            row.member,
            row.action === 'scope'
              ? remote
              : (row.servedBy ?? memberSurface.get(row.member)?.build ?? remote),
          ]),
        ),
        subpoolMisses:
          placement.kind === 'self'
            ? subpoolOwners.map((owner) => ({
                owner,
                miss: lensOfOwner.get(owner)!.consumers.find((c) => c.remote === remote)!.miss,
              }))
            : [],
      };
    });

    const declared = new Map<string, string[]>();
    for (const remote of pool.remotes)
      for (const row of rowsOf(remote))
        for (const specifier of row.specifiers)
          declared.set(specifier, [...new Set([...(declared.get(specifier) ?? []), remote])]);
    const missing = [...declared]
      .filter(([specifier]) => !surfaceTags.has(specifier))
      .map(([specifier, remotes]) => ({ specifier, remotes: remotes.sort(compareText) }))
      .sort((a, b) => compareText(a.specifier, b.specifier));

    const undecided = undecidedScopes.includes(pool.shareScope);
    const winner = externals.find((e) => e.poolWinner !== null)?.poolWinner ?? null;
    return {
      poolId: pool.id,
      members,
      winner,
      globalSurface: [...surface].sort((a, b) => compareText(a.specifier, b.specifier)),
      coverage: { declared: declared.size, served: declared.size - missing.length, missing },
      statusMatrix: statusMatrixOf(
        pool,
        members,
        consumers,
        memberRowsOf,
        surfaceTags,
        memberSurface,
        winner,
      ),
      consumers,
      lenses,
      pending: externals.some((external) => external.dirty) || undecided,
      undecided,
      recorded: externals.some((external) => external.poolName !== null),
    };
  });
}

function lensOf(
  owner: string,
  tags: SpecifierTags,
  remotes: readonly string[],
  members: readonly string[],
  rowsOf: (remote: string) => MemberRow[],
): PoolLens {
  const declared = new Map<string, string[]>();
  const cells: Record<string, (PoolLensCell | null)[]> = {};
  for (const remote of remotes) {
    const rows = rowsOf(remote);
    for (const row of rows)
      for (const specifier of row.specifiers)
        declared.set(specifier, [...new Set([...(declared.get(specifier) ?? []), remote])]);
    cells[remote] = members.map((member) => {
      const records = rows.filter((r) => r.member === member);
      if (records.length === 0) return null;
      const rejects = (record: MemberRow) =>
        record.specifiers.some((specifier) => {
          const tag = tags.get(specifier);
          return tag !== undefined && acceptsTag(tag, record.tag, record.requiredVersion) === false;
        });
      const row = cellRecord(records, rejects);
      const missing = records
        .flatMap((record) => record.specifiers)
        .filter((specifier) => !tags.has(specifier));
      const rejected = rejects(row);
      return {
        state: rejected ? 'rejected' : missing.length > 0 ? 'gap' : 'accepted',
        tag: tags.pinnedTag(member) ?? null,
        requiredVersion: row.requiredVersion,
        strictVersion: row.strictVersion,
        missing,
      };
    });
  }
  const missing = [...declared]
    .filter(([specifier]) => !tags.has(specifier))
    .map(([specifier, users]) => ({ specifier, remotes: users.sort(compareText) }))
    .sort((a, b) => compareText(a.specifier, b.specifier));
  return {
    owner,
    coverage: { declared: declared.size, served: declared.size - missing.length, missing },
    // `serves` only: no unshipped check, a single build ships its own combination.
    consumers: remotes.map((remote) => ({ remote, miss: missOf(rowsOf(remote), tags, []) })),
    cells,
  };
}

// A package split over records (orchestrator 4.10) shows the rejecting one, else its root's.
function cellRecord(records: MemberRow[], rejects: (record: MemberRow) => boolean): MemberRow {
  return (
    records.find(rejects) ??
    records.find((record) => record.specifiers.includes(record.member)) ??
    records[0]
  );
}

function placementOf(rows: readonly MemberRow[]): PoolPlacement {
  const scoped = rows.filter((row) => row.action === 'scope').length;
  if (rows.length > 0 && scoped === rows.length) return { kind: 'self' };
  if (scoped > 0) return { kind: 'unknown' };
  const owner = rows.find((row) => row.servedBy !== null)?.servedBy ?? null;
  return owner === null ? { kind: 'global' } : { kind: 'subpool', owner };
}

function missOf(
  rows: readonly MemberRow[],
  surface: SpecifierTags,
  builds: readonly SpecifierTags[],
): PoolMiss | null {
  const rejections: PoolRangeRejection[] = [];
  for (const row of rows)
    for (const specifier of row.specifiers) {
      const tag = surface.get(specifier);
      if (tag === undefined || acceptsTag(tag, row.tag, row.requiredVersion) !== false) continue;
      rejections.push({
        member: row.member,
        specifier,
        tag,
        requiredVersion: row.requiredVersion,
        strict: row.strictVersion,
      });
    }
  if (rejections.length > 0)
    return {
      kind: 'range',
      rejections: rejections.sort((a, b) => Number(b.strict) - Number(a.strict)),
    };

  const specifiers = rows.flatMap((row) => row.specifiers);
  const missing = specifiers.filter((specifier) => !surface.has(specifier));
  if (missing.length > 0) return { kind: 'coverage', missing };

  // `rules.ts` `unwitnessedGap`: some build must ship the whole combination at the surface's tags.
  let gap = -1;
  for (const build of builds) {
    const miss = specifiers.findIndex((s) => build.pinnedTag(s) !== surface.get(s));
    if (miss === -1) return null;
    gap = Math.max(gap, miss);
  }
  return gap === -1 ? null : { kind: 'unshipped', gap: specifiers[gap] };
}

const causeOf = (miss: PoolMiss | null): string | null =>
  miss === null ? null : miss.kind === 'range' ? 'incompatible' : 'uncovered';

function consistentOf(
  remote: string,
  placement: PoolPlacement,
  miss: PoolMiss | null,
  storedCause: string | null,
): boolean {
  switch (placement.kind) {
    case 'global':
      return miss === null;
    case 'subpool':
      return placement.owner === remote || miss !== null;
    case 'self':
      return miss !== null && (storedCause === null || storedCause === causeOf(miss));
    case 'unknown':
      return false;
  }
}

type MemberRowsOf = (remote: string, member: string) => MemberRow[];
type MemberSurface = ReadonlyMap<string, { tag: string; build: string }>;

function bandKeyOf(
  consumer: PoolConsumer,
  globalOwner: string | null,
): { kind: PoolBuildBand['kind']; owner: string | null } {
  switch (consumer.placement.kind) {
    case 'global':
      return { kind: 'global', owner: globalOwner };
    case 'subpool':
      return { kind: 'subpool', owner: consumer.placement.owner };
    case 'self':
      return { kind: 'isolated', owner: consumer.remote };
    case 'unknown':
      return { kind: 'unknown', owner: null };
  }
}

function statusMatrixOf(
  pool: TagPool,
  members: readonly PoolFamilyMember[],
  consumers: readonly PoolConsumer[],
  memberRowsOf: MemberRowsOf,
  surface: SpecifierTags,
  memberSurface: MemberSurface,
  winner: string | null,
): PoolStatusMatrix {
  // Before 4.8 no winner is stored; the build serving the first shared member stands in.
  const globalOwner = winner ?? [...memberSurface.values()][0]?.build ?? null;
  const bands = new Map<
    string,
    { kind: PoolBuildBand['kind']; owner: string | null; consumers: PoolConsumer[] }
  >();
  for (const consumer of consumers) {
    const { kind, owner } = bandKeyOf(consumer, globalOwner);
    const key = JSON.stringify([kind, owner]);
    const band = bands.get(key) ?? { kind, owner, consumers: [] };
    bands.set(key, band);
    band.consumers.push(consumer);
  }

  const unshared = new Set(members.filter((m) => m.unshared).map((m) => m.packageName));
  const rowFor = (
    consumer: PoolConsumer,
    owner: string | null,
    servesOthers: boolean,
  ): PoolStatusRow => {
    const placement = consumer.placement;
    const cells = pool.members.map((member): PoolStatusCell | null => {
      const records = memberRowsOf(consumer.remote, member);
      if (records.length === 0) return null;
      const sharedTag = memberSurface.get(member)?.tag ?? null;
      const accepts = (record: MemberRow) =>
        sharedTag === null ? null : acceptsTag(sharedTag, record.tag, record.requiredVersion);
      const row = cellRecord(records, (record) => accepts(record) === false);
      const acceptsShared = accepts(row);
      const servedTag =
        placement.kind === 'self'
          ? row.tag
          : placement.kind === 'subpool'
            ? (memberRowsOf(placement.owner, member)[0]?.tag ?? row.tag)
            : (sharedTag ?? row.tag);
      const missing = records
        .flatMap((record) => record.specifiers)
        .filter((specifier) => !surface.has(specifier));
      const state: PoolStatusCell['state'] =
        acceptsShared === false
          ? 'rejected'
          : missing.length > 0
            ? 'gap'
            : placement.kind === 'self'
              ? 'isolated'
              : unshared.has(member)
                ? 'not-shared'
                : servesOthers && consumer.remote === owner
                  ? 'serves-others'
                  : 'unchanged';
      return {
        state,
        servedTag,
        declaredTag: row.tag,
        requiredVersion: row.requiredVersion,
        strictVersion: row.strictVersion,
        sharedTag,
        acceptsShared,
        missing,
        servedBy: consumer.servingBuilds[member] ?? consumer.remote,
      };
    });
    return {
      remote: consumer.remote,
      host: consumer.host,
      tag:
        pool.members
          .map((member) => memberRowsOf(consumer.remote, member)[0]?.poolTag ?? null)
          .find((t) => t !== null) ?? null,
      redirected: placement.kind === 'subpool' && placement.owner !== consumer.remote,
      cells,
    };
  };

  const kindOrder = { global: 0, subpool: 1, isolated: 2, unknown: 3 };
  const built: PoolBuildBand[] = [...bands.values()]
    .map(({ kind, owner, consumers: inBand }) => {
      const ordered = [...inBand].sort(
        (a, b) => Number(b.remote === owner) - Number(a.remote === owner),
      );
      const servesOthers =
        kind === 'global' || kind === 'subpool'
          ? ordered.filter((c) => c.remote !== owner).length
          : 0;
      const rows = ordered.map((c) => rowFor(c, owner, servesOthers > 0));
      return {
        kind,
        owner,
        rows,
        servesOthers,
        redirected: rows.filter((row) => row.redirected).length,
        hostPrecedence: ordered.some((c) => c.host && c.remote === owner),
      };
    })
    .sort(
      (a, b) =>
        kindOrder[a.kind] - kindOrder[b.kind] ||
        b.rows.length - a.rows.length ||
        Number(b.hostPrecedence) - Number(a.hostPrecedence) ||
        compareText(a.owner ?? '', b.owner ?? ''),
    );

  return { bands: built, verdict: verdictOf(built, consumers) };
}

function verdictOf(
  bands: readonly PoolBuildBand[],
  consumers: readonly PoolConsumer[],
): PoolVerdict {
  const isolatedBands = bands.filter((b) => b.kind === 'isolated');
  const isolated = consumers.filter((c) => c.placement.kind === 'self');
  const conflicts = isolatedBands.reduce(
    (sum, b) => sum + b.rows.flatMap((r) => r.cells).filter((c) => c?.state === 'rejected').length,
    0,
  );
  const storedCauses = new Set(isolated.map((c) => c.storedCause));

  const redirected = consumers.filter(
    (c) => c.placement.kind === 'subpool' && c.placement.owner !== c.remote,
  );
  const anchors = [
    ...new Set(
      redirected.flatMap((c) => (c.placement.kind === 'subpool' ? [c.placement.owner] : [])),
    ),
  ].sort(compareText);
  const redirectCauses = new Set(redirected.map((c) => causeOf(c.miss)));

  return {
    kind: isolated.length > 0 ? 'isolated' : redirected.length > 0 ? 'redirected' : 'one-build',
    isolated:
      isolated.length > 0
        ? {
            remotes: isolated.map((c) => c.remote).sort(compareText),
            conflicts,
            cause: storedCauses.size === 1 ? [...storedCauses][0] : null,
          }
        : null,
    redirected:
      redirected.length > 0
        ? {
            remotes: redirected.map((c) => c.remote).sort(compareText),
            anchors,
            cause: redirectCauses.size === 1 ? [...redirectCauses][0] : null,
          }
        : null,
    builds: bands
      .filter((b) => b.kind === 'global' || b.kind === 'subpool')
      .flatMap((b) => (b.owner === null ? [] : [b.owner])),
  };
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
