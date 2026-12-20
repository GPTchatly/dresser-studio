// NEW (i18n, M2/M3, AC-7, R9): an overlay that, where the style sheet puts it (centred at the top of its view), would lie
// over one of the view's own buttons stands aside instead, so that a longer wording or a narrower view never covers a
// control. Where it covers none it keeps the style sheet's place, so English stays as it was wherever it fit.
import { useEffect, useState } from 'react';
import type { CSSProperties, DependencyList, RefObject } from 'react';

/** The box the style sheet gives `overlay`: its inline style (a place set aside) is left out for the measurement. */
export function placedBox(overlay: HTMLElement): DOMRect {
  const prior = overlay.style.cssText;
  overlay.style.cssText = '';
  const box = overlay.getBoundingClientRect();
  overlay.style.cssText = prior;
  return box;
}

/** Whether two boxes share more than 1 px each way (as check:site's overlap check counts it). */
export function overlaps(a: DOMRect, b: DOMRect): boolean {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
}

/**
 * Keeps the overlay in `ref` off the view's own `controls` (picked in its view, the closest .fitting-view or
 * .pattern-table). Returns its inline style, or undefined while, placed by the style sheet, it covers none of them.
 * `side` 'right' moves it into the room right of the controls, centred there; its words wrap if `wrap`, or end in the
 * ellipsis the style sheet gives them. 'left' moves it into the room left of them, and only where it fits there as wide
 * as it is. Measured after each change of `deps` (an effect: after a click, React runs it before the page is painted)
 * and whenever the view is resized.
 */
export function useAside(ref: RefObject<HTMLElement | null>, controls: string, side: 'left' | 'right', wrap: boolean, deps: DependencyList): CSSProperties | undefined {
  const [room, setRoom] = useState<{ left: number; right: number } | null>(null);
  useEffect(() => {
    const overlay = ref.current, view = overlay?.closest<HTMLElement>('.fitting-view, .pattern-table');
    if (!overlay || !view) { setRoom(null); return; }
    const place = () => {
      const box = placedBox(overlay), edges = view.getBoundingClientRect();
      const shown = [...view.querySelectorAll(controls)].filter((control) => !overlay.contains(control)).map((control) => control.getBoundingClientRect()).filter((rect) => rect.width > 0 && rect.height > 0);
      let next: { left: number; right: number } | null = null;
      if (shown.some((rect) => overlaps(box, rect))) {
        if (side === 'right') next = { left: Math.round(Math.max(...shown.map((rect) => rect.right)) - edges.left + 8), right: 12 };
        else {
          const right = Math.round(edges.right - Math.min(...shown.map((rect) => rect.left)) + 8);
          if (box.width <= edges.width - right - 12) next = { left: 12, right };
        }
      }
      setRoom((old) => (old?.left === next?.left && old?.right === next?.right ? old : next));
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(view);
    return () => observer.disconnect();
  }, deps);
  return room ? { left: room.left, right: room.right, transform: 'none', marginInline: 'auto', width: 'max-content', maxWidth: `calc(100% - ${room.left + room.right}px)`, ...(wrap ? { whiteSpace: 'normal' } : {}) } : undefined;
}
