import { useCallback, useContext, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "primereact/button";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../../api/lmApi";
import { PriceEditDialog } from "./PriceEditDialog";

const STATUS = {
  configured: { label: "Configured", severity: "success" },
  configured_inactive: { label: "Configured (inactive)", severity: "warning" },
  needs_configuration: { label: "Needs configuration", severity: "danger" },
};

/** Hospital Setup tests with their PRICE (read-only: edit prices in Hospital Setup) and whether each is configured here. */
export const CatalogueTab = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const navigate = useNavigate();
  const [data, setData] = useState({ catalogue: [], removedFromHospitalSetup: [] });
  const [loading, setLoading] = useState(false);
  const [priceItem, setPriceItem] = useState(null);
  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await lmApi.config.catalogue()); } catch (e) { showGlobalToast({ severity: "error", summary: "Hospital Setup tests", detail: errorText(e), life: 5000 }); } finally { setLoading(false); }
  }, [showGlobalToast]);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500">Tests and prices come from <strong>Hospital Setup</strong> and are read live. The laboratory keeps no copy of a price: use the pencil to change one here (it updates Hospital Setup), or edit it in Hospital Setup. New tests are added in Hospital Setup.</p>
        <div className="flex gap-2"><Button label="Refresh" icon="pi pi-refresh" outlined onClick={load} loading={loading} /><Button label="Open Hospital Setup" icon="pi pi-external-link" onClick={() => navigate("/hospital-setup")} /></div>
      </div>
      <DataTable value={data.catalogue} size="small" stripedRows loading={loading} emptyMessage="Hospital Setup has no laboratory tests yet." dataKey="id">
        <Column field="name" header="Test (Hospital Setup)" />
        <Column header="Price (PKR)" style={{ width: "14rem" }} body={(c) => c.fieldPriced
          ? <span className="font-mono">{c.fieldSum}<Tag value="Billed by field" severity="info" className="ml-2" tooltip="The total is the sum of the field prices. Change them in Tests > Edit test." /></span>
          : <span className="font-mono">{c.price}{c.demoPrice && <Tag value="DEMO PRICE" severity="warning" className="ml-2" tooltip="Starter demo price, not an official hospital price. Edit it with the pencil." />}<Button icon="pi pi-pencil" text size="small" className="ml-1" tooltip="Edit price" onClick={() => setPriceItem(c)} /></span>} />
        <Column header="Laboratory configuration" style={{ width: "14rem" }} body={(c) => <Tag value={STATUS[c.status].label} severity={STATUS[c.status].severity} />} />
        <Column header="Test code" style={{ width: "9rem" }} body={(c) => (c.testCode ? <span className="font-mono">{c.testCode}</span> : "-")} />
      </DataTable>
      <PriceEditDialog item={priceItem} onHide={() => setPriceItem(null)} onSaved={load} />
      {data.removedFromHospitalSetup.length > 0 && (
        <div className="p-3 rounded bg-amber-50 text-amber-800 text-sm">
          <strong>Configured here but no longer in Hospital Setup:</strong> {data.removedFromHospitalSetup.map((r) => `${r.testCode} (${r.hmsTestName})`).join(", ")}.
        </div>
      )}
    </div>
  );
};
