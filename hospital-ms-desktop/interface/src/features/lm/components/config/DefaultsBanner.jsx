import { useContext, useEffect, useState } from "react";
import { Button } from "primereact/button";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../../api/lmApi";

/**
 * A one-click way to add the built-in default laboratory package (categories, sample types, result
 * templates, tests and a priced catalogue) to this hospital — whatever it is missing, never touching
 * anything that already exists. Shown only while something is actually missing, so an already-configured
 * hospital never sees it.
 */
export const DefaultsBanner = ({ onApplied }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = async () => { try { setStatus(await lmApi.config.defaultsStatus()); } catch (e) { /* silent: this is a convenience banner, not a required screen */ } };
  useEffect(() => { load(); }, []);

  if (!status || status.hospital.packageDocumentsMissing === 0) return null;

  const apply = async () => {
    setBusy(true);
    try {
      const r = await lmApi.config.applyDefaults(false);
      showGlobalToast({ severity: "success", summary: "Default laboratory package", detail: `Added ${r.wouldAdd.categories} categories, ${r.wouldAdd.sampleTypes} sample types, ${r.wouldAdd.templates} templates, ${r.wouldAdd.tests} tests, ${r.wouldAdd.catalogueItems} priced items.`, life: 6000 });
      await load();
      onApplied && onApplied();
    } catch (e) { showGlobalToast({ severity: "error", summary: "Could not apply", detail: errorText(e), life: 6000 }); } finally { setBusy(false); }
  };

  return (
    <div className="card p-3 flex items-center justify-between gap-3" style={{ background: "#eff6ff", border: "1px solid #bfdbfe" }}>
      <div className="text-sm">
        <div className="font-semibold">Default laboratory package available</div>
        <div className="text-gray-600">
          A ready-made set of {status.package.categories} categories, {status.package.sampleTypes} sample types, {status.package.templates} result templates,
          {" "}{status.package.tests} tests and {status.package.catalogueItems} priced items — this hospital is missing {status.hospital.packageDocumentsMissing} of them.
        </div>
      </div>
      <Button label="Apply defaults" icon="pi pi-download" onClick={apply} loading={busy} />
    </div>
  );
};
