import { useSettings } from "@/hooks/useSettings";

export const ReportFooter = () => {
  const { settings } = useSettings();
  return (
    <>
      <footer>
        {settings?.receiptFooter ? (
          <p className="text-xs text-center font-semibold">{settings.receiptFooter}</p>
        ) : null}
        <p className="text-xs text-center">Thanks for your cooperation</p>

        <hr className="m-0 p-0" />

        <p className="uppercase text-xs font-semibold text-center">
          Powered By Barqi Bazar Pvt Ltd
        </p>
        <p className="text-xs text-center font-medium">
          Software Support: 0316-9284259
        </p>
        <p className="text-xs text-center text-gray-500 mt-1 italic">
          (For system related queries only)
        </p>
      </footer>
    </>
  );
};