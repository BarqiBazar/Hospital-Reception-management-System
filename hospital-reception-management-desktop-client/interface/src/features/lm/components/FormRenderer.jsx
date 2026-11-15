import { InputNumber } from "primereact/inputnumber";
import { InputText } from "primereact/inputtext";
import { InputTextarea } from "primereact/inputtextarea";
import { Dropdown } from "primereact/dropdown";
import { MultiSelect } from "primereact/multiselect";
import { fieldsOf, isNumericType, rangeText } from "../utils/templateHelpers";

const POSNEG = [{ label: "Positive", value: "positive" }, { label: "Negative", value: "negative" }];

/**
 * Renders a result form from a template structure (`definition`) and the test-specific settings (`fieldConfig`), so a
 * technician never builds a form.
 *
 *  - preview (default): the configuration screens use it for the live preview; numbers use a number box.
 *  - entry (`entry`): used for REAL result entry. Numeric values are kept exactly as TYPED (text), because "5.20" must
 *    stay "5.20" and precision is checked by the server on the typed text. `messages` carries the server's errors,
 *    warnings and notices per field code and is shown under each input. Reference-range warnings are neutral
 *    information, never a diagnosis.
 */
const FLAG_STYLE = {
  H: { background: "#fff1e0", color: "#b45309", border: "1px solid #f5c98a" },
  L: { background: "#e0efff", color: "#1d4ed8", border: "1px solid #9ec5f5" },
  N: { background: "#e6f6ea", color: "#15803d", border: "1px solid #a5d9b3" },
  C: { background: "#fde2e2", color: "#b91c1c", border: "1px solid #f1a3a3" },
};

export const FormRenderer = ({ definition, fieldConfig = {}, values = {}, onChange, readOnly = false, entry = false, messages = {} }) => {
  if (!definition?.sections?.length) return <div className="text-sm text-gray-500">Nothing to preview yet.</div>;
  const set = (code) => (v) => onChange && onChange(code, v);

  const input = (f, cfg) => {
    const val = values[f.code];
    const disabled = readOnly;
    if (isNumericType(f.type)) {
      if (entry) {
        return (
          <div className="p-inputgroup">
            <InputText value={val ?? ""} onChange={(e) => set(f.code)(e.target.value)} inputMode={f.type === "numeric" ? "numeric" : "decimal"} disabled={disabled} className="w-full font-mono" autoComplete="off" />
            {cfg.unit && <span className="p-inputgroup-addon">{cfg.unit}</span>}
          </div>
        );
      }
      const places = f.type === "numeric" ? 0 : (cfg.precision ?? 2);
      const min = cfg.validation?.min ?? (f.type === "percentage" ? 0 : undefined);
      const max = cfg.validation?.max ?? (f.type === "percentage" ? 100 : undefined);
      return <InputNumber value={val ?? null} onValueChange={(e) => set(f.code)(e.value)} minFractionDigits={places} maxFractionDigits={places} min={min} max={max} useGrouping={false} suffix={cfg.unit ? ` ${cfg.unit}` : undefined} disabled={disabled} className="w-full" />;
    }
    if (f.type === "text") {
      return (cfg.maxLength || 0) > 120
        ? <InputTextarea value={val ?? ""} onChange={(e) => set(f.code)(e.target.value)} maxLength={cfg.maxLength} rows={3} disabled={disabled} className="w-full" />
        : <InputText value={val ?? ""} onChange={(e) => set(f.code)(e.target.value)} maxLength={cfg.maxLength || undefined} disabled={disabled} className="w-full" />;
    }
    if (f.type === "dropdown") return <Dropdown value={val ?? null} options={cfg.options || []} onChange={(e) => set(f.code)(e.value)} placeholder={(cfg.options || []).length ? "Select" : "No options set"} disabled={disabled || !(cfg.options || []).length} showClear={!disabled && !f.required} className="w-full" />;
    if (f.type === "multiselect") return <MultiSelect value={val ?? []} options={cfg.options || []} onChange={(e) => set(f.code)(e.value)} placeholder={(cfg.options || []).length ? "Select" : "No options set"} disabled={disabled || !(cfg.options || []).length} display="chip" className="w-full" />;
    return <Dropdown value={val ?? null} options={POSNEG} onChange={(e) => set(f.code)(e.value)} placeholder="Select" disabled={disabled} showClear={!disabled && !f.required} className="w-full" />;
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
              const m = messages[f.code] || { errors: [], warnings: [], notices: [] };
              return (
                <div key={f.code} data-field={f.code}>
                  <label className="block text-sm font-medium mb-1">{cfg.label || f.label || f.code}{f.required && <span className="text-red-600"> *</span>}
                    {m.flag && <span data-flag={m.flag.text} className="ml-2 px-1.5 py-0.5 rounded text-xs font-bold" style={FLAG_STYLE[m.flag.critical ? "C" : m.flag.flag]}>{m.flag.text}</span>}</label>
                  {input(f, cfg)}
                  {(ranges.length > 0 || cfg.referenceText) && (
                    <div className="text-xs text-gray-500 mt-1">Reference: {[...ranges, cfg.referenceText].filter(Boolean).join(" | ")}</div>
                  )}
                  {m.errors.map((t, i) => <div key={`e${i}`} className="text-xs text-red-700 mt-1"><i className="pi pi-times-circle mr-1" />{t}</div>)}
                  {m.warnings.map((t, i) => <div key={`w${i}`} className="text-xs text-amber-700 mt-1"><i className="pi pi-info-circle mr-1" />{t}</div>)}
                  {m.notices.map((t, i) => <div key={`n${i}`} className="text-xs text-gray-500 mt-1"><i className="pi pi-info-circle mr-1" />{t}</div>)}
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
