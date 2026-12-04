import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";

const Cur = (n) =>
    new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(n || 0);

export const SalesByProduct = ({ rows = [] }) => (
    <DataTable value={rows} stripedRows showGridlines size="small" rows={7} paginator className="rounded-md">
        <Column field="product_name" header="Product" sortable />
        <Column field="batchNumber" header="Batch" />
        <Column field="quantity" header="Qty" sortable />
        <Column field="revenue" header="Revenue" body={(r) => Cur(r.revenue)} sortable />
        <Column field="cost" header="Cost" body={(r) => Cur(r.cost)} />
        <Column header="Profit" body={(r) => Cur((r.revenue || 0) - (r.cost || 0))} sortable />
    </DataTable>
);

export const SalesByCategory = ({ rows = [] }) => (
    <DataTable value={rows} stripedRows size="small" showGridlines rows={7} paginator  className="rounded-md">
        <Column field="category" header="Category" sortable />
        <Column field="quantity" header="Qty" sortable />
        <Column field="revenue" header="Revenue" body={(r) => Cur(r.revenue)} sortable />
        <Column field="revenueSharePct" header="Share %" body={(r) => `${r.revenueSharePct ?? 0}%`} sortable />
    </DataTable>
);

export const SalesByCustomer = ({ rows = [] }) => (
    <DataTable value={rows} stripedRows size="small" showGridlines rows={7} paginator  className="rounded-md">
        <Column field="name" header="Customer" sortable />
        <Column field="phone" header="Phone" />
        <Column field="transactions" header="Tx" sortable />
        <Column field="totalSpent" header="Total Spent" body={(r) => Cur(r.totalSpent)} sortable />
    </DataTable>
);
