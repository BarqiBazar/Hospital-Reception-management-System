import { useState } from "react";
import { Button } from "primereact/button";
import { lmApi } from "../api/lmApi";
import { designName } from "../utils/reportDesignHelpers";
import { ReportDesignPicker } from "./ReportDesignPicker";
import { DesignSampleDialog } from "./DesignSampleDialog";

/**
 * Step 1 of result entry: "Select Laboratory Report Design". Shown BEFORE the existing clinical result form, which is
 * not replaced or changed. `state` is the order's design state from the server (enabled designs, default, saved choice).
 * The default (or the saved design) is preselected; Continue saves the choice for the whole order.
 */
export const ReportDesignStep = ({ state, canSave, onContinue, onCancel, busy }) => {
  const [selected, setSelected] = useState(state.designs.some((d) => d.id === state.design) ? state.design : (state.designs[0] || {}).id);
  const [previewing, setPreviewing] = useState(null);
  return (
    <div className="space-y-3 border rounded p-3">
      <div>
        <h3 className="text-base font-semibold">Select Laboratory Report Design</h3>
        <p className="text-sm text-gray-500">Choose how the final report will look. This does not change the result form below it or any result: you enter results exactly as before.</p>
        {state.selected && !state.selectedAvailable && <div className="mt-2 p-2 rounded bg-amber-50 text-amber-800 text-sm">The design previously chosen for this order ({designName(state.designs, state.selected)}) is no longer available. Please choose another. Nothing you entered is lost.</div>}
      </div>
      <ReportDesignPicker designs={state.designs} selectedId={selected} defaultId={state.defaultDesign} onPreview={setPreviewing} onSelect={setSelected} />
      <div className="flex flex-wrap items-center gap-3">
        <div className="text-sm">Selected: <strong>{designName(state.designs, selected)}</strong></div>
        <Button label="Continue to result entry" icon="pi pi-arrow-right" iconPos="right" onClick={() => onContinue(selected)} disabled={busy || !selected} />
        {onCancel && <Button label="Cancel" text onClick={onCancel} disabled={busy} />}
        {!canSave && <span className="text-xs text-gray-500">Your account cannot save this choice; it applies to this session only.</span>}
      </div>
      {previewing && <DesignSampleDialog designId={previewing} designs={state.designs} fetchSample={lmApi.reports.designSample} onHide={() => setPreviewing(null)} />}
    </div>
  );
};
