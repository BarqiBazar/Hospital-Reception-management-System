# Code signing — Reception Desk Client

The Windows installer (`npm run dist`) works **unsigned**, but Windows SmartScreen shows an
"unknown publisher" warning on first run. Signing the installer with a code-signing certificate
removes that warning and proves the app came from you.

**No signing secret is ever stored in this project.** The certificate file and its password stay
on the build machine and are supplied only at build time.

---

## What you need

A **code-signing certificate** as a `.pfx` / `.p12` file plus its password. Options:

| Type | Notes |
|------|-------|
| **OV (Organization Validation)** | A `.pfx` file + password. Cheapest. SmartScreen reputation builds up over time/downloads. |
| **EV (Extended Validation)** | Usually on a hardware token/HSM (not a plain `.pfx`). Instant SmartScreen trust. See "EV / token" below. |

For a government hospital deployment distributed on a LAN, an **OV `.pfx`** is typically enough.

---

## Build a signed installer (OV `.pfx`)

From the client root (`hospital-reception-management-desktop-client`), in **PowerShell**:

```powershell
npm run dist:signed -- -CertPath "C:\path\to\your-cert.pfx"
```

It will **prompt for the certificate password** (hidden input), sign, and produce:

```
dist\Hospital Reception Management System Client Setup 1.0.0.exe   (signed)
```

The helper sets the signing env vars for that one build only and scrubs them afterward.

### Manual alternative (env vars)

`electron-builder` reads these automatically — set them, then run `npm run dist`:

```powershell
$env:CSC_LINK = "C:\path\to\your-cert.pfx"
$env:CSC_KEY_PASSWORD = "<password>"
npm run dist
Remove-Item Env:\CSC_KEY_PASSWORD, Env:\CSC_LINK   # clear afterwards
```

`CSC_LINK` may be a file path **or** the base64 of the `.pfx`.

---

## Verify the signature

After building, confirm the installer is signed and timestamped:

```powershell
Get-AuthenticodeSignature ".\dist\Hospital Reception Management System Client Setup 1.0.0.exe" |
  Format-List Status, SignerCertificate, TimeStamperCertificate
```

`Status` should be `Valid`.

---

## EV / hardware-token certificates

An EV cert usually can't be exported to a `.pfx` — it lives on a USB token/HSM and signs through a
CSP. In that case, **don't** use `CSC_LINK`. Instead configure `signtoolOptions` in `package.json`
to select the cert by subject or thumbprint, e.g.:

```jsonc
"signtoolOptions": {
  "signingHashAlgorithms": ["sha256"],
  "timeStampServer": "http://timestamp.digicert.com",
  "rfc3161TimeStampServer": "http://timestamp.digicert.com",
  "certificateSubjectName": "Your Org Legal Name"   // or "certificateSha1": "<thumbprint>"
}
```

Then plug in the token and run `npm run dist` (the token PIN prompt comes from the CSP/driver).

---

## Timestamping

The config timestamps every signature (RFC-3161, SHA-256) against DigiCert's server, so signatures
**stay valid after the certificate expires**. No action needed — just don't build fully offline.

---

## Current config

`package.json → build.win.signtoolOptions` already sets SHA-256 hashing and the RFC-3161 timestamp
server. The only thing missing to produce a signed build is the certificate itself, supplied via the
commands above.
