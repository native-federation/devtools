/**
 * Generates `__NATIVE_FEDERATION__` registries of any size for the coverage
 * specs, so nothing large is checked in. Shapes follow the v4.5 corpus:
 * remotes, shared-externals per scope, and dense shared-chunks per remote.
 */
export interface EstateOptions {
  remotes: number;
  /** Chunk files per remote in shared-chunks; 60 × 300 remotes exceeds the 16384 entry budget. */
  chunkFilesPerRemote?: number;
  /** Builds the same estate with every map in reverse insertion order. */
  reverse?: boolean;
}

export function remoteName(index: number): string {
  return `remote-${String(index).padStart(4, '0')}`;
}

export function buildLargeEstate(options: EstateOptions): Record<string, unknown> {
  const names = Array.from({ length: options.remotes }, (_, index) => remoteName(index));
  const ordered = options.reverse ? [...names].reverse() : names;
  const files = options.chunkFilesPerRemote ?? 1;
  return {
    remotes: Object.fromEntries(
      ordered.map((name) => [
        name,
        { scopeUrl: `https://${name}.example/`, exposes: [], integrity: {} },
      ]),
    ),
    'shared-externals': {
      __GLOBAL__: {
        rxjs: {
          dirty: false,
          versions: [
            {
              tag: '7.8.2',
              action: 'share',
              host: false,
              remotes: ordered.map((name) => ({
                name,
                requiredVersion: '~7.8.0',
                strictVersion: false,
                cached: false,
                entries: { rxjs: 'rxjs.js' },
              })),
            },
          ],
        },
      },
    },
    'shared-chunks': Object.fromEntries(
      ordered.map((name) => [
        name,
        { 'browser-rxjs': Array.from({ length: files }, (_, index) => `chunk-${index}.js`) },
      ]),
    ),
  };
}

/**
 * The cinema shape behind the ng21 regression: `__GLOBAL__` is read first,
 * `@angular/core` 21 lives only in the `ng21` scope after it. `globalProviders`
 * scales `__GLOBAL__` at 4 entries each; 4096 exhausts the shared-externals budget.
 */
export function buildTwoScopeEstate(globalProviders: number): Record<string, unknown> {
  const provider = (name: string) => ({
    name,
    requiredVersion: '~22.2.0',
    strictVersion: true,
    cached: false,
    entries: {
      '@angular/core': 'core.js',
      '@angular/core/rxjs-interop': 'rxjs-interop.js',
      '@angular/core/primitives/signals': 'signals.js',
    },
  });
  return {
    remotes: {
      '__NF-HOST__': { scopeUrl: './', exposes: [], integrity: {} },
      account: { scopeUrl: 'http://localhost:4307/', exposes: [], integrity: {} },
    },
    'shared-externals': {
      __GLOBAL__: {
        '@angular/core': {
          dirty: false,
          versions: [
            {
              tag: '22.2.5',
              action: 'share',
              host: true,
              remotes: Array.from({ length: globalProviders }, (_, index) =>
                provider(index === 0 ? '__NF-HOST__' : `filler-${index}`),
              ),
            },
          ],
        },
      },
      ng21: {
        '@angular/core': {
          dirty: false,
          versions: [
            {
              tag: '21.2.26',
              action: 'share',
              host: false,
              remotes: [{ ...provider('account'), requiredVersion: '~21.2.24' }],
            },
          ],
        },
      },
    },
    'shared-chunks': {},
  };
}
