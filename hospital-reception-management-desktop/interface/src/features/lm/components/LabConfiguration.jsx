import { useState } from "react";
import { TestsTab } from "./config/TestsTab";
import { CategoriesTab } from "./config/CategoriesTab";
import { TemplatesTab } from "./config/TemplatesTab";
import { NamedListTab } from "./config/NamedListTab";
import { CatalogueTab } from "./config/CatalogueTab";
import { LabelTab } from "./config/LabelTab";
import { ReportTab } from "./config/ReportTab";
import { PortalTab } from "./config/PortalTab";
import { ReportDesignsPanel } from "./config/ReportDesignsPanel";
import { PriceListTab } from "./config/PriceListTab";
import { DefaultsBanner } from "./config/DefaultsBanner";
import { LabTabs } from "./LabPage";
import { LabCatalogueTree } from "./LabCatalogueTree";

const SECTIONS = [
  { value: "tests", label: "Tests" },
  { value: "prices", label: "Price list" },
  { value: "categories", label: "Categories" },
  { value: "templates", label: "Templates" },
  { value: "designs", label: "Report Templates" },
  { value: "sampleTypes", label: "Sample types" },
  { value: "rejection", label: "Rejection reasons" },
  { value: "technicians", label: "Technicians" },
  { value: "pathologists", label: "Pathologists" },
  { value: "catalogue", label: "Billable tests" },
  { value: "tree", label: "Catalogue" },
  { value: "labels", label: "Labels" },
  { value: "header", label: "Report header" },
  { value: "portal", label: "Patient e-mail" },
];

/**
 * Laboratory configuration (Super Admin): EVERYTHING about the laboratory lives here (tests, their prices and what each patient category pays,
 * categories, sample types, rejection reasons, result templates, per-test field settings and label size). Hospital Setup has nothing lab-related.
 * This screen adds the laboratory side: categories, sample types, rejection reasons, result
 * templates, per-test field settings (including the price of each field, which is what makes a field orderable) and label size.
 *
 * The sections are the same pill tabs the laboratory screens use (they wrap onto a second line instead of scrolling off the edge),
 * and only the open section is built, so the first one shows its content straight away.
 */
export const LabConfiguration = ({ embedded = false }) => {
  const [tab, setTab] = useState("tests");
  // Bumped after "Apply defaults" so the open tab remounts and shows the newly-added data straight away.
  const [refreshToken, setRefreshToken] = useState(0);
  return (
    <div className={embedded ? "space-y-3" : "p-4 space-y-3"}>
      {/* Inside Hospital Configuration the card header already names the section, so only the hint is repeated. */}
      {embedded ? <p className="text-sm text-gray-500 m-0">Set up categories, sample types, rejection reasons, result templates and tests. Suggested order: categories, sample types, rejection reasons, templates, then tests.</p> : (
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2"><i className="pi pi-sliders-h" style={{ color: "#2563eb" }} />Laboratory Configuration</h2>
          <p className="text-sm text-gray-500">Set up categories, sample types, rejection reasons, result templates and tests. Suggested order: categories, sample types, rejection reasons, templates, then tests.</p>
        </div>
      )}
      <DefaultsBanner onApplied={() => setRefreshToken((n) => n + 1)} />
      <LabTabs label="Laboratory configuration sections" testId="lab-config-tabs" tabs={SECTIONS} value={tab} onChange={setTab} />
      <div data-testid={`lab-config-${tab}`} key={refreshToken}>
        {tab === "tests" && <TestsTab />}
        {tab === "prices" && <PriceListTab refreshKey={tab} />}
        {tab === "categories" && <CategoriesTab />}
        {tab === "templates" && <TemplatesTab />}
        {tab === "designs" && <ReportDesignsPanel />}
        {tab === "sampleTypes" && <NamedListTab path="sample-types" listKey="sampleTypes" singular="Sample type" extended allowDelete hint="The kinds of sample the laboratory collects. A test lists the sample type(s) it needs." />}
        {tab === "rejection" && <NamedListTab path="rejection-reasons" listKey="rejectionReasons" singular="Rejection reason" allowDelete hint="Reasons the technician can choose when rejecting a sample." />}
        {tab === "technicians" && <NamedListTab path="technicians" listKey="technicians" singular="Technician" allowDelete hint="Who performs/collects a test. Picking one is required when a sample is registered." />}
        {tab === "pathologists" && <NamedListTab path="pathologists" listKey="pathologists" singular="Pathologist" allowDelete hint="Who verifies a result. Optional to pick when approval is recorded; prints on the report when chosen." />}
        {tab === "catalogue" && <CatalogueTab />}
        {tab === "tree" && <LabCatalogueTree />}
        {tab === "labels" && <LabelTab />}
        {tab === "header" && <ReportTab />}
        {tab === "portal" && <PortalTab />}
      </div>
    </div>
  );
};
