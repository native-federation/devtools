/**
 * Remote names and coverage: every remote the registry lists reaches
 * `runtime.remoteNames` whatever the limits drop, and every loss is
 * attributed in `runtime.coverage` — independent of key order and of the
 * maxErrors cap. End to end through the real probes and the mapper.
 */
import { describe, expect, it } from 'vitest';
import { PASSIVE_PROBE_SOURCE } from './passive-probe';
import { mapProbeResult, storageProbeIndicated } from './snapshot-mapper';
import { STORAGE_PROBE_SOURCE } from './storage-probe';
import type { SnapshotV1 } from '../../../devtools-bridge/src/lib/snapshot-v1';
import { evaluateProbe, makeBarePage, makeCounters, makeStorage } from '../testing/fixture-pages';
import { buildLargeEstate, buildTwoScopeEstate, remoteName } from '../testing/large-estate';

const CAPTURED_AT = '2026-12-02T00:00:00.000Z';

function captureGlobal(registry: Record<string, unknown>): SnapshotV1 {
  const page = makeBarePage({ __NATIVE_FEDERATION__: registry });
  return mapProbeResult(evaluateProbe(PASSIVE_PROBE_SOURCE, page), null, {
    capturedAt: CAPTURED_AT,
  });
}

// The same registry written to localStorage as the orchestrator's web-storage entries do.
function captureLocalStorage(registry: Record<string, string>): SnapshotV1 {
  const counters = makeCounters();
  const items = Object.fromEntries(
    Object.entries(registry).map(([key, text]) => [`__NATIVE_FEDERATION__.${key}`, text]),
  );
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
  const rawProbe = evaluateProbe(PASSIVE_PROBE_SOURCE, page);
  expect(storageProbeIndicated(rawProbe)).toBe(true);
  const rawStorage = evaluateProbe(STORAGE_PROBE_SOURCE, page);
  return mapProbeResult(rawProbe, null, { capturedAt: CAPTURED_AT }, rawStorage);
}

const names = (count: number) => Array.from({ length: count }, (_, index) => remoteName(index));

describe('remote names survive every limit', () => {
  it('lists all 300 remotes although shared-chunks exhausts its budget', () => {
    // 300 remotes × (1 bundle + 60 files) ≈ 18k entries > 16384: the last remotes lose their chunks.
    const snapshot = captureGlobal(buildLargeEstate({ remotes: 300, chunkFilesPerRemote: 60 }));

    expect(snapshot.runtime?.remoteNames).toEqual(names(300));
    const partial = snapshot.runtime?.coverage?.['shared-chunks']?.partial ?? [];
    expect(partial).toContain(remoteName(299));
    expect(partial).not.toContain(remoteName(0));
    expect(snapshot.runtime?.coverage?.remotes).toBeUndefined();
  });

  it('lists remotes whose registration was lost after their key was read', () => {
    const remotes: Record<string, unknown> = {
      good: { scopeUrl: 'https://good.example/', exposes: [], integrity: {} },
      'not-an-object': 42,
      'bad-url': { scopeUrl: 'javascript:alert(1)', exposes: [], integrity: {} },
      proxied: new Proxy(
        {},
        {
          getOwnPropertyDescriptor() {
            throw new Error('trap');
          },
        },
      ),
    };
    Object.defineProperty(remotes, 'accessor', {
      enumerable: true,
      get: () => ({ scopeUrl: 'https://accessor.example/' }),
    });

    const snapshot = captureGlobal({ remotes, 'shared-externals': {} });

    expect(snapshot.runtime?.remoteNames).toEqual([
      'accessor',
      'bad-url',
      'good',
      'not-an-object',
      'proxied',
    ]);
    expect(Object.keys(snapshot.runtime?.remotes ?? {})).toEqual(['good']);
    // A non-object value raises no error; it is still listed, and the panel reports it unregistered.
    expect(snapshot.runtime?.coverage?.remotes?.partial).toEqual([
      'accessor',
      'bad-url',
      'proxied',
    ]);
  });

  it('counts the remotes beyond the 4096 that are listed', () => {
    const snapshot = captureGlobal({ remotes: buildLargeEstate({ remotes: 5000 })['remotes'] });

    expect(snapshot.runtime?.remoteNames).toHaveLength(4096);
    // 5000 observed − 4096 listed.
    expect(snapshot.runtime?.coverage?.remotes).toEqual({ partial: [], unlisted: 904 });
  });

  it('lists the same names whatever the key order', () => {
    const forward = captureGlobal(buildLargeEstate({ remotes: 300, chunkFilesPerRemote: 60 }));
    const reverse = captureGlobal(
      buildLargeEstate({ remotes: 300, chunkFilesPerRemote: 60, reverse: true }),
    );

    expect(reverse.runtime?.remoteNames).toEqual(forward.runtime?.remoteNames);
  });
});

describe('ng21 regression: a share scope read after a large one', () => {
  it('keeps @angular/core 21 with clean coverage when the budget suffices', () => {
    const snapshot = captureGlobal(buildTwoScopeEstate(1000));

    expect(Object.keys(snapshot.runtime?.sharedExternals['ng21'] ?? {})).toEqual(['@angular/core']);
    expect(snapshot.runtime?.coverage).toEqual({});
  });

  it('reports ng21 as partial instead of dropping it silently', () => {
    const snapshot = captureGlobal(buildTwoScopeEstate(4096));

    expect(snapshot.runtime?.coverage?.['shared-externals']?.partial).toContain('ng21');
  });
});

describe('coverage does not depend on room in the error list', () => {
  it('attributes a truncation that happens after 130 earlier errors', () => {
    // Each accessor-backed `exposes` raises one probe error, filling maxErrors (128) in `remotes`
    // before shared-chunks is read.
    const estate = buildLargeEstate({ remotes: 300, chunkFilesPerRemote: 60 });
    const remotes = estate['remotes'] as Record<string, Record<string, unknown>>;
    for (const name of names(130)) {
      Object.defineProperty(remotes[name], 'exposes', { enumerable: true, get: () => [] });
    }

    const snapshot = captureGlobal(estate);

    expect(snapshot.errors.length).toBe(128);
    expect(snapshot.runtime?.coverage?.remotes?.partial).toHaveLength(130);
    expect(snapshot.runtime?.coverage?.['shared-chunks']?.partial).toContain(remoteName(299));
  });
});

describe('string-budget cuts read as partial', () => {
  // 40 remotes × (30 exposes × a 4096-char file + a ~4000-char scopeUrl) ≈ 4.8 Mi chars, past the
  // 4 Mi probe budget of `remotes`: remote-0033 is cut mid-exposes, every later remote loses all of
  // its long strings, scopeUrl included, so its registration is dropped. The ~190 budget errors
  // overflow the 128-slot error list, so attribution must come from the issue count, not the list.
  const file = `${'f'.repeat(4093)}.js`;
  function budgetEstate(): Record<string, unknown> {
    const estate = buildLargeEstate({ remotes: 40 });
    const remotes = estate['remotes'] as Record<string, Record<string, unknown>>;
    for (const name of names(40)) {
      remotes[name]['scopeUrl'] = `https://${name}.example/${'p'.repeat(4000)}/`;
      remotes[name]['exposes'] = Array.from({ length: 30 }, (_, index) => ({
        file,
        moduleName: `./M${index}`,
      }));
    }
    return estate;
  }

  it('lists every remote and marks every cut remote partial, beyond the error cap', () => {
    const snapshot = captureGlobal(budgetEstate());
    const cut = names(40).slice(33);

    expect(snapshot.errors).toHaveLength(128);
    expect(snapshot.errors.map((error) => error.code)).toContain('string-budget-limit');
    expect(snapshot.runtime?.remoteNames).toEqual(names(40));
    expect(snapshot.runtime?.coverage?.remotes).toEqual({ partial: cut });
    // The cut remotes lost their scopeUrl, so only coverage still accounts for them.
    expect(Object.keys(snapshot.runtime?.remotes ?? {})).toEqual(names(33));
  });

  it('leaves shared-chunks in the same run untouched', () => {
    const snapshot = captureGlobal(budgetEstate());

    expect(snapshot.runtime?.coverage?.['shared-chunks']).toBeUndefined();
    expect(Object.keys(snapshot.runtime?.sharedChunks ?? {})).toEqual(names(40));
  });

  // The budget is probe-only (see safe.ts): web storage cannot reach it, because a repository past
  // 4 Mi chars of values is past the 4 MiB storage text cap too. That path refuses the repository
  // outright instead of presenting a cut as complete.
  it('is unreachable through web storage, which refuses the item instead', () => {
    const registry = budgetEstate();
    const storage = captureLocalStorage(
      Object.fromEntries(
        Object.entries(registry).map(([key, value]) => [key, JSON.stringify(value)]),
      ),
    );

    expect(storage.errors.map((error) => error.code)).toContain('storage-text-limit');
    expect(storage.runtime).toBeNull();
  });
});

describe('hostile keys and hostile probe results', () => {
  it('reports unsafe remote keys without affecting the others', () => {
    const remotes: Record<string, unknown> = {
      good: { scopeUrl: 'https://good.example/', exposes: [], integrity: {} },
    };
    for (const key of ['__proto__', 'constructor', 'bad\u0001', 'x'.repeat(600)]) {
      Object.defineProperty(remotes, key, { enumerable: true, value: { scopeUrl: './' } });
    }

    const snapshot = captureGlobal({ remotes });

    expect(snapshot.runtime?.remoteNames).toEqual(['good']);
    // Five keys observed, only `good` listed.
    expect(snapshot.runtime?.coverage?.remotes).toEqual({ partial: [], unlisted: 4 });
    expect(snapshot.errors.map((error) => error.code)).toContain('unsafe-key');
  });

  it('re-projects forged keys, partial and keysObserved from the probe result', () => {
    const page = makeBarePage({
      __NATIVE_FEDERATION__: buildLargeEstate({ remotes: 2 }),
    });
    const raw = evaluateProbe(PASSIVE_PROBE_SOURCE, page) as {
      globals: { nativeFederation: { repositories: Record<string, Record<string, unknown>> } };
    };
    const remotes = raw.globals.nativeFederation.repositories['remotes'];
    remotes['keys'] = [
      ...names(2),
      7,
      '__proto__',
      ...Array.from({ length: 10_000 }, (_, i) => `f${i}`),
    ];
    remotes['partial'] = 'not-a-list';
    remotes['keysObserved'] = Number.POSITIVE_INFINITY;

    const snapshot = mapProbeResult(raw, null, { capturedAt: CAPTURED_AT });

    const listed = snapshot.runtime?.remoteNames ?? [];
    expect(listed.length).toBeLessThanOrEqual(4096);
    expect(listed).toEqual(expect.arrayContaining(names(2)));
    expect(listed).not.toContain('__proto__');
    expect(listed.every((name) => typeof name === 'string')).toBe(true);
    expect(snapshot.runtime?.coverage?.remotes).toBeUndefined();
  });
});

describe('global and web-storage paths agree', () => {
  it('produces identical remoteNames and coverage for the same registry', () => {
    const remotes =
      '{"good":{"scopeUrl":"https://good.example/","exposes":[],"integrity":{}},' +
      '"bad-url":{"scopeUrl":"javascript:alert(1)","exposes":[],"integrity":{}},' +
      '"__proto__":{"scopeUrl":"./"}}';
    const chunks = '{"good":{"browser-rxjs":["rxjs.js"]},"chunk-only":{"browser-rxjs":[]}}';

    const global = captureGlobal({
      remotes: JSON.parse(remotes),
      'shared-externals': {},
      'shared-chunks': JSON.parse(chunks),
    });
    const storage = captureLocalStorage({
      remotes,
      'shared-externals': '{}',
      'shared-chunks': chunks,
    });

    expect(global.runtime?.remoteNames).toEqual(['bad-url', 'chunk-only', 'good']);
    expect(storage.runtime?.remoteNames).toEqual(global.runtime?.remoteNames);
    expect(storage.runtime?.coverage).toEqual(global.runtime?.coverage);
    expect(global.runtime?.coverage).toEqual({
      // `__proto__` is observed but never listed; `chunk-only` (another repository) does not offset it.
      remotes: { partial: ['bad-url'], unlisted: 1 },
    });
  });
});
