import { useState, useEffect, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";

import { ListToolbar } from "@/components/ListToolbar";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useAmbulance } from "../hooks/useAmbulance";
import { DriverFormDialog } from "./DriverFormDialog";
import { DeleteAmbulanceDialog } from "./DeleteAmbulanceDialog";

export const DriversTable = ({ canCreate, canEdit, canDelete, refreshKey }) => {
  const [drivers, setDrivers] = useState([]);
  const [total, setTotal] = useState(0);
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [sortField, setSortField] = useState("name");
  const [sortOrder, setSortOrder] = useState(1);
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [toDelete, setToDelete] = useState(null);

  const { getDrivers, deleteDriver, isLoading } = useAmbulance();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const load = async (page = first / rows, rowsPerPage = rows) => {
    try {
      const response = await getDrivers({ page, rows: rowsPerPage, sortField, sortOrder, filter });
      setDrivers(response?.drivers || []);
      setTotal(response?.totalDrivers || 0);
    } catch (error) {
      setDrivers([]);
      setTotal(0);
      showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load drivers" });
    }
  };

  useEffect(() => { setFirst(0); load(0, rows); }, [rows, sortField, sortOrder, filter, refreshKey]);

  const onPageChange = (e) => { setFirst(e.first); setRows(e.rows); load(e.first / e.rows, e.rows); };
  const onSort = (e) => { setSortField(e.sortField); setSortOrder(e.sortOrder); };

  const handleDelete = async () => {
    try {
      const response = await deleteDriver(toDelete._id);
      showGlobalToast({ severity: "success", summary: "Success", detail: response?.message, life: 3000 });
      setToDelete(null);
      load();
    } catch (error) {
      showGlobalToast({ severity: "warn", summary: "Cannot delete", detail: error?.response?.data?.message, life: 4000 });
      setToDelete(null);
    }
  };

  const header = (
    <ListToolbar
      title="Drivers" count={total} countLabel="Drivers"
      onSearch={setFilter} searchPlaceholder="Search by name or phone"
      canCreate={canCreate} onNew={() => setAdding(true)} newLabel="Add Driver"
    />
  );

  const statusBody = (row) => (
    row.currentTripId
      ? <Tag value="OUT ON TRIP" severity="info" />
      : <Tag value={(row.status || "active").toUpperCase()} severity={row.status === "inactive" ? "danger" : "success"} />
  );

  const actionBody = (row) => (
    <div className="flex items-center gap-3">
      {canEdit && (
        <Button icon="pi pi-pencil" severity="info" outlined rounded tooltip="Edit" tooltipOptions={{ position: "bottom" }}
          onClick={() => setEditing(row)} />
      )}
      {canDelete && (
        <Button icon="pi pi-trash" severity="danger" outlined rounded tooltip="Delete" tooltipOptions={{ position: "bottom" }}
          onClick={() => setToDelete(row)} disabled={!!row.currentTripId} />
      )}
    </div>
  );

  return (
    <>
      <div className="card">
        <DataTable
          value={drivers} lazy paginator rows={rows} totalRecords={total} first={first}
          showGridlines rowsPerPageOptions={[10, 25, 50]} loading={isLoading}
          header={header} emptyMessage="No drivers yet — click Add Driver to register one."
          onPage={onPageChange} onSort={onSort} sortField={sortField} sortOrder={sortOrder}
        >
          <Column body={(_, o) => o.rowIndex + 1} header="S. No" style={{ width: 70 }} />
          <Column field="name" header="Name" sortable />
          <Column field="phone" header="Phone" />
          <Column field="licenseNumber" header="License No." body={(r) => r.licenseNumber || "—"} />
          <Column header="Status" body={statusBody} />
          {(canEdit || canDelete) && <Column header="Actions" body={actionBody} style={{ width: 120 }} />}
        </DataTable>
      </div>

      <DriverFormDialog visible={adding} driver={null} onHide={() => setAdding(false)} onSuccess={load} />
      <DriverFormDialog visible={!!editing} driver={editing} onHide={() => setEditing(null)} onSuccess={load} />
      <DeleteAmbulanceDialog
        visible={!!toDelete} isLoading={isLoading} onHide={() => setToDelete(null)} onDelete={handleDelete}
        title="Delete Driver" message={<>Are you sure you want to delete driver <strong>{toDelete?.name}</strong>?</>}
      />
    </>
  );
};
