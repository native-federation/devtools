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
import { STORAGE_PROBE_SOURCE } from './storage-probe';
import type { SnapshotV1 } from '../../../devtools-bridge/src/lib/snapshot-v1';
import { evaluateProbe, makeBarePage, makeCounters, makeStorage } from '../testing/fixture-pages';

const CAPTURED_AT = '2026-12-03T00:00:00.000Z';

type Shape = 'scalar' | { array: Shape } | { map: Shape } | { record: Record<string, Shape> };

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
      return 'scalar';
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
    case 'boolean':
      return 'scalar';
    case 'integrity':
      return { map: 'scalar' };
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
  });
});
