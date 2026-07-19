
# Clinic Management System – Developer Guide

## Overview

This document explains the structure, technology, and working of the **Clinic Management Desktop App**.

The software includes the following modules:

- Appointments Management  
- Patients Management  
- Inventory Management (Categories, Products, Distributors, Stock)  
- Point of Sale  
- Staff Management

## User Story / Use Case

There are **three systems** involved:

1. **Doctor's System (Admin & Server)**  
2. **Reception Desk System**  
3. **Medical Store System (POS)**

### Workflow:

- On **Reception**, the receptionist books an appointment for a patient.
- The **Doctor's system** sees the appointment, selects the treatment, medicines, procedures, etc., and **completes the appointment**.
- After completion, all selected stock and procedures are added to a **pending transaction**.
- This **pending transaction** becomes available on the **POS system**, where the staff adds it to the **cart** and processes the transaction.

### System Communication

- Only **one system (Doctor's)** is the **server**.
- The **server must have a static IP** to ensure reliable communication.
- The other two systems are **clients** that connect to the server using this static IP.
- All systems should be connected over a **LAN network**.
- On the login screen of the client systems, there's a field to input the **server address** — this should match the **static IP** of the server.

## Technologies Used

- **Electron.js** – For building desktop app with web tech.
- **React.js** – Frontend library.
- **PrimeReact** – UI components.
- **TailwindCSS** – For styling.
- **Node.js + Express.js** – Backend server, using microservices.
- **PouchDB** – NoSQL database (local-first, syncs with CouchDB).

## Folder Structure

### Root Folder: `clinic-management-desktop`

```
clinic-management-desktop
│
├── assets         # App icons
├── installers     # Windows installer (Squirrel events)
├── interface      # Frontend (React)
├── server         # Backend (Express)
├── main.js        # Electron setup file
├── preload.js     # Preload script for Electron
└── logger.js      # Logs helpful information
```

## Frontend – `interface/`

The **interface** is built using **React.js** and uses **PrimeReact** and **TailwindCSS**.

### Folder Breakdown:

| Folder           | Purpose |
|------------------|---------|
| `assets/css`     | Custom CSS files |
| `components`     | Shared UI components (Navbar, AuthLayout) |
| `conf`           | Auth server config, helpful to get backend URL |
| `context`        | Context API definitions |
| `features`       | Features like category management, product management, etc. |
| `font`           | Fonts used in the app |
| `hooks`          | Custom hooks |
| `pages`          | Pages used in the app |
| `providers`      | Context providers |
| `utils`          | Utility functions |

### Important Files:

- `App.jsx` – Main app component.
- `Layout.jsx` – General layout wrapper for pages.
- `main.jsx` – React entry point that defines routes.

## Features

Inside the `/features/` folder, you’ll find individual folders for every feature such as `categories`, `products`, etc.

Each feature follows the same structure:

```
/features/categories
│
├── api          # API service to communicate with backend via apiClient
├── components   # UI components (Form, Table, Edit/Delete Dialogs)
└── hooks        # React hooks to interact with API service
```

### Example: `categories` feature

- **`/api`** – Contains functions that connect to the backend using `@/utils/api/apiClient`.
- **`/components`** – Contains:
  - Form (used for both create/edit)
  - Datatable for displaying data
  - Edit Dialog (opens a popup form)
  - Delete Dialog (confirmation popup)
- **`/hooks`** – Contains hooks to call API service functions.

**All features follow the same structure.**  
Simple CRUD operations, nothing complex.


## Backend – `server/`

This folder contains the **Node.js/Express** backend, using microservices and PouchDB.

### Folder Breakdown:

| Folder           | Purpose |
|------------------|---------|
| `controllers`    | Logic for each route (create, update, delete, etc.) |
| `db`             | Database configuration and sync with CouchDB |
| `designDocs`     | Design documents used for querying PouchDB |
| `middleware`     | Authentication middleware |
| `routes`         | API route definitions |
| `utils`          | Helper functions and design doc setup |

### Important Files:

- **`couch.js`** – Contains names of databases to create in CouchDB.
- **`index.js`** – Entry point of the backend server.

## Database Configuration

- The app uses **PouchDB** as its local NoSQL database.
- It also **syncs with CouchDB** for backup and syncing.
- Design documents in `designDocs/` are created for each entity (like category, products, etc.).
  - These documents are very helpful for **querying** data in PouchDB.

### Database Path (Windows):

```
C:\Users\username\AppData\Roaming\clinic-management-system\server\databases
```

The config file inside `/db` manages database setup and sync.

## Authentication Middleware

- The app includes middleware for **auth**, applied across all backend routes to ensure security.
- It's located in the `/middleware` folder.

## Final Notes

- Every feature follows the **same pattern**.
- The structure is **simple** and easy to follow.

This guide is designed to make it **easy for any developer** to start working on the Clinic Management System without confusion.