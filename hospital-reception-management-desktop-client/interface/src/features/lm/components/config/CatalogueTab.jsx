import { useCallback, useContext, useEffect, useState } from "react";
import { ConfirmDialog } from "primereact/confirmdialog";
import { useRemoveTests } from "./useRemoveTests";
import { Button } from "primereact/button";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../../api/lmApi";
import { PriceEditDialog } from "./PriceEditDialog";
import { IconAction, TABLE_PROPS, withSerial } from "../LabPage";

const STATUS = {
  configured: { label: "Configured", severity: "success" },
  configured_inactive: { label: "Configured (inactive)", severity: "warning" },
  needs_configuration: { label: "Needs configuration", severity: "danger" },
};

/** The billable tests with their price and whether each is set up for the laboratory. */
export const CatalogueTab = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [data, setData] = useState({ catalogue: [], removedFromHospitalSetup: [] });
  const [loading, setLoading] = useState(false);
  const [priceItem, setPriceItem] = useState(null);
  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await lmApi.config.catalogue()); } catch (e) { showGlobalToast({ severity: "error", summary: "Billable tests", detail: errorText(e), life: 5000 }); } finally { setLoading(false); }
  }, [showGlobalToast]);
  useEffect(() => { load(); }, [load]);
  const askRemove = useRemoveTests(load);

  return (
    <div className="space-y-3">
      <DataTable value={withSerial(data.catalogue)} header={<div className="flex flex-col gap-3"><span className="m-0 text-xl font-semibold">Billable tests</span>
<div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500">Every test the laboratory bills with its price, and whether it is set up for the laboratory yet. Use the pencil to change a price, or the trash button to delete a test.</p>
        <div className="flex gap-2"><Button label="Refresh" icon="pi pi-refresh" outlined onClick={load} loading={loading} /></div>
      </div>
      </div>} {...TABLE_PROPS} loading={loading} emptyMessage="There are no laboratory tests yet." dataKey="id">
        <Column field="_sn" header="S. No" />
        <Column field="name" header="Test" />
        <Column header="Price (PKR)" style={{ width: "14rem" }} body={(c) => c.fieldPriced
          ? <span className="font-mono">{c.fieldSum}<Tag value="Billed by field" severity="info" className="ml-2" tooltip="The total is the sum of the field prices. Change them in Tests > Edit test." /></span>
          : <span className="font-mono">{c.price}{c.demoPrice && <Tag value="DEMO PRICE" severity="warning" className="ml-2" tooltip="Starter demo price, not an official hospital price. Edit it with the pencil." />}<Button icon="pi pi-pencil" text size="small" className="ml-1" tooltip="Edit price" onClick={() => setPriceItem(c)} /></span>} />
        <Column header="Laboratory configuration" style={{ width: "14rem" }} body={(c) => <Tag value={STATUS[c.status].label} severity={STATUS[c.status].severity} />} />
        <Column header="Test code" style={{ width: "9rem" }} body={(c) => (c.testCode ? <span className="font-mono">{c.testCode}</span> : "-")} />
        <Column header="Actions" body={(c) => <IconAction icon="pi-trash" severity="danger" tip="Delete this test" onClick={() => askRemove([{ name: c.name, code: c.testCode, priceItem: { id: c.id } }])} testId={`delete-${c.id}`} />} />
      </DataTable>
      <PriceEditDialog item={priceItem} onHide={() => setPriceItem(null)} onSaved={load} />
      <ConfirmDialog />
      {data.removedFromHospitalSetup.length > 0 && (
        <div className="p-3 rounded bg-amber-50 text-amber-800 text-sm">
          <strong>Set up here but no longer on the price list:</strong> {data.removedFromHospitalSetup.map((r) => `${r.testCode} (${r.hmsTestName})`).join(", ")}.
        </div>
      )}
    </div>
  );
};
