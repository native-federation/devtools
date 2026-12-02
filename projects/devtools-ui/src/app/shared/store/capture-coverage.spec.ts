/**
 * Capture coverage — the per-remote verdict the shell and the Remotes tab
 * show. Seeds start from the clean-skip corpus fixture (remotes
 * __NF-HOST__, mfe1, mfe2; coverage {}) and edit only the coverage fields.
 */
import { FIXTURES, RuntimeRepositoriesV1 } from 'devtools-bridge';

import { deriveCaptureCoverage } from './capture-coverage';

function runtimeWith(edit: Partial<RuntimeRepositoriesV1>): RuntimeRepositoriesV1 {
  return { ...structuredClone(FIXTURES['clean-skip'].runtime!), ...edit };
}

describe('deriveCaptureCoverage', () => {
  it('marks every remote complete when the capture lost nothing', () => {
    const coverage = deriveCaptureCoverage(runtimeWith({}));

    expect(coverage.known).toBe(true);
    expect(coverage.remoteNames).toEqual(['__NF-HOST__', 'mfe1', 'mfe2']);
    expect([...coverage.byRemote.values()]).toEqual(['complete', 'complete', 'complete']);
    expect(coverage.incompleteScopes).toEqual([]);
    expect(coverage.unlistedRemotes).toBe(0);
  });

  it('marks a remote incomplete when any remote-keyed repository lost part of it', () => {
    const coverage = deriveCaptureCoverage(
      runtimeWith({ coverage: { 'shared-chunks': { partial: ['mfe2'] } } }),
    );

    expect(coverage.byRemote.get('mfe2')).toBe('incomplete');
    expect(coverage.byRemote.get('mfe1')).toBe('complete');
  });

  // A listed name without a captured registration: e.g. its `remotes` entry was accessor-backed.
  it('marks a listed name without a registration unregistered, sorted after the host', () => {
    const coverage = deriveCaptureCoverage(
      runtimeWith({ remoteNames: ['mfe1', '__NF-HOST__', 'mfe2', 'lost'] }),
    );

    expect(coverage.remoteNames).toEqual(['__NF-HOST__', 'lost', 'mfe1', 'mfe2']);
    expect(coverage.byRemote.get('lost')).toBe('unregistered');
  });

  it('reports incomplete share scopes and remotes beyond the listed names', () => {
    const coverage = deriveCaptureCoverage(
      runtimeWith({
        coverage: {
          'shared-externals': { partial: ['ng21'] },
          remotes: { partial: [], keysObserved: 5 },
        },
      }),
    );

    expect(coverage.incompleteScopes).toEqual(['ng21']);
    expect(coverage.unlistedRemotes).toBe(2);
  });

  // Snapshots from collector/5 and older: names come from the repository keys, coverage is unknown.
  it('falls back to repository keys and unknown coverage for older snapshots', () => {
    const runtime = runtimeWith({});
    delete runtime.remoteNames;
    delete runtime.coverage;
    runtime.sharedChunks = { ...runtime.sharedChunks, 'chunk-only': {} };

    const coverage = deriveCaptureCoverage(runtime);

    expect(coverage.known).toBe(false);
    expect(coverage.remoteNames).toEqual(['__NF-HOST__', 'chunk-only', 'mfe1', 'mfe2']);
    expect(new Set(coverage.byRemote.values())).toEqual(new Set(['unknown']));
  });

  it('lists nothing without a runtime', () => {
    expect(deriveCaptureCoverage(null)).toMatchObject({ remoteNames: [], known: false });
  });
});
