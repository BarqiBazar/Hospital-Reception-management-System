# Hospital Reception Management System — Software Release

**Version 1.0.0** · Government District Hospital OPD & Revenue Management System

**DoonKhav Pvt Ltd** — Registered in Islamabad · Branch: Kotli
_Developed by Muhammad Sameer · [msameer.vercel.app](https://msameer.vercel.app)_

---

## What's in this folder

The system has **two apps**:

| App | Install on | Purpose |
|-----|-----------|---------|
| **HRMS Server** | ONE main PC (the "server") | Holds the database + runs the API; Super Admin & Medical Superintendent sign in here |
| **HRMS Client** | Each reception / accounts desk PC | Connects to the server over the LAN; Accountant & Receptionist sign in here |

```
Software Release/
├── Setup Guide.pdf                     ← START HERE — simple install steps for non-technical staff
├── Working Guide.pdf                   ← how the hospital runs day-to-day (roles + patient flow)
├── Windows/
│   ├── HRMS Server Setup 1.0.0.exe     ← install on the server PC
│   ├── HRMS Client Setup 1.0.0.exe     ← install on each desk PC
│   └── SHA256SUMS.txt                  ← integrity checksums
└── macOS/
    ├── BUILD-MAC-INSTALLERS.md         ← how to build the .dmg files on a Mac (then place them here)
    └── build-mac-release.command       ← run on a Mac to build both .dmg files into this folder
```

> **Non-technical setup:** hand **`Setup Guide.pdf`** to whoever installs the system on-site — it walks
> through the whole thing in plain language.

> **Windows installers are ready to use.** macOS `.dmg` files must be built on a Mac (Apple tooling is
> macOS-only) — see `macOS/BUILD-MAC-INSTALLERS.md`.

---

## Install order

### 1. Server PC (do this first)
1. Run **HRMS Server Setup 1.0.0.exe** and launch the app.
2. Give the PC a **static IP** and **open the firewall for port 8100** (PowerShell as Administrator):
   ```powershell
   netsh advfirewall firewall add rule name="HRMS Server 8100" dir=in action=allow protocol=TCP localport=8100
   ```
3. Log in as **Super Admin**, then create the staff accounts (Medical Supt., Accountant, Receptionists).
4. Note the connect address shown in **Super Admin → Devices & Access**: `http://<server-ip>:8100`.

### 2. Each desk PC
1. Run **HRMS Client Setup 1.0.0.exe** and launch the app.
2. On the login screen the server is **auto-detected** on the LAN (or enter `http://<server-ip>:8100`).
3. Sign in as **Accountant** or **Receptionist**.

Full networking guide (Wi-Fi / hotspot testing, troubleshooting):
`development-utils/LAN-Server-Client-Setup.md`.

---

## Notes

- **Unsigned installers:** Windows SmartScreen shows an "unknown publisher" prompt on first run — click
  **More info → Run anyway**. (Code signing can be added with a certificate — see each app's `SIGNING.md`.)
- **Standalone by default:** the system runs fully offline on the hospital LAN — no internet or cloud
  database required.
- **Verify a download:** compare a file's hash against `Windows/SHA256SUMS.txt`:
  ```powershell
  Get-FileHash ".\Windows\HRMS Server Setup 1.0.0.exe" -Algorithm SHA256
  ```

---

© 2026 **DoonKhav Pvt Ltd**, Islamabad · Branch: Kotli
_Developed by Muhammad Sameer · [msameer.vercel.app](https://msameer.vercel.app)_
