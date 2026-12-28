import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { CategoriesPanel } from "@/features/pharmacy/components/CategoriesPanel";
import { DistributorsPanel } from "@/features/pharmacy/components/DistributorsPanel";
import { ProductsPanel } from "@/features/pharmacy/components/ProductsPanel";
import { StockPanel } from "@/features/pharmacy/components/StockPanel";
import { DashboardPanel } from "@/features/pharmacy/components/DashboardPanel";
import { DispensePanel } from "@/features/pharmacy/components/DispensePanel";
import { ReportsPanel } from "@/features/pharmacy/components/ReportsPanel";
import { ExpensesPanel } from "@/features/pharmacy/components/ExpensesPanel";

const SECTIONS = [
  { key: "dashboard", label: "Dashboard", icon: "pi pi-chart-bar" },
  { key: "dispense", label: "Dispense", icon: "pi pi-send" },
  { key: "stock", label: "Stock", icon: "pi pi-box" },
  { key: "medicines", label: "Medicines", icon: "pi pi-heart" },
  { key: "suppliers", label: "Suppliers", icon: "pi pi-truck" },
  { key: "categories", label: "Categories", icon: "pi pi-tags" },
  { key: "reports", label: "Reports", icon: "pi pi-file" },
  { key: "expenses", label: "Expenses", icon: "pi pi-wallet" },
];

/**
 * Pharmacy module — Phase 1 (catalogue, suppliers & stock; see
 * development-utils/Pharmacy-Module-Plan.md). The Super Admin can VIEW everything here (and set
 * purchase pricing, the one screen only they can reach) but, per project decision, never Add/Edit/
 * Delete a medicine, category, supplier or stock batch themselves — that is the pharmacist's job.
 *
 * One section = one URL (/pharmacy/dashboard, /pharmacy/dispense, …), not local tab state: the
 * Pharmacist's navbar (components/Navbar.jsx) links straight to each section as its own top-level
 * item, the same way the Laboratory Technician's navbar does for /lms/*. The in-page row below is
 * for every OTHER role (Super Admin, Accountant, a receptionist with the permission) — they only
 * ever get the one collapsed "Pharmacy" link, so this is their only way to switch sections; it is
 * hidden for the Pharmacist, who already has a row of real top-level nav items for the same thing.
 */
const PharmacyPage = () => {
  const { isAdmin, userPermissions, staffRole } = useAuth();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const location = useLocation();
  const section = SECTIONS.some((s) => s.key === location.pathname.split("/")[2])
    ? location.pathname.split("/")[2]
    : "dashboard";

  // Super Admin's pharmacy billing override (System Config → Hospital type) takes precedence over the
  // hospital's own niche, for pharmacy specifically — e.g. a COVID/government hospital that still
  // needs to sell certain medicines for a price. "auto" (default) just follows the niche below.
  const hospitalType =
    settings?.pharmacyBillingMode === "paid" ? "private"
    : settings?.pharmacyBillingMode === "free" ? "government"
    : settings?.hospitalType === "private" ? "private" : "government";

  // Deliberately NOT bypassed by isAdmin: catalogue management is the pharmacist's job only.
  const canManageCatalog = !!userPermissions?.pharmacycatalog?.manage;
  // The one deliberate admin-only bypass in this module, by design.
  const canManagePurchase = isAdmin;
  // The pharmacy's own running costs — pharmacist-managed, same as catalogue; the Super Admin can
  // still view everything here (they bypass permission checks server-side) but has no UI to add one.
  const canCreateExpense = !!userPermissions?.pharmacyexpenses?.create;
  const canEditExpense = !!userPermissions?.pharmacyexpenses?.edit;
  const canDeleteExpense = !!userPermissions?.pharmacyexpenses?.delete;

  return (
    <div className="max-w-7xl mx-auto">
      <div className="flex items-center gap-3 mb-3">
        <div className="text-2xl font-bold">Pharmacy</div>
      </div>

      {staffRole !== "pharmacist" && (
        <div role="radiogroup" aria-label="Pharmacy section" className="flex flex-wrap gap-2 mb-4">
          {SECTIONS.map((s) => {
            const active = section === s.key;
            return (
              <button
                key={s.key}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => navigate(`/pharmacy/${s.key}`)}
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
      )}

      {section === "dashboard" && <DashboardPanel />}
      {section === "dispense" && <DispensePanel hospitalType={hospitalType} />}
      {section === "reports" && <ReportsPanel />}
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
        <DistributorsPanel canCreate={canManageCatalog} canEdit={canManageCatalog} canDelete={canManageCatalog} canManagePurchase={canManagePurchase} />
      )}
      {section === "categories" && (
        <CategoriesPanel canCreate={canManageCatalog} canEdit={canManageCatalog} canDelete={canManageCatalog} />
      )}
      {section === "expenses" && (
        <ExpensesPanel canCreate={canCreateExpense} canEdit={canEditExpense} canDelete={canDeleteExpense} />
      )}
    </div>
  );
};

export default PharmacyPage;
