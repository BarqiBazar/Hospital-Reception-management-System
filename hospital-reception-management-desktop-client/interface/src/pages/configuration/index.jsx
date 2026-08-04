import { TabView, TabPanel } from "primereact/tabview";
import { Message } from "primereact/message";
import { useAuth } from "@/hooks/useAuth";
import { OpdDataTable } from "@/features/opds/components/OpdDataTable";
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
      {/* The reception desks read their lab prices, specialty fees and patient categories from Hospital
          Setup — never from here. The old "Categories" and "Lab Tests" tabs edited separate collections
          nothing charges against, so a price changed there simply never reached a desk. */}
      <Message className="w-full justify-start mb-3" severity="info"
        text="Lab test prices, specialty fees and patient categories are set in Hospital Setup — that is what the reception desks charge against." />
      <TabView>
        {can("opds") && (
          <TabPanel header="OPDs" leftIcon="pi pi-building mr-2"><OpdDataTable {...tableProps} /></TabPanel>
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
        {(isAdmin || can("opds")) && (
          <TabPanel header="Receipt & Print" leftIcon="pi pi-print mr-2"><PrintSettingsEditor /></TabPanel>
        )}
      </TabView>
    </div>
  );
};

export default ConfigurationPage;
