import { useSettings } from "@/hooks/useSettings";
import { DOONKHAV_NAME, DOONKHAV_PHONE } from "@/components/common/SlipBrandFooter";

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

        <p className="text-xs font-semibold text-center">Powered by {DOONKHAV_NAME}</p>
        <p className="text-xs text-center text-gray-600">Healthcare Management Solutions · {DOONKHAV_PHONE} · doonkhav.com</p>
      </footer>
    </>
  );
};