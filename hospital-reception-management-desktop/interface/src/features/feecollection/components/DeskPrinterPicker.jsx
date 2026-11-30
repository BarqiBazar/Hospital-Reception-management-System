import { useState, useEffect, useCallback } from "react";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { looksThermalPrinter, getPagePrinter } from "@/utils/printReceipt";

/**
 * DeskPrinterPicker — the printer control the RECEPTIONIST sees, right where they register and
 * print. It answers the three questions the desk actually has:
 *
 *   • which printers are connected, and which are LIVE (ready) vs offline
 *   • which one is IN USE for this machine
 *   • how to switch to a different one — in one click, no settings screen
 *
 * A computer keeps TWO choices, so one desk can print both kinds of paper: the receipt printer
 * (clientSettings.defaultPrinter) for thermal, and the "A5 / A4 printer" (clientSettings.pagePrinter)
 * for page formats. The print pipeline reads the same two values (printReceipt / printSlip), so picking
 * here is what makes the slip come out of the right printer. Without it, silent printing falls to the
 * OS default — which is exactly how a slip ends up at an unplugged printer.
 *
 * `format` ("thermal" | "a5" | "a4") picks which of the two this control shows and saves, and lets it
 * flag a mismatch (a page format pointed at a receipt printer, or the reverse) before printing.
 */
// Trust the main process's platform-normalised `ready` flag. The fallback (older builds without
// it) accepts BOTH conventions — Windows idle (0) and CUPS idle/processing (3/4) — so a connected
// Linux printer is never mislabelled offline. Only a clearly-stopped state reads as not ready.
const isReady = (p) => {
  if (typeof p?.ready === "boolean") return p.ready;
  const s = Number(p?.status);
  if (!Number.isFinite(s)) return true;
  return s === 0 || s === 3 || s === 4;
};

export const DeskPrinterPicker = ({ format = "thermal", onSelected }) => {
  const [printers, setPrinters] = useState(null);
  const [selected, setSelected] = useState("");
  const [saving, setSaving] = useState(false);
  const wantThermal = format === "thermal";

  const load = useCallback(async () => {
    try {
      const list = (await window.electronAPI?.getPrinters?.()) || [];
      setPrinters(list);
      // For a page format: the A5 / A4 printer, else the one the print would use instead (never a receipt printer).
      setSelected(wantThermal ? (await window.electronAPI?.getClientSettings?.())?.defaultPrinter || "" : await getPagePrinter());
    } catch {
      setPrinters([]);
    }
  }, [wantThermal]);

  useEffect(() => { load(); }, [load]);

  const choose = async (name) => {
    setSelected(name);
    setSaving(true);
    try {
      const cs = (await window.electronAPI?.getClientSettings?.()) || {};
      await window.electronAPI?.saveClientSettings?.({ ...cs, [wantThermal ? "defaultPrinter" : "pagePrinter"]: name });
      onSelected?.(name);
    } catch { /* keep the UI selection; the pipeline still falls back to the OS default */ }
    finally { setSaving(false); }
  };

  const list = printers || [];
  const chosen = list.find((p) => p.name === selected) || null;
  const mismatch = chosen && (wantThermal ? !looksThermalPrinter(chosen) : looksThermalPrinter(chosen));
  const chosenOffline = chosen && !isReady(chosen);

  // A ready receipt printer for thermal, or a ready page printer for A5/A4 — the one to suggest. A page is never
  // suggested to a receipt printer or to a "printer" that only makes files or faxes.
  const suggestion = wantThermal
    ? list.find((p) => isReady(p) && looksThermalPrinter(p)) || list.find((p) => isReady(p))
    : list.find((p) => isReady(p) && !looksThermalPrinter(p) && !/pdf|xps|onenote|fax/i.test(`${p.name} ${p.displayName}`));

  const options = list.map((p) => ({
    label: `${p.displayName}${p.isDefault ? " · system default" : ""}${isReady(p) ? "" : " · offline"}`,
    value: p.name,
    ready: isReady(p),
  }));

  const itemTemplate = (o) => (
    <div className="flex items-center gap-2">
      <span style={{ width: 8, height: 8, borderRadius: 999, background: o.ready ? "#16a34a" : "#d1d5db", flexShrink: 0 }} />
      <span className={o.ready ? "" : "text-gray-400"}>{o.label}</span>
    </div>
  );
  const valueTemplate = (o) => {
    if (!o) return <span className="text-gray-400">{printers === null ? "Checking printers…" : wantThermal ? "No printer selected — pick one" : "Pick the A5 / A4 printer"}</span>;
    const p = list.find((x) => x.name === o.value);
    return (
      <div className="flex items-center gap-2">
        <span style={{ width: 8, height: 8, borderRadius: 999, background: isReady(p) ? "#16a34a" : "#ef4444", flexShrink: 0 }} />
        <span className="truncate">{p?.displayName || o.value}</span>
      </div>
    );
  };

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <i className="pi pi-print text-gray-400" style={{ fontSize: "0.8rem" }} />
      <Dropdown
        value={selected || null}
        onChange={(e) => e.value && choose(e.value)}
        options={options}
        optionLabel="label"
        optionValue="value"
        itemTemplate={itemTemplate}
        valueTemplate={valueTemplate}
        placeholder={printers === null ? "Checking printers…" : !list.length ? "No printers found" : wantThermal ? "Select printer" : "Pick the A5 / A4 printer"}
        disabled={saving || !list.length}
        className="text-xs"
        style={{ minWidth: "13rem" }}
        pt={{ input: { className: "py-1" } }}
      />
      <Button icon="pi pi-refresh" text rounded size="small" onClick={load} disabled={saving}
        tooltip="Re-scan printers" tooltipOptions={{ position: "bottom" }} />

      {!selected && list.length > 0 && suggestion && (
        <button type="button" onClick={() => choose(suggestion.name)}
          className="text-[11px] font-medium px-1.5 py-0.5 rounded"
          style={{ background: "#dcfce7", color: "#166534" }}>
          Use {suggestion.displayName} <i className="pi pi-arrow-right" style={{ fontSize: "0.6rem" }} />
        </button>
      )}
      {chosenOffline && (
        <span className="text-[11px] font-medium px-1.5 py-0.5 rounded" style={{ background: "#fef2f2", color: "#b91c1c" }}>
          <i className="pi pi-exclamation-triangle mr-1" style={{ fontSize: "0.6rem" }} />reported stopped — check the printer
        </span>
      )}
      {!chosenOffline && mismatch && (
        <span className="text-[11px] font-medium px-1.5 py-0.5 rounded" style={{ background: "#fffbeb", color: "#b45309" }}>
          {wantThermal ? "page printer — pick a receipt printer" : "receipt printer — pick a page printer"}
        </span>
      )}
      {!chosenOffline && !mismatch && chosen && (
        <span className="text-[11px] font-medium px-1.5 py-0.5 rounded" style={{ background: "#eff6ff", color: "#1d4ed8" }}>
          <i className="pi pi-check-circle mr-1" style={{ fontSize: "0.6rem" }} />in use
        </span>
      )}
    </div>
  );
};
