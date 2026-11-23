import { useState } from "react";
import { Dropdown } from "primereact/dropdown";
import { Calendar } from "primereact/calendar";
import { Button } from "primereact/button";

const normalize = (d) => {
    if (!d) return d;
    const copy = new Date(d);
    copy.setSeconds(0, 0);
    return copy;
};

export const SalesReportBar = ({ users = [], onRun, onClear, isRunning = false }) => {
    const [createdBy, setCreatedBy] = useState(null);
    const today = new Date();
    const past15 = new Date();
    past15.setDate(today.getDate() - 15);
    const [range, setRange] = useState([past15, today]);

    const run = () => {
        const [rawStart, rawEnd] = Array.isArray(range) ? range : [null, null];
        const start = normalize(rawStart);
        const end = normalize(rawEnd);
        onRun?.({
            createdBy: createdBy || undefined,
            startDate: start ? start.toISOString() : undefined,
            endDate: end ? end.toISOString() : undefined,
        });
    };

    const clear = () => {
        setCreatedBy(null);
        setRange(null);
        onClear?.();
    };

    return (
        <div className="flex flex-col md:flex-row gap-3 items-start md:items-center">
            <Dropdown
                value={createdBy}
                options={users}
                onChange={(e) => setCreatedBy(e.value)}
                placeholder="Created By (optional)"
                className="w-56"
                showClear
                filter
            />

            <Calendar
                value={range}
                onChange={(e) => setRange(e.value)}
                selectionMode="range"
                showTime
                hourFormat="12"
                showIcon
                placeholder="Pick date & time range"
                className="w-80"
                stepMinute={1}
            />

            <div className="flex gap-2">
                <Button label="Run Report" icon="pi pi-chart-bar" onClick={run} loading={isRunning} />
                <Button label="Clear" icon="pi pi-times" outlined severity="secondary" onClick={clear} disabled={isRunning} />
            </div>
        </div>
    );
};
