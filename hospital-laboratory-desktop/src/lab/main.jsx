/**
 * Entry point of the stand-alone Laboratory app (built from lab.html). It reuses the Laboratory screens in
 * features/lm and pages/lm and the HMS sign-in, API client and providers: ONE source of truth, no copied code.
 * It contains only the laboratory routes; every other HMS screen is simply not part of this bundle.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createHashRouter, RouterProvider } from "react-router-dom";
import { PrimeReactProvider } from "primereact/api";
import "@/assets/css/index.css";
import "@/assets/css/layout/layout.scss";
import "primereact/resources/themes/lara-light-blue/theme.css";
import "primereact/resources/primereact.min.css";
import "primeicons/primeicons.css";

import App from "../App.jsx";
import ErrorBoundary from "../providers/ErrorBoundary.jsx";
import ErrorPage from "../pages/Error/ErrorPage.jsx";
import SettingsProvider from "../providers/SettingsProvider.jsx";
import GlobalToastProvider from "../providers/GlobalToastProvider.jsx";
import { AuthLayout } from "../components/index.js";
import StaffLogin from "../pages/auth/StaffLogin.jsx";
import AdminLogin from "../pages/auth/AdminLogin.jsx";
import LabOrdersPage from "../pages/lm/orders/index.jsx";
import LabSamplesPage from "../pages/lm/samples/index.jsx";
import LabResultsPage from "../pages/lm/results/index.jsx";
import LabReportsPage from "../pages/lm/reports/index.jsx";
import LabDashboardPage from "../pages/lm/dashboard/index.jsx";
import LabConfigPage from "../pages/lm/config/index.jsx";
import LabBackupPage from "../pages/lm/backup/index.jsx";
import LabLayout from "./LabLayout.jsx";
import LabHome from "./LabHome.jsx";

const guarded = (path, page) => ({ path, element: <AuthLayout path={path}>{page}</AuthLayout> });

const router = createHashRouter([
  {
    path: "/",
    element: <App />,
    errorElement: <ErrorPage />,
    children: [
      { path: "/staff/login", element: <AuthLayout path="/staff/login"><StaffLogin /></AuthLayout>, errorElement: <ErrorPage /> },
      { path: "/admin/login", element: <AuthLayout path="/admin/login"><AdminLogin /></AuthLayout>, errorElement: <ErrorPage /> },
      {
        path: "/",
        element: <LabLayout />,
        errorElement: <ErrorPage />,
        children: [
          { path: "/", element: <LabHome /> },
          guarded("/lms/dashboard", <LabDashboardPage />),
          guarded("/lms/orders", <LabOrdersPage />),
          guarded("/lms/samples", <LabSamplesPage />),
          guarded("/lms/results", <LabResultsPage />),
          guarded("/lms/reports", <LabReportsPage />),
          guarded("/lms/config", <LabConfigPage />),
          guarded("/lms/backup", <LabBackupPage />),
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

const splash = document.getElementById("app-splash");
if (splash) requestAnimationFrame(() => { setTimeout(() => { splash.classList.add("hide"); setTimeout(() => splash.remove(), 500); }, 350); });
