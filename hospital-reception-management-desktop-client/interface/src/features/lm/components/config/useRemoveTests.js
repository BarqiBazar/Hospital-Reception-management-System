import { useCallback, useContext } from "react";
import { confirmDialog } from "primereact/confirmdialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorCode, errorText } from "../../api/lmApi";

/**
 * DELETE one or more laboratory tests (every trash button on the laboratory configuration screens).
 *
 * What "delete" does, in order, for each test:
 *   1. it is taken off the price list (if it is still on it): reception can no longer order it and every patient category's own price for it goes;
 *   2. its laboratory setup is switched off;
 *   3. if the test was NEVER used on any order, its setup is deleted for good. If it was used, it is kept (hidden from the lists) because the results and
 *      reports of those orders need it; the server decides this and says how many orders used it.
 *
 * Orders and reports already made are never touched. Render a <ConfirmDialog /> once on the screen that uses this.
 * Returns askRemove(tests): asks first, then does it; `onDone` reloads the list. `tests` are rows with `name`, `code` and (if on the price list) `priceItem`.
 */
export const useRemoveTests = (onDone) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  return useCallback((tests) => {
    const list = (tests || []).filter(Boolean);
    if (!list.length) return;
    const one = list.length === 1;
    const names = list.slice(0, 5).map((t) => t.name).join(", ") + (list.length > 5 ? ` and ${list.length - 5} more` : "");
    const onList = list.some((t) => t.priceItem);
    confirmDialog({
      header: one ? "Delete this test?" : `Delete ${list.length} tests?`,
      icon: "pi pi-trash",
      acceptClassName: "p-button-danger",
      acceptLabel: "Delete",
      rejectLabel: "Keep",
      message: `${names}. ${onList ? `${one ? "It is" : "They are"} taken off the price list, so reception can no longer order ${one ? "it" : "them"}, and every patient category's own price for ${one ? "it" : "them"} is removed. ` : ""}${one ? "If it was" : "Any that were"} never used on an order, ${one ? "it is" : "they are"} deleted for good; ${one ? "one that was" : "any that were"} used ${one ? "is" : "are"} kept hidden, because the results and reports of those orders need ${one ? "it" : "them"}. Results and reports already made are not touched; a result that has not been started yet for an order that already includes ${one ? "it" : "one of them"} can no longer be started.`,
      accept: async () => {
        let deleted = 0; let kept = 0; const failed = [];
        for (const t of list) {
          try {
            if (t.priceItem) await lmApi.config.removeCatalogueItem(t.priceItem.id);
            else if (t.active && t.code) await lmApi.config.setActive("tests", t.code, false);
            if (t.code) {
              try { await lmApi.config.deleteTest(t.code); deleted += 1; }
              catch (e) { if (errorCode(e) === "LMS_TEST_IN_USE") kept += 1; else throw e; }
            } else deleted += 1;                                  // on the price list only, never set up for the laboratory: nothing more to remove
          } catch (e) { failed.push(`${t.name}: ${errorText(e)}`); }
        }
        if (deleted) showGlobalToast({ severity: "success", summary: deleted === 1 ? "Test deleted" : `${deleted} tests deleted`, life: 4000 });
        if (kept) showGlobalToast({ severity: "info", summary: `${kept} kept hidden`, detail: "They were used on orders, so their results and reports still need them.", life: 8000 });
        if (failed.length) showGlobalToast({ severity: "error", summary: "Could not delete", detail: failed.join(" | "), life: 8000 });
        if (onDone) await onDone();
      },
    });
  }, [showGlobalToast, onDone]);
};
