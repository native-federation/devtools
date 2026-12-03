/**
 * `ingestSnapshot` — one ingest of a `SnapshotV1` produces the
 * `FederationModel` every V2 view projects.
 *
 * Ingest rules (corpus-derived, see the V2 plan/spec):
 * - Chunk reclassification reads the UNION of both sources: scoped
 *   externals named `@nf-internal/...` (v4.5 non-dense) and the
 *   `shared-chunks` bundle lists (v4/dense). Reclassified entries
 *   become chunk groups of their owning remote and never count as
 *   packages; true scoped packages stay scoped externals.
 * - An absent repository key equals `{}` (the mapper already projects
 *   lazily-absent keys to empty containers; `runtime: null` means the
 *   whole channel was missing — the one zero-entry accessor lives here).
 * - Expose joining tolerates the literal `/./` infix: live maps join
 *   naively (`<remoteName>/./<moduleName>`).
 * - Secondary-entry externals (`pkg/subpath`) stay their own externals —
 *   the views nest them by the orchestrator's package rule.
 * - Load-time-relative values (relative map targets, remote scope URLs)
 *   resolve against the recovered parse-time base
 *   (`deriveResolutionBase`), not `capture.pageUrl` — SPA navigation moves
 *   the capture URL away from the base the loader resolved against.
 */
import { NF_HOST, type SnapshotV1 } from 'devtools-bridge';

import { servesStrictTags } from '../supported-orchestrator';
import { deriveCaptureCoverage } from './capture-coverage';
import type {
  EffectiveMap,
  ExposeJoin,
  FederationModel,
  ImportMapEntryRow,
  RemoteEntity,
} from './federation-model';
import {
  deriveResolutionBase,
  detectMapMode,
  mergeDocumentMaps,
  resolveUrl,
} from './merge-document-maps';
import {
  aggregatePackageMeasures,
  attachBundleClaimIds,
  attachCopyIds,
  buildCanonicalProjection,
  deriveBundleClaims,
  deriveChunkGroups,
  deriveCopyGroupingFacets,
  derivePackageVerdicts,
  derivePoolFamilies,
  deriveResolutionClaims,
  deriveTagPools,
  materializeResolvedCopies,
  normalizeRegistryEvidence,
  resolveEffectiveConsumerBindings,
} from './resolution';

export function ingestSnapshot(snapshot: SnapshotV1): FederationModel {
  const pageUrl = snapshot.capture.pageUrl;
  const tags = snapshot.importMaps?.documentMaps ?? [];
  const mapMode = detectMapMode(tags);
  // Load-time-relative values (map targets, remote scope URLs) resolve
  // against the parse-time document base, not the capture URL — on an SPA
  // page `pushState` has moved `pageUrl` and `baseUrl` away from the base
  // the loader and the NF runtime already resolved against.
  const resolutionBase = deriveResolutionBase(
    tags,
    snapshot.importMaps?.effective ?? null,
    snapshot.capture.baseUrl,
    pageUrl,
  );
  const baseUrl = resolutionBase.url;
  const effectiveMap = mergeDocumentMaps(tags, baseUrl);

  const runtime = snapshot.runtime;
  const remotesRepo = runtime?.remotes ?? {};
  const chunksRepo = runtime?.sharedChunks ?? {};

  const remotes: RemoteEntity[] = Object.entries(remotesRepo).map(([name, remote]) => ({
    name,
    isHost: name === NF_HOST,
    scopeUrl: remote.scopeUrl,
    resolvedScopeUrl: resolveUrl(remote.scopeUrl, baseUrl),
    exposes: remote.exposes.map((expose): ExposeJoin => ({
      moduleName: expose.moduleName,
      file: expose.file,
      mapTarget: joinExpose(name, expose.moduleName, effectiveMap),
    })),
    integrity: remote.integrity,
  }));
  const scopeUrlByRemote = new Map(remotes.map((remote) => [remote.name, remote.resolvedScopeUrl]));
  const registryEvidence = normalizeRegistryEvidence(snapshot, { resolutionBase });
  const effectiveConsumerResolutions = resolveEffectiveConsumerBindings(registryEvidence, {
    resolutionBaseUrl: baseUrl,
    // Document tags are the merge ground truth; the shim map is only a
    // cross-check — plus the base-recovery oracle after SPA navigation.
    mapAvailable: snapshot.channels.domImportMaps.state === 'available',
    effectiveMap,
    consumerScopeUrlByRemote: scopeUrlByRemote,
  });
  const resolutionClaims = deriveResolutionClaims(registryEvidence, effectiveConsumerResolutions, {
    remoteScopeUrlByName: scopeUrlByRemote,
    hostRemote: NF_HOST,
  });
  const materializedCopies = materializeResolvedCopies(
    registryEvidence,
    effectiveConsumerResolutions,
    resolutionClaims,
    // URL-identified copy IDs are namespaced by capture identity.
    { snapshotIdentity: `${snapshot.capture.capturedAt}|${pageUrl}` },
  );
  const declarationResolutionClaims = attachCopyIds(
    resolutionClaims.declarationResolutionClaims,
    materializedCopies,
  );
  const canonicalChunkGroups = deriveChunkGroups(registryEvidence, chunksRepo);
  const bundleClaims = deriveBundleClaims(
    registryEvidence,
    resolutionClaims,
    materializedCopies,
    canonicalChunkGroups,
  );
  const resolvedCopies = attachBundleClaimIds(materializedCopies, bundleClaims);
  const tagPools = deriveTagPools(registryEvidence);
  const poolFamilies = derivePoolFamilies(
    registryEvidence,
    tagPools.tagPools,
    NF_HOST,
    runtime?.cacheState?.undecidedScopes ?? [],
  );
  const projectedRemotes = remotes.map(({ name, isHost, scopeUrl, resolvedScopeUrl }) => ({
    name,
    isHost,
    scopeUrl,
    resolvedScopeUrl,
  }));
  const resolutionProjection = buildCanonicalProjection({
    remotes: projectedRemotes,
    resolutions: effectiveConsumerResolutions,
    claims: { ...resolutionClaims, declarationResolutionClaims },
    copies: resolvedCopies,
    chunkGroups: canonicalChunkGroups,
    bundleClaims,
    packageMeasures: aggregatePackageMeasures(
      registryEvidence,
      declarationResolutionClaims,
      resolvedCopies,
    ),
    tagPools,
    copyGroupingFacets: deriveCopyGroupingFacets(
      registryEvidence,
      resolvedCopies,
      bundleClaims,
      tagPools.tagPools,
    ),
    poolFamilies,
    packageScopeVerdicts: derivePackageVerdicts(registryEvidence, {
      tagPools: tagPools.tagPools,
      poolFamilies,
      claims: declarationResolutionClaims,
      copies: resolvedCopies,
      resolutions: effectiveConsumerResolutions,
      bundleClaims,
      chunkGroups: canonicalChunkGroups,
      remotes: projectedRemotes,
      strictTagServing: servesStrictTags(snapshot.runtimeSource),
    }),
  });

  const importMapEntries: ImportMapEntryRow[] = [];
  for (const [specifier, target] of Object.entries(effectiveMap.imports)) {
    importMapEntries.push({
      specifier,
      target,
      scope: null,
      hasIntegrity: hasOwn(effectiveMap.integrity, target),
    });
  }
  for (const [scope, entries] of Object.entries(effectiveMap.scopes)) {
    for (const [specifier, target] of Object.entries(entries)) {
      importMapEntries.push({
        specifier,
        target,
        scope,
        hasIntegrity: hasOwn(effectiveMap.integrity, target),
      });
    }
  }

  return {
    provenance: {
      schemaVersion: snapshot.schemaVersion,
      pageUrl,
      capturedAt: snapshot.capture.capturedAt,
      collectorVersion: snapshot.capture.collectorVersion,
      generation: runtime?.generation ?? 'unknown',
      runtimeSource: snapshot.runtimeSource ?? null,
      cacheState: runtime?.cacheState ?? null,
      saveFailed: runtime?.cacheState === null,
    },
    coverage: deriveCaptureCoverage(runtime ?? null),
    channels: snapshot.channels,
    mapMode,
    effectiveMap,
    registryEvidence,
    effectiveConsumerResolutions,
    resolutionProjection,
    remotes,
    importMapEntries,
  };
}

/** Finds the map target for an expose via the naive `<remote>/<moduleName>` join. */
function joinExpose(
  remoteName: string,
  moduleName: string,
  effectiveMap: EffectiveMap,
): string | null {
  const wanted = collapseDotInfix(`${remoteName}/${moduleName}`);
  for (const [specifier, target] of Object.entries(effectiveMap.imports)) {
    if (collapseDotInfix(specifier) === wanted) {
      return target;
    }
  }
  for (const scopeImports of Object.values(effectiveMap.scopes)) {
    for (const [specifier, target] of Object.entries(scopeImports)) {
      if (collapseDotInfix(specifier) === wanted) {
        return target;
      }
    }
  }
  return null;
}

function collapseDotInfix(specifier: string): string {
  return specifier.replace(/\/\.\//g, '/');
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}
