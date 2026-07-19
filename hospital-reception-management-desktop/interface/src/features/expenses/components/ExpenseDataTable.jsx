import { useRef, useState, useEffect, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { InputText } from "primereact/inputtext"; // Import InputText for the search bar
import { useExpense } from "../hooks/useExpense";
import { useElectronAuth } from "@/hooks/useElectronAuth";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

export const ExpenseDataTable = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);

  const [expenses, setExpenses] = useState([]);
  const [totalExpenses, setTotalExpenses] = useState(0);
  const [globalFilter, setGlobalFilter] = useState(""); // State for the global filter (search bar)
  const { getAllExpenses } = useExpense(); // Removed createExpense as it's not used here
  const { authData } = useElectronAuth(); // Assuming authData is not directly used for display/filtering here, keeping it.

  useEffect(() => {
    loadExpenses();
  }, []);

  /**
   * Load Expenses
   * Now includes a filter parameter
   */
  const loadExpenses = async (filter = "") => {
    try {
      // You'll need to update your getAllExpenses hook to accept a filter parameter
      // and pass it to your backend API call.
      const response = await getAllExpenses(filter); // Assuming getAllExpenses can take a filter
      setExpenses(response.expenses);
      setTotalExpenses(response.totalExpenses);
    } catch (error) {
      console.log(error);
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: "Failed to load expenses",
      });
    }
  };

  // Debounce the search input to avoid excessive API calls
  useEffect(() => {
    const handler = setTimeout(() => {
      loadExpenses(globalFilter);
    }, 500); // 500ms debounce time

    return () => {
      clearTimeout(handler);
    };
  }, [globalFilter]); // Rerun effect when globalFilter changes

  /**
   * Render DataTable Header with search bar
   */
  const renderHeader = () => {
    return (
      <div className="flex justify-between align-items-center">
        <h3>Expenses</h3>
        <span className="p-input-icon-left">
          <InputText
            type="search"
            value={globalFilter}
            onChange={(e) => setGlobalFilter(e.target.value)}
            placeholder="Search by Category"
          />
        </span>
      </div>
    );
  };

  /**
   * Formate The Date
   */
  const formatDate = (rowData) => {
    return new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(rowData.createdAt));
  };

  return (
    <div className="p-4 max-w-7xl mx-auto">
      <div className="card">
        <DataTable
          header={renderHeader()}
          value={expenses}
          showGridlines
          paginator
          rows={10}
          sortField="createdAt"
          sortOrder={-1}
          rowsPerPageOptions={[10, 25, 65, 150]}
          // No need for globalFilter property here if we're handling filtering via API call
          // globalFilter={globalFilter} // This is for client-side filtering, we're doing server-side
        >
          <Column field="description" header="Description"></Column>
          <Column
            field="amount"
            sortable
            header="Amount"
            body={(rowData) =>
              new Intl.NumberFormat("en-PK", {
                style: "currency",
                currency: "PKR",
              }).format(rowData.amount)
            }
          ></Column>
          {/* New Column for Category */}
          <Column field="selectedCategory" header="Category"></Column>
          <Column
            field="createdAt"
            sortable
            body={formatDate}
            header="Date"
          ></Column>
        </DataTable>
      </div>
    </div>
  );
};