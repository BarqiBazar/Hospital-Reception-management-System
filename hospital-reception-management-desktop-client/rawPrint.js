/**
 * Raw spooling for ESC/POS receipt printers.
 *
 * Sends bytes to a Windows print queue with datatype "RAW", so the spooler passes them through
 * untouched and the PRINTER interprets them. This is the only way to drive a receipt printer that is
 * bound to Microsoft's "Generic / Text Only" driver — that driver discards every graphic and has no
 * cutter support, so HTML printing can never produce a QR or a cut.
 *
 * (The SEWOO signed driver package cannot be installed on Windows 10/11: its .inf declares a catalog
 * file the download does not ship, so the OS rejects it. Generic / Text Only + raw ESC/POS is the
 * supported configuration.)
 *
 * Implemented by P/Invoking winspool.drv from PowerShell — no native node module, so the app still
 * builds and installs with nothing but Electron.
 */
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PS_SOURCE = String.raw`
param([Parameter(Mandatory=$true)][string]$PrinterName,[Parameter(Mandatory=$true)][string]$FilePath)
$sig = @'
using System;
using System.Runtime.InteropServices;
public class RawPrinterHelper {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public class DOCINFOW {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.Drv", EntryPoint="OpenPrinterW", SetLastError=true, CharSet=CharSet.Unicode)]
  public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.Drv", EntryPoint="ClosePrinter", SetLastError=true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="StartDocPrinterW", SetLastError=true, CharSet=CharSet.Unicode)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOW di);
  [DllImport("winspool.Drv", EntryPoint="EndDocPrinter", SetLastError=true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="StartPagePrinter", SetLastError=true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="EndPagePrinter", SetLastError=true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint="WritePrinter", SetLastError=true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);
  public static int SendBytes(string printerName, byte[] bytes) {
    IntPtr h;
    if (!OpenPrinter(printerName.Normalize(), out h, IntPtr.Zero))
      throw new Exception("OpenPrinter failed: " + Marshal.GetLastWin32Error());
    try {
      DOCINFOW di = new DOCINFOW();
      di.pDocName = "HRMS Slip"; di.pDataType = "RAW";
      if (!StartDocPrinter(h, 1, di)) throw new Exception("StartDocPrinter failed: " + Marshal.GetLastWin32Error());
      try {
        if (!StartPagePrinter(h)) throw new Exception("StartPagePrinter failed: " + Marshal.GetLastWin32Error());
        IntPtr p = Marshal.AllocCoTaskMem(bytes.Length);
        try {
          Marshal.Copy(bytes, 0, p, bytes.Length);
          int written;
          if (!WritePrinter(h, p, bytes.Length, out written))
            throw new Exception("WritePrinter failed: " + Marshal.GetLastWin32Error());
          return written;
        } finally { Marshal.FreeCoTaskMem(p); }
      } finally { EndPagePrinter(h); EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
'@
Add-Type -TypeDefinition $sig -Language CSharp
$b = [System.IO.File]::ReadAllBytes($FilePath)
[RawPrinterHelper]::SendBytes($PrinterName, $b)
`;

let scriptPath = null;
/** Write the PowerShell helper once per run, into the OS temp dir. */
const ensureScript = () => {
  if (scriptPath && fs.existsSync(scriptPath)) return scriptPath;
  scriptPath = path.join(os.tmpdir(), `hrms-rawprint-${process.pid}.ps1`);
  fs.writeFileSync(scriptPath, PS_SOURCE, "utf8");
  return scriptPath;
};

/**
 * Spool `bytes` to `printerName` as RAW.
 *
 * @param {string} printerName exact Windows queue name
 * @param {Buffer|Uint8Array} bytes ESC/POS payload
 * @returns {Promise<{success:boolean, written?:number, reason?:string}>}
 */
function printRaw(printerName, bytes) {
  return new Promise((resolve) => {
    if (process.platform !== "win32") return resolve({ success: false, reason: "raw-print-windows-only" });
    if (!printerName) return resolve({ success: false, reason: "no-printer-selected" });
    const buf = Buffer.from(bytes || []);
    if (!buf.length) return resolve({ success: false, reason: "no-content" });

    const dataPath = path.join(os.tmpdir(), `hrms-slip-${Date.now()}-${Math.floor(Math.random() * 1e6)}.bin`);
    try {
      fs.writeFileSync(dataPath, buf);
    } catch (e) {
      return resolve({ success: false, reason: `temp-write-failed: ${e.message}` });
    }

    const cleanup = () => { try { fs.unlinkSync(dataPath); } catch (e) { /* best effort */ } };

    let ps;
    try {
      ps = spawn("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-File", ensureScript(), "-PrinterName", printerName, "-FilePath", dataPath,
      ], { windowsHide: true });
    } catch (e) {
      cleanup();
      return resolve({ success: false, reason: e.message });
    }

    let out = "";
    let err = "";
    ps.stdout.on("data", (d) => { out += d.toString(); });
    ps.stderr.on("data", (d) => { err += d.toString(); });

    const timer = setTimeout(() => { try { ps.kill(); } catch (e) { /* ignore */ } }, 15000);

    ps.on("close", (code) => {
      clearTimeout(timer);
      cleanup();
      if (code === 0) {
        const written = parseInt((out.match(/(\d+)/) || [])[1], 10);
        resolve({ success: true, written: Number.isFinite(written) ? written : buf.length });
      } else {
        resolve({ success: false, reason: (err || out || `powershell exited ${code}`).trim().slice(0, 400) });
      }
    });
    ps.on("error", (e) => { clearTimeout(timer); cleanup(); resolve({ success: false, reason: e.message }); });
  });
}

module.exports = { printRaw };
