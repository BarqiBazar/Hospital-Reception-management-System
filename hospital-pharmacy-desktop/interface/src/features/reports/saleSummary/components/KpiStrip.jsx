import { Card } from "primereact/card";

const Cur = (n) =>
    new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(n || 0);

export const KpiStrip = ({ metrics }) => {
    const {
        totalSalesRevenue = 0,
        totalDiscountsOrReturns = 0,
        netSales = 0,
        numberOfTransactions = 0,
        averageTransactionValue = 0,
        totalItemsSold = 0,
        refundRevenue = 0,
        refundQty = 0,
        refundCost = 0,
    } = metrics || {};

    return (
        <div className="flex gap-2">
            <Card className="w-full"><div className="text-xs text-gray-500">Gross Sales</div><div className="font-semibold">{Cur(totalSalesRevenue)}</div></Card>
            <Card className="w-full"><div className="text-xs text-gray-500">Discounts/Returns</div><div className="font-semibold">{Cur(totalDiscountsOrReturns)}</div></Card>
            <Card className="w-full"><div className="text-xs text-gray-500">Net Sales</div><div className="font-semibold">{Cur(netSales)}</div></Card>
            <Card className="w-full"><div className="text-xs text-gray-500">Transactions</div><div className="font-semibold">{numberOfTransactions}</div></Card>
            <Card className="w-full"><div className="text-xs text-gray-500">Avg. Tx Value</div><div className="font-semibold">{Cur(averageTransactionValue)}</div></Card>
            <Card className="w-full"><div className="text-xs text-gray-500">Items Sold</div><div className="font-semibold">{totalItemsSold}</div></Card>
            <Card className="w-full"><div className="text-xs text-gray-500">Refund Value</div><div className="font-semibold">{Cur(refundRevenue)}</div></Card>
            <Card className="w-full"><div className="text-xs text-gray-500">Refund Qty</div><div className="font-semibold">{refundQty}</div></Card>
            <Card className="w-full"><div className="text-xs text-gray-500">Refund Cost</div><div className="font-semibold">{Cur(refundCost)}</div></Card>
        </div>
    );
};
