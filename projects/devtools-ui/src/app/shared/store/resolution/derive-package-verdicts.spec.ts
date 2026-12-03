/**
 * Package verdicts (packages-verdicts Task 2): the resolver's decision per
 * declaration, read from the stored row action, plus a semver re-check that
 * separates a reused shared version from one a non-strict range rejects.
 * Expectations follow the stored rows in the Task 1 log's evidence table.
 */
import { describe, expect, it } from 'vitest';
import { FIXTURES, NF_HOST, type FixtureId, type SnapshotV1 } from 'devtools-bridge';

import { ingestSnapshot } from '../ingest';
import type { PackageScopeVerdicts } from './verdict-model';

const verdictsOf = (snapshot: SnapshotV1) =>
  ingestSnapshot(snapshot).resolutionProjection.packageScopeVerdicts;
const entry = (id: FixtureId, scope: string, pkg: string): PackageScopeVerdicts =>
  verdictsOf(FIXTURES[id]).find((v) => v.shareScope === scope && v.packageName === pkg)!;
const byRemote = (verdicts: PackageScopeVerdicts) =>
  Object.fromEntries(verdicts.declarations.map((d) => [d.participant, d]));

const KIT = '@nf-lab/kit';

describe('derivePackageVerdicts — verdicts from stored rows', () => {
  it('T2-AC-01 out-of-range-nonstrict: only the non-strict mismatch runs out of range', () => {
    const kit = entry('out-of-range-nonstrict', '__GLOBAL__', KIT);
    expect(kit.electedTag).toBe('2.0.0');
    expect(byRemote(kit)).toMatchObject({
      [NF_HOST]: { verdict: 'provides', runsTag: '2.0.0' },
      mfe3: { verdict: 'same-version', runsTag: '2.0.0' },
      // ^1.0.0 rejects 2.0.0 and is not strict: stored `skip`, runs the elected tag anyway.
      mfe1: { verdict: 'out-of-range', acceptsElected: false, runsTag: '2.0.0' },
      mfe2: { verdict: 'own-copy', acceptsElected: false, runsTag: '1.3.0' },
    });
    const outOfRange = verdictsOf(FIXTURES['out-of-range-nonstrict'])
      .flatMap((v) => v.declarations)
      .filter((d) => d.verdict === 'out-of-range');
    expect(outOfRange.map((d) => d.participant)).toEqual(['mfe1']);
  });

  it('T2-AC-02 scope-isolation: the strict mismatch keeps its own copy, its version scoped', () => {
    const [lib] = verdictsOf(FIXTURES['scope-isolation']).filter((v) => v.declarations.length > 1);
    const own = lib.declarations.filter((d) => d.verdict === 'own-copy');
    expect(own).toHaveLength(1);
    expect(lib.versions.find((v) => v.tag === own[0].tag)?.status).toBe('scoped');
  });

  it('T2-AC-03 strict-scope: no election, every version shared side by side', () => {
    const strict = verdictsOf(FIXTURES['strict-scope']).filter((v) => v.shareScope === 'strict');
    expect(strict.length).toBeGreaterThan(0);
    for (const scope of strict) {
      expect(scope.electedTag).toBeNull();
      expect(scope.versions.every((v) => v.status === 'shared')).toBe(true);
      expect(
        scope.declarations.every((d) => ['provides', 'same-version'].includes(d.verdict)),
      ).toBe(true);
    }
  });

  it('T2-AC-04 an unreadable range yields unknown, never out-of-range', () => {
    const snapshot = structuredClone(FIXTURES['out-of-range-nonstrict']) as SnapshotV1;
    const kit = (snapshot.runtime as any).sharedExternals['__GLOBAL__'][KIT];
    const mfe1 = kit.versions.flatMap((v: any) => v.remotes).find((r: any) => r.name === 'mfe1');
    mfe1.requiredVersion = 'not a range';
    const verdicts = verdictsOf(snapshot).find((v) => v.packageName === KIT)!;
    expect(byRemote(verdicts)['mfe1']).toMatchObject({ verdict: 'unknown', acceptsElected: null });
  });

  it('T2-AC-05 verdicts agree with the Pools matrix on every pool fixture', () => {
    const poolFixtures: FixtureId[] = [
      'pooling-anchor',
      'pool-tag-coherent',
      'pool-tag-islanded',
      'pool-tag-anchored',
      'pool-showcase',
      'pool-portfolio',
    ];
    let compared = 0;
    for (const id of poolFixtures) {
      const projection = ingestSnapshot(FIXTURES[id]).resolutionProjection;
      for (const family of projection.poolFamilies) {
        const pool = projection.tagPools.find((p) => p.id === family.poolId)!;
        for (const row of family.statusMatrix.bands.flatMap((band) => band.rows)) {
          row.cells.forEach((cell, index) => {
            if (cell === null) return;
            const verdicts = projection.packageScopeVerdicts.find(
              (v) =>
                v.shareScope === pool.shareScope &&
                v.packageName === family.members[index].packageName,
            )!;
            const record = verdicts.declarations.find((d) => d.participant === row.remote)!;
            expect(record.acceptsElected, `${id} ${row.remote}`).toBe(cell.acceptsShared);
            if (cell.state === 'rejected') expect(record.verdict).not.toBe('reuses-shared');
            compared += 1;
          });
        }
      }
    }
    expect(compared).toBeGreaterThan(20);
  });
});

describe('derivePackageVerdicts — version statuses', () => {
  // Orchestrator 4.8 borrows no entrypoint: a remote the shared build does not cover runs its own copy.
  it('fallback-uncovered: remotes whose secondaries the shared version lacks keep their own copies', () => {
    const kit = entry('fallback-uncovered', '__GLOBAL__', KIT);
    expect(kit.versions.map((v) => `${v.tag}:${v.status}`)).toEqual([
      '1.4.0:shared',
      '1.3.0:scoped',
      '1.2.0:scoped',
    ]);
    expect(byRemote(kit)).toMatchObject({
      mfe1: { verdict: 'own-copy', runsTag: '1.2.0' },
      mfe2: { verdict: 'own-copy', runsTag: '1.3.0' },
    });
  });

  it('merged-entrypoints: same version, but mfe1 adds secondaries, so it keeps its own copy', () => {
    const kit = entry('merged-entrypoints', '__GLOBAL__', KIT);
    expect(kit.versions).toHaveLength(1);
    expect(kit.versions[0]).toMatchObject({ tag: '1.2.0', status: 'shared' });
    expect(kit.versions[0].copyIds).toHaveLength(2);
    expect(byRemote(kit)).toMatchObject({
      [NF_HOST]: { verdict: 'provides' },
      mfe1: { verdict: 'own-copy' },
    });
  });

  it('multi-scope: each scope elects on its own; strict elects none', () => {
    const kits = verdictsOf(FIXTURES['multi-scope']).filter((v) => v.packageName === KIT);
    expect(kits.map((v) => `${v.shareScope}:${v.electedTag}`).sort()).toEqual([
      '__GLOBAL__:1.4.0',
      'strict:null',
      'team-a:1.3.0',
    ]);
    const teamA = kits.find((v) => v.shareScope === 'team-a')!;
    expect(byRemote(teamA)).toMatchObject({
      mfe2: { verdict: 'provides' },
      mfe3: { verdict: 'reuses-shared', runsTag: '1.3.0' },
    });
  });

  // Orchestrator 4.8 (#113) serves strict 1.2.0 from the host's build and runs mfe1, whose
  // secondaries that build lacks, from its own. The record keeps one share row; the map shows it.
  it('strict-uncovered: a shipper the strict tag serving build does not cover runs its own copy', () => {
    const kit = entry('strict-uncovered', 'strict', KIT);
    expect(byRemote(kit)).toMatchObject({
      [NF_HOST]: { verdict: 'provides', reason: null },
      mfe2: { verdict: 'same-version', reason: null },
      mfe3: { verdict: 'provides', reason: null },
      mfe1: {
        verdict: 'own-copy',
        reason: {
          decidedBy: 'package',
          build: NF_HOST,
          miss: { kind: 'coverage', missing: [`${KIT}/table`, `${KIT}/dialog`] },
          storedCause: null,
        },
      },
    });
    const version = kit.versions.find((v) => v.tag === '1.2.0')!;
    expect(version.status).toBe('shared');
    expect(version.merged).toBe(false);
  });

  // `strictTagScopes` (4.8+) serves a strict tag from the record named after the package, whether or
  // not its copy lists the root. Here a dense mfe1 names `lib` for `lib/sub` only, and mfe2's flat
  // `lib/other` comes first in record order; each scope maps its remote's own file.
  const strictSeed = (orchestratorVersion: string | null): SnapshotV1 => {
    const declaration = (name: string, specifier: string, file: string) => ({
      name,
      requiredVersion: '1.0.0',
      strictVersion: true,
      file: null,
      entries: { [specifier]: file },
      cached: true,
      bundle: null,
      servedFiles: [{ entry: specifier, file }],
      generation: 'v4.5' as const,
    });
    const shareRow = (remote: ReturnType<typeof declaration> & { dense?: true }) => ({
      dirty: false,
      versions: [{ tag: '1.0.0', action: 'share' as const, host: false, remotes: [remote] }],
    });
    return {
      schemaVersion: 1,
      capture: {
        pageUrl: 'https://seed.example/',
        capturedAt: '2026-12-03T00:00:00.000Z',
        mode: 'passive',
        collectorVersion: 'seed/1',
      },
      channels: {
        nativeFederationGlobals: { state: 'available' },
        domImportMaps: { state: 'available' },
        importShim: { state: 'unavailable', reason: 'seed: no shim' },
      },
      runtimeSource: {
        storage: 'globalThis',
        namespace: '__NATIVE_FEDERATION__',
        orchestratorVersion,
        otherNamespaces: [],
      },
      runtime: {
        remotes: {
          [NF_HOST]: { scopeUrl: 'https://seed.example/', exposes: [], integrity: {} },
          mfe1: { scopeUrl: 'https://seed.example/mfe1/', exposes: [], integrity: {} },
          mfe2: { scopeUrl: 'https://seed.example/mfe2/', exposes: [], integrity: {} },
        },
        scopedExternals: {},
        sharedExternals: {
          strict: {
            'lib/other': shareRow(declaration('mfe2', 'lib/other', 'other.js')),
            lib: shareRow({ ...declaration('mfe1', 'lib/sub', 'sub.js'), dense: true }),
          },
        },
        sharedChunks: {},
        generation: 'v4.5',
      },
      importMaps: {
        documentMaps: [
          {
            kind: 'importmap',
            parsed: true,
            importCount: 0,
            scopeCount: 2,
            imports: [],
            scopes: [
              { scope: './mfe1/', imports: [{ specifier: 'lib/sub', target: './mfe1/sub.js' }] },
              {
                scope: './mfe2/',
                imports: [{ specifier: 'lib/other', target: './mfe2/other.js' }],
              },
            ],
            integrity: {},
          },
        ],
        effective: null,
      },
      errors: [],
    };
  };
  const strictOther = (orchestratorVersion: string | null) =>
    byRemote(
      verdictsOf(strictSeed(orchestratorVersion)).find(
        (v) => v.shareScope === 'strict' && v.packageName === 'lib/other',
      )!,
    )['mfe2'];

  it('strict (4.8+): the record named after the package leads, even without the root entry', () => {
    expect(strictOther('4.8.0')).toMatchObject({
      verdict: 'own-copy',
      reason: {
        decidedBy: 'package',
        build: 'mfe1',
        miss: { kind: 'coverage', missing: ['lib/other'] },
        storedCause: null,
      },
    });
  });

  // 4.7 has no strict tag serving: `processshareScope` maps each record's share row by itself.
  // The same versions as Pools' 4.7 warning (pools-view-model.spec.ts), so the two tabs agree.
  it.each(['4.7.0', 'v4.7.0', '4.7.3'])('strict (%s): each record serves itself', (version) => {
    expect(strictOther(version)).toMatchObject({ verdict: 'provides', reason: null });
  });

  // 'dev' and a missing version name no release and count as current; a 4.8 prerelease is 4.8.
  it.each(['dev', '4.8.0-rc.1', null])('strict (%s): served as 4.8', (version) => {
    expect(strictOther(version)).toMatchObject({ verdict: 'own-copy' });
  });

  // Before 4.8 the strict map stitched entrypoints; no shipper resolves to its own copy there.
  it('strict-scope (4.6): no strict shipper reads as falling back', () => {
    const strict = verdictsOf(FIXTURES['strict-scope']).filter((v) => v.shareScope === 'strict');
    expect(strict.flatMap((v) => v.declarations).filter((d) => d.verdict === 'own-copy')).toEqual(
      [],
    );
  });

  it('lists every registered tag semver descending', () => {
    const kit = entry('out-of-range-nonstrict', '__GLOBAL__', KIT);
    expect(kit.versions.map((v) => `${v.tag}:${v.status}`)).toEqual([
      '2.0.0:shared',
      '1.3.0:scoped',
      '1.2.0:skipped',
    ]);
  });
});

describe('derivePackageVerdicts — build surface', () => {
  it('T3-AC-01 merged-entrypoints: two builds of 1.2.0, mfe1 keeping its secondaries', () => {
    const [version] = entry('merged-entrypoints', '__GLOBAL__', KIT).versions;
    expect(version.builds.map((b) => [b.sourceRemote, [...b.specifiers].sort()])).toEqual([
      ['mfe1', [KIT, `${KIT}/dialog`, `${KIT}/table`]],
      [NF_HOST, [KIT]],
    ]);
  });

  // 4.8 records a serving build, so the host's copy alone serves the shared 1.2.0.
  it('T3-AC-02 merged-entrypoints: a scoped copy of the shared tag is no merge', () => {
    const [version] = entry('merged-entrypoints', '__GLOBAL__', KIT).versions;
    expect(version.merged).toBe(false);
    expect(version.builds.map((b) => [b.sourceRemote, b.fromShareRow])).toEqual([
      ['mfe1', false],
      [NF_HOST, true],
    ]);
  });

  it('T3-AC-04 SRI per entry file follows the effective map', () => {
    const projection = ingestSnapshot(FIXTURES['frankenstein-live']).resolutionProjection;
    const files = projection.packageScopeVerdicts.flatMap((v) =>
      v.versions.flatMap((version) => version.builds.flatMap((b) => b.entryFiles)),
    );
    expect(files.length).toBeGreaterThan(0);
    const mapped = new Map<string, boolean>();
    for (const copy of projection.copies) {
      for (const url of Object.values(copy.entrypoints)) mapped.set(url, false);
    }
    for (const file of files) expect(mapped.has(file.url)).toBe(true);
    expect(files.some((f) => f.hasIntegrity)).toBe(true);
  });

  it('dense-chunking-only: the bundle chunks ride with their build, resolved to URLs', () => {
    const builds = verdictsOf(FIXTURES['dense-chunking-only']).flatMap((v) =>
      v.versions.flatMap((version) => version.builds),
    );
    const chunks = builds.flatMap((b) => b.chunkFiles);
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((c) => c.url?.startsWith('http://localhost:4300/'))).toBe(true);
  });
});

// pools-v48 Task 6: why a declaration is off the global map, against orchestrator 4.8 records.
describe('derivePackageVerdicts — placement reasons (pools-v48 T6)', () => {
  it('T6-AC-01 fallback-uncovered: the serving build lacks every secondary the remote ships', () => {
    const kit = entry('fallback-uncovered', '__GLOBAL__', KIT);
    expect(kit.servingBuild).toBe(NF_HOST);
    expect(byRemote(kit)['mfe2'].reason).toEqual({
      decidedBy: 'package',
      build: NF_HOST,
      miss: {
        kind: 'coverage',
        missing: [`${KIT}/charts`, `${KIT}/charts/legend`, `${KIT}/date-picker`],
      },
      storedCause: null,
    });
  });

  it('out-of-range-nonstrict: a strict range that rejects the serving tag', () => {
    expect(
      byRemote(entry('out-of-range-nonstrict', '__GLOBAL__', KIT))['mfe2'].reason,
    ).toMatchObject({
      decidedBy: 'package',
      miss: {
        kind: 'range',
        rejections: [{ tag: '2.0.0', requiredVersion: '^1.0.0', strict: true }],
      },
    });
  });

  it('T6-AC-02 a pooled own copy carries the pool reason, not a strict-range guess', () => {
    const core = entry('pool-uncovered-gap', '__GLOBAL__', '@nf-lab/ui-core');
    expect(byRemote(core)['mfe1']).toMatchObject({
      verdict: 'own-copy',
      acceptsElected: true,
      reason: {
        decidedBy: 'pool',
        build: NF_HOST,
        miss: { kind: 'coverage', missing: ['@nf-lab/ui-core/testing'] },
        storedCause: 'uncovered',
      },
    });
  });

  it('a subpool member runs its owner build, with the pool reason', () => {
    const dom = entry('pool-showcase', '__GLOBAL__', '@nf-lab/ui-dom');
    expect(byRemote(dom)['catalog']).toMatchObject({
      verdict: 'subpool',
      subpoolOf: 'admin',
      reason: { decidedBy: 'pool', miss: { kind: 'coverage', missing: ['@nf-lab/ui-dom'] } },
    });
  });

  it('own-tag-out-of-range: a range that excludes its own version still accepts it', () => {
    const kit = entry('own-tag-out-of-range', '__GLOBAL__', KIT);
    expect(byRemote(kit)[NF_HOST]).toMatchObject({
      requiredVersion: '^2.0.0',
      acceptsElected: true,
    });
    expect(kit.declarations.every((d) => d.verdict !== 'out-of-range')).toBe(true);
  });
});
