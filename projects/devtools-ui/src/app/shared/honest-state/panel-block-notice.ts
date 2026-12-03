import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import type { PanelBlock } from '../panel-block';
import { SUPPORTED_ORCHESTRATOR_MAJOR } from '../supported-orchestrator';

@Component({
  selector: 'nf-panel-block-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (block().kind) {
      @case ('disabled') {
        <div class="block-notice devtools-disabled" role="status">
          <p class="block-notice-title">DevTools are disabled</p>
          <p class="block-notice-reason">
            This page publishes no <code>window.__NF_ORCHESTRATOR__</code> hook. The panel reads the
            Native Federation registry only through that hook, which the orchestrator publishes
            since v4.7. Newer orchestrators leave it out when the host sets
            <code>devtools.enable: false</code>. If the page was still loading, Refresh once it has
            started.
          </p>
        </div>
      }
      @case ('too-new') {
        <div class="block-notice unsupported-orchestrator" role="status">
          <p class="block-notice-title">
            Orchestrator {{ version() }} is too new for this devtools
          </p>
          <p class="block-notice-reason">
            This version of Native Federation DevTools supports the orchestrator up to v{{ major }}.
            Its registry may have a shape this panel would misread, so no views are shown. Check for
            a newer DevTools release.
          </p>
        </div>
      }
      @case ('uninterpretable') {
        <div class="block-notice uninterpretable-capture" role="status">
          <p class="block-notice-title">This capture could not be interpreted</p>
          <p class="block-notice-reason">
            The page was captured, but this panel failed to read the snapshot:
            <code>{{ message() }}</code
            >. Export JSON and report it.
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

  protected message(): string {
    const block = this.block();
    return block.kind === 'uninterpretable' ? block.message : '';
  }
}
