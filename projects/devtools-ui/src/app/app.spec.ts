import { provideRouter, Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import {
  FIXTURES,
  FixtureId,
  PRIMARY_FIXTURE_ID,
  SNAPSHOT_PROVIDER,
  SnapshotProvider,
  SnapshotV1,
} from 'devtools-bridge';
import { App } from './app';
import { appConfig } from './app.config';
import { routes } from './app.routes';
import { SnapshotExportService } from './shared/snapshot-export.service';

class StubSnapshotProvider implements SnapshotProvider {
  captureSnapshot(): Promise<SnapshotV1> {
    return Promise.resolve(structuredClone(FIXTURES[PRIMARY_FIXTURE_ID]));
  }
}

/**
 * Fixture-backed provider that counts captureSnapshot() invocations and
 * serves the listed fixtures in call order (the last one repeats).
 */
class SequenceSnapshotProvider implements SnapshotProvider {
  calls = 0;

  constructor(private readonly fixtureIds: readonly FixtureId[]) {}

  captureSnapshot(): Promise<SnapshotV1> {
    const id = this.fixtureIds[Math.min(this.calls, this.fixtureIds.length - 1)];
    this.calls++;
    return Promise.resolve(structuredClone(FIXTURES[id]));
  }
}

class NavigatingSnapshotProvider extends StubSnapshotProvider {
  private listener: (() => void) | null = null;

  onNavigated(listener: () => void): void {
    this.listener = listener;
  }

  navigate(): void {
    this.listener?.();
  }
}

/** Flush the store's pending capture promise, then re-render. */
async function settle(fixture: { whenStable(): Promise<unknown>; detectChanges(): void }) {
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter(routes),
        { provide: SNAPSHOT_PROVIDER, useClass: StubSnapshotProvider },
      ],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  // T8-AC-01 + T4-AC-01 (graph-view): the nav shows the V2 tab set in spec
  // order, without the Diagnostics tab (hidden until resolution-model
  // Task 10 lands).
  it('renders the V2 tab set', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    const labels = Array.from(compiled.querySelectorAll('.shell-nav a')).map((a) =>
      a.textContent?.trim(),
    );
    expect(labels).toEqual(['Packages', 'Remotes', 'Import Map', 'Graph']);
  });

  // T8-AC-01: `/packages` is the default route (since Task 10 the real
  // Packages view, since Task 11 the real Remotes view, since Task 12 the
  // real Import Map view). T4-AC-01 (graph-view): the diagnostics route is
  // no nav tab anymore but stays reachable by direct URL and still renders
  // the honest placeholder.
  it('defaults to /packages and renders honest placeholders on the open tabs', async () => {
    const fixture = TestBed.createComponent(App);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/');
    await settle(fixture);
    expect(router.url).toBe('/packages');
    const packagesView = (fixture.nativeElement as HTMLElement).querySelector('.view')!;
    expect(packagesView.querySelector('h1')?.textContent).toBe('Packages');
    expect(packagesView.textContent).not.toContain('view not implemented yet');

    for (const [url, title] of [
      ['/remotes', 'Remotes'],
      ['/import-map', 'Import Map'],
      ['/graph', 'Graph'],
    ]) {
      await router.navigateByUrl(url);
      await settle(fixture);
      const view = (fixture.nativeElement as HTMLElement).querySelector('.view')!;
      expect(view.querySelector('h1')?.textContent).toBe(title);
      expect(view.textContent).not.toContain('view not implemented yet');
    }

    await router.navigateByUrl('/diagnostics');
    await settle(fixture);
    const diagnosticsView = (fixture.nativeElement as HTMLElement).querySelector('.view')!;
    expect(diagnosticsView.querySelector('h1')?.textContent).toBe('Diagnostics');
    expect(diagnosticsView.textContent).toContain('view not implemented yet');
  });

  // T6: the shell-level export button follows the snapshot state.
  it('enables the export button once a snapshot is captured', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '.shell-export',
    )!;
    expect(button.textContent?.trim()).toBe('Export JSON');
    expect(button.disabled).toBe(true);

    await settle(fixture);
    expect(button.disabled).toBe(false);
  });

  // T8-AC-06 (shell level): while capturing, neither capture meta nor any
  // channel state is claimed; once captured, the identity line appears.
  it('shows page URL and captured-at in the shell status once captured', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.shell-status')).toBeNull();
    expect(el.querySelector('nf-capture-status-strip')).toBeNull();
    expect(el.querySelector<HTMLButtonElement>('.shell-refresh')!.disabled).toBe(true);

    await settle(fixture);
    const status = el.querySelector('.shell-status')!;
    const url = status.querySelector<HTMLAnchorElement>('a.shell-status-url')!;
    expect(url.textContent).toContain('https://lutzleonhardt.de/frankenstein-meeting-room/');
    expect(url.getAttribute('href')).toBe('https://lutzleonhardt.de/frankenstein-meeting-room/');
    expect(url.target).toBe('_blank');
    const date = status.querySelector<HTMLElement>('.shell-status-date')!;
    expect(date.textContent?.trim()).toBe('2026-08-11');
    expect(date.title).toBe('2026-08-11T11:56:25.504Z');
    expect(el.querySelector<HTMLButtonElement>('.shell-refresh')!.disabled).toBe(false);
  });

  // T8-AC-08: the generation badge is provenance surfaced by the shell —
  // v4 for the live fixture; the healthy live strip claims nothing else.
  it('shows the v4 generation badge and an otherwise quiet strip for the live fixture', async () => {
    const fixture = TestBed.createComponent(App);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    const badge = el.querySelector<HTMLAnchorElement>('a.strip-generation')!;
    expect(badge.textContent?.trim()).toBe('v4');
    expect(badge.getAttribute('href')).toBe('https://native-federation.com/');
    expect(badge.target).toBe('_blank');
    expect(el.querySelectorAll('.strip-entry')).toHaveLength(0);
  });

  // The panel reads the orchestrator registry up to v4; a newer orchestrator's
  // registry may be misread, so the views are replaced by a notice. pool-showcase
  // carries a descriptor (4.8.0), so only the version is changed here.
  it('blocks the views when the orchestrator is newer than v4', async () => {
    const snapshot = structuredClone(FIXTURES['pool-showcase']);
    snapshot.runtimeSource!.orchestratorVersion = '5.0.0';
    TestBed.overrideProvider(SNAPSHOT_PROVIDER, {
      useValue: { captureSnapshot: () => Promise.resolve(snapshot) },
    });
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl('/packages');
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('.unsupported-orchestrator')?.textContent).toContain(
      'Orchestrator 5.0.0 is too new for this devtools',
    );
    expect(el.querySelectorAll('.shell-nav a')).toHaveLength(0);
    expect(el.querySelector('nf-remote-filter')).toBeNull();
    expect(el.querySelector('router-outlet')).toBeNull();
    expect(el.querySelector<HTMLButtonElement>('.shell-refresh')).not.toBeNull();
    expect(el.querySelector<HTMLButtonElement>('.shell-export')!.disabled).toBe(false);
  });

  // Refresh sets the store to 'capturing' and a failed capture to 'error'; neither
  // may bring the views back for a page already found unsupported.
  it('keeps the block while re-capturing and after a failed capture', async () => {
    const snapshot = structuredClone(FIXTURES['pool-showcase']);
    snapshot.runtimeSource!.orchestratorVersion = '5.0.0';
    let rejectSecond!: (error: Error) => void;
    let calls = 0;
    TestBed.overrideProvider(SNAPSHOT_PROVIDER, {
      useValue: {
        captureSnapshot: () =>
          calls++ === 0
            ? Promise.resolve(snapshot)
            : new Promise<SnapshotV1>((_, reject) => (rejectSecond = reject)),
      },
    });
    const fixture = TestBed.createComponent(App);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.unsupported-orchestrator')).not.toBeNull();

    el.querySelector<HTMLButtonElement>('.shell-refresh')!.click();
    fixture.detectChanges();
    expect(el.querySelector('.unsupported-orchestrator')).not.toBeNull();
    expect(el.querySelectorAll('.shell-nav a')).toHaveLength(0);

    rejectSecond(new Error('inspected page went away'));
    await settle(fixture);
    expect(el.querySelector('.unsupported-orchestrator')).not.toBeNull();
    expect(el.querySelectorAll('.shell-nav a')).toHaveLength(0);
  });

  it('keeps the views for a v4 orchestrator', async () => {
    TestBed.overrideProvider(SNAPSHOT_PROVIDER, {
      useValue: new SequenceSnapshotProvider(['pool-showcase']),
    });
    const fixture = TestBed.createComponent(App);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('.unsupported-orchestrator')).toBeNull();
    expect(el.querySelectorAll('.shell-nav a').length).toBeGreaterThan(0);
  });

  // share-pools T6-AC-04/06: the Pools tab appears only for a
  // capture carrying pool tags (a pool or an orphan tag).
  it('shows the Pools tab only when the capture carries pool tags', async () => {
    const navOf = async (id: FixtureId) => {
      TestBed.overrideProvider(SNAPSHOT_PROVIDER, { useValue: new SequenceSnapshotProvider([id]) });
      const fixture = TestBed.createComponent(App);
      await settle(fixture);
      return Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll('.shell-nav a'),
      ).map((a) => a.textContent?.trim());
    };
    expect(await navOf('pool-tag-orphan')).toEqual([
      'Packages',
      'Remotes',
      'Import Map',
      'Graph',
      'Pools',
    ]);
  });

  it('hides the Pools tab without pool tags', async () => {
    TestBed.overrideProvider(SNAPSHOT_PROVIDER, {
      useValue: new SequenceSnapshotProvider(['frankenstein-live']),
    });
    const fixture = TestBed.createComponent(App);
    await settle(fixture);
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Pools');
  });

  // T8-AC-08: lab fixtures carry the v4.5 generation.
  it('shows the v4.5 generation badge for a lab fixture', async () => {
    TestBed.overrideProvider(SNAPSHOT_PROVIDER, {
      useValue: new SequenceSnapshotProvider(['clean-skip']),
    });
    const fixture = TestBed.createComponent(App);
    await settle(fixture);
    expect(
      (fixture.nativeElement as HTMLElement)
        .querySelector('.strip-generation')
        ?.textContent?.trim(),
    ).toBe('v4.5');
  });

  // T8-AC-05: a not-recognized channel renders in warning tone with the
  // reason verbatim as tooltip; the capture meta stays visible.
  it('renders not-recognized channels as warnings with the verbatim reason', async () => {
    const provider = new SequenceSnapshotProvider(['synthetic-not-recognized']);
    TestBed.overrideProvider(SNAPSHOT_PROVIDER, { useValue: provider });
    const fixture = TestBed.createComponent(App);
    await settle(fixture);

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.shell-status')?.textContent).toContain('synthetic-fixture.example');
    const warnings = Array.from(el.querySelectorAll<HTMLElement>('.strip-warning'));
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings[0].title).toBe(
      'the orchestrator holds no remotes or externals yet: initFederation is still running, failed, or had nothing to register',
    );
  });

  // The shell refresh re-invokes captureSnapshot() through the single
  // store; meta and strip follow the refreshed snapshot.
  it('refresh re-captures through the shared store', async () => {
    const provider = new SequenceSnapshotProvider(['frankenstein-live', 'synthetic-empty-page']);
    TestBed.overrideProvider(SNAPSHOT_PROVIDER, { useValue: provider });
    const fixture = TestBed.createComponent(App);
    await settle(fixture);

    const el = fixture.nativeElement as HTMLElement;
    expect(provider.calls).toBe(1);
    expect(el.querySelector('.shell-status')?.textContent).toContain('frankenstein-meeting-room');

    el.querySelector<HTMLButtonElement>('.shell-refresh')!.click();
    await settle(fixture);

    expect(provider.calls).toBe(2);
    expect(el.querySelector('.shell-status')?.textContent).toContain('synthetic-fixture.example');
    // The empty page publishes no orchestrator hook, so the panel is disabled.
    expect(el.querySelector('.devtools-disabled')).not.toBeNull();
  });

  // Without the __NF_ORCHESTRATOR__ hook (orchestrator < 4.7, or no Native
  // Federation) the collector reads no registry; the panel says it is disabled
  // and keeps only the capture identity and the shell actions.
  it('disables the panel when the page publishes no orchestrator hook', async () => {
    TestBed.overrideProvider(SNAPSHOT_PROVIDER, {
      useValue: new SequenceSnapshotProvider(['synthetic-empty-page']),
    });
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl('/packages');
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('.devtools-disabled')?.textContent).toContain('DevTools are disabled');
    expect(el.querySelector('.devtools-disabled')?.textContent).toContain('__NF_ORCHESTRATOR__');
    // Orchestrator main (unreleased) drops the hook under devtools.enable: false.
    expect(el.querySelector('.devtools-disabled')?.textContent).toContain('devtools.enable: false');
    expect(el.querySelectorAll('.shell-nav a')).toHaveLength(0);
    expect(el.querySelector('nf-remote-filter')).toBeNull();
    expect(el.querySelector('nf-capture-status-strip')).toBeNull();
    expect(el.querySelector('router-outlet')).toBeNull();
    expect(el.querySelector('.shell-status')?.textContent).toContain('synthetic-fixture.example');
    expect(el.querySelector<HTMLButtonElement>('.shell-refresh')!.disabled).toBe(false);
    expect(el.querySelector<HTMLButtonElement>('.shell-export')!.disabled).toBe(false);
  });

  // F10: after the inspected page navigates the shown capture is marked
  // stale next to its date; Refresh clears the mark.
  it('marks the capture stale after a navigation until refresh', async () => {
    const provider = new NavigatingSnapshotProvider();
    TestBed.overrideProvider(SNAPSHOT_PROVIDER, { useValue: provider });
    const fixture = TestBed.createComponent(App);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.shell-status-stale')).toBeNull();

    provider.navigate();
    await fixture.whenStable();
    expect(el.querySelector('.shell-status-date + .shell-status-stale')?.textContent?.trim()).toBe(
      'page navigated since this capture — Refresh to update',
    );

    el.querySelector<HTMLButtonElement>('.shell-refresh')!.click();
    await settle(fixture);
    expect(el.querySelector('.shell-status-stale')).toBeNull();
  });

  // Dev environment only: the fixture picker mounts in the status line via
  // environment.shellExtras (the extension environment ships an empty list).
  it('mounts the dev fixture picker in the status line', async () => {
    const fixture = TestBed.createComponent(App);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.shell-status nf-fixture-picker select')).not.toBeNull();
  });

  // T6: clicking the button delegates to the export service.
  it('delegates the export click to the export service', async () => {
    const service = TestBed.inject(SnapshotExportService);
    const exportSpy = vi.spyOn(service, 'exportCurrent').mockImplementation(() => {});

    const fixture = TestBed.createComponent(App);
    await settle(fixture);
    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('.shell-export')!
      .click();

    expect(exportSpy).toHaveBeenCalledTimes(1);
  });
});

// T2: dev mode serves fixture-backed snapshots through the real DI wiring.
describe('appConfig snapshot provider', () => {
  it('provides the primary fixture snapshot', async () => {
    TestBed.configureTestingModule({ providers: [...appConfig.providers] });
    const provider = TestBed.inject(SNAPSHOT_PROVIDER);
    const snapshot = await provider.captureSnapshot();
    expect(snapshot.schemaVersion).toBe(1);
    expect(snapshot.capture.mode).toBe('passive');
    expect(Object.keys(snapshot.runtime!.remotes)).toContain('whiteboard');
    expect(PRIMARY_FIXTURE_ID).toBe('frankenstein-live');
  });
});
