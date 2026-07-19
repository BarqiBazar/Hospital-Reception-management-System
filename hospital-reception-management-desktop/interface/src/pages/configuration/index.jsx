import { TabView, TabPanel } from "primereact/tabview";
import { useAuth } from "@/hooks/useAuth";
import { OpdDataTable } from "@/features/opds/components/OpdDataTable";
import { VisitCategoryDataTable } from "@/features/visitcategories/components/VisitCategoryDataTable";
import { LabTestDataTable } from "@/features/labtests/components/LabTestDataTable";
import { ProcedureDataTable } from "@/features/procedures/components/ProcedureDataTable";
import { LocationDataTable } from "@/features/locations/components/LocationDataTable";
import { DoctorDataTable } from "@/features/doctors/components/DoctorDataTable";
import { PrintSettingsEditor } from "@/features/settings/components/PrintSettingsEditor";

// One "Hospital Configuration" screen with tabs — replaces five separate nav items / pages.
const ConfigurationPage = () => {
  const { isAdmin, userRole, userPermissions } = useAuth();
  const perms = isAdmin ? {} : userPermissions;
  const can = (m) => isAdmin || userPermissions?.[m]?.view;
  const tableProps = { userPermissions: perms, userRole, isAdmin };

  return (
    <div className="max-w-7xl mx-auto">
      <div className="text-2xl font-bold mb-3">Hospital Configuration</div>
      <TabView>
        {can("opds") && (
          <TabPanel header="OPDs" leftIcon="pi pi-building mr-2"><OpdDataTable {...tableProps} /></TabPanel>
        )}
        {can("visitcategories") && (
          <TabPanel header="Categories" leftIcon="pi pi-tags mr-2"><VisitCategoryDataTable {...tableProps} /></TabPanel>
        )}
        {can("labtests") && (
          <TabPanel header="Lab Tests" leftIcon="pi pi-list mr-2"><LabTestDataTable {...tableProps} /></TabPanel>
        )}
        {can("procedures") && (
          <TabPanel header="Procedures" leftIcon="pi pi-briefcase mr-2"><ProcedureDataTable {...tableProps} /></TabPanel>
        )}
        {can("locations") && (
          <TabPanel header="Locations" leftIcon="pi pi-map-marker mr-2"><LocationDataTable {...tableProps} /></TabPanel>
        )}
        {can("doctors") && (
          <TabPanel header="Doctors" leftIcon="pi pi-user-plus mr-2"><DoctorDataTable {...tableProps} /></TabPanel>
        )}
        {(isAdmin || can("visitcategories")) && (
          <TabPanel header="Receipt & Print" leftIcon="pi pi-print mr-2"><PrintSettingsEditor /></TabPanel>
        )}
      </TabView>
    </div>
  );
};

export default ConfigurationPage;
