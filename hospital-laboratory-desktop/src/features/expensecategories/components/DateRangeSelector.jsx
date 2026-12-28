import { Calendar } from "primereact/calendar";
import { Button } from "primereact/button";

export const DateRangeSelector = ({
    dateRange,
    onDateRangeChange,
    onApply,
    onClear,
    className = ""
}) => {
    const handleApply = () => {
        if (dateRange && Array.isArray(dateRange) && dateRange.length === 2) {
            onApply?.(dateRange);
        }
    };

    const handleClear = () => {
        onDateRangeChange?.(null);
        onClear?.();
    };

    return (
        <div className={`flex items-center gap-2 ${className}`}>
            <Calendar
                value={dateRange}
                onChange={(e) => onDateRangeChange?.(e.value)}
                selectionMode="range"
                showIcon
                placeholder="Select date range"
                className="w-64"
                dateFormat="yy-mm-dd"
            />
            <Button
                icon="pi pi-filter"
                label="Apply"
                size="small"
                onClick={handleApply}
                disabled={!dateRange || !Array.isArray(dateRange) || dateRange.length !== 2}
            />
            <Button
                icon="pi pi-times"
                label="Clear"
                size="small"
                severity="secondary"
                outlined
                onClick={handleClear}
            />
        </div>
    );
};