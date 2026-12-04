import { forwardRef } from "react";
import { InputText } from "primereact/inputtext";

/**
 * Search box with the magnifier INSIDE the field. PrimeReact 10 no longer ships the old `.p-input-icon-left` wrapper styles, so the
 * icon used to sit on top of the placeholder; this positions it itself. Extra props (onKeyDown, autoComplete, className…) go to the input.
 */
export const SearchInput = forwardRef(({ value, onChange, placeholder, width = "18rem", "aria-label": ariaLabel, className = "", style, ...rest }, ref) => (
  <span className="relative inline-block" style={{ width, maxWidth: "100%" }}>
    <i className="pi pi-search absolute left-3 top-1/2 text-gray-400 pointer-events-none" style={{ transform: "translateY(-50%)" }} aria-hidden="true" />
    <InputText ref={ref} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={ariaLabel || placeholder}
      className={`w-full ${className}`} style={{ paddingLeft: "2.25rem", ...style }} {...rest} />
  </span>
));
SearchInput.displayName = "SearchInput";
