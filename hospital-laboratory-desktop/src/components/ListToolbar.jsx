import { Button } from "primereact/button";
import { DebouncedSearch } from "./DebouncedSearch";

/**
 * Consistent table header used across all list screens: title + a count pill on the left; a debounced
 * database search (fires when the user stops typing), an optional refresh, and a "New" action on the right.
 *
 * NOTE: `onSearch` receives the debounced VALUE (a string), not a change event — the toolbar owns the
 * input and only calls back once typing settles. So the parent just does `onSearch={(val) => setFilter(val)}`.
 */
export const ListToolbar = ({
  title,
  count,
  countLabel = "Total",
  onSearch,
  initialSearch = "",
  searchPlaceholder = "Search…",
  canCreate = false,
  onNew,
  newLabel = "New",
  onRefresh,
  extra = null,
}) => (
  <div className="flex flex-wrap justify-between items-center gap-3">
    <div className="flex items-center gap-2">
      <span className="text-xl font-semibold">{title}</span>
      {count != null && (
        <span className="text-xs font-semibold px-2 py-0.5 rounded-full"
          style={{ background: "#eff6ff", color: "#2563eb" }}>
          {count} {countLabel}
        </span>
      )}
    </div>
    <div className="flex items-center gap-2 flex-wrap">
      {extra}
      <DebouncedSearch onSearch={onSearch} initialValue={initialSearch} placeholder={searchPlaceholder} />
      {onRefresh ? (
        <Button icon="pi pi-refresh" outlined onClick={onRefresh} tooltip="Refresh" tooltipOptions={{ position: "bottom" }} />
      ) : null}
      {canCreate && onNew ? (
        <Button label={newLabel} icon="pi pi-plus" onClick={onNew} />
      ) : null}
    </div>
  </div>
);
