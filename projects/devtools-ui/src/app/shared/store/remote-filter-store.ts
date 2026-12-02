import { Injectable, computed, inject, linkedSignal } from '@angular/core';

import { FederationStore } from './federation-store';

export function isRemoteShown(name: string, hidden: ReadonlySet<string>): boolean {
  return !hidden.has(name);
}

/**
 * The remotes the user chose to hide, shared by every tab. A deny-list, so a
 * remote that appears in a newer capture is shown. A new capture keeps the
 * hidden names it still lists; while capturing (no model) the set is kept.
 */
@Injectable({ providedIn: 'root' })
export class RemoteFilterStore {
  private readonly store = inject(FederationStore);

  readonly hidden = linkedSignal<ReturnType<FederationStore['model']>, ReadonlySet<string>>({
    source: this.store.model,
    computation: (model, previous) => {
      const kept = previous?.value ?? new Set<string>();
      if (model === null) {
        return kept;
      }
      const listed = new Set(model.coverage.remoteNames);
      return new Set([...kept].filter((name) => listed.has(name)));
    },
  });

  readonly hiddenCount = computed(() => this.hidden().size);
  readonly isFiltering = computed(() => this.hidden().size > 0);

  toggle(name: string): void {
    const next = new Set(this.hidden());
    if (!next.delete(name)) {
      next.add(name);
    }
    this.hidden.set(next);
  }

  showAll(): void {
    this.hidden.set(new Set());
  }

  /** Hides every listed remote except `names`. */
  showOnly(names: readonly string[]): void {
    const shown = new Set(names);
    const listed = this.store.model()?.coverage.remoteNames ?? [];
    this.hidden.set(new Set(listed.filter((name) => !shown.has(name))));
  }
}
