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
    /*
     * NO EARLY BAIL ON A MISSING NODE.
     *
     * This used to start with `const el = ref.current; if (!el) return;`. Its deps never change, so
     * that single run was the only chance to attach anything — and a screen whose ref lives behind a
     * guard (`if (!isAdmin) return <readOnly/>`, resolved a tick later when auth loads) has no node
     * on that run. The hook then returned `undefined` forever and the screen quietly grew the page
     * instead of fitting the viewport: no error, just a scrollbar nobody could explain.
     *
     * So the listeners go up unconditionally and `measure` re-reads the ref each time.
     */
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
    // Catches chrome above the element changing height (e.g. the desk switcher wrapping to two rows)
    // AND the measured element appearing later. Observing `document.body` rather than the element's
    // parent is what makes the late-mount case work — body is there on the first run, the parent may
    // not be. The height depends on the element's TOP and the window, never on its own height, so
    // this cannot feed back on itself.
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (ro) {
      ro.observe(document.body);
      if (ref.current?.parentElement) ro.observe(ref.current.parentElement);
    }

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure);
      ro?.disconnect();
    };
  }, [ref, gap, minWindow, minWidth]);

  return height;
};
