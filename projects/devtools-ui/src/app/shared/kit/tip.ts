import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Directive,
  ElementRef,
  inject,
  signal,
} from '@angular/core';

export interface Tip {
  head: string | null;
  lines: { label: string | null; text: string }[];
  list: boolean;
  scrollable: boolean;
  above: boolean;
  left: number | null;
  right: number | null;
  y: number;
}

/**
 * Delegated tooltips for every `[data-tip]` under the host: `\n` separates lines, `label: text`
 * lines get their label set off, `data-tip-head` turns the first line into a heading and
 * `data-tip-list` splits on `, ` into a list (scrollable when long) and `data-tip-cursor` places it
 * at the pointer (for targets whose box says little, like a graph edge). Render them with
 * `<nf-tip />` inside the host.
 */
@Directive({
  selector: '[nfTips]',
  host: {
    '(mouseover)': 'show($event)',
    '(focusin)': 'show($event)',
    '(mouseout)': 'hide($event)',
    '(focusout)': 'hide($event)',
  },
})
export class TipHost {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly tip = signal<Tip | null>(null);
  private target: Element | null = null;

  constructor() {
    // A scroll anywhere (the page, a table scrolling sideways) moves the target away from its tooltip;
    // scrolling the list inside the tooltip itself doesn't.
    const hide = (event: Event) => {
      if (!isInTip(event.target)) this.hide();
    };
    document.addEventListener('scroll', hide, true);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('scroll', hide, true));
  }

  show(event: Event): void {
    const target = (event.target as Element | null)?.closest<HTMLElement | SVGElement>(
      '[data-tip]',
    );
    if (!target || target === this.target || !this.host.nativeElement.contains(target)) return;
    const text = target.dataset['tip'];
    if (!text) return;
    this.target = target;
    const list = target.hasAttribute('data-tip-list');
    const lines = (list ? text.split(', ') : text.split('\n')).map(tipLine);
    const head = target.hasAttribute('data-tip-head') ? (lines.shift()?.text ?? null) : null;
    const rect =
      target.hasAttribute('data-tip-cursor') && event instanceof MouseEvent
        ? new DOMRect(event.clientX, event.clientY, 0, 12)
        : target.getBoundingClientRect();
    const room = list ? 260 : 160;
    const above = rect.bottom + room > window.innerHeight && rect.top > room;
    // Predicted from the text rather than measured; the thresholds match tip.css .nf-tip-scroll.
    const longest = Math.max(head?.length ?? 0, ...lines.map((line) => line.text.length));
    const scrollable = list && (lines.length > 12 || longest > 80);
    // Only a scrollable tip takes the pointer, so only it opens flush: the pointer must reach it
    // without crossing anything that hides it, while other tips leave stacked targets clickable.
    const gap = scrollable ? 0 : 6;
    // tip.css max-width; a tip that would overflow on the right is anchored to its target's right edge.
    const maxWidth = list ? 560 : 360;
    const anchorRight = rect.left + maxWidth > window.innerWidth - 8;
    this.tip.set({
      head,
      lines: list ? lines.map((line) => ({ label: null, text: line.text })) : lines,
      list,
      scrollable,
      above,
      left: anchorRight ? null : Math.max(8, rect.left),
      right: anchorRight ? Math.max(8, window.innerWidth - rect.right) : null,
      y: above ? rect.top - gap : rect.bottom + gap,
    });
  }

  hide(event?: Event): void {
    const next = (event as MouseEvent | FocusEvent | undefined)?.relatedTarget as Node | null;
    if (next && (this.target?.contains(next) || isInTip(next))) return;
    this.target = null;
    this.tip.set(null);
  }
}

function isInTip(node: EventTarget | null): boolean {
  return node instanceof Element && node.closest('.nf-tip') !== null;
}

// `cause: text` lines get their cause set off; a version like `^1.0.0` never reads as a label.
function tipLine(line: string): { label: string | null; text: string } {
  const match = /^([^:]{1,60}): (.*)$/s.exec(line);
  return match ? { label: match[1], text: match[2] } : { label: null, text: line };
}

@Component({
  selector: 'nf-tip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (host.tip(); as t) {
      <div
        class="nf-tip"
        role="tooltip"
        [class.nf-tip-above]="t.above"
        [class.nf-tip-list]="t.list"
        [class.nf-tip-scroll]="t.scrollable"
        [attr.tabindex]="t.scrollable ? -1 : null"
        [style.left.px]="t.left"
        [style.right.px]="t.right"
        [style.top.px]="t.y"
      >
        @if (t.head) {
          <div class="nf-tip-head">{{ t.head }}</div>
        }
        @for (line of t.lines; track $index) {
          <div class="nf-tip-line">
            @if (line.label) {
              <span class="nf-tip-label">{{ line.label }}:</span>
            }
            {{ line.text }}
          </div>
        }
      </div>
    }
  `,
  styleUrl: './tip.css',
})
export class TipPopup {
  protected readonly host = inject(TipHost);
}
