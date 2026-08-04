/**
 * "Is this a USB scanner, or a person typing?" — the decision, with no DOM in it.
 *
 * This used to live inside the keydown handler in `useScannerCapture`, where it could only be
 * exercised by a human standing at a desk with a scanner in their hand. It is the one piece of that
 * hook that can be wrong in a way nobody notices until a receptionist's typing starts disappearing
 * into a patient lookup — so it is separated out here and covered by tests that run before every
 * installer is built.
 *
 * The rule: a scanner emits characters a few milliseconds apart; a fast human types at 80-200ms. A
 * burst whose gaps stay under `maxGapMs` is a machine. Confirmation needs more than one gap to
 * measure, so the first `GRACE` characters are allowed to reach whatever was focused — the reader
 * records them as `leaked` so the caller can put the field back exactly as it was.
 */

/** Characters allowed into the focused field before a burst can be confirmed as machine-typed. */
export const GRACE = 2;

/**
 * @param {{maxGapMs?: number, minLength?: number}} [opts]
 *        maxGapMs  - slowest gap still considered machine-typed
 *        minLength - shorter bursts are ignored; too easy to trigger by accident
 */
export const createBurstReader = ({ maxGapMs = 35, minLength = 4 } = {}) => {
  let buf = "";
  let last = 0;
  let locked = false;   // confirmed a scanner; from here the keystrokes are ours
  let leaked = "";      // what slipped into the focused field before confirmation

  const reset = () => { buf = ""; locked = false; leaked = ""; };

  return {
    get buffer() { return buf; },
    get locked() { return locked; },
    get leaked() { return leaked; },
    reset,

    /**
     * Feed one printable character.
     * @returns {{capture: boolean, started: boolean}}
     *          capture - the caller must swallow this keystroke (the burst is confirmed)
     *          started - this character opened a new burst, so the caller should note the focused field
     */
    key(ch, now) {
      // Too slow to be a machine — whatever came before was a person, so start over.
      if (buf.length && now - last > maxGapMs) reset();
      last = now;
      const started = buf.length === 0;
      buf += ch;

      if (buf.length > GRACE) {
        locked = true;
        return { capture: true, started };
      }
      leaked += ch;
      return { capture: false, started };
    },

    /**
     * Feed the Enter that terminates a scan.
     * @returns {{code: string|null, leaked: string}} code is null when this was not a scan
     */
    enter() {
      const ok = locked && buf.length >= minLength;
      const out = { code: ok ? buf : null, leaked: ok ? leaked : "" };
      reset();
      return out;
    },
  };
};

export default createBurstReader;
