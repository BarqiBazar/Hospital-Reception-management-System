import { useSettings } from "@/hooks/useSettings";
import { DEFAULT_LOGO } from "@/assets/defaultLogo";

export const ReportHeader = () => {
  const { settings } = useSettings();
  const logo = settings?.logo || DEFAULT_LOGO;

  const contacts = [settings?.clinicContactNumber, settings?.clinicSecondContactNumber]
    .filter(Boolean)
    .join("  •  ");

  return (
    <>
      <header className="w-full text-center">
        {logo ? (
          <img
            src={logo}
            alt="logo"
            className="h-16 w-16 object-contain mx-auto mb-1"
          />
        ) : null}
        <p className="font-bold text-base m-0">
          {settings?.clinicName || "Hospital"}
        </p>
        {settings?.clinicLocation ? (
          <p className="text-xs m-0">{settings.clinicLocation}</p>
        ) : null}
        {contacts ? <p className="text-xs m-0">{contacts}</p> : null}
      </header>
    </>
  );
};
