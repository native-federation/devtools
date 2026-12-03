/**
 * Edge cases (T7-AC-03): cyclic, accessor-backed, proxied, oversized, and
 * malformed values produce bounded data or structured collection errors —
 * the capture as a whole never throws and always returns a
 * JSON-serializable value.
 */
import { describe, expect, it } from 'vitest';
import { PASSIVE_PROBE_SOURCE } from './passive-probe';
import { SHIM_MAP_PROBE_SOURCE } from './shim-map-probe';
import { evaluateProbe, makeBarePage } from '../testing/fixture-pages';

interface ProbeResultLike {
  errors: { code: string; detail?: { observed?: number } }[];
  page?: {
    origin: string | null;
    path: string | null;
    baseUri: string | null;
  };
  map?: { imports?: Record<string, string> } | null;
  importMaps?: { text: string }[] | null;
  globals?: {
    nativeFederation: Record<string, unknown> & {
      repositories?: Record<string, { value?: unknown }>;
    };
  };
}

function runMain(sandbox: Record<string, unknown>): ProbeResultLike {
  const result = evaluateProbe(PASSIVE_PROBE_SOURCE, sandbox) as ProbeResultLike;
  // The capture as a whole never throws and is always JSON-serializable.
  expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  return result;
}

function runShim(sandbox: Record<string, unknown>): ProbeResultLike {
  const result = evaluateProbe(SHIM_MAP_PROBE_SOURCE, sandbox) as ProbeResultLike;
  expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  return result;
}

describe('edge cases: cyclic values', () => {
  it('projects cyclic structures into finite, serializable output', () => {
    // Cycles through schema fields terminate because the schema depth is
    // finite; cycles through non-schema fields are never traversed.
    const version: Record<string, unknown> = { tag: 'v1', action: 'share', host: true };
    version['remotes'] = [version];
    const external: Record<string, unknown> = { dirty: false, versions: [version] };
    const scopes: Record<string, unknown> = { __GLOBAL__: { pkg: external } };
    (scopes['__GLOBAL__'] as Record<string, unknown>)['cycle'] = scopes;
    const remote: Record<string, unknown> = { scopeUrl: 'https://edge.example/r/', exposes: [] };
    remote['self'] = remote;

    const sandbox = makeBarePage({
      __NATIVE_FEDERATION__: {
        remotes: { r: remote },
        'scoped-externals': {},
        'shared-externals': scopes,
        'shared-chunks': {},
      },
    });
    runMain(sandbox);
  });
});

describe('edge cases: accessor-backed values', () => {
  it('skips getters on schema fields without invoking them', () => {
    let getterCalls = 0;
    const remote: Record<string, unknown> = { exposes: [] };
    Object.defineProperty(remote, 'scopeUrl', {
      enumerable: true,
      get() {
        getterCalls += 1;
        throw new Error('never invoked anyway');
      },
    });
    const sandbox = makeBarePage({
      __NATIVE_FEDERATION__: {
        remotes: { r: remote },
        'scoped-externals': {},
        'shared-externals': {},
        'shared-chunks': {},
      },
    });
    const raw = runMain(sandbox);
    expect(getterCalls).toBe(0);
    expect(raw.errors.some((error) => error.code === 'accessor-skipped')).toBe(true);
  });

  it('reports an accessor-backed global as unreadable instead of reading it', () => {
    let getterCalls = 0;
    const sandbox = makeBarePage();
    Object.defineProperty(sandbox, '__NATIVE_FEDERATION__', {
      enumerable: true,
      configurable: true,
      get() {
        getterCalls += 1;
        return {};
      },
    });
    const raw = runMain(sandbox);
    expect(getterCalls).toBe(0);
    expect(raw.globals!.nativeFederation['descriptor']).toBe('accessor');
    expect('value' in raw.globals!.nativeFederation).toBe(false);
  });
});

describe('edge cases: proxied values', () => {
  it('contains throwing proxy traps as structured errors', () => {
    const throwingProxy = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('hostile ownKeys');
        },
        getOwnPropertyDescriptor() {
          throw new Error('hostile descriptor');
        },
      },
    );
    const sandbox = makeBarePage({
      __NATIVE_FEDERATION__: {
        remotes: throwingProxy,
        'scoped-externals': {},
        'shared-externals': {},
        'shared-chunks': {},
      },
    });
    const raw = runMain(sandbox);
    expect(
      raw.errors.some(
        (error) => error.code === 'keys-unavailable' || error.code === 'property-unavailable',
      ),
    ).toBe(true);
  });

  it('survives the federation global itself being a hostile proxy', () => {
    const hostileGlobal = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('hostile');
        },
      },
    );
    const sandbox = makeBarePage({ __NATIVE_FEDERATION__: hostileGlobal });
    const raw = runMain(sandbox);
    expect(raw.errors.some((error) => error.code === 'property-unavailable')).toBe(true);
  });
});

describe('edge cases: oversized values', () => {
  it('caps strings, arrays, object keys, and import-map inventory', () => {
    // 'big' is inserted first: only the first 4096 map keys survive the
    // object-key cap, and the oversized remote must be among them for the
    // string and array limits to be exercised.
    const hugeExposes = Array.from({ length: 5000 }, (_, index) => ({
      file: `file-${index}.js`,
      moduleName: 'https://edge.example/m.js',
    }));
    const manyRemotes: Record<string, unknown> = {
      big: { scopeUrl: `https://edge.example/${'x'.repeat(5000)}`, exposes: hugeExposes },
    };
    for (let index = 0; index < 4200; index += 1) {
      manyRemotes[`remote-${index}`] = {
        scopeUrl: 'https://edge.example/',
        exposes: [],
      };
    }

    const mapNodes = Array.from({ length: 40 }, () => ({
      getAttribute: (name: string) => (name === 'type' ? 'importmap' : null),
      textContent: '{"imports":{}}',
    }));
    mapNodes[0] = {
      getAttribute: (name: string) => (name === 'type' ? 'importmap' : null),
      textContent: `{"imports":{"pad":"${'y'.repeat(1100000)}"}}`,
    };

    const sandbox = makeBarePage({
      __NATIVE_FEDERATION__: {
        remotes: manyRemotes,
        'scoped-externals': {},
        'shared-externals': {},
        'shared-chunks': {},
      },
      document: {
        querySelectorAll: () => mapNodes,
      },
    });
    const raw = runMain(sandbox);

    const codes = raw.errors.map((error) => error.code);
    expect(codes).toContain('object-key-limit');
    expect(codes).toContain('string-limit');
    expect(codes).toContain('array-item-limit');
    expect(codes).toContain('import-map-count-limit');
    expect(codes).toContain('import-map-text-limit');
    expect(raw.importMaps!.length).toBeLessThanOrEqual(32);
    for (const map of raw.importMaps!) {
      expect(map.text.length).toBeLessThanOrEqual(1048576);
    }
    const remotes = raw.globals!.nativeFederation.repositories!['remotes'].value as Record<
      string,
      unknown
    >;
    expect(Object.keys(remotes).length).toBeLessThanOrEqual(4096);
  });

  it('caps oversized shim maps', () => {
    const hugeImports: Record<string, string> = {};
    for (let index = 0; index < 5000; index += 1) {
      hugeImports[`specifier-${index}`] = 'https://edge.example/m.js';
    }
    const importShim = () => {};
    Object.assign(importShim, {
      getImportMap: () => ({ imports: hugeImports, scopes: {}, integrity: {} }),
    });
    const sandbox = makeBarePage({ importShim });
    const shim = runShim(sandbox);
    expect(shim.errors.some((error) => error.code === 'object-key-limit')).toBe(true);
    expect(Object.keys(shim.map!.imports!).length).toBeLessThanOrEqual(4096);
  });
});

const MAX_REPOSITORY_CHARS = 4194304;

// Sums every copied string value plus every map key below the top level —
// the characters the per-repository budget is meant to bound.
function copiedChars(value: unknown, depth = 0): number {
  if (typeof value === 'string') return value.length;
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + copiedChars(item, depth), 0);
  if (value !== null && typeof value === 'object') {
    let sum = 0;
    for (const [key, item] of Object.entries(value)) {
      if (depth > 0) sum += key.length;
      sum += copiedChars(item, depth + 1);
    }
    return sum;
  }
  return 0;
}

function repositoryValue(raw: ProbeResultLike, name: string): unknown {
  return raw.globals!.nativeFederation.repositories![name].value;
}

function importMapNode(text: string) {
  return {
    getAttribute: (name: string) => (name === 'type' ? 'importmap' : null),
    textContent: text,
  };
}

describe('edge cases: aliased strings and the character budget', () => {
  // One max-length string referenced thousands of times: the fixture stays
  // tiny in memory, but an unbounded copy would be tens of MB of JSON. It
  // is exactly 4096 chars so string-limit errors don't fill the 128 slots.
  const aliased = 'a'.repeat(4096);

  function hostileRemotes(): Record<string, unknown> {
    const remotes: Record<string, unknown> = {};
    for (let remote = 0; remote < 30; remote += 1) {
      const integrity: Record<string, string> = {};
      for (let entry = 0; entry < 100; entry += 1) integrity[`k${entry}`] = aliased;
      remotes[`remote-${remote}`] = { scopeUrl: aliased, exposes: [], integrity };
    }
    // One oversized string up front, so a second limit code lands in the
    // error list before the budget cuts fill it.
    (remotes['remote-0'] as Record<string, unknown>)['scopeUrl'] = 'b'.repeat(5000);
    return remotes;
  }

  function hostilePage(): Record<string, unknown> {
    return makeBarePage({
      __NATIVE_FEDERATION__: {
        remotes: hostileRemotes(),
        'scoped-externals': {},
        // A benign repository after the hostile one: kills a per-run
        // counter or a missing per-repository reset.
        'shared-externals': {
          __GLOBAL__: {
            '@angular/core': {
              dirty: false,
              versions: [{ tag: '21.0.0', action: 'share', host: true, remotes: [] }],
            },
          },
        },
        'shared-chunks': {},
        // The last repository is hostile too, so page metadata relies on
        // the reset after the repository loop.
        'cache-state': {
          version: '1',
          undecidedScopes: Array.from({ length: 3000 }, () => aliased),
        },
      },
    });
  }

  it('bounds the characters copied per repository and reports the cut', () => {
    const raw = runMain(hostilePage());
    for (const name of ['remotes', 'cache-state']) {
      expect(copiedChars(repositoryValue(raw, name))).toBeLessThanOrEqual(MAX_REPOSITORY_CHARS);
    }
    const codes = raw.errors.map((error) => error.code);
    expect(codes).toContain('string-budget-limit');
    // Other limit codes from the same run still make it into the list.
    expect(codes).toContain('string-limit');
  });

  it('keeps every top-level key, the page metadata and a later benign repository', () => {
    const raw = runMain(hostilePage()) as ProbeResultLike & Record<string, unknown>;
    expect(Object.keys(raw).sort()).toEqual(
      ['errors', 'globals', 'importMaps', 'page', 'schemaVersion'].sort(),
    );
    expect(raw.page).toEqual({
      origin: 'https://edge.example',
      path: '/',
      baseUri: null,
    });
    expect(repositoryValue(raw, 'shared-externals')).toEqual({
      __GLOBAL__: {
        '@angular/core': {
          dirty: false,
          versions: [{ tag: '21.0.0', action: 'share', host: true, remotes: [] }],
        },
      },
    });
    const remotes = repositoryValue(raw, 'remotes') as Record<string, unknown>;
    // Depth-0 keys (remote names) are never charged, so all 30 remotes stay.
    expect(Object.keys(remotes)).toHaveLength(30);
  });

  it('charges nested map keys against the budget', () => {
    // Long distinct keys with empty values: only the key charge bounds them.
    const chunks: Record<string, Record<string, string[]>> = {};
    for (let scope = 0; scope < 3; scope += 1) {
      const rows: Record<string, string[]> = {};
      for (let key = 0; key < 4000; key += 1) rows[`${scope}-${key}-`.padEnd(512, 'k')] = [];
      chunks[`scope-${scope}`] = rows;
    }
    const raw = runMain(
      makeBarePage({
        __NATIVE_FEDERATION__: {
          remotes: {},
          'scoped-externals': {},
          'shared-externals': {},
          'shared-chunks': chunks,
        },
      }),
    );
    expect(copiedChars(repositoryValue(raw, 'shared-chunks'))).toBeLessThanOrEqual(
      MAX_REPOSITORY_CHARS,
    );
    expect(raw.errors.map((error) => error.code)).toContain('string-budget-limit');
  });

  it('reads the document base as a plain string', () => {
    const raw = runMain(
      makeBarePage({
        document: {
          baseURI: 'https://edge.example/app/?q=1',
          querySelectorAll: () => [],
        },
      }),
    );
    // The probe copies it verbatim; the mapper sanitizes it.
    expect(raw.page?.baseUri).toBe('https://edge.example/app/?q=1');
  });

  it('keeps origin and path when document.baseURI throws', () => {
    // A hostile page shadowing the baseURI getter must cost only the base.
    const document = { querySelectorAll: () => [] };
    Object.defineProperty(document, 'baseURI', {
      get() {
        throw new Error('hostile baseURI');
      },
    });
    const raw = runMain(makeBarePage({ document }));
    expect(raw.page).toEqual({
      origin: 'https://edge.example',
      path: '/',
      baseUri: null,
    });
    const codes = raw.errors.map((error) => error.code);
    expect(codes).toContain('page-base-unavailable');
    expect(codes).not.toContain('page-metadata-unavailable');
  });

  // Nothing mapped readyState: it was 'complete' through most of a load (lab polls), so the probe
  // no longer reads it.
  it('does not read document.readyState', () => {
    let reads = 0;
    const document = { querySelectorAll: () => [] };
    Object.defineProperty(document, 'readyState', {
      get() {
        reads += 1;
        return 'loading';
      },
    });
    const raw = runMain(makeBarePage({ document }));
    expect(reads).toBe(0);
    expect(raw.page).toEqual({ origin: 'https://edge.example', path: '/', baseUri: null });
  });

  it('caps the summed import-map text at 4 MiB', () => {
    const text = 'm'.repeat(1048576);
    const nodes = Array.from({ length: 32 }, () => importMapNode(text));
    const raw = runMain(makeBarePage({ document: { querySelectorAll: () => nodes } }));
    const total = raw.importMaps!.reduce((sum, map) => sum + map.text.length, 0);
    expect(total).toBe(4194304);
    expect(raw.errors.map((error) => error.code)).toContain('import-map-text-limit');
  });

  it('bounds the characters copied from a hostile shim map', () => {
    const imports: Record<string, string> = {};
    for (let index = 0; index < 3000; index += 1) imports[`specifier-${index}`] = aliased;
    const importShim = () => {};
    Object.assign(importShim, {
      getImportMap: () => ({ imports, scopes: { '/s/': imports }, integrity: imports }),
    });
    const shim = runShim(makeBarePage({ importShim }));
    expect(copiedChars(shim.map, 1)).toBeLessThanOrEqual(MAX_REPOSITORY_CHARS);
    expect(shim.errors.map((error) => error.code)).toContain('string-budget-limit');
  });

  it('leaves a realistic estate untouched', () => {
    // Twelve remotes sharing forty packages with per-remote entries,
    // integrity and chunks: well beyond the real captures (~580 KB total).
    const names = Array.from({ length: 12 }, (_, index) => `mfe-${index}`);
    const packages = Array.from({ length: 40 }, (_, index) => `@scope/package-${index}`);
    const remotes: Record<string, unknown> = {};
    for (const name of names) {
      const integrity: Record<string, string> = {};
      for (const pkg of packages) {
        integrity[`https://cdn.example/${name}/${pkg}.js`] = `sha384-${'h'.repeat(64)}`;
      }
      remotes[name] = {
        scopeUrl: `https://cdn.example/${name}/`,
        exposes: Array.from({ length: 6 }, (_, index) => ({
          file: `expose-${index}-HASH1234.js`,
          moduleName: `./Component${index}`,
        })),
        integrity,
      };
    }
    const external = (pkg: string) => ({
      dirty: false,
      versions: [
        {
          tag: '21.0.3',
          action: 'share',
          host: false,
          remotes: names.map((name) => ({
            name,
            file: `${pkg.replace('/', '_')}-21.0.3-HASH1234.js`,
            entries: Object.fromEntries(
              Array.from({ length: 8 }, (_, index) => [
                `${pkg}/secondary-${index}`,
                `${pkg.replace('/', '_')}-secondary-${index}-HASH1234.js`,
              ]),
            ),
            requiredVersion: '^21.0.0',
            strictVersion: false,
            cached: false,
            servedBy: names[0],
          })),
        },
      ],
    });
    const raw = runMain(
      makeBarePage({
        __NATIVE_FEDERATION__: {
          remotes,
          'scoped-externals': {
            [`https://cdn.example/${names[1]}/`]: {
              rxjs: { tag: '7.8.1', bundle: 'rxjs-7.8.1.js', entries: { rxjs: 'rxjs-7.8.1.js' } },
            },
          },
          'shared-externals': {
            __GLOBAL__: Object.fromEntries(packages.map((pkg) => [pkg, external(pkg)])),
          },
          'shared-chunks': Object.fromEntries(
            names.map((name) => [
              name,
              { browser: Array.from({ length: 60 }, (_, index) => `chunk-${index}-HASH1234.js`) },
            ]),
          ),
          'cache-state': { version: '1', undecidedScopes: [] },
        },
      }),
    );
    expect(raw.errors).toEqual([]);
  });
});

describe('edge cases: malformed values', () => {
  it('handles a primitive federation global without copying anything', () => {
    const sandbox = makeBarePage({ __NATIVE_FEDERATION__: 'not-an-object' });
    const raw = runMain(sandbox);
    expect(raw.globals!.nativeFederation['valueType']).toBe('string');
    expect(JSON.stringify(raw)).not.toContain('not-an-object');
  });

  it('handles a shim map with dangerous keys and non-object fields', () => {
    const withDangerousKey: Record<string, string> = { safe: 'https://edge.example/a.js' };
    Object.defineProperty(withDangerousKey, '__proto__', {
      enumerable: true,
      configurable: true,
      value: 'https://edge.example/evil.js',
    });
    const importShim = () => {};
    Object.assign(importShim, {
      getImportMap: () => ({ imports: withDangerousKey, scopes: 42, integrity: null }),
    });
    const sandbox = makeBarePage({ importShim });
    const shim = runShim(sandbox);
    expect(Object.keys(shim.map!.imports!)).toEqual(['safe']);
  });

  it('reports a primitive shim map result as an error', () => {
    const importShim = () => {};
    Object.assign(importShim, { getImportMap: () => 'nonsense' });
    const sandbox = makeBarePage({ importShim });
    const shim = runShim(sandbox);
    expect(shim.map).toBeNull();
    expect(shim.errors.some((error) => error.code === 'map-not-an-object')).toBe(true);
  });

  it('keeps malformed document import-map text as data for the mapper', () => {
    const node = {
      getAttribute: (name: string) => (name === 'type' ? 'importmap' : null),
      textContent: '{not json at all',
    };
    const sandbox = makeBarePage({
      document: { querySelectorAll: () => [node] },
    });
    const raw = runMain(sandbox);
    expect(raw.importMaps![0].text).toBe('{not json at all');
    expect(raw.errors).toEqual([]);
  });
});
