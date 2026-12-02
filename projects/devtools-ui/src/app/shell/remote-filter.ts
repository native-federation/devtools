import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';

import { FederationStore } from '../shared/store/federation-store';
import { RemoteFilterStore } from '../shared/store/remote-filter-store';
import { RemoteFilterVm, buildRemoteFilterVm } from './remote-filter-vm';

/** The shell's remote picker: lists every captured remote name, whatever the capture lost. */
@Component({
  selector: 'nf-remote-filter',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './remote-filter.html',
  styleUrl: './remote-filter.css',
  host: { '(document:pointerdown)': 'closeOutside($event)' },
})
export class RemoteFilter {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly store = inject(FederationStore);
  protected readonly filter = inject(RemoteFilterStore);
  private readonly toggleButton = viewChild.required<ElementRef<HTMLButtonElement>>('toggle');

  protected readonly open = signal(false);
  protected readonly query = signal('');

  protected readonly vm = computed<RemoteFilterVm | null>(() => {
    const model = this.store.model();
    return model === null
      ? null
      : buildRemoteFilterVm(model.coverage, this.filter.hidden(), this.query());
  });

  protected toggleOpen(): void {
    this.open.update((open) => !open);
  }

  protected close(): void {
    this.open.set(false);
    this.toggleButton().nativeElement.focus();
  }

  // No refocus: the pointer already moved focus where the user wants it.
  protected closeOutside(event: Event): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node | null)) {
      this.open.set(false);
    }
  }

  protected setQuery(query: string): void {
    this.query.set(query);
  }
}
