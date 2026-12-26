import { useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { CategoriesPanel } from "@/features/pharmacy/components/CategoriesPanel";
import { DistributorsPanel } from "@/features/pharmacy/components/DistributorsPanel";
import { ProductsPanel } from "@/features/pharmacy/components/ProductsPanel";
import { StockPanel } from "@/features/pharmacy/components/StockPanel";
import { Tag } from "primereact/tag";

const SECTIONS = [
  { key: "stock", label: "Stock", icon: "pi pi-box" },
  { key: "medicines", label: "Medicines", icon: "pi pi-heart" },
  { key: "suppliers", label: "Suppliers", icon: "pi pi-truck" },
  { key: "categories", label: "Categories", icon: "pi pi-tags" },
];

/**
 * Pharmacy module — Phase 1 (catalogue, suppliers & stock; see
 * development-utils/Pharmacy-Module-Plan.md). The Super Admin can VIEW everything here (and set
 * purchase pricing, the one screen only they can reach) but, per project decision, never Add/Edit/
 * Delete a medicine, category, supplier or stock batch themselves — that is the pharmacist's job.
 */
const PharmacyPage = () => {
  const { isAdmin, userPermissions } = useAuth();
  const { settings } = useSettings();
  const [section, setSection] = useState("stock");

  const hospitalType = settings?.hospitalType === "private" ? "private" : "government";

  // Deliberately NOT bypassed by isAdmin: catalogue management is the pharmacist's job only.
  const canManageCatalog = !!userPermissions?.pharmacycatalog?.manage;
  // The one deliberate admin-only bypass in this module, by design.
  const canManagePurchase = isAdmin;

  return (
    <div className="max-w-7xl mx-auto">
      <div className="flex items-center gap-3 mb-3">
        <div className="text-2xl font-bold">Pharmacy</div>
        <Tag severity={hospitalType === "private" ? "info" : "success"}
          value={hospitalType === "private" ? "Private Hospital — Sale Price Applies" : "Government Hospital — Medicines Are Free"} />
      </div>

      <div role="radiogroup" aria-label="Pharmacy section" className="flex flex-wrap gap-2 mb-4">
        {SECTIONS.map((s) => {
          const active = section === s.key;
          return (
            <button
              key={s.key}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setSection(s.key)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 font-semibold text-sm transition-colors ${
                active
                  ? "bg-blue-50 border-blue-600 text-blue-800"
                  : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50 hover:border-gray-300"
              }`}
            >
              <i className={`${s.icon} text-lg ${active ? "text-blue-600" : "text-gray-400"}`} />
              {s.label}
            </button>
          );
        })}
      </div>

      {section === "stock" && (
        <StockPanel
          canCreate={canManageCatalog}
          canEdit={canManageCatalog}
          canDelete={canManageCatalog}
          canManagePurchase={canManagePurchase}
          hospitalType={hospitalType}
        />
      )}
      {section === "medicines" && (
        <ProductsPanel canCreate={canManageCatalog} canEdit={canManageCatalog} canDelete={canManageCatalog} />
      )}
      {section === "suppliers" && (
        <DistributorsPanel canCreate={canManageCatalog} canEdit={canManageCatalog} canDelete={canManageCatalog} />
      )}
      {section === "categories" && (
        <CategoriesPanel canCreate={canManageCatalog} canEdit={canManageCatalog} canDelete={canManageCatalog} />
      )}
    </div>
  );
};

export default PharmacyPage;
