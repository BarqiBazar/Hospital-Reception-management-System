import { useEffect, useMemo, useRef } from "react";
import { InputNumber } from "primereact/inputnumber";
import { InputText } from "primereact/inputtext";
import { InputTextarea } from "primereact/inputtextarea";
import { Dropdown } from "primereact/dropdown";
import { MultiSelect } from "primereact/multiselect";
import { fieldsOf, isNumericType, rangeText } from "../utils/templateHelpers";
import { adjacentFieldCode, firstEmptyFieldCode, isDefaultValue } from "../utils/resultHelpers";

const POSNEG = [{ label: "Positive", value: "positive" }, { label: "Negative", value: "negative" }];
const SEARCH_OVER = 8;      // a dropdown with more options than this gets a search box

/**
 * Renders a result form from a template structure (`definition`) and the test-specific settings (`fieldConfig`), so a
 * technician never builds a form.
 *
 *  - preview (default): the configuration screens use it for the live preview; numbers use a number box.
 *  - entry (`entry`): used for REAL result entry. Numeric values are kept exactly as TYPED (text), because "5.20" must
 *    stay "5.20" and precision is checked by the server on the typed text. `messages` carries the server's errors,
 *    warnings and notices per field code and is shown under each input. Reference-range warnings are neutral
 *    information, never a diagnosis.
 *
 * Quick entry (entry mode only):
 *  - Enter in a number or text box moves to the next field (Shift+Enter to the previous one); picking an option from a
 *    dropdown moves on by itself; Tab always works. `autoFocus` puts the cursor on the first empty field.
 *  - A dropdown whose test allows a typed result (`allowCustom`) can be typed into as well as chosen from.
 *  - A field still showing its configured default says "pre-selected"; the review before submitting lists them.
 */
const FLAG_STYLE = {
  H: { background: "#fff1e0", color: "#b45309", border: "1px solid #f5c98a" },
  L: { background: "#e0efff", color: "#1d4ed8", border: "1px solid #9ec5f5" },
  N: { background: "#e6f6ea", color: "#15803d", border: "1px solid #a5d9b3" },
  C: { background: "#fde2e2", color: "#b91c1c", border: "1px solid #f1a3a3" },
};

export const FormRenderer = ({ definition, fieldConfig = {}, values = {}, onChange, readOnly = false, entry = false, messages = {}, autoFocus = false }) => {
  const root = useRef(null);
  const fields = useMemo(() => (definition?.sections?.length ? fieldsOf(definition) : []), [definition]);
  const codes = useMemo(() => fields.map((f) => f.code), [fields]);
  const quick = entry && !readOnly;

  /** Put the cursor in a field: its first usable input (a dropdown's accessible input, a text or number box). */
  const focusField = (code) => {
    if (!code || !root.current) return;
    const host = [...root.current.querySelectorAll("[data-field]")].find((e) => e.getAttribute("data-field") === code);
    const el = host && host.querySelector("input:not([disabled]):not([type=hidden]), textarea:not([disabled])");
    if (el) { el.focus(); if (typeof el.select === "function" && el.tagName === "INPUT" && el.type === "text") { try { el.select(); } catch (e) { /* not selectable */ } } }
  };
  const advance = (code, back = false) => focusField(adjacentFieldCode(codes, code, back));

  // The cursor starts where the work is: the first field still empty.
  const started = useRef(false);
  useEffect(() => {
    if (!autoFocus || !quick || started.current || !fields.length) return undefined;
    started.current = true;
    const t = setTimeout(() => focusField(firstEmptyFieldCode(fields, values)), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus, quick, fields]);

  if (!definition?.sections?.length) return <div className="text-sm text-gray-500">Nothing to preview yet.</div>;
  const set = (code) => (v) => onChange && onChange(code, v);

  // Enter in a plain box (never in a dropdown, which uses Enter to open and choose) moves to the next field.
  const onKeyDown = (e) => {
    if (!quick || e.key !== "Enter" || e.ctrlKey || e.altKey || e.metaKey) return;
    const el = e.target;
    if (el.tagName !== "INPUT" || el.closest(".p-dropdown") || el.closest(".p-multiselect")) return;
    const host = el.closest("[data-field]");
    if (!host) return;
    e.preventDefault();
    advance(host.getAttribute("data-field"), e.shiftKey);
  };

  const input = (f, cfg) => {
    const val = values[f.code];
    const disabled = readOnly;
    const label = cfg.label || f.label || f.code;
    if (isNumericType(f.type)) {
      if (entry) {
        return (
          <div className="p-inputgroup">
            <InputText value={val ?? ""} onChange={(e) => set(f.code)(e.target.value)} inputMode={f.type === "numeric" ? "numeric" : "decimal"} disabled={disabled} className="w-full font-mono" autoComplete="off" aria-label={label} />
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
        ? <InputTextarea value={val ?? ""} onChange={(e) => set(f.code)(e.target.value)} maxLength={cfg.maxLength} rows={3} disabled={disabled} className="w-full" aria-label={label} />
        : <InputText value={val ?? ""} onChange={(e) => set(f.code)(e.target.value)} maxLength={cfg.maxLength || undefined} disabled={disabled} className="w-full" aria-label={label} />;
    }
    if (f.type === "dropdown") {
      const options = cfg.options || [];
      const custom = !!cfg.allowCustom && quick;
      return (
        <Dropdown value={val ?? null} options={options} editable={custom} filter={!custom && options.length > SEARCH_OVER} filterPlaceholder="Search"
          onChange={(e) => {
            set(f.code)(e.value);
            // Choosing from the list moves on; typing into an editable box (a "change"/"input" event) does not.
            const t = e.originalEvent && e.originalEvent.type;
            if (quick && e.value !== null && e.value !== undefined && e.value !== "" && t !== "change" && t !== "input") setTimeout(() => advance(f.code), 60);
          }}
          placeholder={options.length ? (custom ? "Select or type" : "Select") : (custom ? "Type the result" : "No options set")}
          disabled={disabled || (!options.length && !cfg.allowCustom)} showClear={!disabled && !f.required} className="w-full" aria-label={label} />
      );
    }
    if (f.type === "multiselect") return <MultiSelect value={val ?? []} options={cfg.options || []} onChange={(e) => set(f.code)(e.value)} placeholder={(cfg.options || []).length ? "Select" : "No options set"} disabled={disabled || !(cfg.options || []).length} display="chip" className="w-full" aria-label={label} />;
    return (
      <Dropdown value={val ?? null} options={POSNEG} onChange={(e) => { set(f.code)(e.value); if (quick && e.value && e.originalEvent && e.originalEvent.type !== "change") setTimeout(() => advance(f.code), 60); }}
        placeholder="Select" disabled={disabled} showClear={!disabled && !f.required} className="w-full" aria-label={label} />
    );
  };

  return (
    <div className="space-y-4" ref={root} onKeyDown={onKeyDown}>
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
                    {m.flag && <span data-flag={m.flag.text} className="ml-2 px-1.5 py-0.5 rounded text-xs font-bold" style={FLAG_STYLE[m.flag.critical ? "C" : m.flag.flag]}>{m.flag.text}</span>}
                    {quick && isDefaultValue(cfg, values[f.code]) && <span data-default-badge className="ml-2 px-1.5 py-0.5 rounded text-xs font-normal bg-gray-100 text-gray-600 border border-gray-300" title="Pre-selected for this test. Change it if the finding is different.">pre-selected</span>}</label>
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
