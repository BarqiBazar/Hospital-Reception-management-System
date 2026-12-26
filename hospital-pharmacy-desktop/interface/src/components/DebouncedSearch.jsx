import { useState, useEffect } from "react";
import { InputText } from "primereact/inputtext";
import { useDebounce } from "@/hooks/useDebounce";

// How long after the user STOPS typing before we hit the database. Keeps the system efficient — one
// query per search instead of one per keystroke. Tuned to feel like "search when you finish typing".
export const SEARCH_DEBOUNCE_MS = 700;

/**
 * Debounced search box. It only calls `onSearch(value)` once the user pauses typing (after `delay` ms),
 * so list screens query the database a single time instead of on every keystroke. While a keystroke is
 * still "settling" it shows a spinner, and a clear (×) button resets the search instantly.
 *
 * @param {(value:string)=>void} onSearch  called with the trimmed, debounced text
 */
export const DebouncedSearch = ({
  onSearch,
  initialValue = "",
  placeholder = "Search…",
  delay = SEARCH_DEBOUNCE_MS,
  minWidth = "17rem",
}) => {
  const [text, setText] = useState(initialValue);
  const debounced = useDebounce(text, delay);
  const pending = text !== debounced;

  useEffect(() => {
    onSearch?.(debounced.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  return (
    <div className="relative" style={{ minWidth }}>
      <span className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
        style={{ color: pending ? "#2563eb" : "#94a3b8" }}>
        <i className={pending ? "pi pi-spin pi-spinner" : "pi pi-search"} style={{ fontSize: "0.9rem" }} />
      </span>
      <InputText
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        className="w-full"
        style={{ paddingLeft: "2.2rem", paddingRight: text ? "2.2rem" : "0.75rem" }}
      />
      {text ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => setText("")}
          className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center justify-center h-6 w-6 rounded-full text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
        >
          <i className="pi pi-times" style={{ fontSize: "0.75rem" }} />
        </button>
      ) : null}
    </div>
  );
};

export default DebouncedSearch;
