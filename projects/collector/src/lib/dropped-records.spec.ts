/**
 * Every registry record the collector drops leaves exactly one collection error (UI-10). These run
 * through the web-storage path, where the host projects the raw registry; on the globalThis path the
 * in-page probe drops a non-object record before the host sees it.
 */
import { describe, expect, it } from 'vitest';
import { PASSIVE_PROBE_SOURCE } from './passive-probe';
import { mapProbeResult } from './snapshot-mapper';
import { STORAGE_PROBE_SOURCE } from './storage-probe';
import type { SnapshotV1 } from '../../../devtools-bridge/src/lib/snapshot-v1';
import { evaluateProbe, makeBarePage, makeCounters, makeStorage } from '../testing/fixture-pages';

const CAPTURED_AT = '2026-12-03T00:00:00.000Z';

function captureLocalStorage(registry: Record<string, unknown>): SnapshotV1 {
  const items = Object.fromEntries(
    Object.entries(registry).map(([key, value]) => [
      `__NATIVE_FEDERATION__.${key}`,
      JSON.stringify(value),
    ]),
  );
  const counters = makeCounters();
  const page = makeBarePage({
    localStorage: makeStorage(counters, 'l', items),
    sessionStorage: makeStorage(counters, 's', {}),
    __NF_ORCHESTRATOR__: {
      storage: {
        __NATIVE_FEDERATION__: {
          version: '4.10.0',
          type: 'localStorage',
          namespace: '__NATIVE_FEDERATION__',
          keys: [],
        },
      },
    },
  });
  return mapProbeResult(
    evaluateProbe(PASSIVE_PROBE_SOURCE, page),
    null,
    { capturedAt: CAPTURED_AT },
    evaluateProbe(STORAGE_PROBE_SOURCE, page),
  );
}

const MFE1 = { scopeUrl: 'https://lab.example/mfe1/', exposes: [], integrity: {} };

const participant = {
  name: 'mfe1',
  requiredVersion: '^7.8.0',
  strictVersion: false,
  cached: true,
  file: 'rxjs.js',
};

function shared(version: unknown): Record<string, unknown> {
  return { __GLOBAL__: { rxjs: { dirty: false, versions: [version] } } };
}

const codesOf = (snapshot: SnapshotV1) => snapshot.errors.map((error) => error.code);

describe('dropped registry records', () => {
  it('reports a remote that is not an object', () => {
    const snapshot = captureLocalStorage({ remotes: { mfe1: MFE1, broken: 7 } });

    expect(Object.keys(snapshot.runtime!.remotes)).toEqual(['mfe1']);
    expect(codesOf(snapshot)).toEqual(['record-invalid']);
    expect(snapshot.runtime!.coverage).toEqual({ remotes: { partial: ['broken'] } });
  });

  it('reports an expose that is not an object, once', () => {
    const snapshot = captureLocalStorage({
      remotes: { mfe1: { ...MFE1, exposes: ['./App', { moduleName: './B', file: 'b.js' }] } },
    });

    expect(snapshot.runtime!.remotes['mfe1'].exposes).toEqual([
      { moduleName: './B', file: 'b.js' },
    ]);
    expect(codesOf(snapshot)).toEqual(['record-invalid']);
  });

  it('reports a shared version and a participant that are not objects', () => {
    const versions = captureLocalStorage({
      remotes: { mfe1: MFE1 },
      'shared-externals': shared('7.8.1'),
    });
    expect(versions.runtime!.sharedExternals['__GLOBAL__']['rxjs'].versions).toEqual([]);
    expect(codesOf(versions)).toEqual(['record-invalid']);

    const participants = captureLocalStorage({
      remotes: { mfe1: MFE1 },
      'shared-externals': shared({
        tag: '7.8.1',
        action: 'share',
        host: false,
        remotes: [participant, null],
      }),
    });
    expect(
      participants.runtime!.sharedExternals['__GLOBAL__']['rxjs'].versions[0].remotes,
    ).toHaveLength(1);
    expect(codesOf(participants)).toEqual(['record-invalid']);
  });

  it('reports a shared package and a scoped package that are not objects', () => {
    const snapshot = captureLocalStorage({
      remotes: { mfe1: MFE1 },
      'shared-externals': { __GLOBAL__: { rxjs: 'shared' } },
      'scoped-externals': { mfe1: { lodash: '4.17.21' } },
    });

    expect(snapshot.runtime!.sharedExternals).toEqual({ __GLOBAL__: {} });
    expect(snapshot.runtime!.scopedExternals).toEqual({ mfe1: {} });
    expect(codesOf(snapshot)).toEqual(['record-invalid', 'record-invalid']);
  });

  it.each([
    ['shared-externals', { __GLOBAL__: 5 }],
    ['scoped-externals', { mfe1: 'x' }],
    ['shared-chunks', { p: 5 }],
  ])('reports a %s scope that is not an object', (repository, value) => {
    const snapshot = captureLocalStorage({ remotes: { mfe1: MFE1 }, [repository]: value });

    expect(codesOf(snapshot)).toEqual(['record-invalid']);
    expect(snapshot.runtime!.coverage).toEqual({
      [repository]: { partial: Object.keys(value) },
    });
  });

  it('keeps reporting incomplete records once each', () => {
    const snapshot = captureLocalStorage({
      remotes: { mfe1: MFE1, noScope: { exposes: [], integrity: {} } },
      'shared-externals': shared({ action: 'share', host: false, remotes: [] }),
    });

    expect(codesOf(snapshot).sort()).toEqual(['external-version-incomplete', 'remote-incomplete']);
  });
});

describe('cache-state', () => {
  const capture = (cacheState?: unknown) =>
    captureLocalStorage({
      remotes: { mfe1: MFE1 },
      ...(cacheState === undefined ? {} : { 'cache-state': cacheState }),
    });

  it('is absent without the key', () => {
    const snapshot = capture();
    expect('cacheState' in snapshot.runtime!).toBe(false);
    expect(snapshot.errors).toEqual([]);
  });

  it('is null after a failed save', () => {
    expect(capture(null).runtime!.cacheState).toBeNull();
  });

  it('keeps a stored state', () => {
    expect(capture({ version: '4.10.0', undecidedScopes: ['ng21'] }).runtime!.cacheState).toEqual({
      version: '4.10.0',
      undecidedScopes: ['ng21'],
    });
  });

  it('reports a stored state without a version and leaves it out', () => {
    const snapshot = capture({ undecidedScopes: [] });
    expect('cacheState' in snapshot.runtime!).toBe(false);
    expect(codesOf(snapshot)).toEqual(['cache-state-incomplete']);
  });
});
