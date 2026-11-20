import { useState } from "react";
import { TabView, TabPanel } from "primereact/tabview";
import { TestsTab } from "./config/TestsTab";
import { CategoriesTab } from "./config/CategoriesTab";
import { TemplatesTab } from "./config/TemplatesTab";
import { NamedListTab } from "./config/NamedListTab";
import { CatalogueTab } from "./config/CatalogueTab";
import { LabelTab } from "./config/LabelTab";
import { ReportTab } from "./config/ReportTab";
import { ReportDesignsPanel } from "./config/ReportDesignsPanel";
import { PriceListTab } from "./config/PriceListTab";
import { AttributesTab } from "./config/AttributesTab";

/**
 * Laboratory configuration (Super Admin). Everything starts EMPTY: nothing medical is preloaded. Tests and prices come
 * from Hospital Setup; this screen adds the laboratory side: categories, sample types, rejection reasons, result
 * templates, per-test field settings and label size.
 */
export const LabConfiguration = () => {
  const [tab, setTab] = useState(0);
  return (
  <div className="p-4 space-y-3">
    <div>
      <h2 className="text-xl font-semibold flex items-center gap-2"><i className="pi pi-sliders-h" style={{ color: "#2563eb" }} />Laboratory Configuration</h2>
      <p className="text-sm text-gray-500">Set up categories, sample types, rejection reasons, result templates and tests. Suggested order: categories, sample types, rejection reasons, templates, then tests.</p>
    </div>
    <TabView activeIndex={tab} onTabChange={(e) => setTab(e.index)}>
      <TabPanel header="Tests"><TestsTab /></TabPanel>
      <TabPanel header="Attributes & prices"><AttributesTab /></TabPanel>
      <TabPanel header="Price list"><PriceListTab refreshKey={tab} /></TabPanel>
      <TabPanel header="Categories"><CategoriesTab /></TabPanel>
      <TabPanel header="Templates"><TemplatesTab /></TabPanel>
      <TabPanel header="Report Templates"><ReportDesignsPanel /></TabPanel>
      <TabPanel header="Sample types"><NamedListTab path="sample-types" listKey="sampleTypes" singular="Sample type" extended hint="The kinds of sample the laboratory collects. A test lists the sample type(s) it needs." /></TabPanel>
      <TabPanel header="Rejection reasons"><NamedListTab path="rejection-reasons" listKey="rejectionReasons" singular="Rejection reason" hint="Reasons the technician can choose when rejecting a sample." /></TabPanel>
      <TabPanel header="Hospital Setup tests"><CatalogueTab /></TabPanel>
      <TabPanel header="Labels"><LabelTab /></TabPanel>
      <TabPanel header="Report header"><ReportTab /></TabPanel>
    </TabView>
  </div>
  );
};
