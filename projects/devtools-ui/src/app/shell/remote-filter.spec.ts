/**
 * The shell's remote picker over a seeded 60-remote coverage: every listed
 * name renders, search narrows the rows but never the "of 60" total, rows
 * carry coverage chips only for what was lost, and Escape hands focus back.
 */
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import type { CaptureCoverage, RemoteCoverage } from '../shared/store/capture-coverage';
import type { FederationModel } from '../shared/store/federation-model';
import { FederationStore } from '../shared/store/federation-store';
import { RemoteFilterStore } from '../shared/store/remote-filter-store';
import { RemoteFilter } from './remote-filter';
import { buildRemoteFilterVm } from './remote-filter-vm';

const NAMES = Array.from({ length: 60 }, (_, index) => `team-${String(index).padStart(2, '0')}`);

function coverageOf(overrides: Record<string, RemoteCoverage> = {}, unlisted = 0): CaptureCoverage {
  return {
    remoteNames: NAMES,
    byRemote: new Map(NAMES.map((name) => [name, overrides[name] ?? 'complete'])),
    incompleteScopes: [],
    unlistedScopes: 0,
    unlistedRemotes: unlisted,
    unreadFields: [],
    unreadFieldsTruncated: false,
    known: true,
  };
}

async function render(coverage: CaptureCoverage) {
  await TestBed.configureTestingModule({
    imports: [RemoteFilter],
    providers: [
      {
        provide: FederationStore,
        useValue: { model: signal({ coverage } as FederationModel) },
      },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(RemoteFilter);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const toggle = el.querySelector<HTMLButtonElement>('.remote-filter-toggle')!;
  toggle.click();
  fixture.detectChanges();
  return { fixture, el, toggle };
}

describe('buildRemoteFilterVm', () => {
  it('counts hidden remotes and only chips what was lost', () => {
    const vm = buildRemoteFilterVm(
      coverageOf({ 'team-03': 'incomplete', 'team-04': 'unregistered' }, 2),
      new Set(['team-00']),
      '',
    );

    expect(vm.summary).toBe('59 of 60 shown');
    expect(vm.filtering).toBe(true);
    expect(vm.rows[0]).toMatchObject({ name: 'team-00', shown: false, coverage: null });
    expect(vm.rows[3].coverage?.label).toBe('incomplete');
    expect(vm.rows[4].coverage?.label).toBe('not registered');
    expect(vm.unlistedNote).toBe('2 remote keys could not be listed');
  });

  it('labels the host and matches it by display name', () => {
    const coverage = { ...coverageOf(), remoteNames: ['__NF-HOST__', ...NAMES] };

    const vm = buildRemoteFilterVm(coverage, new Set(), 'host');

    expect(vm.rows.map((row) => row.label)).toEqual(['host']);
    expect(vm.matchingNames).toEqual(['__NF-HOST__']);
  });
});

describe('RemoteFilter', () => {
  it('renders all 60 remotes as labelled checkboxes', async () => {
    const { el, toggle } = await render(coverageOf());

    expect(toggle.textContent?.trim()).toBe('Remotes: 60 of 60 shown');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const rows = el.querySelectorAll('label.remote-filter-row');
    expect(rows.length).toBe(60);
    expect(rows[0].querySelector('input[type="checkbox"]')).not.toBeNull();
    expect(rows[0].textContent?.trim()).toBe('team-00');
  });

  it('narrows rows by search but keeps the total, and Only matching hides the rest', async () => {
    const { fixture, el } = await render(coverageOf());
    const search = el.querySelector<HTMLInputElement>('.remote-filter-search')!;
    search.value = 'team-1';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(el.querySelectorAll('label.remote-filter-row').length).toBe(10);
    expect(el.querySelector('.remote-filter-count')?.textContent).toContain('60 of 60 shown');

    const onlyMatching = Array.from(el.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Only matching',
    )!;
    onlyMatching.click();
    fixture.detectChanges();
    expect(TestBed.inject(RemoteFilterStore).hidden().size).toBe(50);
    expect(el.querySelector('.remote-filter-count')?.textContent).toContain('10 of 60 shown');
  });

  // Showing only zero matches would hide every remote in every tab.
  it('disables Only matching when the search matches no remote', async () => {
    const { fixture, el } = await render(coverageOf());
    const search = el.querySelector<HTMLInputElement>('.remote-filter-search')!;
    search.value = 'no-such-remote';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const onlyMatching = Array.from(el.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Only matching',
    )!;
    expect(onlyMatching.disabled).toBe(true);
    onlyMatching.click();
    fixture.detectChanges();
    expect(TestBed.inject(RemoteFilterStore).hidden().size).toBe(0);
  });

  it('toggles a remote from its checkbox', async () => {
    const { fixture, el } = await render(coverageOf());

    el.querySelector<HTMLInputElement>('label.remote-filter-row input')!.click();
    fixture.detectChanges();

    expect([...TestBed.inject(RemoteFilterStore).hidden()]).toEqual(['team-00']);
  });

  it('closes on Escape and returns focus to the toggle', async () => {
    const { fixture, el, toggle } = await render(coverageOf());

    el.querySelector('.remote-filter-search')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    fixture.detectChanges();

    expect(el.querySelector('.remote-filter-panel')).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  // The panel is not in the DOM while closed, so aria-controls must not point at it then.
  it('references the panel from aria-controls only while it is open', async () => {
    const { fixture, toggle } = await render(coverageOf());

    expect(toggle.getAttribute('aria-controls')).toBe('nf-remote-filter-panel');
    toggle.click();
    fixture.detectChanges();
    expect(toggle.hasAttribute('aria-controls')).toBe(false);
  });

  it('closes on a pointerdown outside, but not on one inside the panel', async () => {
    const { fixture, el } = await render(coverageOf());

    el.querySelector('.remote-filter-search')!.dispatchEvent(
      new Event('pointerdown', { bubbles: true }),
    );
    fixture.detectChanges();
    expect(el.querySelector('.remote-filter-panel')).not.toBeNull();

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    fixture.detectChanges();
    expect(el.querySelector('.remote-filter-panel')).toBeNull();
  });
});
