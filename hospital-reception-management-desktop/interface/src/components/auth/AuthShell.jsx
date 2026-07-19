import { DEFAULT_LOGO } from "@/assets/defaultLogo";

/**
 * Shared branded card for the login screen. Product-branded (not tied to any one hospital's name) —
 * shows the generic "Hospital Management System" identity so the same build ships to any facility.
 */
export const AuthShell = ({ title, subtitle, logo, children }) => (
  <div
    className="relative flex items-center justify-center w-full p-4 overflow-hidden"
    style={{
      minHeight: "100vh",
      background: "linear-gradient(135deg, #eef4ff 0%, #e5ecfb 45%, #dbe7fb 100%)",
    }}
  >
    {/* soft decorative blobs */}
    <div className="pointer-events-none absolute -top-24 -left-24 h-72 w-72 rounded-full"
      style={{ background: "radial-gradient(circle, rgba(59,130,246,0.20), transparent 70%)" }} />
    <div className="pointer-events-none absolute -bottom-28 -right-20 h-80 w-80 rounded-full"
      style={{ background: "radial-gradient(circle, rgba(37,99,235,0.16), transparent 70%)" }} />

    <div
      className="relative w-[27rem] max-w-[94vw] rounded-2xl overflow-hidden bg-white"
      style={{ boxShadow: "0 24px 60px rgba(30,58,138,0.22)" }}
    >
      {/* Branded header */}
      <div
        className="relative text-center px-6 pt-8 pb-6"
        style={{ background: "linear-gradient(135deg, #2563eb 0%, #1e40af 100%)" }}
      >
        {/* subtle grid texture */}
        <div className="pointer-events-none absolute inset-0 opacity-15"
          style={{
            backgroundImage:
              "linear-gradient(rgba(255,255,255,.4) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.4) 1px, transparent 1px)",
            backgroundSize: "22px 22px",
          }} />
        <div className="relative">
          <div className="mx-auto mb-3 flex items-center justify-center h-[4.5rem] w-[4.5rem] rounded-full bg-white shadow-md"
            style={{ boxShadow: "0 0 0 6px rgba(255,255,255,0.18)" }}>
            <img src={logo || DEFAULT_LOGO} alt="logo" className="h-14 w-14 object-contain" />
          </div>
          <div className="text-white text-xl font-extrabold tracking-tight leading-tight">
            Hospital Management System
          </div>
          <div className="text-white text-[0.7rem] font-medium uppercase tracking-[0.18em] mt-1"
            style={{ opacity: 0.85 }}>
            OPD &amp; Revenue Management
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="px-7 py-6">
        <div className="text-center mb-5">
          <div className="text-900 text-lg font-bold">{title}</div>
          {subtitle ? <p className="text-gray-500 text-sm mt-1 mb-0">{subtitle}</p> : null}
        </div>
        {children}
      </div>
    </div>
  </div>
);
