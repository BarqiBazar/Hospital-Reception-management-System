import { useEffect, useRef } from "react";
import { createBurstReader } from "@/hooks/scannerBurst";

/**
 * Catch a USB QR / barcode scanner ANYWHERE on the screen, without the user aiming at a field first.
 *
 * A scanner is just a keyboard: it types the code and presses Enter, and those keystrokes land
 * wherever focus happens to be. That is why the desk had to press F2 or click the scan box before
 * every scan — and why a scan fired at the wrong moment vanished into the age field.
 *
 * What separates a scanner from a person is SPEED. A scanner emits characters a few milliseconds
 * apart; a fast human types at 80-200ms. So a burst of characters closer together than
 * `maxGapMs` is a machine, and only then does this steal the keystrokes.
 *
 * Two characters are allowed to "leak" into whatever was focused before the burst is confirmed —
 * confirmation needs more than one gap to measure. Those are removed again on Enter (see `repair`),
 * so the field the receptionist was typing in is left exactly as they left it.
 *
 * @param {(code: string) => void} onScan  called with the scanned code
 * @param {object}   options
 * @param {boolean}  options.enabled       turn capture off (e.g. while a modal owns the keyboard)
 * @param {number}   options.maxGapMs      slowest gap still considered machine-typed
 * @param {number}   options.minLength     shorter bursts are ignored — too easy to trigger by accident
 * @param {() => Element|null} options.skipWhenFocused  element that handles scans itself
 */
export const useScannerCapture = (onScan, {
  enabled = true, maxGapMs = 35, minLength = 4, skipWhenFocused,
} = {}) => {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  const skipRef = useRef(skipWhenFocused);
  skipRef.current = skipWhenFocused;

  useEffect(() => {
    if (!enabled) return undefined;

    // The "machine or human?" decision lives in `scannerBurst` so it can be tested without a DOM;
    // everything below is the DOM half — which field leaked, and how to put it back.
    const reader = createBurstReader({ maxGapMs, minLength });
    let leakEl = null;           // the field the first characters slipped into

    const reset = () => { reader.reset(); leakEl = null; };

    /**
     * Put back a field we borrowed characters from.
     *
     * React owns the value of a controlled input, so assigning `el.value` is silently reverted on the
     * next render. Going through the prototype's native setter and then dispatching `input` is what
     * makes React see the change as if the user had made it.
     */
    const repair = (leaked) => {
      if (!leakEl || !leaked) return;
      const el = leakEl;
      const isField = el.tagName === "INPUT" || el.tagName === "TEXTAREA";
      if (!isField || !el.value.endsWith(leaked)) return;
      const next = el.value.slice(0, -leaked.length);
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, next); else el.value = next;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };

    const onKey = (e) => {
      // A field that reads scans itself (the scan box) keeps its own behaviour.
      const skip = skipRef.current?.();
      if (skip && document.activeElement === skip) { reset(); return; }

      if (e.key === "Enter") {
        const { code, leaked } = reader.enter();
        if (code) {
          e.preventDefault();
          e.stopPropagation();     // must not also submit the form the user was filling in
          repair(leaked);
          leakEl = null;
          onScanRef.current?.(code);
        } else {
          reset();
        }
        return;
      }

      if (e.ctrlKey || e.altKey || e.metaKey) { reset(); return; }
      if (e.key.length !== 1) return;          // Shift, Tab, arrows — not part of the payload

      const now = (typeof performance !== "undefined" ? performance.now() : Date.now());
      const { capture, started } = reader.key(e.key, now);

      if (started) {
        const el = document.activeElement;
        const isField = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA");
        leakEl = isField ? el : null;
      }
      // Confirmed: keep the rest out of the focused field.
      if (capture) e.preventDefault();
    };

    // Capture phase: get in before React's handlers and before a form's own Enter-to-submit.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled, maxGapMs, minLength]);
};

export default useScannerCapture;
