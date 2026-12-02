/**
 * The app-wide remote filter: a deny-list that survives Refresh for names
 * the newer capture still lists, forgets vanished names, and shows remotes
 * that are new. Captures come from corpus fixtures: clean-skip lists
 * __NF-HOST__, mfe1, mfe2; frankenstein-live lists __NF-HOST__, mermaid, whiteboard.
 */
import { TestBed } from '@angular/core/testing';
import {
  FIXTURES,
  FixtureId,
  SNAPSHOT_PROVIDER,
  SnapshotProvider,
  SnapshotV1,
} from 'devtools-bridge';

import { FederationStore } from './federation-store';
import { RemoteFilterStore, isRemoteShown } from './remote-filter-store';

class SwitchableProvider implements SnapshotProvider {
  constructor(public id: FixtureId) {}
  captureSnapshot(): Promise<SnapshotV1> {
    return Promise.resolve(structuredClone(FIXTURES[this.id]));
  }
}

async function setup(id: FixtureId) {
  const provider = new SwitchableProvider(id);
  TestBed.configureTestingModule({
    providers: [{ provide: SNAPSHOT_PROVIDER, useValue: provider }],
  });
  const store = TestBed.inject(FederationStore);
  await store.refresh();
  return { provider, store, filter: TestBed.inject(RemoteFilterStore) };
}

describe('isRemoteShown', () => {
  it.each([
    ['mfe1', [], true],
    ['mfe1', ['mfe1'], false],
    ['mfe1', ['mfe2'], true],
  ])('%s with hidden %j → %s', (name, hidden, shown) => {
    expect(isRemoteShown(name, new Set(hidden))).toBe(shown);
  });
});

describe('RemoteFilterStore', () => {
  it('hides nothing at first', async () => {
    const { filter } = await setup('clean-skip');

    expect(filter.hidden().size).toBe(0);
    expect(filter.isFiltering()).toBe(false);
  });

  it('toggles, shows only some, and shows all', async () => {
    const { filter } = await setup('clean-skip');

    filter.toggle('mfe1');
    expect([...filter.hidden()]).toEqual(['mfe1']);
    expect(filter.hiddenCount()).toBe(1);
    filter.toggle('mfe1');
    expect(filter.hidden().size).toBe(0);

    filter.showOnly(['mfe2']);
    expect([...filter.hidden()]).toEqual(['__NF-HOST__', 'mfe1']);

    filter.showAll();
    expect(filter.isFiltering()).toBe(false);
  });

  it('keeps surviving names on Refresh, drops vanished ones, shows new ones', async () => {
    const { provider, store, filter } = await setup('clean-skip');
    filter.toggle('__NF-HOST__');
    filter.toggle('mfe1');

    provider.id = 'frankenstein-live';
    const refreshing = store.refresh();
    // While capturing there is no model; the selection must not be lost in between.
    expect([...filter.hidden()]).toEqual(['__NF-HOST__', 'mfe1']);
    await refreshing;

    expect([...filter.hidden()]).toEqual(['__NF-HOST__']);
  });
});
