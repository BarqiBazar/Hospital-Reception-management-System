/**
 * Idempotency key for fee submissions.
 *
 * One key = one desk submission. The key is generated when a form session starts, REUSED across
 * retries of that same submission (a timeout, an error, an impatient second click), and rotated only
 * after the server confirms the save (or the desk is cleared). The server uses it as the transaction
 * _id, so however many times the same submission reaches it, exactly one fee can ever be recorded.
 */
export const newRequestId = () => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // Fallback v4 uuid (older webviews) — same shape the server validates.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
};
