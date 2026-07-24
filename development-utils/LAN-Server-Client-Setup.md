# Connecting the Server and Clients over the LAN

How to run the **HRMS Server app** on one hospital PC and connect one or more **Reception-Desk Client
apps** to it over the local network (LAN). No internet is required — everything runs on the hospital's
own network.

---

## 1. How it fits together

```
        ┌──────────────────────────────────────────────┐
        │  SERVER PC  (one machine — the "main" PC)     │
        │  ── HRMS Server app                           │
        │       • React UI  +  Express API  +  Database │
        │       • listens on  0.0.0.0 : 8100            │
        │  Users here: Super Admin, Medical Supt.       │
        └───────────────┬──────────────────────────────┘
                        │  Wired LAN — network switch (Ethernet)
        ┌───────────────┼───────────────┬───────────────┐
        ▼               ▼               ▼
  ┌───────────┐   ┌───────────┐   ┌───────────┐
  │ CLIENT PC │   │ CLIENT PC │   │ CLIENT PC │   … (many)
  │ Reception │   │ Reception │   │ Accounts  │
  │  (UI only)│   │  (UI only)│   │  (UI only)│
  └───────────┘   └───────────┘   └───────────┘
   connect to  http://<SERVER-IP>:8100
```

Key facts:

- **Only the Server PC holds the database.** The clients are thin UIs — they store nothing; they read
  and write to the server over the network.
- **The Server app runs the database + API in-process.** Just launching the Server app starts everything
  on **port 8100**. There is no separate server to start.
- **Clients auto-discover the server** on the LAN, or you can type its address manually.
- **Roles:** the **Server** shows all four login roles (Super Admin, Medical Supt., Accountant,
  Receptionist). The **Client** shows only **Accountant** and **Receptionist** (the Super Admin and
  Medical Superintendent are single users who sign in on the Server PC).

> **Recommended network — wired Ethernet + a static server IP.** Connect every PC to a **network
> switch** with Ethernet cables and give the **server a fixed (static) IP**. This is the most reliable,
> **one-time** setup: no Wi-Fi drops, no address changes, no re-configuring. Wi-Fi/hotspot works too but
> is best kept for quick testing (see §6).
>
> **Requirement:** all machines must be on the **same network / subnet** (same switch or router), and the
> Server PC must be **powered on with the Server app running** for any client to work.

---

## 2. Part A — Set up the SERVER PC

### A0. Wire the network (recommended, one-time)
Connect the server PC **and every desk PC** to a **network switch** (or the LAN ports of a router) using
Ethernet cables. No internet is needed — a plain unmanaged switch is enough. Wired = no Wi-Fi dropouts,
which is why this is the problem-free choice for a hospital.

### A1. Install & run the Server app
- **Packaged (recommended for deployment):** run the Server installer and launch
  *Hospital Reception Management System*.
- **From source (development):**
  ```
  cd hospital-reception-management-desktop
  npm install            # root
  cd server && npm install && cd ..
  cd interface && npm install && cd ..
  npm run build-interface
  npm run start
  ```
  Launching the app starts the API + database on port **8100** automatically.

### A2. Give the Server PC a fixed (static) IP  — REQUIRED for a one-time setup
This is the single step that makes the setup permanent. Without it, the server's IP can change (e.g.
after a reboot) and every client breaks. Pin it once:
- **Windows → Settings → Network & Internet → (Ethernet adapter) → IP settings → Edit → Manual**,
  set a static IPv4 (e.g. `192.168.1.10`), subnet mask, and gateway that match your switch/router. **or**
- Reserve the server's IP by MAC address in the router's DHCP settings.

Once set, the client address `http://192.168.1.10:8100` never changes — configure the desks once and
they keep working.

### A3. Find the address clients will use
Two easy ways:
- **In the app:** log in as **Super Admin → System Configuration → Devices & Access**. The top box
  shows: *"Reception desks connect to: `http://<ip>:8100`"*.
- **Command line:** open PowerShell/CMD and run `ipconfig` — use the **IPv4 Address** of the active
  adapter. The client address is `http://<that-ip>:8100`.

### A4. Open the Windows Firewall for port 8100 (inbound)
Windows blocks incoming connections by default. On the **Server PC**, run PowerShell **as
Administrator**:
```powershell
netsh advfirewall firewall add rule name="HRMS Server 8100" dir=in action=allow protocol=TCP localport=8100
netsh advfirewall firewall add rule name="HRMS Discovery 8100" dir=in action=allow protocol=UDP localport=8100
```
The **TCP** rule is required (that is the API). The **UDP** rule enables **auto-discovery** — with it, a
client finds the server instantly on launch with no address to type (see B2). Without the UDP rule the
app still works; clients just fall back to a slower network scan or a manually entered address.
(To remove later: `netsh advfirewall firewall delete rule name="HRMS Server 8100"` /
`... name="HRMS Discovery 8100"`.)

> If clients still can't connect, temporarily test with the firewall off to confirm the firewall is the
> cause — then re-enable it and keep the rule above.

### A5. Create the accounts staff will use
1. Log in as **Super Admin** (email + password).
2. **User Management → New User** — create the **Medical Superintendent**, **Accountant(s)**, and one
   **Receptionist per desk**. Give each a username + password.
3. Reception desks log in from their client PCs with those **usernames**.

---

## 3. Part B — Set up each CLIENT PC

### B1. Install & launch the Client app
- **Packaged:** run the Client installer
  (`Hospital Reception Management System Client Setup <version>.exe`) and launch it.
- **From source:**
  ```
  cd hospital-reception-management-desktop-client
  npm install
  cd interface && npm install && cd ..
  npm run build-interface
  npm run start
  ```

### B2. Point the client at the server
On the client login screen:
- **Automatic (default):** the moment the client opens on the LAN it **broadcasts for the server and
  auto-connects** to the address the server advertises — nothing to type. It then **remembers** that
  address, so every later launch connects instantly. (Needs the server's UDP rule from A4; otherwise it
  falls back to a subnet scan.)
- **Manual / choosing:** tap **Change** to open the **server dropdown** — it lists every server found on
  the network, the current one, recent ones, and `localhost`. Pick one, or type `http://<SERVER-IP>:8100`
  (the address from **A3**). Use the **Wi-Fi** button to re-scan. The choice is saved for next time.

### B3. Log in
- Choose **Accountant** or **Receptionist**, enter the **username + password** created in step **A5**,
  and sign in. That's it — the desk is live.

---

## 4. Part C — Verify the connection

On the **Server PC**, log in as **Super Admin → System Configuration → Devices & Access**:
- Each connected machine appears under **Connected Devices** with its **IP**, the **users** logged in on
  it (with role, connection time, last activity, request count), **Online / Logged-in** status, and when
  it first **Connected**.
- The counters at the top show **Devices seen / Online now / Logged in / Restricted**.
- To cut a machine off, use **Restrict** on its row (blocks that IP until you **Allow** it again). The
  Server PC itself can never be restricted.

---

## 5. Troubleshooting

| Symptom | Likely cause & fix |
|--------|--------------------|
| Client: **"Could not reach the server"** | Server app not running, wrong IP, or firewall. Confirm the Server app is open, re-check the IP (A3), and add the firewall rule (A4). |
| **Auto-detect finds nothing** | Client is on a different subnet/Wi-Fi, or the firewall blocks it. Put both on the same network; enter the address manually (B2). |
| Worked yesterday, **not today** | The server's IP changed (DHCP). Give it a **static IP** (A2), or re-enter the new address on each client. |
| Every screen shows **"Internal Server Error" / session errors** | Stale login token. **Log out and log in again** on that machine. |
| Client shows **pharmacy/old screens** | The client build is out of date. On the client run `npm run sync-interface` then `npm run build-interface`. |
| Can reach server but **login fails** | Wrong username/password, or the account wasn't created yet (A5). Super Admin can reset it in **User Management**. |

**Quick reachability test** from a client PC (PowerShell):
```powershell
curl.exe -s -o NUL -w "%{http_code}`n" http://<SERVER-IP>:8100/
```
`401` means the server is reachable (that's the expected "no token" response). A timeout/`000` means it
is **not** reachable — go back to A4 (firewall) / A3 (IP) / same-network check.

---

## 6. Notes & options

- **Wired vs Wi-Fi:** wired Ethernet + a static server IP (§A0/A2) is the recommended, one-time
  production setup. **Wi-Fi / a phone or Windows Mobile Hotspot works only for quick testing** — beware
  hotspot "client isolation" (blocks device-to-device) and DHCP address churn; don't rely on it for a
  live deployment.
- **Port:** the server uses **8100** (set by `PORT` in `server/.env`). If you change it, update the
  firewall rule and the manual client address to match. Auto-discovery is fixed to 8100.
- **Standalone vs cloud sync:** by default the system runs fully **offline on the LAN** — no CouchDB or
  internet needed (`COUCH_DB_URI` is left unset). Optional cloud/VPS backup sync can be configured later
  under **System Configuration**; it is **not** required for server↔client operation.
- **Keeping the client UI current:** the client shares the server app's interface. After any UI change on
  the server, run `npm run sync-interface` + `npm run build-interface` in the client (see
  `hospital-reception-management-desktop-client/scripts/sync-interface.js`).
- **Signed installer:** to remove the Windows "unknown publisher" prompt, sign the client installer — see
  `hospital-reception-management-desktop-client/SIGNING.md`.

---

## 7. One-page checklist

**Network (one-time)**
- [ ] All PCs wired to a network switch via Ethernet (A0)

**Server PC**
- [ ] Server app installed and running (port 8100 up)
- [ ] **Static IP set** (A2) — the step that makes it permanent
- [ ] Firewall rule for TCP 8100 added (A4)
- [ ] Super Admin logged in; MS / Accountant / Receptionist accounts created (A5)
- [ ] Noted the connect address `http://<server-ip>:8100` (A3)

**Each Client PC**
- [ ] Client app installed
- [ ] Wired to the same switch as the server
- [ ] Server auto-detected (or address entered manually)
- [ ] Logged in as Accountant / Receptionist
- [ ] Appears in Super Admin → Devices → Access
