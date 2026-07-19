import { useState, useEffect, useContext } from "react";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/**
 * Printer connection + selection — available to every role at their own desk. Shows whether a printer is
 * connected, lists the machine's printers, and lets the user pick which one to print receipts/slips to
 * (stored per-machine). When a printer is selected, printing is silent; otherwise the OS dialog asks.
 */
export const PrinterSelector = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [printers, setPrinters] = useState(null);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setPrinters((await window.electronAPI?.getPrinters?.()) || []);
    try {
      const cs = await window.electronAPI?.getClientSettings?.();
      setSelected(cs?.defaultPrinter || "");
    } catch { /* ignore */ }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  const choose = async (name) => {
    setBusy(true);
    try {
      const cs = (await window.electronAPI?.getClientSettings?.()) || {};
      await window.electronAPI?.saveClientSettings?.({ ...cs, defaultPrinter: name });
      setSelected(name);
      showGlobalToast({ severity: "success", summary: "Printer", detail: name ? `Receipts will print to "${name}".` : "Will ask each time (OS dialog).", life: 2500 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: "Could not save printer choice.", life: 3000 });
    } finally { setBusy(false); }
  };

  const list = printers || [];
  const hasPrinter = list.length > 0;
  const def = list.find((p) => p.isDefault);

  return (
    <div className="space-y-4">
      {/* Connection status */}
      <div className="rounded-lg p-4" style={{ background: hasPrinter ? "#ecfdf5" : "#fff7ed", border: `1px solid ${hasPrinter ? "#a7f3d0" : "#fed7aa"}` }}>
        <div className="flex items-center gap-3 flex-wrap">
          <span className="flex items-center justify-center h-11 w-11 rounded-full text-white shrink-0" style={{ background: hasPrinter ? "#16a34a" : "#f59e0b" }}>
            <i className="pi pi-print" />
          </span>
          <div className="min-w-0">
            <div className="font-semibold">{printers === null ? "Checking for printers…" : hasPrinter ? "Printer Connected" : "No Printer Detected"}</div>
            <div className="text-sm text-gray-500">
              {selected
                ? <>Printing to: <b>{selected}</b></>
                : hasPrinter
                  ? `No printer selected — the OS print dialog will ask each time${def ? ` (system default: ${def.displayName})` : ""}.`
                  : "Connect a printer (or install its driver), then Refresh."}
            </div>
          </div>
          <Button label="Refresh" icon="pi pi-refresh" outlined size="small" className="ml-auto" onClick={load} loading={busy} />
        </div>
      </div>

      {/* Printer list + selection */}
      {hasPrinter && (
        <DataTable value={list} size="small" stripedRows showGridlines emptyMessage="No printers">
          <Column header="Printer" body={(p) => (
            <div><div className="font-medium">{p.displayName}</div>{p.description ? <div className="text-xs text-gray-400">{p.description}</div> : null}</div>
          )} />
          <Column header="Default" body={(p) => (p.isDefault ? <Tag value="System default" severity="info" /> : "—")} />
          <Column header="Status" body={(p) => <Tag value={Number(p.status) === 0 ? "Ready" : "Check"} severity={Number(p.status) === 0 ? "success" : "warning"} />} style={{ width: "7rem" }} />
          <Column header="" body={(p) => (
            selected === p.name
              ? <Tag value="In use" severity="success" icon="pi pi-check" />
              : <Button label="Use this" icon="pi pi-check" size="small" outlined onClick={() => choose(p.name)} loading={busy} />
          )} style={{ width: "8rem" }} />
        </DataTable>
      )}

      <div className="flex items-center justify-between flex-wrap gap-2">
        <span className="text-xs text-gray-400">A selected printer prints receipts/slips silently. Otherwise the OS dialog asks each time.</span>
        {selected ? <Button label="Ask every time (OS dialog)" icon="pi pi-times" text size="small" onClick={() => choose("")} loading={busy} /> : null}
      </div>
    </div>
  );
};
