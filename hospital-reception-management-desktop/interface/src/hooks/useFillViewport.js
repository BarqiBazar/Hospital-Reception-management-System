import { useEffect, useState } from "react";

/**
 * Make an element fill exactly the space left between its own top edge and the bottom of the window,
 * so a screen can lay itself out inside the viewport instead of growing the page.
 *
 * Used by the reception desks: registration has to be a single glance — scanning a slip, keying a
 * patient and hitting Register should never involve scrolling the page.
 *
 * Recomputes on resize and on window scroll (the app's sticky navbar changes how much room is left),
 * and falls back to `undefined` (i.e. natural height, page scrolls as before) on a small window —
 * where a side-by-side layout has already collapsed to a single column and pinning the height would
 * squash the content rather than help.
 *
 * @param {React.RefObject<HTMLElement>} ref       element to measure
 * @param {{ gap?: number, minWindow?: number, minWidth?: number }} [opts]
 *        gap       - px to leave below the element (default 12)
 *        minWindow - below this window height, don't constrain (default 620)
 *        minWidth  - below this window width, don't constrain (default 1100)
 * @returns {number|undefined} the height in px to apply, or undefined to leave it unconstrained
 */
export const useFillViewport = (ref, opts = {}) => {
  const { gap = 12, minWindow = 620, minWidth = 1100 } = opts;
  const [height, setHeight] = useState(undefined);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    let frame = null;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const node = ref.current;
        if (!node) return;
        if (window.innerHeight < minWindow || window.innerWidth < minWidth) { setHeight(undefined); return; }
        const top = node.getBoundingClientRect().top;
        setHeight(Math.max(360, Math.round(window.innerHeight - top - gap)));
      });
    };

    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, { passive: true });
    // Catches chrome above the element changing height (e.g. the desk switcher wrapping to two rows).
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro && el.parentElement) ro.observe(el.parentElement);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure);
      ro?.disconnect();
    };
  }, [ref, gap, minWindow, minWidth]);

  return height;
};
