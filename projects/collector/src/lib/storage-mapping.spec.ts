/**
 * Runtime source matrix, end to end through the real probes and the gate:
 * descriptor × {globalThis, custom namespace, local, session, custom},
 * no descriptor (nothing read, whatever the page holds), and hostile storage
 * contents (invalid JSON, oversized item, accessor item, mismatched
 * storage probe result).
 */
import { describe, expect, it } from 'vitest';
import { PASSIVE_PROBE_SOURCE } from './passive-probe';
import { NO_ORCHESTRATOR_HOOK_REASON } from './constants';
import { mapProbeResult, storageProbeIndicated } from './snapshot-mapper';
import { STORAGE_PROBE_SOURCE } from './storage-probe';
import { evaluateProbe, makeBarePage, makeCounters, makeStorage } from '../testing/fixture-pages';

const CAPTURED_AT = '2026-09-29T00:00:00.000Z';

const remotes = (scopeUrl: string) => ({
  host: { scopeUrl, exposes: [{ moduleName: './App', file: 'App.js' }], integrity: {} },
});

// What the orchestrator's web-storage entries write: JSON per key.
function webItems(namespace: string, scopeUrl: string): Record<string, string> {
  return {
    [`${namespace}.remotes`]: JSON.stringify(remotes(scopeUrl)),
    [`${namespace}.shared-externals`]: JSON.stringify({}),
  };
}

function descriptor(namespace: string, type: string): Record<string, unknown> {
  return { storage: { [namespace]: { version: '4.7.0', type, namespace, keys: [] } } };
}

// Pages without a hook unless the test passes `__NF_ORCHESTRATOR__` itself.
function capture(globals: Record<string, unknown>) {
  const counters = makeCounters();
  const page = makeBarePage(
    {
      localStorage: makeStorage(counters, 'l', (globals['local'] as Record<string, string>) ?? {}),
      sessionStorage: makeStorage(
        counters,
        's',
        (globals['session'] as Record<string, string>) ?? {},
      ),
      ...Object.fromEntries(
        Object.entries(globals).filter(([key]) => key !== 'local' && key !== 'session'),
      ),
    },
    { hook: false },
  );
  const rawProbe = evaluateProbe(PASSIVE_PROBE_SOURCE, page);
  const indicated = storageProbeIndicated(rawProbe);
  const rawStorage = indicated ? evaluateProbe(STORAGE_PROBE_SOURCE, page) : null;
  const snapshot = mapProbeResult(rawProbe, null, { capturedAt: CAPTURED_AT }, rawStorage);
  expect(counters.storageOps).toBe(0);
  return { indicated, snapshot, rawProbe, rawStorage };
}

describe('descriptor path', () => {
  it('does not run the storage probe for globalThis', () => {
    const { indicated, snapshot } = capture({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'globalThis'),
      __NATIVE_FEDERATION__: { remotes: remotes('https://global.example/') },
    });

    expect(indicated).toBe(false);
    expect(snapshot.runtime?.remotes['host'].scopeUrl).toBe('https://global.example/');
  });

  it('reads the 4.8 cache state from the global', () => {
    const { snapshot } = capture({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'globalThis'),
      __NATIVE_FEDERATION__: {
        remotes: remotes('https://global.example/'),
        'cache-state': { version: '4.8.0', undecidedScopes: [] },
      },
    });

    expect(snapshot.runtime?.cacheState).toEqual({ version: '4.8.0', undecidedScopes: [] });
  });

  it.each(['localStorage', 'sessionStorage'] as const)('reads %s state', (type) => {
    const { indicated, snapshot } = capture({
      __NF_ORCHESTRATOR__: descriptor('__MY_NF__', type),
      [type === 'localStorage' ? 'local' : 'session']: webItems(
        '__MY_NF__',
        'https://web.example/',
      ),
      // A stale default global must not win over the descriptor.
      __NATIVE_FEDERATION__: { remotes: remotes('https://stale.example/') },
    });

    expect(indicated).toBe(true);
    expect(snapshot.channels.nativeFederationGlobals).toEqual({ state: 'available' });
    expect(snapshot.runtime?.remotes['host']).toEqual({
      scopeUrl: 'https://web.example/',
      exposes: [{ moduleName: './App', file: 'App.js' }],
      integrity: {},
    });
    expect(snapshot.runtime?.scopedExternals).toEqual({});
    expect(snapshot.runtimeSource).toEqual({
      storage: type,
      namespace: '__MY_NF__',
      orchestratorVersion: '4.7.0',
      otherNamespaces: [],
    });
    expect(snapshot.errors).toEqual([]);
  });

  // Orchestrator 4.8 adds `cache-state` and the per-external `poolWinner` / `servingBuild`.
  it('reads the 4.8 cache state and serving fields from web storage', () => {
    const external = {
      dirty: false,
      poolName: 'ng',
      poolWinner: 'host',
      servingBuild: 'host',
      versions: [],
    };
    const { snapshot } = capture({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'sessionStorage'),
      session: {
        ...webItems('__NATIVE_FEDERATION__', 'https://web.example/'),
        '__NATIVE_FEDERATION__.shared-externals': JSON.stringify({
          __GLOBAL__: { '@angular/core': external },
        }),
        '__NATIVE_FEDERATION__.cache-state': JSON.stringify({
          version: '4.8.0',
          undecidedScopes: ['__GLOBAL__', 'https://scope.example/app/?token=secret'],
        }),
      },
    });

    expect(snapshot.runtime?.sharedExternals['__GLOBAL__']['@angular/core']).toEqual({
      dirty: false,
      poolName: 'ng',
      poolWinner: 'host',
      servingBuild: 'host',
      versions: [],
    });
    // A URL-shaped scope name is sanitized like scope keys are.
    expect(snapshot.runtime?.cacheState).toEqual({
      version: '4.8.0',
      undecidedScopes: ['__GLOBAL__', 'https://scope.example/app/'],
    });
    expect(snapshot.errors).toEqual([]);
  });

  // Orchestrator 4.9+ (guardWrites) stores a null cache-state after its first failed write and
  // keeps every later write in memory: the stored registry is readable but partial.
  it('keeps a null cache-state next to the repositories as stored', () => {
    const { snapshot } = capture({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'localStorage'),
      local: {
        ...webItems('__NATIVE_FEDERATION__', 'https://web.example/'),
        '__NATIVE_FEDERATION__.cache-state': JSON.stringify(null),
      },
    });

    expect(snapshot.channels.nativeFederationGlobals).toEqual({ state: 'available' });
    expect(snapshot.runtime?.cacheState).toBeNull();
    expect(snapshot.errors).toEqual([]);
  });

  it('keeps a page recognized when only cache-state is unreadable', () => {
    const { snapshot } = capture({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'localStorage'),
      local: {
        ...webItems('__NATIVE_FEDERATION__', 'https://web.example/'),
        '__NATIVE_FEDERATION__.cache-state': JSON.stringify({ undecidedScopes: 'nope' }),
      },
    });

    expect(snapshot.channels.nativeFederationGlobals).toEqual({ state: 'available' });
    expect(snapshot.runtime && 'cacheState' in snapshot.runtime).toBe(false);
  });

  // The hook names the storage, so an orchestrator is there: an empty storage is the same
  // empty registry as an empty global, not a missing one.
  it('reports an empty web storage with the empty-registry reason', () => {
    const { snapshot } = capture({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'localStorage'),
    });

    expect(snapshot.channels.nativeFederationGlobals).toEqual({
      state: 'not-recognized',
      reason:
        'the orchestrator holds no remotes or externals yet: initFederation is still running, failed, or had nothing to register',
    });
    expect(snapshot.runtimeSource?.storage).toBe('localStorage');
  });

  // Orchestrator 4.9+ (guardWrites): the first write failed before any registry key was stored,
  // so only the null cache-state marker is there.
  it('reports a storage holding only the failed-save marker as unsaved, not empty', () => {
    const { snapshot } = capture({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'localStorage'),
      local: { '__NATIVE_FEDERATION__.cache-state': JSON.stringify(null) },
    });

    expect(snapshot.channels.nativeFederationGlobals).toEqual({
      state: 'unavailable',
      reason:
        'localStorage holds no Native Federation state: the orchestrator could not save to it',
    });
    expect(snapshot.runtime).toBeNull();
  });

  it('reports a missing storage probe result', () => {
    const counters = makeCounters();
    const page = makeBarePage({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'sessionStorage'),
      sessionStorage: makeStorage(counters, 's'),
    });
    const snapshot = mapProbeResult(evaluateProbe(PASSIVE_PROBE_SOURCE, page), null, {
      capturedAt: CAPTURED_AT,
    });

    expect(snapshot.channels.nativeFederationGlobals).toEqual({
      state: 'unavailable',
      reason: 'storage probe result unavailable',
    });
  });

  it('does not run the storage probe for custom adapters', () => {
    const { indicated, snapshot } = capture({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'custom'),
      local: webItems('__NATIVE_FEDERATION__', 'https://web.example/'),
    });

    expect(indicated).toBe(false);
    expect(snapshot.channels.nativeFederationGlobals.state).toBe('unavailable');
    expect(snapshot.errors).toContainEqual({ stage: 'mapper', code: 'custom-storage-unsupported' });
  });
});

describe('no descriptor (orchestrator < 4.7)', () => {
  // Neither the default global nor web storage is a fallback anymore: the
  // storage probe never runs and the panel shows itself disabled.
  it.each([
    [
      'the default global',
      { __NATIVE_FEDERATION__: { remotes: remotes('https://global.example/') } },
    ],
    ['localStorage', { local: webItems('__NATIVE_FEDERATION__', 'https://web.example/') }],
    ['sessionStorage', { session: webItems('__NATIVE_FEDERATION__', 'https://web.example/') }],
  ])('reads nothing from %s', (_, globals) => {
    const { indicated, snapshot } = capture(globals);

    expect(indicated).toBe(false);
    expect(snapshot.channels.nativeFederationGlobals).toEqual({
      state: 'unavailable',
      reason: NO_ORCHESTRATOR_HOOK_REASON,
    });
    expect(snapshot.runtime).toBeNull();
    expect(snapshot.runtimeSource).toBeUndefined();
    expect(snapshot.errors).toEqual([]);
  });
});

describe('hostile storage contents', () => {
  it('marks invalid JSON as unreadable', () => {
    const { snapshot } = capture({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'localStorage'),
      local: { '__NATIVE_FEDERATION__.remotes': '{not json' },
    });

    expect(snapshot.channels.nativeFederationGlobals).toEqual({
      state: 'not-recognized',
      reason: 'localStorage present but repositories unreadable: remotes',
    });
    expect(snapshot.errors).toContainEqual({
      stage: 'mapper',
      code: 'storage-json-invalid',
      detail: { path: 'localStorage.remotes' },
    });
  });

  it('never half-parses an oversized item', () => {
    const { snapshot } = capture({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'localStorage'),
      local: { '__NATIVE_FEDERATION__.remotes': JSON.stringify({ pad: 'x'.repeat(4194304) }) },
    });

    expect(snapshot.channels.nativeFederationGlobals.state).toBe('not-recognized');
    expect(snapshot.errors.map((error) => error.code)).toContain('storage-text-limit');
  });

  it('projects parsed storage through the schema allowlist', () => {
    const { snapshot } = capture({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'localStorage'),
      local: {
        '__NATIVE_FEDERATION__.remotes': JSON.stringify({
          host: {
            scopeUrl: 'https://user:pw@web.example/?token=secret#frag',
            exposes: [],
            integrity: {},
            businessPayload: 'private meeting notes',
          },
        }),
      },
    });

    expect(snapshot.runtime?.remotes['host'].scopeUrl).toBe('https://web.example/');
    expect(JSON.stringify(snapshot)).not.toContain('private meeting notes');
    expect(JSON.stringify(snapshot)).not.toContain('secret');
  });

  it('rejects a storage probe result for another namespace', () => {
    const counters = makeCounters();
    const page = makeBarePage({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'localStorage'),
      localStorage: makeStorage(
        counters,
        'l',
        webItems('__NATIVE_FEDERATION__', 'https://web.example/'),
      ),
    });
    const rawProbe = evaluateProbe(PASSIVE_PROBE_SOURCE, page);
    const rawStorage = evaluateProbe(STORAGE_PROBE_SOURCE, page) as Record<string, any>;
    rawStorage['source'] = { ...rawStorage['source'], namespace: '__OTHER__' };

    const snapshot = mapProbeResult(rawProbe, null, { capturedAt: CAPTURED_AT }, rawStorage);

    expect(snapshot.runtime).toBeNull();
    expect(snapshot.errors).toContainEqual({ stage: 'mapper', code: 'storage-source-mismatch' });
  });

  it('rejects a storage probe result for another storage type', () => {
    // The page swapped its descriptor from sessionStorage to localStorage
    // between the passive eval and the storage eval.
    const counters = makeCounters();
    const page = makeBarePage({
      __NF_ORCHESTRATOR__: descriptor('__NATIVE_FEDERATION__', 'sessionStorage'),
      sessionStorage: makeStorage(
        counters,
        's',
        webItems('__NATIVE_FEDERATION__', 'https://web.example/'),
      ),
    });
    const rawProbe = evaluateProbe(PASSIVE_PROBE_SOURCE, page);
    const rawStorage = evaluateProbe(STORAGE_PROBE_SOURCE, page) as Record<string, any>;
    rawStorage['source'] = { ...rawStorage['source'], type: 'localStorage' };

    const snapshot = mapProbeResult(rawProbe, null, { capturedAt: CAPTURED_AT }, rawStorage);

    expect(snapshot.runtime).toBeNull();
    expect(snapshot.errors).toContainEqual({ stage: 'mapper', code: 'storage-source-mismatch' });
  });
});
