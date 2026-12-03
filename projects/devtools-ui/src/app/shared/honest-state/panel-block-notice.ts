import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import type { PanelBlock } from '../panel-block';
import { SUPPORTED_ORCHESTRATOR_MAJOR } from '../supported-orchestrator';

@Component({
  selector: 'nf-panel-block-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (block().kind) {
      @case ('disabled') {
        <div class="not-detected devtools-disabled" role="status">
          <p class="not-detected-title">DevTools are disabled</p>
          <p class="not-detected-reason">
            This page publishes no <code>window.__NF_ORCHESTRATOR__</code> hook. The panel reads the
            Native Federation registry only through that hook, which the orchestrator publishes
            since v4.7. If the page was still loading, Refresh once it has started.
          </p>
        </div>
      }
      @case ('too-new') {
        <div class="not-detected unsupported-orchestrator" role="status">
          <p class="not-detected-title">
            Orchestrator {{ version() }} is too new for this devtools
          </p>
          <p class="not-detected-reason">
            This version of Native Federation DevTools supports the orchestrator up to v{{ major }}.
            Its registry may have a shape this panel would misread, so no views are shown. Check for
            a newer DevTools release.
          </p>
        </div>
      }
    }
  `,
  styleUrl: './panel-block-notice.css',
})
export class PanelBlockNotice {
  readonly block = input.required<PanelBlock>();
  protected readonly major = SUPPORTED_ORCHESTRATOR_MAJOR;

  protected version(): string {
    const block = this.block();
    return block.kind === 'too-new' ? block.version : '';
  }
}
