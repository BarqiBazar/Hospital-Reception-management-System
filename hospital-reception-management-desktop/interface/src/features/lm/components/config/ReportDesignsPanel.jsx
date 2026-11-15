import { useContext, useEffect, useState } from "react";
import { Button } from "primereact/button";
import { Checkbox } from "primereact/checkbox";
import { RadioButton } from "primereact/radiobutton";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../../api/lmApi";
import { defaultAfter, designProblem, toggleActive } from "../../utils/reportDesignHelpers";
import { ReportDesignPicker } from "../ReportDesignPicker";
import { DesignSampleDialog } from "../DesignSampleDialog";

/**
 * Laboratory > Configuration > Report Templates (Super Admin): the five OUTER report designs. Not the clinical result
 * templates (that is the Templates tab). View thumbnails and full DEMO previews, choose the default, switch designs on
 * or off for technicians, or restore the defaults. Presentation only.
 */
export const ReportDesignsPanel = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [state, setState] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(null);
  useEffect(() => { (async () => { try { setState(await lmApi.config.reportDesigns()); } catch (e) { setError(errorText(e)); } })(); }, []);

  const persist = async (body, okMsg) => {
    setError(""); setBusy(true);
    try { setState(await lmApi.config.saveReportDesigns(body)); showGlobalToast({ severity: "success", summary: "Report designs", detail: okMsg, life: 3500 }); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  if (!state) return error ? <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div> : <div className="text-sm text-gray-500">Loading…</div>;
  const problem = designProblem(state);
  const setEnabled = (id, on) => { const enabledDesigns = toggleActive(state.enabledDesigns, id, on); setState({ ...state, enabledDesigns, defaultDesign: defaultAfter(state.defaultDesign, enabledDesigns) }); };
  const def = state.designs.find((d) => d.id === state.defaultDesign);

  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm text-gray-500">The five outer report layouts, all with the official Government of AJK / District Headquarter Hospital letterhead and both emblems. A design changes only how the final report looks, never a result or a clinical result template. Technicians choose among the <strong>active</strong> designs before entering results; the default is preselected for them.</p>
        <p className="text-sm mt-1">Current default: <strong>{def ? def.name : state.defaultDesign}</strong></p>
      </div>
      {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div>}
      <ReportDesignPicker designs={state.designs.map((d) => ({ ...d, active: state.enabledDesigns.includes(d.id) }))} selectedId={state.defaultDesign} defaultId={state.defaultDesign} onPreview={setPreviewing}
        renderExtra={(d) => {
          const active = state.enabledDesigns.includes(d.id);
          return (
            <div className="space-y-1 my-1">
              <div className="flex items-center gap-2"><RadioButton inputId={`def-${d.id}`} checked={state.defaultDesign === d.id} disabled={!active} onChange={() => setState({ ...state, defaultDesign: d.id })} /><label htmlFor={`def-${d.id}`} className="text-xs">Default</label></div>
              <div className="flex items-center gap-2"><Checkbox inputId={`act-${d.id}`} checked={active} onChange={(e) => setEnabled(d.id, !!e.checked)} /><label htmlFor={`act-${d.id}`} className="text-xs">Active for technicians</label></div>
            </div>
          );
        }} />
      {problem && <div className="text-sm text-red-700">{problem}</div>}
      <div className="flex gap-2">
        <Button label="Save report designs" icon="pi pi-check" onClick={() => persist({ defaultDesign: state.defaultDesign, enabledDesigns: state.enabledDesigns }, "Report design settings saved.")} disabled={!!problem || busy} />
        <Button label="Restore default designs" icon="pi pi-undo" outlined onClick={() => persist({ reset: true }, "Defaults restored: all five active, Blue Classic is the default.")} disabled={busy} />
      </div>
      <p className="text-xs text-gray-500">Hospital name, laboratory name, address, contact and footer note printed on every design are set in the <em>Report header</em> tab. Previews use invented data and create no records.</p>
      {previewing && <DesignSampleDialog designId={previewing} designs={state.designs} fetchSample={lmApi.config.reportDesignSample} onHide={() => setPreviewing(null)} />}
    </div>
  );
};
