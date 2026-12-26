import { useState, useEffect, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";

import { ListToolbar } from "@/components/ListToolbar";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useAmbulance } from "../hooks/useAmbulance";
import { VehicleFormDialog } from "./VehicleFormDialog";
import { DeleteAmbulanceDialog } from "./DeleteAmbulanceDialog";

const STATUS_SEVERITY = { available: "success", maintenance: "warning", inactive: "danger" };

export const VehiclesTable = ({ canCreate, canEdit, canDelete, refreshKey }) => {
  const [vehicles, setVehicles] = useState([]);
  const [total, setTotal] = useState(0);
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [sortField, setSortField] = useState("vehicleNumber");
  const [sortOrder, setSortOrder] = useState(1);
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [toDelete, setToDelete] = useState(null);

  const { getVehicles, deleteVehicle, isLoading } = useAmbulance();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const load = async (page = first / rows, rowsPerPage = rows) => {
    try {
      const response = await getVehicles({ page, rows: rowsPerPage, sortField, sortOrder, filter });
      setVehicles(response?.vehicles || []);
      setTotal(response?.totalVehicles || 0);
    } catch (error) {
      setVehicles([]);
      setTotal(0);
      showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load ambulances" });
    }
  };

  useEffect(() => { setFirst(0); load(0, rows); }, [rows, sortField, sortOrder, filter, refreshKey]);

  const onPageChange = (e) => {
    setFirst(e.first);
    setRows(e.rows);
    load(e.first / e.rows, e.rows);
  };
  const onSort = (e) => { setSortField(e.sortField); setSortOrder(e.sortOrder); };

  const handleDelete = async () => {
    try {
      const response = await deleteVehicle(toDelete._id);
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
      title="Ambulance Fleet" count={total} countLabel="Ambulances"
      onSearch={setFilter} searchPlaceholder="Search by number or model"
      canCreate={canCreate} onNew={() => setAdding(true)} newLabel="Add Ambulance"
    />
  );

  const busyBody = (row) => (
    row.currentTripId
      ? <Tag value="OUT ON TRIP" severity="info" />
      : <Tag value={(row.status || "available").toUpperCase()} severity={STATUS_SEVERITY[row.status] || "success"} />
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
          value={vehicles} lazy paginator rows={rows} totalRecords={total} first={first}
          showGridlines rowsPerPageOptions={[10, 25, 50]} loading={isLoading}
          header={header} emptyMessage="No ambulances yet — click Add Ambulance to register one."
          onPage={onPageChange} onSort={onSort} sortField={sortField} sortOrder={sortOrder}
        >
          <Column body={(_, o) => o.rowIndex + 1} header="S. No" style={{ width: 70 }} />
          <Column field="vehicleNumber" header="Vehicle No." sortable />
          <Column field="model" header="Model" />
          <Column field="capacity" header="Capacity" body={(r) => r.capacity || "—"} />
          <Column field="currentOdometer" header="Odometer" body={(r) => `${r.currentOdometer || 0} km`} />
          <Column header="Status" body={busyBody} />
          {(canEdit || canDelete) && <Column header="Actions" body={actionBody} style={{ width: 120 }} />}
        </DataTable>
      </div>

      <VehicleFormDialog visible={adding} vehicle={null} onHide={() => setAdding(false)} onSuccess={load} />
      <VehicleFormDialog visible={!!editing} vehicle={editing} onHide={() => setEditing(null)} onSuccess={load} />
      <DeleteAmbulanceDialog
        visible={!!toDelete} isLoading={isLoading} onHide={() => setToDelete(null)} onDelete={handleDelete}
        title="Delete Ambulance" message={<>Are you sure you want to delete ambulance <strong>{toDelete?.vehicleNumber}</strong>?</>}
      />
    </>
  );
};
