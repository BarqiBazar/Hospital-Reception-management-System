import { DEFAULT_LOGO } from "@/assets/defaultLogo";

/**
 * Branded loading indicator — the app's logo inside a smoothly spinning gradient ring, matching the
 * boot splash and login design. Use everywhere the app is waiting on data.
 *
 * Props:
 *  - fullscreen: cover the viewport with a soft gradient overlay (route / first-load waits)
 *  - overlay:    cover the nearest positioned parent (section-level waits)
 *  - size:       ring diameter in px (default 72)
 *  - label:      optional caption under the logo
 */
export const BrandedLoader = ({ fullscreen = false, overlay = false, size = 72, label }) => {
  const ring = size + 16;
  const content = (
    <div className="flex flex-col items-center justify-center gap-3">
      <div className="hms-loader" style={{ width: ring, height: ring }}>
        <span className="hms-loader__ring" />
        <span className="hms-loader__logo" style={{ width: size, height: size }}>
          <img src={DEFAULT_LOGO} alt="loading" style={{ width: size * 0.66, height: size * 0.66, objectFit: "contain" }} />
        </span>
      </div>
      {label ? <div className="text-sm font-medium text-gray-500">{label}</div> : null}
      <div className="hms-loader__dots"><i /><i /><i /></div>
    </div>
  );

  if (fullscreen) {
    return <div className="hms-loader-screen hms-loader-screen--fixed">{content}</div>;
  }
  if (overlay) {
    return <div className="hms-loader-screen hms-loader-screen--overlay">{content}</div>;
  }
  return <div className="w-full flex items-center justify-center py-10">{content}</div>;
};

export default BrandedLoader;
