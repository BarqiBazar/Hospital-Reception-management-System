import "./utils/devBrowserAuthShim.js";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "@/assets/css/index.css";
import "@/assets/css/layout/layout.scss";

import { PrimeReactProvider } from "primereact/api";
import "primereact/resources/themes/lara-light-blue/theme.css";
import "primereact/resources/primereact.min.css";
import "primeicons/primeicons.css";
import ErrorBoundary from "./providers/ErrorBoundary.jsx";
import ErrorPage from "./pages/Error/ErrorPage.jsx";
import { createHashRouter, Navigate, RouterProvider } from "react-router-dom";
import SettingsProvider from "./providers/SettingsProvider.jsx";
import { AuthLayout } from "./components/index.js";
import { ReportsLockGate } from "./features/settings/components/ReportsLockGate.jsx";
import { MyDayGate } from "./features/settings/components/MyDayGate.jsx";
import { MyCollectionsGate } from "./features/settings/components/MyCollectionsGate.jsx";

import {
  AdminLogin,
  Home,
  StaffLogin,
  AddStaff,
  Staff,
  Settings,
  AddAppointment,
  AddExpense,
  ViewExpenses,
  ViewPatients,
  ViewAppoinments,
  Transactions,
  SalesSummary,
  CreateDoctor,
  DoctorsIndex,
  CreateOpd,
  OpdsIndex,
  CreateLocation,
  LocationsIndex,
  FeeCollectionPage,
  DashboardPage,
  ReconciliationPage,
  HospitalSetupPage,
  PrinterPage,
  StaffOverviewPage,
  SystemPage,
  CollectionsPage,
  ConfigurationPage,
  AmbulancePage,
  PharmacyPage,
} from "./pages/index.js";
import Layout from "./Layout.jsx";
import CreateExpenseCategoryPage from "./pages/expensecategories/create.jsx";
import ExpenseCategoriesIndex from "./pages/expensecategories/index.jsx";
import GlobalToastProvider from "./providers/GlobalToastProvider.jsx";
import CreatePatientPage from "./pages/patients/create.jsx";
import QueueIndex from "./pages/queue/index.jsx";
import LedgerPage from "./pages/ledger/index.jsx";
import HealthCardPage from "./pages/health-card/index.jsx";
import PatientFlowPage from "./pages/patient-flow/index.jsx";
import LabOrdersPage from "./pages/lm/orders/index.jsx";
import LabBackupPage from "./pages/lm/backup/index.jsx";
import LabSamplesPage from "./pages/lm/samples/index.jsx";
import LabResultsPage from "./pages/lm/results/index.jsx";
import LabReportsPage from "./pages/lm/reports/index.jsx";
import LabDashboardPage from "./pages/lm/dashboard/index.jsx";
import ReceptionLabReportsPage from "./pages/lm/lab-reports/index.jsx";
import AdminLabReportsPage from "./pages/lm/admin-reports/index.jsx";
import MyLedgerPage from "./pages/my-ledger/index.jsx";
import ProceduresIndex from "./pages/procedures/index.jsx";
import CreateProcedurePage from "./pages/procedures/create.jsx";
import { ReceptionAnalytics } from "./features/workspace/components/ReceptionAnalytics.jsx";
import { EmergencyDailyReport } from "./features/reports/components/EmergencyDailyReport.jsx";
import { DepartmentReports } from "./features/reports/components/DepartmentReports.jsx";
import { DailyPatientList } from "./features/reports/components/DailyPatientList.jsx";
import { LabDetails } from "./features/reports/components/LabDetails.jsx";
import { FinancialReport } from "./features/reports/financialReport/FinancialReport.jsx";
import { RegistrationWorkspace } from "./features/feecollection/components/RegistrationWorkspace.jsx";

const router = createHashRouter([
  {
    path: "/",
    element: <App />,
    errorElement: <ErrorPage />,
    children: [
      {
        path: "/admin/login",
        element: (
          <AuthLayout path="/admin/login">
            <AdminLogin />
          </AuthLayout>
        ),
        errorElement: <ErrorPage />,
      },
      {
        path: "/staff/login",
        element: (
          <AuthLayout path="/staff/login">
            <StaffLogin />
          </AuthLayout>
        ),
        errorElement: <ErrorPage />,
      },
      {
        path: "/",
        element: <Layout />,
        errorElement: <ErrorPage />,
        children: [
          {
            path: "/",
            element: (
              <AuthLayout path="/">
                <Home />
              </AuthLayout>
            ),
            errorElement: <ErrorPage />,
          },
          {
            path: "/staff",
            element: (
              <AuthLayout path="/staff">
                <Staff />
              </AuthLayout>
            ),
          },
          {
            path: "/staff/create",
            element: (
              <AuthLayout path="/staff/create">
                <AddStaff />
              </AuthLayout>
            ),
          },
          {
            path: "/doctor/create",
            element: (
              <AuthLayout path="/doctor/create">
                <CreateDoctor />
              </AuthLayout>
            ),
          },
          {
            path: "/doctors",
            element: (
              <AuthLayout path="/doctors">
                <DoctorsIndex />
              </AuthLayout>
            ),
          },
          {
            // Doctor schedule now lives inside Hospital Configuration (its "Doctors" section); old links and bookmarks land there.
            path: "/doctor-schedule",
            element: <Navigate to="/configuration?section=doctors" replace />,
          },
          {
            path: "/ambulance",
            element: (
              <AuthLayout path="/ambulance">
                <AmbulancePage />
              </AuthLayout>
            ),
          },
          {
            // Bare "/pharmacy" is the single nav link other roles (Super Admin, Accountant, a
            // receptionist with the permission) get; the Pharmacist's own navbar links straight to
            // each /pharmacy/<section> below (see components/Navbar.jsx).
            path: "/pharmacy",
            element: <Navigate to="/pharmacy/dashboard" replace />,
          },
          {
            path: "/pharmacy/dashboard",
            element: (
              <AuthLayout path="/pharmacy/dashboard">
                <PharmacyPage />
              </AuthLayout>
            ),
          },
          {
            path: "/pharmacy/dispense",
            element: (
              <AuthLayout path="/pharmacy/dispense">
                <PharmacyPage />
              </AuthLayout>
            ),
          },
          {
            path: "/pharmacy/stock",
            element: (
              <AuthLayout path="/pharmacy/stock">
                <PharmacyPage />
              </AuthLayout>
            ),
          },
          {
            path: "/pharmacy/medicines",
            element: (
              <AuthLayout path="/pharmacy/medicines">
                <PharmacyPage />
              </AuthLayout>
            ),
          },
          {
            path: "/pharmacy/suppliers",
            element: (
              <AuthLayout path="/pharmacy/suppliers">
                <PharmacyPage />
              </AuthLayout>
            ),
          },
          {
            path: "/pharmacy/categories",
            element: (
              <AuthLayout path="/pharmacy/categories">
                <PharmacyPage />
              </AuthLayout>
            ),
          },
          {
            path: "/pharmacy/reports",
            element: (
              <AuthLayout path="/pharmacy/reports">
                <PharmacyPage />
              </AuthLayout>
            ),
          },
          {
            path: "/pharmacy/expenses",
            element: (
              <AuthLayout path="/pharmacy/expenses">
                <PharmacyPage />
              </AuthLayout>
            ),
          },
          {
            path: "/hospital-setup",
            element: (
              <AuthLayout path="/hospital-setup">
                <HospitalSetupPage />
              </AuthLayout>
            ),
          },
          {
            // Laboratory module (LM): the worklist of orders received from HMS billing
            path: "/lms/orders",
            element: (
              <AuthLayout path="/lms/orders">
                <LabOrdersPage />
              </AuthLayout>
            ),
          },
          {
            // Laboratory dashboard: work queues and statistics (technician with laborders.view, and the Super Admin)
            path: "/lms/dashboard",
            element: (
              <AuthLayout path="/lms/dashboard">
                <LabDashboardPage />
              </AuthLayout>
            ),
          },
          {
            // Laboratory samples: scan and track (technician with laborders.view, and the Super Admin)
            path: "/lms/samples",
            element: (
              <AuthLayout path="/lms/samples">
                <LabSamplesPage />
              </AuthLayout>
            ),
          },
          {
            // Laboratory reports worklist: record manual approval, generate the PDF, publish to reception
            path: "/lms/reports",
            element: (
              <AuthLayout path="/lms/reports">
                <LabReportsPage />
              </AuthLayout>
            ),
          },
          {
            // Administrator: the Laboratory Reports page (Super Admin only; no staff permission maps to this path)
            path: "/lms/admin-reports",
            element: (
              <AuthLayout path="/lms/admin-reports">
                <AdminLabReportsPage />
              </AuthLayout>
            ),
          },
          {
            // Reception: published laboratory reports (view, print, download, confirm receipt)
            path: "/lms/lab-reports",
            element: (
              <AuthLayout path="/lms/lab-reports">
                <ReceptionLabReportsPage />
              </AuthLayout>
            ),
          },
          {
            // Laboratory result entry: search by order number, patient ID or token; enter, submit and correct results
            path: "/lms/results",
            element: (
              <AuthLayout path="/lms/results">
                <LabResultsPage />
              </AuthLayout>
            ),
          },
          {
            // Laboratory configuration: Super Admin only (no staff permission maps to this path)
            path: "/lms/config",
            // The laboratory configuration now lives inside Hospital Configuration (its "Laboratory" section); old links and bookmarks land there.
            element: <Navigate to="/configuration?section=laboratory" replace />,
          },
          {
            // Laboratory backup status: Super Admin only (no staff permission maps to this path)
            path: "/lms/backup",
            element: (
              <AuthLayout path="/lms/backup">
                <LabBackupPage />
              </AuthLayout>
            ),
          },
          {
            path: "/printer",
            element: (
              <AuthLayout path="/printer">
                <PrinterPage />
              </AuthLayout>
            ),
          },
          {
            path: "/staff-overview",
            element: (
              <AuthLayout path="/staff-overview">
                <StaffOverviewPage />
              </AuthLayout>
            ),
          },

          {
            path: "/opd/create",
            element: (
              <AuthLayout path="/opd/create">
                <CreateOpd />
              </AuthLayout>
            ),
          },
          {
            path: "/opds",
            element: (
              <AuthLayout path="/opds">
                <OpdsIndex />
              </AuthLayout>
            ),
          },
          {
            path: "/procedure/create",
            element: (
              <AuthLayout path="/procedure/create">
                <CreateProcedurePage />
              </AuthLayout>
            ),
          },
          {
            path: "/procedures",
            element: (
              <AuthLayout path="/procedures">
                <ProceduresIndex />
              </AuthLayout>
            ),
          },
          {
            path: "/location/create",
            element: (
              <AuthLayout path="/location/create">
                <CreateLocation />
              </AuthLayout>
            ),
          },
          {
            path: "/locations",
            element: (
              <AuthLayout path="/locations">
                <LocationsIndex />
              </AuthLayout>
            ),
          },

          {
            path: "/collections",
            element: (
              <AuthLayout path="/collections">
                <CollectionsPage />
              </AuthLayout>
            ),
          },
          {
            path: "/configuration",
            element: (
              <AuthLayout path="/configuration">
                <ConfigurationPage />
              </AuthLayout>
            ),
          },
          {
            path: "/feecollection",
            element: (
              <AuthLayout path="/feecollection">
                <FeeCollectionPage />
              </AuthLayout>
            ),
          },
          {
            path: "/dashboard",
            element: (
              <AuthLayout path="/dashboard">
                <ReportsLockGate><DashboardPage /></ReportsLockGate>
              </AuthLayout>
            ),
          },
          {
            path: "/reconciliation",
            element: (
              <AuthLayout path="/reconciliation">
                <ReconciliationPage />
              </AuthLayout>
            ),
          },
          {
            path: "/patient-flow",
            element: (
              <AuthLayout path="/patient-flow">
                <PatientFlowPage />
              </AuthLayout>
            ),
          },
          {
            path: "/health-card",
            element: (
              <AuthLayout path="/health-card">
                <HealthCardPage />
              </AuthLayout>
            ),
          },
          {
            path: "/ledger",
            element: (
              <AuthLayout path="/ledger">
                <LedgerPage />
              </AuthLayout>
            ),
          },
          {
            path: "/my-ledger",
            element: (
              <AuthLayout path="/my-ledger">
                <MyLedgerPage />
              </AuthLayout>
            ),
          },
          {
            path: "/system",
            element: (
              <AuthLayout path="/system">
                <SystemPage />
              </AuthLayout>
            ),
          },
          {
            path: "/appointments",
            element: (
              <AuthLayout path="/appointments">
                <ViewAppoinments />
              </AuthLayout>
            ),
          },
          {
            path: "/appointment/create",
            element: (
              <AuthLayout path="/appointment/create">
                <AddAppointment />
              </AuthLayout>
            ),
          },
          {
            path: "/patients",
            element: (
              <AuthLayout path="/patients">
                <ViewPatients />
              </AuthLayout>
            ),
          },
          {
            path: "/patient/create",
            element: (
              <AuthLayout path="/patient/create">
                <CreatePatientPage />
              </AuthLayout>
            ),
          },
          {
            path: "/settings",
            element: (
              <AuthLayout path="/settings">
                <Settings />
              </AuthLayout>
            ),
          },
          {
            path: "/transactions",
            element: (
              <AuthLayout path="/transactions">
                <MyCollectionsGate><Transactions /></MyCollectionsGate>
              </AuthLayout>
            ),
            errorElement: <ErrorPage />,
          },
          {
            path: "/my-day",
            element: (
              <AuthLayout path="/my-day">
                <MyDayGate><ReceptionAnalytics /></MyDayGate>
              </AuthLayout>
            ),
            errorElement: <ErrorPage />,
          },
          {
            path: "/registration",
            element: (
              <AuthLayout path="/registration">
                <RegistrationWorkspace />
              </AuthLayout>
            ),
            errorElement: <ErrorPage />,
          },
          {
            path: "/emergency-report",
            element: (
              <AuthLayout path="/emergency-report">
                <ReportsLockGate><EmergencyDailyReport /></ReportsLockGate>
              </AuthLayout>
            ),
            errorElement: <ErrorPage />,
          },
          {
            path: "/department-reports",
            element: (
              <AuthLayout path="/department-reports">
                <ReportsLockGate><DepartmentReports /></ReportsLockGate>
              </AuthLayout>
            ),
            errorElement: <ErrorPage />,
          },
          {
            path: "/patient-list",
            element: (
              <AuthLayout path="/patient-list">
                <ReportsLockGate><DailyPatientList /></ReportsLockGate>
              </AuthLayout>
            ),
            errorElement: <ErrorPage />,
          },
          {
            path: "/lab-details",
            element: (
              <AuthLayout path="/lab-details">
                <ReportsLockGate><LabDetails /></ReportsLockGate>
              </AuthLayout>
            ),
            errorElement: <ErrorPage />,
          },
          {
            path: "/queue",
            element: (
              <AuthLayout path="/queue">
                <QueueIndex />
              </AuthLayout>
            ),
            errorElement: <ErrorPage />,
          },
          {
            path: "/expensecategory/create",
            element: (
              <AuthLayout path="/expensecategory/create">
                <CreateExpenseCategoryPage />
              </AuthLayout>
            ),
          },
          {
            path: "/expensecategories",
            element: (
              <AuthLayout path="/expensecategories">
                <ExpenseCategoriesIndex />
              </AuthLayout>
            ),
          },
          {
            path: "/expense/create",
            element: (
              <AuthLayout path="/expense/create">
                <AddExpense />
              </AuthLayout>
            ),
          },
          {
            path: "/expenses",
            element: (
              <AuthLayout path="/expenses">
                <ViewExpenses />
              </AuthLayout>
            ),
          },
          {
            path: "/report/salesummary",
            element: (
              <AuthLayout path="/report/salesummary">
                <SalesSummary />
              </AuthLayout>
            ),
          },
          {
            path: "/report/financial",
            element: (
              <AuthLayout path="/report/financial">
                <ReportsLockGate><FinancialReport /></ReportsLockGate>
              </AuthLayout>
            ),
          },
        ],
      },
    ],
  },
]);

createRoot(document.getElementById("root")).render(
  <ErrorBoundary>
    <PrimeReactProvider>
      <StrictMode>
        <SettingsProvider>
          <GlobalToastProvider>
            <RouterProvider router={router} />
          </GlobalToastProvider>
        </SettingsProvider>
      </StrictMode>
    </PrimeReactProvider>
  </ErrorBoundary>
);

// Fade out and remove the branded boot splash once the app has mounted (smooth hand-off).
const splash = document.getElementById("app-splash");
if (splash) {
  requestAnimationFrame(() => {
    setTimeout(() => {
      splash.classList.add("hide");
      setTimeout(() => splash.remove(), 500);
    }, 350);
  });
}
