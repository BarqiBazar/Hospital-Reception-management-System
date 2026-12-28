// TransactionsReportBar.jsx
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

export const TransactionsReportBar = ({
    users = [],
    onRun,
    onClear,
    isRunning = false,
    reportTotals,
    reportWindow,
}) => {
    const [createdBy, setCreatedBy] = useState(null);
    const [range, setRange] = useState(null);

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

    const currency = (v) =>
        new Intl.NumberFormat("en-PK", {
            style: "currency",
            currency: "PKR",
        }).format(v || 0);

    const fmtPKT = (iso) =>
        iso ? new Date(iso).toLocaleString("en-PK", { timeZone: "Asia/Karachi" }) : "";

    return (
        <div className="flex flex-col gap-3 w-full">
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
                    <Button
                        label="Run Report"
                        icon="pi pi-chart-bar"
                        onClick={run}
                        loading={isRunning}
                    />
                    <Button
                        label="Clear"
                        icon="pi pi-times"
                        outlined
                        severity="secondary"
                        onClick={clear}
                        disabled={isRunning}
                    />
                </div>
            </div>

            {reportTotals && (
                <>
                    {/* Summary grid */}
                    <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-9 gap-2 w-full">
                        <div className="p-2 rounded bg-gray-50">
                            <div className="text-xs text-gray-500">Transactions</div>
                            <div className="font-semibold">{reportTotals.count ?? 0}</div>
                        </div>

                        <div className="p-2 rounded bg-blue-50">
                            <div className="text-xs text-gray-500">Grand Total</div>
                            <div className="font-semibold">
                                {currency(reportTotals.totalGrandTotal)}
                            </div>
                        </div>

                        <div className="p-2 rounded bg-green-50">
                            <div className="text-xs text-gray-500">Paid Amount</div>
                            <div className="font-semibold">
                                {currency(reportTotals.totalPaidAmount)}
                            </div>
                        </div>

                        {Number(reportTotals.totalCollections) > 0 && (
                            <div className="p-2 rounded bg-green-50" title="Laboratory balances received in this period (included in Paid Amount)">
                                <div className="text-xs text-gray-500">of which Balances</div>
                                <div className="font-semibold">{currency(reportTotals.totalCollections)}</div>
                            </div>
                        )}

                        {Number(reportTotals.totalOutstanding) > 0 && (
                            <div className="p-2 rounded bg-orange-50" title="Still owed on laboratory visits billed in this period">
                                <div className="text-xs text-gray-500">Outstanding</div>
                                <div className="font-semibold">{currency(reportTotals.totalOutstanding)}</div>
                            </div>
                        )}

                        <div className="p-2 rounded bg-yellow-50">
                            <div className="text-xs text-gray-500">Discount</div>
                            <div className="font-semibold">
                                {currency(reportTotals.totalDiscount)}
                            </div>
                        </div>

                        <div className="p-2 rounded bg-purple-50">
                            <div className="text-xs text-gray-500">Service Fee / Fee</div>
                            <div className="font-semibold">
                                {currency(
                                    (reportTotals.totalServiceFee || 0) + (reportTotals.totalFee || 0)
                                )}
                            </div>
                        </div>

                        <div className="p-2 rounded bg-red-50">
                            <div className="text-xs text-gray-500">Refunds Returned</div>
                            <div className="font-semibold">
                                {currency(reportTotals.totalRefundsAmount)}
                            </div>
                        </div>

                        <div className="p-2 rounded bg-orange-50">
                            <div className="text-xs text-gray-500">Refunded Cost</div>
                            <div className="font-semibold">
                                {currency(reportTotals.totalRefundsCost)}
                            </div>
                        </div>

                        <div className="p-2 rounded bg-pink-50">
                            <div className="text-xs text-gray-500">Profit Impact (Refunds)</div>
                            <div className="font-semibold">
                                −{currency(reportTotals.totalRefundsProfitAdjustment)}
                            </div>
                        </div>

                        <div className="p-2 rounded bg-amber-50">
                            <div className="text-xs text-gray-500">Expenses</div>
                            <div className="font-semibold">
                                {currency(reportTotals.totalExpenses)}
                            </div>
                        </div>

                        <div className="p-2 rounded bg-indigo-50 col-span-2">
                            <div className="text-xs text-gray-500">Net Sales</div>
                            <div className="font-bold text-indigo-700">
                                {currency(reportTotals.netSales)}
                            </div>
                        </div>

                        <div className="p-2 rounded bg-green-100 col-span-2">
                            <div className="text-xs text-gray-500">Net Profit</div>
                            <div className="font-bold text-green-700">
                                {currency(reportTotals.netProfit)}
                            </div>
                        </div>
                    </div>

                    {/* Report window summary */}
                    {reportWindow && (
                        <div className="text-sm px-3 py-2 mt-2 rounded bg-blue-50 text-blue-700 border border-blue-200">
                            Report window:{" "}
                            <b>{fmtPKT(reportWindow.startISO)}</b> →{" "}
                            <b>{fmtPKT(reportWindow.endISO)}</b>
                            {reportWindow.createdBy && (
                                <>
                                    {" "}
                                    • Created By:{" "}
                                    <span className="font-medium">{reportWindow.createdBy}</span>
                                </>
                            )}
                        </div>
                    )}
                </>
            )}
        </div>
    );
};
