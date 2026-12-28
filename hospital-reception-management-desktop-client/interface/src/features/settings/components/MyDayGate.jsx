import { useSettings } from "@/hooks/useSettings";

/**
 * Gates the "My Day" page behind the Super Admin/MS toggle in System Config (My Day Visibility Panel).
 * Catches direct navigation to /my-day, not just the navbar link, so turning the setting off actually
 * removes the page rather than only hiding the way to reach it.
 */
export const MyDayGate = ({ children }) => {
  const { settings } = useSettings();
  if (settings?.showMyDayPanel === false) {
    return (
      <div className="w-full flex items-center justify-center" style={{ minHeight: "50vh" }}>
        <div className="flex flex-col items-center gap-2 text-gray-400">
          <i className="pi pi-eye-slash" style={{ fontSize: "1.5rem" }} />
          <div className="text-sm">This page has been turned off by the hospital administrator.</div>
        </div>
      </div>
    );
  }
  return children;
};
