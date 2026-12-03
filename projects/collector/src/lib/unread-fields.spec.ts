/**
 * Fields the orchestrator writes that this build does not read. The probe's inline schemas and the
 * host's REPOSITORY_SCHEMAS are hand-synced copies; the parity spec pins them to the same fields per
 * repository, so a field added on one side only fails here instead of being dropped silently. The
 * count specs run end to end through the real probes and the mapper, for both read paths: the probe
 * drops unread fields in the page (globalThis), the host drops them from web-storage items.
 */
import { describe, expect, it } from 'vitest';
import { PASSIVE_PROBE_SOURCE } from './passive-probe';
import { REPOSITORY_SCHEMAS, type SchemaNode } from './runtime-schema';
import { mapProbeResult } from './snapshot-mapper';
import { COLLECTOR_VERSION } from './constants';
import { STORAGE_PROBE_SOURCE } from './storage-probe';
import type { SnapshotV1 } from '../../../devtools-bridge/src/lib/snapshot-v1';
import { evaluateProbe, makeBarePage, makeCounters, makeStorage } from '../testing/fixture-pages';

const CAPTURED_AT = '2026-12-03T00:00:00.000Z';

type Shape = string | { array: Shape } | { map: Shape } | { record: Record<string, Shape> };

// The probe source declares its schemas as plain statements between these two markers.
function probeRepositorySchemas(): Record<string, unknown> {
  const schemas = PASSIVE_PROBE_SOURCE.slice(
    PASSIVE_PROBE_SOURCE.indexOf('const schemas = {};'),
    PASSIVE_PROBE_SOURCE.indexOf('const project = '),
  );
  const repositoryStart = PASSIVE_PROBE_SOURCE.indexOf('const repositorySchemas = {');
  const repositories = PASSIVE_PROBE_SOURCE.slice(
    repositoryStart,
    PASSIVE_PROBE_SOURCE.indexOf('};', repositoryStart) + 2,
  );
  return new Function(`${schemas}\n${repositories}\nreturn repositorySchemas;`)();
}

function probeShape(node: any): Shape {
  switch (node.type) {
    case 'scalar':
      return node.kind;
    case 'array':
      return { array: probeShape(node.item) };
    case 'map':
      return { map: probeShape(node.value) };
    default:
      return {
        record: Object.fromEntries(
          Object.entries(node.fields).map(([key, field]) => [key, probeShape(field)]),
        ),
      };
  }
}

// The host types URLs and integrity maps more finely; the probe reads both as strings.
function hostShape(node: SchemaNode): Shape {
  switch (node.type) {
    case 'string':
    case 'url':
      return 'string';
    case 'boolean':
      return 'boolean';
    case 'integrity':
      return { map: 'string' };
    case 'array':
      return { array: hostShape(node.item) };
    case 'map':
      return { map: hostShape(node.value) };
    case 'record':
      return {
        record: Object.fromEntries(
          Object.entries(node.fields).map(([key, field]) => [key, hostShape(field)]),
        ),
      };
  }
}

// A 4.10 registry: `preload` on the shared external, `chunks` on an expose, `dev` on a participant.
function registry(): Record<string, unknown> {
  return {
    remotes: {
      mfe1: {
        scopeUrl: 'https://lab.example/mfe1/',
        exposes: [{ moduleName: './App', file: 'App.js', chunks: ['chunk-1.js'] }],
        integrity: {},
      },
    },
    'shared-externals': {
      __GLOBAL__: {
        rxjs: {
          dirty: false,
          preload: true,
          versions: [
            {
              tag: '7.8.1',
              action: 'share',
              host: false,
              remotes: [
                {
                  name: 'mfe1',
                  requiredVersion: '^7.8.0',
                  strictVersion: false,
                  cached: true,
                  file: 'rxjs.js',
                  dev: true,
                },
              ],
            },
          ],
        },
      },
    },
  };
}

function captureGlobal(registry: Record<string, unknown>): SnapshotV1 {
  const page = makeBarePage({ __NATIVE_FEDERATION__: registry });
  return mapProbeResult(evaluateProbe(PASSIVE_PROBE_SOURCE, page), null, {
    capturedAt: CAPTURED_AT,
  });
}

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

describe('probe and host schemas', () => {
  it('name the same fields per repository', () => {
    const probe = probeRepositorySchemas();
    expect(Object.keys(probe).sort()).toEqual(Object.keys(REPOSITORY_SCHEMAS).sort());
    for (const [name, schema] of Object.entries(REPOSITORY_SCHEMAS)) {
      expect(probeShape(probe[name]), name).toEqual(hostShape(schema));
    }
  });
});

describe('unread registry fields', () => {
  it('counts the fields a globalThis registry carries that the probe does not read', () => {
    const coverage = captureGlobal(registry()).runtime?.coverage;
    expect(coverage).toEqual({
      remotes: { partial: [], unread: ['chunks'] },
      'shared-externals': { partial: [], unread: ['dev', 'preload'] },
    });
  });

  it('counts them for a web-storage registry, which the host projects', () => {
    expect(captureLocalStorage(registry()).runtime?.coverage).toEqual({
      remotes: { partial: [], unread: ['chunks'] },
      'shared-externals': { partial: [], unread: ['dev', 'preload'] },
    });
  });

  it('keeps every read field and reports nothing for a registry it reads in full', () => {
    const snapshot = captureGlobal({
      remotes: { mfe1: { scopeUrl: 'https://lab.example/mfe1/', exposes: [], integrity: {} } },
    });
    expect(snapshot.runtime?.coverage).toEqual({});
    expect(snapshot.runtime?.remotes['mfe1'].scopeUrl).toBe('https://lab.example/mfe1/');
  });

  it('names at most 16 distinct fields per repository', () => {
    const extra = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`field${i}`, true]));
    const snapshot = captureGlobal({
      remotes: {
        mfe1: { scopeUrl: 'https://lab.example/mfe1/', exposes: [], integrity: {}, ...extra },
      },
    });
    expect(snapshot.runtime?.coverage?.remotes?.unread).toHaveLength(16);
    expect(snapshot.runtime?.coverage?.remotes?.unreadTruncated).toBe(true);
  });

  it('stops listing keys at the per-repository entry budget', () => {
    // 64 distinct records of 1000 known-length keys each: 64 000 keys > 16 384.
    const exposes = Array.from({ length: 64 }, (_, record) => ({
      moduleName: './A',
      file: 'a.js',
      ...Object.fromEntries(
        Array.from({ length: 1000 }, (_, key) => [`${'x'.repeat(60)}${record}-${key}`, 1]),
      ),
    }));
    const coverage = captureGlobal({
      remotes: { mfe1: { scopeUrl: 'https://lab.example/mfe1/', exposes, integrity: {} } },
    }).runtime?.coverage;
    expect(coverage?.remotes?.unreadTruncated).toBe(true);
  });
});

describe('unread registry fields on a hostile page', () => {
  function proxied(target: Record<string, unknown>, traps: Record<string, number>) {
    return new Proxy(target, {
      ownKeys(object) {
        traps['ownKeys'] = (traps['ownKeys'] ?? 0) + 1;
        return Reflect.ownKeys(object);
      },
      getOwnPropertyDescriptor(object, key) {
        traps['getOwnPropertyDescriptor'] = (traps['getOwnPropertyDescriptor'] ?? 0) + 1;
        return Reflect.getOwnPropertyDescriptor(object, key);
      },
    });
  }

  const remotesWith = (expose: object, slots = 1) => ({
    remotes: {
      mfe1: {
        scopeUrl: 'https://lab.example/mfe1/',
        exposes: Array.from({ length: slots }, () => expose),
        integrity: {},
      },
    },
  });

  // Reviewer case: one many-keyed record reused in every slot used to cost one key listing per slot
  // (about 7 minutes for 100k keys in 4 × 4096 slots); now each record is listed once.
  it('lists a record reused in every array slot once', () => {
    const traps: Record<string, number> = {};
    const record: Record<string, unknown> = { moduleName: './A', file: 'a.js' };
    for (let key = 0; key < 2000; key += 1) record[`${'k'.repeat(65)}${key}`] = 1;
    const snapshot = captureGlobal(remotesWith(proxied(record, traps), 4096));

    expect(traps['ownKeys']).toBe(1);
    expect(snapshot.runtime?.remotes['mfe1'].exposes).toHaveLength(4096);
    expect(snapshot.runtime?.coverage).toEqual({});
  });

  it('reads a proxied record through its traps without firing getters', () => {
    const traps: Record<string, number> = {};
    let getterCalls = 0;
    const target: Record<string, unknown> = { moduleName: './A', file: 'a.js' };
    Object.defineProperty(target, 'preload', {
      enumerable: true,
      get() {
        getterCalls += 1;
        return true;
      },
    });
    const snapshot = captureGlobal(remotesWith(proxied(target, traps)));

    expect(getterCalls).toBe(0);
    expect(traps['ownKeys']).toBeGreaterThan(0);
    expect(traps['getOwnPropertyDescriptor']).toBeGreaterThan(0);
    expect(snapshot.runtime?.coverage?.remotes?.unread).toEqual(['preload']);
  });

  it('contains a throwing ownKeys trap: the record still projects, nothing is reported', () => {
    const expose = new Proxy(
      { moduleName: './A', file: 'a.js', preload: true },
      {
        ownKeys() {
          throw new Error('hostile ownKeys');
        },
      },
    );
    const snapshot = captureGlobal(remotesWith(expose));

    expect(snapshot.runtime?.remotes['mfe1'].exposes).toEqual([
      { moduleName: './A', file: 'a.js' },
    ]);
    expect(snapshot.runtime?.coverage).toEqual({});
  });

  it('keeps only safe string names of at most 64 characters', () => {
    const expose: Record<string | symbol, unknown> = { moduleName: './A', file: 'a.js' };
    expose[Symbol('hidden')] = 1;
    Object.defineProperty(expose, '__proto__', { value: 1, enumerable: true });
    expose['constructor'] = 1;
    expose['prototype'] = 1;
    expose['bad\u0001key'] = 1;
    expose['a'.repeat(64)] = 1;
    expose['b'.repeat(65)] = 1;
    const snapshot = captureGlobal(remotesWith(expose));

    expect(snapshot.runtime?.coverage?.remotes?.unread).toEqual(['a'.repeat(64)]);
  });

  it('drops names longer than 64 characters from an untrusted probe result', () => {
    const page = makeBarePage({
      __NATIVE_FEDERATION__: remotesWith({ moduleName: './A', file: 'a.js' }),
    });
    const raw = evaluateProbe(PASSIVE_PROBE_SOURCE, page) as any;
    raw.globals.nativeFederation.repositories.remotes.unread = Array.from(
      { length: 40 },
      (_, index) => `${'n'.repeat(500)}${index}`,
    );
    const snapshot = mapProbeResult(raw, null, { capturedAt: CAPTURED_AT });

    expect(snapshot.capture.collectorVersion).toBe(COLLECTOR_VERSION);
    expect(snapshot.runtime?.coverage).toEqual({});
  });

  // A large registry can exhaust the scan budget on known fields: no names, but the count is open.
  it('reports a truncated scan that found no names', () => {
    const page = makeBarePage({
      __NATIVE_FEDERATION__: remotesWith({ moduleName: './A', file: 'a.js' }),
    });
    const raw = evaluateProbe(PASSIVE_PROBE_SOURCE, page) as any;
    raw.globals.nativeFederation.repositories.remotes.unreadTruncated = true;
    const snapshot = mapProbeResult(raw, null, { capturedAt: CAPTURED_AT });

    expect(snapshot.runtime?.coverage).toEqual({
      remotes: { partial: [], unreadTruncated: true },
    });
  });

  // Map and Set resolve in the page's realm; a replaced one must cost the cache, not the capture.
  it.each([
    [
      'constructors that throw',
      () => {
        throw new Error('hostile');
      },
    ],
    [
      'instances whose methods throw',
      function () {
        return {
          get: () => {
            throw new Error('hostile');
          },
          set: () => {
            throw new Error('hostile');
          },
          has: () => {
            throw new Error('hostile');
          },
          add: () => {
            throw new Error('hostile');
          },
        };
      },
    ],
    [
      'instances without methods',
      function () {
        return {};
      },
    ],
  ])('survives a page whose Map and Set are %s', (_, shim) => {
    const snapshot = mapProbeResult(
      evaluateProbe(
        PASSIVE_PROBE_SOURCE,
        makeBarePage({
          Map: shim,
          Set: shim,
          __NATIVE_FEDERATION__: registry(),
        }),
      ),
      null,
      { capturedAt: CAPTURED_AT },
    );

    expect(snapshot.channels.nativeFederationGlobals).toEqual({ state: 'available' });
    expect(snapshot.runtime?.coverage).toEqual({
      remotes: { partial: [], unread: ['chunks'] },
      'shared-externals': { partial: [], unread: ['dev', 'preload'] },
    });
    expect(snapshot.errors).toEqual([]);
  });
});
