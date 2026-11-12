import { InputNumber } from "primereact/inputnumber";
import { InputText } from "primereact/inputtext";
import { InputTextarea } from "primereact/inputtextarea";
import { Dropdown } from "primereact/dropdown";
import { MultiSelect } from "primereact/multiselect";
import { fieldsOf, isNumericType, rangeText } from "../utils/templateHelpers";

const POSNEG = [{ label: "Positive", value: "positive" }, { label: "Negative", value: "negative" }];

/**
 * Renders a result form from a template structure (`definition`) and the test-specific settings (`fieldConfig`).
 * Used for the live preview in the configuration screens; Phase 4 reuses it for result entry, so a technician never
 * builds a form. `values` / `onChange(code, value)` make it controlled; without them it is an interactive preview.
 */
export const FormRenderer = ({ definition, fieldConfig = {}, values = {}, onChange, readOnly = false }) => {
  if (!definition?.sections?.length) return <div className="text-sm text-gray-500">Nothing to preview yet.</div>;
  const set = (code) => (v) => onChange && onChange(code, v);

  const input = (f, cfg) => {
    const val = values[f.code];
    if (isNumericType(f.type)) {
      const places = f.type === "numeric" ? 0 : (cfg.precision ?? 2);
      const min = cfg.validation?.min ?? (f.type === "percentage" ? 0 : undefined);
      const max = cfg.validation?.max ?? (f.type === "percentage" ? 100 : undefined);
      return <InputNumber value={val ?? null} onValueChange={(e) => set(f.code)(e.value)} minFractionDigits={places} maxFractionDigits={places} min={min} max={max} useGrouping={false} suffix={cfg.unit ? ` ${cfg.unit}` : undefined} disabled={readOnly} className="w-full" />;
    }
    if (f.type === "text") {
      return (cfg.maxLength || 0) > 120
        ? <InputTextarea value={val ?? ""} onChange={(e) => set(f.code)(e.target.value)} maxLength={cfg.maxLength} rows={3} disabled={readOnly} className="w-full" />
        : <InputText value={val ?? ""} onChange={(e) => set(f.code)(e.target.value)} maxLength={cfg.maxLength || undefined} disabled={readOnly} className="w-full" />;
    }
    if (f.type === "dropdown") return <Dropdown value={val ?? null} options={cfg.options || []} onChange={(e) => set(f.code)(e.value)} placeholder={(cfg.options || []).length ? "Select" : "No options set"} disabled={readOnly || !(cfg.options || []).length} className="w-full" />;
    if (f.type === "multiselect") return <MultiSelect value={val ?? []} options={cfg.options || []} onChange={(e) => set(f.code)(e.value)} placeholder={(cfg.options || []).length ? "Select" : "No options set"} disabled={readOnly || !(cfg.options || []).length} display="chip" className="w-full" />;
    return <Dropdown value={val ?? null} options={POSNEG} onChange={(e) => set(f.code)(e.value)} placeholder="Select" disabled={readOnly} className="w-full" />;
  };

  return (
    <div className="space-y-4">
      {definition.sections.map((s) => (
        <section key={s.code} className="border rounded p-3">
          <h4 className="font-semibold mb-2">{s.title || s.code}</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {s.fields.map((f) => {
              const cfg = fieldConfig[f.code] || {};
              const ranges = (cfg.referenceRanges || []).map(rangeText).filter(Boolean);
              return (
                <div key={f.code}>
                  <label className="block text-sm font-medium mb-1">{cfg.label || f.label || f.code}{f.required && <span className="text-red-600"> *</span>}</label>
                  {input(f, cfg)}
                  {(ranges.length > 0 || cfg.referenceText) && (
                    <div className="text-xs text-gray-500 mt-1">Reference: {[...ranges, cfg.referenceText].filter(Boolean).join(" | ")}</div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
};

export { fieldsOf };
