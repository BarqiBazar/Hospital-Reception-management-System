# Hospital Reception Management System (HRMS)

A desktop Hospital Reception Management System for private hospitals, forked from the
Logicexer Clinic Management System. It focuses on reception-desk operations:

- Patient Registration
- Appointment Management (with doctor referral)
- Fee Collection (record-only: cash / bank transfer / digital wallet — no in-app payment processing)
- Receipt Printing
- Doctor Scheduling & Fees (managed by admin)
- Financial / Expense Tracking
- Multi-Reception Management (one admin/server, multiple receptionist desks)
- Role-Based Permissions (two roles: Admin + Receptionist)
- Centralized Reporting

> The pharmacy / inventory / POS subsystem from the clinic app has been removed in this variant.

## Roles
- **Admin (single, server machine):** doctor scheduling & fees, hospital fees, expenses,
  receptionist accounts & permissions, receptionist activity tracking, reporting.
- **Receptionist (multiple desks):** patient registration, appointments, fee collection, receipts.

## Project Setup
- Run `npm install` in the root directory.
- In the **interface** folder run `npm install`.
- In the **server** folder run `npm install`.
- Create a **.env** file in `server/` and assign values.
  - IMPORTANT: use a **different PORT and a different CouchDB URI / database set** than the
    Clinic app, otherwise the two apps will collide and share data.
- Start the server, then in the repo root run `npm run build-interface` and `npm run start`.

## Origin
Forked from Clinic Management System v2.4.2. See `DEVELOPER_GUIDE.md` for the shared
architecture (Electron + React + Express + PouchDB/CouchDB).
