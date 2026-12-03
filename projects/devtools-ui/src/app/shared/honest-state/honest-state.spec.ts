import { TestBed } from '@angular/core/testing';

import { StateBadge } from './state-badge';

// T3-AC-04: the honest-state primitives are shared components with distinct
// renderings for missing / partial / ambiguous.
describe('honest-state primitives', () => {
  it('partial badge renders distinctly from the ambiguous badge', () => {
    const partial = TestBed.createComponent(StateBadge);
    partial.componentRef.setInput('kind', 'partial');
    partial.detectChanges();
    const ambiguous = TestBed.createComponent(StateBadge);
    ambiguous.componentRef.setInput('kind', 'ambiguous');
    ambiguous.detectChanges();

    const partialEl = (partial.nativeElement as HTMLElement).querySelector('.badge')!;
    const ambiguousEl = (ambiguous.nativeElement as HTMLElement).querySelector('.badge')!;
    expect(partialEl.textContent?.trim()).toBe('partial');
    expect(ambiguousEl.textContent?.trim()).toBe('ambiguous');
    expect(partialEl.classList.contains('badge-partial')).toBe(true);
    expect(partialEl.classList.contains('badge-ambiguous')).toBe(false);
    expect(ambiguousEl.classList.contains('badge-ambiguous')).toBe(true);
    expect(ambiguousEl.classList.contains('badge-partial')).toBe(false);
  });

  it('badge exposes an optional note as tooltip', () => {
    const fixture = TestBed.createComponent(StateBadge);
    fixture.componentRef.setInput('kind', 'ambiguous');
    fixture.componentRef.setInput('note', 'association not proven by evidence');
    fixture.detectChanges();
    const badge = (fixture.nativeElement as HTMLElement).querySelector('.badge')!;
    expect(badge.getAttribute('title')).toBe('association not proven by evidence');
  });
});
