import { TestBed } from '@angular/core/testing';
import { FIXTURES, SNAPSHOT_PROVIDER, SnapshotProvider, SnapshotV1 } from 'devtools-bridge';

import { SnapshotExportService } from '../snapshot-export.service';
import { FederationStore } from './federation-store';

// UI-1: a snapshot the mapper cannot emit (a hand-edited export, or a mapper regression) makes ingest
// throw on a null `remotes` list.
function unreadableSnapshot(): SnapshotV1 {
  const snapshot = structuredClone(FIXTURES['frankenstein-live']) as SnapshotV1;
  const [first] = Object.values(snapshot.runtime!.sharedExternals['__GLOBAL__']);
  (first.versions[0] as { remotes: unknown }).remotes = null;
  return snapshot;
}

/** Provider whose capture promises resolve only on explicit command. */
class ManualSnapshotProvider implements SnapshotProvider {
  readonly pending: Array<{
    resolve: (snapshot: SnapshotV1) => void;
    reject: (error: unknown) => void;
  }> = [];

  captureSnapshot(): Promise<SnapshotV1> {
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject });
    });
  }
}

/** Manual provider that also reports inspected-page navigations on command. */
class NavigatingSnapshotProvider extends ManualSnapshotProvider {
  readonly listeners: Array<() => void> = [];

  onNavigated(listener: () => void): void {
    this.listeners.push(listener);
  }

  navigate(): void {
    this.listeners.forEach((listener) => listener());
  }
}

/** Flush resolved capture promises through the microtask queue. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve));
}

function setup<P extends ManualSnapshotProvider>(provider: P = new ManualSnapshotProvider() as P) {
  TestBed.configureTestingModule({
    providers: [{ provide: SNAPSHOT_PROVIDER, useValue: provider }],
  });
  // Injecting starts the constructor capture (pending[0]).
  return { provider, store: TestBed.inject(FederationStore) };
}

describe('FederationStore', () => {
  // T8-AC-02: model/derived are null while capturing.
  it('starts capturing with null model and derived', () => {
    const { store } = setup();
    expect(store.state().status).toBe('capturing');
    expect(store.model()).toBeNull();
    expect(store.derived()).toBeNull();
  });

  // T8-AC-02: the capture-sequence guard — an older in-flight capture
  // never overwrites a newer one.
  it('never lets an older in-flight capture overwrite a newer one', async () => {
    const { provider, store } = setup();
    void store.refresh();
    expect(provider.pending).toHaveLength(2);

    provider.pending[1].resolve(structuredClone(FIXTURES['frankenstein-live']));
    await flush();
    const state = store.state();
    expect(state.status).toBe('captured');

    provider.pending[0].resolve(structuredClone(FIXTURES['clean-skip']));
    await flush();
    expect(store.state()).toBe(state);
    expect(store.model()?.provenance.pageUrl).toContain('frankenstein-meeting-room');
  });

  // T8-AC-02: the stale-capture guard also applies to errors — a stale
  // rejection never overwrites a newer capture.
  it('ignores a stale rejection after a newer capture landed', async () => {
    const { provider, store } = setup();
    void store.refresh();

    provider.pending[1].resolve(structuredClone(FIXTURES['frankenstein-live']));
    await flush();
    provider.pending[0].reject(new Error('stale failure'));
    await flush();

    expect(store.state().status).toBe('captured');
  });

  // T8-AC-02: memoized computeds — repeated reads return the same object,
  // a new capture produces a new one.
  it('memoizes model and derived per captured snapshot', async () => {
    const { provider, store } = setup();
    provider.pending[0].resolve(structuredClone(FIXTURES['frankenstein-live']));
    await flush();

    const model = store.model();
    const derived = store.derived();
    expect(model).not.toBeNull();
    expect(store.model()).toBe(model);
    expect(store.derived()).toBe(derived);
    expect(derived?.generationBadge.generation).toBe('v4');

    void store.refresh();
    expect(store.model()).toBeNull();
    provider.pending[1].resolve(structuredClone(FIXTURES['clean-skip']));
    await flush();
    expect(store.model()).not.toBe(model);
    expect(store.derived()?.generationBadge.generation).toBe('v4.5');
  });

  // T8-AC-02: on capture error model and derived are null.
  it('keeps an uninterpretable capture exportable and reports why ingest failed', async () => {
    const { provider, store } = setup();
    provider.pending[0].resolve(unreadableSnapshot());
    await flush();

    expect(store.state().status).toBe('captured');
    expect(store.model()).toBeNull();
    expect(store.ingestError()).toMatch(/null/);
    expect(TestBed.inject(SnapshotExportService).canExport()).toBe(true);

    void store.refresh();
    provider.pending[1].resolve(structuredClone(FIXTURES['frankenstein-live']));
    await flush();
    expect(store.ingestError()).toBeNull();
    expect(store.model()).not.toBeNull();
  });

  it('nulls model and derived on capture error', async () => {
    const { provider, store } = setup();
    provider.pending[0].reject(new Error('capture failed'));
    await flush();

    const state = store.state();
    expect(state.status).toBe('error');
    expect(state.status === 'error' && state.message).toBe('capture failed');
    expect(store.model()).toBeNull();
    expect(store.derived()).toBeNull();
  });

  // F10: a navigation of the inspected page marks the capture stale until the
  // next refresh; providers without navigation events never mark it.
  it('marks the capture stale on navigation and clears it on refresh', async () => {
    const { provider, store } = setup(new NavigatingSnapshotProvider());
    provider.pending[0].resolve(structuredClone(FIXTURES['frankenstein-live']));
    await flush();
    expect(provider.listeners).toHaveLength(1);
    expect(store.stale()).toBe(false);

    provider.navigate();
    expect(store.stale()).toBe(true);

    void store.refresh();
    expect(store.stale()).toBe(false);
  });

  // The page may reload while a capture is in flight; that capture may hold
  // either page, so it lands already stale.
  it('marks a capture stale when the page navigates while it is pending', async () => {
    const { provider, store } = setup(new NavigatingSnapshotProvider());
    provider.navigate();
    provider.pending[0].resolve(structuredClone(FIXTURES['frankenstein-live']));
    await flush();
    expect(store.state().status).toBe('captured');
    expect(store.stale()).toBe(true);
  });

  it('never marks the capture stale for a provider without navigation events', async () => {
    const { provider, store } = setup();
    provider.pending[0].resolve(structuredClone(FIXTURES['frankenstein-live']));
    await flush();
    expect(store.stale()).toBe(false);
  });
});
