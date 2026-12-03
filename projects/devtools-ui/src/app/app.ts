import { NgComponentOutlet } from '@angular/common';
import { Component, computed, inject, linkedSignal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { environment } from '../environments/environment';
import { SnapshotExportService } from './shared/snapshot-export.service';
import { PanelBlockNotice } from './shared/honest-state/panel-block-notice';
import { PanelBlock, panelBlock } from './shared/panel-block';
import { FederationStore, SnapshotState } from './shared/store/federation-store';
import { hasPoolTags } from './views/pools/pools-view-model';
import { CaptureStatusStrip } from './shell/capture-status-strip';
import { RemoteFilter } from './shell/remote-filter';

@Component({
  selector: 'nf-root',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    CaptureStatusStrip,
    RemoteFilter,
    NgComponentOutlet,
    PanelBlockNotice,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly exporter = inject(SnapshotExportService);
  private readonly store = inject(FederationStore);

  /** Dev-only shell additions (fixture picker); empty in the extension build. */
  protected readonly shellExtras = environment.shellExtras;

  protected readonly stale = this.store.stale;

  protected readonly capturing = computed(() => this.store.state().status === 'capturing');

  // Held through a refresh or a failed capture, so a blocked panel never flashes its views. A
  // registry the panel does not read ('disabled', 'too new') explains an ingest failure, so it wins.
  // 'uninterpretable' describes a snapshot a failed capture no longer holds, so the error drops it.
  protected readonly block = linkedSignal<SnapshotState, PanelBlock | null>({
    source: this.store.state,
    computation: (state, previous) => {
      if (state.status === 'error' && previous?.value?.kind === 'uninterpretable') return null;
      if (state.status !== 'captured') return previous?.value ?? null;
      const message = this.store.ingestError();
      return (
        panelBlock(state.snapshot) ??
        (message === null ? null : { kind: 'uninterpretable', message })
      );
    },
  });

  protected readonly hasPools = computed(() => {
    const model = this.store.model();
    return model !== null && hasPoolTags(model.resolutionProjection);
  });

  /**
   * Capture identity of the current snapshot. Read from the store directly,
   * not through a view-model builder: the shell is channel-agnostic — which
   * page was captured when is evidence even when nothing was detected.
   * `capturedDate` is the UTC date part of the verbatim ISO stamp; the
   * full stamp stays available as the tooltip.
   */
  protected readonly capture = computed(() => {
    const state = this.store.state();
    if (state.status !== 'captured') {
      return null;
    }
    const { pageUrl, capturedAt } = state.snapshot.capture;
    return { pageUrl, capturedAt, capturedDate: capturedAt.slice(0, 10) };
  });

  protected refresh(): void {
    void this.store.refresh();
  }
}
