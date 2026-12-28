import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { ReportDesignThumb } from "./ReportDesignThumb";

/**
 * The five outer report designs as cards: thumbnail, name, Preview and (when `onSelect` is given) Select. Used by the
 * Super Admin's Report Templates tab and by the technician's step before result entry. Presentation only.
 */
export const ReportDesignPicker = ({ designs, selectedId, defaultId, onPreview, onSelect, renderExtra }) => (
  <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3" role={onSelect ? "radiogroup" : undefined} aria-label="Report designs">
    {designs.map((d) => {
      const on = d.id === selectedId;
      return (
        <div key={d.id} role={onSelect ? "radio" : undefined} aria-checked={onSelect ? on : undefined} className="rounded p-2 bg-white flex flex-col"
          style={{ border: on ? "2px solid #1a52a0" : "1px solid #d5dbe8", boxShadow: on ? "0 0 0 2px #cfe0fa" : "none", opacity: d.active === false ? 0.55 : 1 }}>
          <div className="flex justify-center"><ReportDesignThumb id={d.id} width={104} /></div>
          <div className="text-sm font-semibold mt-2 flex items-center gap-1 flex-wrap">{on && <i className="pi pi-check-circle" style={{ color: "#1a52a0" }} />}{d.name}
            {d.id === defaultId && <Tag value="Default" severity="info" className="!text-[10px]" />}
            {on && onSelect && <Tag value="Selected" severity="success" className="!text-[10px]" />}</div>
          <div className="text-xs text-gray-500 flex-1 min-h-[3.5rem]">{d.summary}</div>
          {renderExtra && renderExtra(d)}
          <div className="flex gap-1 mt-1">
            <Button label="Preview" icon="pi pi-eye" size="small" outlined type="button" onClick={() => onPreview(d.id)} />
            {onSelect && <Button label={on ? "Selected" : "Select"} icon={on ? "pi pi-check" : undefined} size="small" type="button" severity={on ? "success" : undefined} onClick={() => onSelect(d.id)} />}
          </div>
        </div>
      );
    })}
  </div>
);
