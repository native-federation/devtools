/**
 * Tip specs: which list tips take the pointer, where tips open, and what
 * closes them. jsdom has no layout, so these pin the decision and the
 * bindings only; whether stacked targets under a tip stay clickable needs a
 * manual hit-test check in the extension.
 */
import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { TipHost, TipPopup } from './tip';

@Component({
  imports: [TipHost, TipPopup],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div nfTips>
      <span class="plain" tabindex="0" data-tip="plain tip">plain</span>
      <span class="list" tabindex="0" data-tip-list [attr.data-tip]="list()">list</span>
      <nf-tip />
    </div>
  `,
})
class TipTestHost {
  readonly list = signal('');
}

const entries = (count: number) =>
  Array.from({ length: count }, (_, index) => `@angular/common/entry-${index}`).join(', ');

describe('Tips', () => {
  let fixture: ComponentFixture<TipTestHost>;
  let el: HTMLElement;
  let innerWidth: PropertyDescriptor | undefined;

  beforeEach(() => {
    innerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
    fixture = TestBed.createComponent(TipTestHost);
    el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
  });

  afterEach(() => {
    if (innerWidth) Object.defineProperty(window, 'innerWidth', innerWidth);
    vi.restoreAllMocks();
  });

  function target(selector: '.plain' | '.list', rect = new DOMRect(20, 100, 60, 20)) {
    const node = el.querySelector<HTMLElement>(selector)!;
    vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(rect);
    return node;
  }

  function hover(node: Element): HTMLElement | null {
    node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    fixture.detectChanges();
    return tip();
  }

  function tip(): HTMLElement | null {
    return el.querySelector<HTMLElement>('.nf-tip');
  }

  function showList(count: number): { node: HTMLElement; popup: HTMLElement } {
    fixture.componentInstance.list.set(entries(count));
    fixture.detectChanges();
    const node = target('.list');
    return { node, popup: hover(node)! };
  }

  it('keeps a short list out of the pointer’s way, a gap below its target', () => {
    const { popup } = showList(3);
    expect(popup.classList).toContain('nf-tip-list');
    expect(popup.classList).not.toContain('nf-tip-scroll');
    expect(popup.hasAttribute('tabindex')).toBe(false);
    expect(popup.style.top).toBe('126px');
  });

  it('lets a long list take the pointer, flush with its target and focusable', () => {
    const { popup } = showList(20);
    expect(popup.classList).toContain('nf-tip-scroll');
    expect(popup.getAttribute('tabindex')).toBe('-1');
    expect(popup.style.top).toBe('120px');
  });

  it('treats a list with a row too wide for the tip as scrollable', () => {
    fixture.componentInstance.list.set(`short, ${'x'.repeat(81)}`);
    fixture.detectChanges();
    expect(hover(target('.list'))!.classList).toContain('nf-tip-scroll');
  });

  it('anchors a tip that would overflow on the right to its target’s right edge', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
    const popup = hover(target('.plain', new DOMRect(700, 100, 60, 20)))!;
    expect(popup.style.right).toBe('40px');
    expect(popup.style.left).toBe('');
  });

  it('anchors a tip with room on the right to its target’s left edge', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
    const popup = hover(target('.plain', new DOMRect(300, 100, 60, 20)))!;
    expect(popup.style.left).toBe('300px');
    expect(popup.style.right).toBe('');
  });

  it('closes on a scroll elsewhere but not on a scroll inside the tip', () => {
    // Moved from graph.spec: a long entrypoint list scrolls without closing.
    const { popup } = showList(20);
    popup.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    expect(tip()).not.toBeNull();
    document.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    expect(tip()).toBeNull();
  });

  it('stays open while the pointer moves into the tip, and closes when it leaves', () => {
    const { node, popup } = showList(20);
    node.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: popup }));
    fixture.detectChanges();
    expect(tip()).not.toBeNull();
    popup.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: el }));
    fixture.detectChanges();
    expect(tip()).toBeNull();
  });

  it('closes when the pointer leaves the target for anything but the tip', () => {
    const { node } = showList(3);
    node.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: el }));
    fixture.detectChanges();
    expect(tip()).toBeNull();
  });

  it('stays open when focus moves into a scrollable tip (a click inside it)', () => {
    fixture.componentInstance.list.set(entries(20));
    fixture.detectChanges();
    const node = target('.list');
    node.focus();
    fixture.detectChanges();
    const popup = tip()!;
    // tabindex=-1 makes the tip focusable, so a click inside it moves focus
    // there and focusout's relatedTarget is the tip itself.
    popup.focus();
    fixture.detectChanges();
    expect(document.activeElement).toBe(popup);
    expect(tip()).not.toBeNull();
  });

  it('closes when focus leaves to nowhere', () => {
    const { node } = showList(20);
    node.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    fixture.detectChanges();
    expect(tip()).toBeNull();
  });
});
