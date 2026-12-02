/**
 * The app-wide remote filter as each tab's view-model builder applies it.
 * frankenstein-live lists __NF-HOST__, mermaid and whiteboard;
 * pool-showcase carries tag pools. Hiding every remote shows what each tab
 * keeps regardless (Import Map: entries no remote is attributed to).
 */
import { FIXTURES, type FixtureId, NF_HOST } from 'devtools-bridge';

import type { FederationModel } from '../shared/store/federation-model';
import { ingestSnapshot } from '../shared/store/ingest';
import { buildImportMapVm } from './import-map/import-map-view-model';
import { buildPackagesVm } from './packages/packages-view-model';
import { buildPoolsVm } from './pools/pools-view-model';
import { buildRemotesVm } from './remotes/remotes-view-model';

const modelOf = (id: FixtureId): FederationModel => ingestSnapshot(FIXTURES[id]);
const allNames = (model: FederationModel) => new Set(model.coverage.remoteNames);

describe('Remotes tab', () => {
  it('drops hidden remotes from the list', () => {
    const vm = buildRemotesVm(modelOf('frankenstein-live'), {
      selectedName: null,
      hidden: new Set(['mermaid']),
    });

    expect(vm.rows.map((row) => row.payload.name)).toEqual(['whiteboard', NF_HOST]);
  });

  it('says the filter hid everything instead of claiming an empty capture', () => {
    const model = modelOf('frankenstein-live');

    const vm = buildRemotesVm(model, { selectedName: null, hidden: allNames(model) });

    expect(vm.rows).toEqual([]);
    expect(vm.emptyNote).toBe('every remote is hidden by the remote filter');
  });

  // A name the registry lists without a captured registration still gets a row, marked by its chip.
  it('lists an unregistered remote with its coverage chip', () => {
    const snapshot = structuredClone(FIXTURES['frankenstein-live']);
    snapshot.runtime!.remoteNames = [...snapshot.runtime!.remoteNames!, 'lost'];

    const vm = buildRemotesVm(ingestSnapshot(snapshot), { selectedName: null });

    const lost = vm.rows.find((row) => row.payload.name === 'lost')!.payload;
    expect(lost).toMatchObject({ marks: [], serves: null });
    expect(lost.coverage?.label).toBe('not registered');
  });

  it('explains a selected unregistered remote instead of an empty detail', () => {
    const snapshot = structuredClone(FIXTURES['frankenstein-live']);
    snapshot.runtime!.remoteNames = [...snapshot.runtime!.remoteNames!, 'lost'];
    const model = ingestSnapshot(snapshot);

    const lost = buildRemotesVm(model, { selectedName: 'lost' });
    const registered = buildRemotesVm(model, { selectedName: 'mermaid' });
    // An unknown name (e.g. a stale `select` param) is not claimed to be listed by the registry.
    const unknown = buildRemotesVm(model, { selectedName: 'nowhere' });

    expect(lost.detail).toBeNull();
    expect(lost.detailNote).toBe('Listed by the registry, but its registration was not captured.');
    expect(registered.detailNote).toBeNull();
    expect(unknown.detailNote).toBeNull();
  });
});

describe('Packages tab', () => {
  it('keeps a package while any involved remote is shown, and its detail when selected', () => {
    const model = modelOf('frankenstein-live');
    const ui = { filter: 'all' as const, selectedParticipant: null, selectedId: null };
    const unfiltered = buildPackagesVm(model, ui);
    const first = unfiltered.rows[0].payload as { packageName: string };

    const filtered = buildPackagesVm(model, {
      ...ui,
      hidden: allNames(model),
      selectedId: first.packageName,
    });

    expect(unfiltered.rows.length).toBeGreaterThan(0);
    expect(filtered.rows).toEqual([]);
    expect(filtered.participants).toEqual([]);
    expect(filtered.emptyNote).toBe(
      'every package involves only remotes hidden by the remote filter',
    );
    expect(filtered.selectedPackage).toBe(first.packageName);
  });

  // pooling-anchor: the host is involved in 1 of 2 packages. Hiding the selected participant
  // removes its chip, so the selection must stop narrowing instead of becoming uncleareable.
  it('treats a hidden selected participant as no selection, and restores it when shown', () => {
    const model = modelOf('pooling-anchor');
    const ui = { filter: 'all' as const, selectedId: null };
    const hidden = new Set([NF_HOST]);

    const selectedHidden = buildPackagesVm(model, { ...ui, selectedParticipant: NF_HOST, hidden });
    const noneHidden = buildPackagesVm(model, { ...ui, selectedParticipant: null, hidden });
    const selectedShown = buildPackagesVm(model, { ...ui, selectedParticipant: NF_HOST });

    expect(selectedHidden).toEqual(noneHidden);
    expect(selectedHidden.rows).toHaveLength(2);
    expect(selectedShown.rows).toHaveLength(1);
  });
});

describe('Pools tab', () => {
  it('hides a pool whose tagging remotes are all hidden', () => {
    const model = modelOf('pool-showcase');
    const projection = model.resolutionProjection;

    expect(buildPoolsVm(projection, null).pools.length).toBeGreaterThan(0);
    const filtered = buildPoolsVm(projection, null, null, allNames(model));
    expect(filtered.pools).toEqual([]);
    expect(filtered.emptyNote).toBe(
      'Every pool involves only remotes hidden by the remote filter.',
    );
  });
});

describe('Import Map tab', () => {
  it('keeps only entries without an attributed remote when every remote is hidden', () => {
    const model = modelOf('frankenstein-live');
    const rowsOf = (vm: ReturnType<typeof buildImportMapVm>) =>
      vm.sections.flatMap((section) => section.groups.flatMap((group) => group.rows));
    const unfiltered = rowsOf(buildImportMapVm(model, { selected: null }));

    const kept = rowsOf(buildImportMapVm(model, { selected: null, hidden: allNames(model) }));

    expect(kept.length).toBeLessThan(unfiltered.length);
    for (const row of kept) {
      expect(row.sources.every((source) => source.remoteSelect === null)).toBe(true);
      expect(row.claims).toEqual([]);
      expect(row.claimlessConsumers).toEqual([]);
    }
  });
});
