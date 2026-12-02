import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { SUPPORTED_ORCHESTRATOR_MAJOR } from '../supported-orchestrator';

@Component({
  selector: 'nf-unsupported-orchestrator',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="not-detected unsupported-orchestrator" role="status">
      <p class="not-detected-title">Orchestrator {{ version() }} is too new for this devtools</p>
      <p class="not-detected-reason">
        This version of Native Federation DevTools supports the orchestrator up to v{{ major }}.
        Its registry may have a shape this panel would misread, so no views are shown. Check for
        a newer DevTools release.
      </p>
    </div>
  `,
  styleUrl: './not-detected.css',
})
export class UnsupportedOrchestrator {
  readonly version = input.required<string>();
  protected readonly major = SUPPORTED_ORCHESTRATOR_MAJOR;
}
