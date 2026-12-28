import { useState, useEffect, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { InputText } from "primereact/inputtext";

import { DeleteLocationDialog } from "./DeleteLocationDialog";
import { EditLocationDialog } from "./EditLocationDialog";
import { useLocation } from "../hooks/useLocation";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useDebounce } from "@/hooks/useDebounce";
import { useNavigate } from "react-router-dom";
import { ListToolbar } from "@/components/ListToolbar";

const TYPE_LABELS = {
  district: "District",
  tehsil: "Tehsil",
  uc: "Union Council",
  village: "Village",
};

export const LocationDataTable = ({ userPermissions, userRole, isAdmin }) => {
  const [locations, setLocations] = useState([]);
  const [totalLocations, setTotalLocations] = useState(0);
  const [nameMap, setNameMap] = useState({});
  const [editingLocation, setEditingLocation] = useState(null);
  const [locationToDelete, setLocationToDelete] = useState(null);
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [sortField, setSortField] = useState("name");
  const [sortOrder, setSortOrder] = useState(1);
  const [filter, setFilter] = useState("");
  const { getAllLocations, deleteLocation, seedLocations, isLoading } = useLocation();
  const canEdit = isAdmin || userPermissions.locations?.edit;
  const canDelete = isAdmin || userPermissions.locations?.delete;
  const canCreate = isAdmin || userPermissions.locations?.create;

  const { showGlobalToast } = useContext(GlobalToastContext);

  useEffect(() => {
    setFirst(0);
    loadLocations(0, rows, sortField, sortOrder, filter);
  }, [rows, sortField, sortOrder, filter]);

  useEffect(() => {
    refreshNameMap();
  }, []);

  // Build an id -> name map (from a full fetch) so the Parent column can resolve names.
  const refreshNameMap = async () => {
    const response = await getAllLocations(0, 10000, "name", 1, "");
    const map = {};
    (response?.locations || []).forEach((l) => (map[l._id] = l.name));
    setNameMap(map);
  };

  const loadLocations = async (page, rowsPerPage, sortField, sortOrder, filter = "") => {
    try {
      const response = await getAllLocations(page, rowsPerPage, sortField, sortOrder, filter);
      setLocations(response?.locations);
      setTotalLocations(response?.totalLocations || 0);
    } catch (error) {
      setLocations([]);
      setTotalLocations(0);
      console.error(error);
      showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load locations" });
    }
  };

  const onPageChange = (event) => {
    const pageIndex = event.first / event.rows;
    setFirst(event.first);
    setRows(event.rows);
    loadLocations(pageIndex, event.rows, sortField, sortOrder, filter);
  };

  const onSort = (event) => {
    setSortField(event.sortField);
    setSortOrder(event.sortOrder);
    loadLocations(first / rows, rows, event.sortField, event.sortOrder, filter);
  };


  const reloadAll = async () => {
    await loadLocations(first / rows, rows, sortField, sortOrder, filter);
    await refreshNameMap();
  };

  const handleEdit = (location) => setEditingLocation(location);
  const openDeleteModal = (location) => setLocationToDelete(location);

  const handleDelete = async () => {
    try {
      const response = await deleteLocation(locationToDelete._id);
      showGlobalToast({ severity: "success", summary: "Success", detail: `${response?.message}`, life: 3000 });
      await reloadAll();
      setLocationToDelete(null);
    } catch (error) {
      showGlobalToast({
        severity: "warn",
        summary: "Warning",
        detail: `${error?.response?.data?.message}`,
        life: 3000,
      });
      setLocationToDelete(null);
    }
  };

  const handleSeed = async () => {
    try {
      const response = await seedLocations();
      showGlobalToast({ severity: "success", summary: "Seed", detail: `${response?.message}`, life: 4000 });
      await reloadAll();
    } catch (error) {
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: `${error?.response?.data?.message || "Failed to seed locations"}`,
        life: 3000,
      });
    }
  };

  const navigate = useNavigate();
  const header = (
    <ListToolbar
      title="Locations"
      count={totalLocations}
      countLabel="Locations"
      onSearch={setFilter}
      searchPlaceholder="Search by name"
      canCreate={canCreate}
      onNew={() => navigate("/location/create")}
      newLabel="New Location"
      extra={
        canCreate ? (
          <Button
            icon="pi pi-map-marker"
            label="Seed starter (Bagh)"
            size="small"
            severity="help"
            outlined
            onClick={handleSeed}
            tooltip="Add District Bagh -> Tehsil Bagh to get started"
            tooltipOptions={{ position: "bottom" }}
          />
        ) : null
      }
    />
  );

  const actionBodyTemplate = (rowData) => (
    <div className="flex items-center gap-4">
      {canEdit && (
        <Button
          icon="pi pi-pencil"
          severity="info"
          outlined
          rounded
          tooltip="Edit"
          tooltipOptions={{ position: "bottom" }}
          onClick={() => handleEdit(rowData)}
        />
      )}
      {canDelete && (
        <Button
          icon="pi pi-trash"
          severity="danger"
          outlined
          rounded
          tooltip="Delete"
          tooltipOptions={{ position: "bottom" }}
          onClick={() => openDeleteModal(rowData)}
        />
      )}
    </div>
  );

  return (
    <>
      <div className="card">
        <DataTable
          value={locations}
          lazy
          paginator
          rows={rows}
          totalRecords={totalLocations}
          first={first}
          showGridlines
          rowsPerPageOptions={[10, 25, 50]}
          loading={isLoading}
          globalFilterFields={["name"]}
          header={header}
          emptyMessage="No locations yet — click Seed starter (Bagh) or New Location."
          onPage={onPageChange}
          onSort={onSort}
          sortField={sortField}
          sortOrder={sortOrder}
        >
          <Column body={(rowData, options) => options.rowIndex + 1} header="S. No" />
          <Column field="name" header="Name" sortable />
          <Column
            field="type"
            header="Level"
            body={(row) => <Tag value={TYPE_LABELS[row?.type] || row?.type} />}
          />
          <Column
            header="Parent"
            body={(row) => (row?.parentId ? nameMap[row.parentId] || "—" : "—")}
          />
          <Column
            field="status"
            header="Status"
            body={(row) => (
              <Tag
                value={(row?.status || "active").toUpperCase()}
                severity={row?.status === "inactive" ? "danger" : "success"}
              />
            )}
          />
          {canEdit && <Column header="Actions" body={actionBodyTemplate} />}
        </DataTable>
      </div>

      <EditLocationDialog
        visible={!!editingLocation}
        location={editingLocation}
        onHide={() => setEditingLocation(null)}
        onSuccess={reloadAll}
      />

      <DeleteLocationDialog
        visible={!!locationToDelete}
        location={locationToDelete}
        onHide={() => setLocationToDelete(null)}
        onDelete={handleDelete}
        isLoading={isLoading}
      />
    </>
  );
};
