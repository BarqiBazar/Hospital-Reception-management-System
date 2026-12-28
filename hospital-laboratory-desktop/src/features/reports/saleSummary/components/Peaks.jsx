import { Card } from "primereact/card";
import { Chart } from "primereact/chart";

const Cur = (n) =>
    new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(n || 0);

export const PeakSalesHours = ({ data = [] }) => {
    const labels = data.map((d) => d.hour);
    const values = data.map((d) => d.revenue);
    const cfg = {
        labels,
        datasets: [{ label: "Revenue", data: values }],
    };
    return (
        <Card className="p-3">
            <div className="text-sm font-semibold mb-2">Peak Sales Hours</div>
            <Chart type="bar" data={cfg} />
        </Card>
    );
};

export const PeakSalesDays = ({ data = [] }) => {
    const labels = data.map((d) => d.day);
    const values = data.map((d) => d.revenue);
    const cfg = {
        labels,
        datasets: [{ label: "Revenue", data: values }],
    };
    return (
        <Card className="p-3">
            <div className="text-sm font-semibold mb-2">Peak Sales Days</div>
            <Chart type="bar" data={cfg} />
        </Card>
    );
};
