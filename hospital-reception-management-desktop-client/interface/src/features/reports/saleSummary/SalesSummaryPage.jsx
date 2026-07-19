import { useEffect, useMemo, useState } from "react";
import { Card } from "primereact/card";
import { Button } from "primereact/button";
import { Divider } from "primereact/divider";
import { useReports } from "../../reports/hooks/useReports";
import { useStaff } from "../../staff/hooks/useStaff";

import { SalesByCategory, SalesByCustomer, SalesByProduct } from './components/Breakdowns'
import { KpiStrip } from './components/KpiStrip'
import { PeakSalesDays, PeakSalesHours } from './components/Peaks'
import { SalesReportBar } from './components/SalesReportBar'

const fmtPKT = (iso) =>
    iso
        ? new Intl.DateTimeFormat("en-GB", {
            timeZone: "Asia/Karachi",
            year: "numeric",
            month: "short",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
        }).format(new Date(iso))
        : "";

export function SalesSummaryPage() {
    const { isLoading, getSalesSummary } = useReports();
    const { getAllRegisteredUsers } = useStaff();

    const [staffMembers, setStaffMembers] = useState([]);
    const [params, setParams] = useState(null);
    const [report, setReport] = useState(null);

    const [printOpen, setPrintOpen] = useState(false);

    // useEffect(() => {
    //     (async () => {
    //         const r = await getAllRegisteredUsers();
    //         setStaffMembers(Array.isArray(r) ? r : []);
    //     })();
    // }, []);

    useEffect(() => {
        (async () => {
            const r = await getAllRegisteredUsers();
            setStaffMembers(Array.isArray(r) ? r : []);
        })();

        // 🔹 Auto-run report with last 15 days
        const today = new Date();
        const past15 = new Date();
        past15.setDate(today.getDate() - 15);

        const defaultParams = {
            startDate: past15.toISOString(),
            endDate: today.toISOString(),
        };
        setParams(defaultParams);
        getSalesSummary(defaultParams).then((data) => {
            setReport(data || null);
        });
    }, []);

    const staffOptions = useMemo(
        () =>
            (staffMembers || []).map((s) => ({
                label: s.name || s.username || s._id,
                value: s._id,
            })),
        [staffMembers]
    );

    const run = async ({ createdBy, startDate, endDate }) => {
        const p = { createdBy, startDate, endDate };
        setParams(p);
        const data = await getSalesSummary(p);
        setReport(data || null);
    };

    const clear = () => {
        setParams(null);
        setReport(null);
    };

    // Handle PDF export - need to open dialog first
    const handlePdfExport = () => {
        alert("PDF export is not implemented yet. Will be added later.");
    };

    const header = report?.header;
    const kpis = report?.keyMetrics;
    const breakdowns = report?.breakdowns || {};
    const perf = report?.performanceIndicators || {};
    const insights = report?.optionalInsights || {};

    return (
        <div className="p-3 md:p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
                <h2 className="text-xl font-semibold">Sales Summary</h2>
                <div className="flex gap-2">
                    <Button
                        label="Export PDF"
                        icon="pi pi-file-pdf"
                        severity="danger"
                        outlined
                        onClick={handlePdfExport}
                        disabled={!report}
                    />
                </div>
            </div>

            <SalesReportBar users={staffOptions} onRun={run} onClear={clear} isRunning={isLoading} />

            {params?.startDate && params?.endDate && (
                <div className="text-sm px-3 py-2 rounded bg-blue-50 text-blue-700 border border-blue-200">
                    Filtering window (PKT): <b>{fmtPKT(params.startDate)}</b> to <b>{fmtPKT(params.endDate)}</b>
                    {params.createdBy && (
                        <>
                            {" "}
                            • Created By: <span className="font-medium">{params.createdBy}</span>
                        </>
                    )}
                </div>
            )}

            {header && (
                <Card className="p-3">
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-2 text-sm">
                        <div>
                            <div className="text-gray-500">Business</div>
                            <div className="font-medium">{header.businessName}</div>
                        </div>
                        <div>
                            <div className="text-gray-500">Title</div>
                            <div className="font-medium">{header.title}</div>
                        </div>
                        <div>
                            <div className="text-gray-500">Date Range</div>
                            <div className="font-medium">{header.dateRange}</div>
                        </div>
                        <div>
                            <div className="text-gray-500">Generated</div>
                            <div className="font-medium">{header.generatedAt}</div>
                        </div>
                    </div>
                </Card>
            )}

            {kpis && <KpiStrip metrics={kpis} />}

            {perf?.peakSalesHours?.length || perf?.peakSalesDays?.length ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    <PeakSalesHours data={perf?.peakSalesHours || []} />
                    <PeakSalesDays data={perf?.peakSalesDays || []} />
                </div>
            ) : null}

            <Divider />

            <div className="grid grid-cols-12 gap-3">
                <Card className="p-3 col-span-12 md:col-span-4">
                    <div className="text-sm font-semibold mb-2">Sales by Product/Service</div>
                    <SalesByProduct rows={breakdowns?.byProduct || []} />
                </Card>

                <Card className="p-3 col-span-12 md:col-span-4">
                    <div className="text-sm font-semibold mb-2">Sales by Category</div>
                    <SalesByCategory rows={breakdowns?.byCategory || []} />
                </Card>

                <Card className="p-3 col-span-12 md:col-span-4">
                    <div className="text-sm font-semibold mb-2">Sales by Customer Segment</div>
                    <SalesByCustomer rows={breakdowns?.byCustomer || []} />
                </Card>
            </div>

            {insights?.previousPeriodComparison && (
                <>
                    <Divider />
                    <Card className="p-3">
                        <div className="text-sm font-semibold mb-2">Previous Period Comparison</div>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
                            <div>
                                <div className="text-gray-500">Period</div>
                                <div className="font-medium">{insights.previousPeriodComparison.period}</div>
                            </div>
                            <div>
                                <div className="text-gray-500">Net Sales</div>
                                <div className="font-medium">
                                    {new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(
                                        insights.previousPeriodComparison.netSales || 0
                                    )}
                                </div>
                            </div>
                            <div>
                                <div className="text-gray-500">Δ Net Sales</div>
                                <div className="font-medium">
                                    {new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(
                                        insights.previousPeriodComparison.deltaNetSales || 0
                                    )}
                                </div>
                            </div>
                            <div>
                                <div className="text-gray-500">Δ Transactions</div>
                                <div className="font-medium">{insights.previousPeriodComparison.deltaTransactions || 0}</div>
                            </div>
                        </div>
                    </Card>
                </>
            )}
        </div>
    );
}