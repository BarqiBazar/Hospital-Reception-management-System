# Development Utils

Project documentation and development reference for the **Hospital Reception Management System (HRMS)** —
a **government district-hospital OPD & revenue system** (reference: DHQ Hospital, Bagh AJK) with four
roles (Super Admin, Admin/MS, Accountant, Receptionist) and categorized billing (General / Emergency /
Laboratory / Health Card). Read these before/while building. Keep them updated as the project evolves.

## Index

| Doc | Purpose |
|-----|---------|
| [Simplification-Roadmap.md](Simplification-Roadmap.md) | **★ Active plan (2026-07-21)** — the paper-slip simplification: confirmed decisions, patient flow, and Phases 1–6. Supersedes the relevant parts of `Phases.md`. |
| [Getting-Started.md](Getting-Started.md) | **Start here** — setup, how to run, default login credentials, key ports/paths |
| [PRD.md](PRD.md) | Project Requirements — what we build, for whom, the feature set, scope in/out |
| [Architecture.md](Architecture.md) | Technical stack, app flow, folder structure, databases, auth & permissions |
| [Rules.md](Rules.md) | Boundaries — libraries to use/avoid, do/don't, error handling, data conventions |
| [Phases.md](Phases.md) | The build plan broken into verifiable phases with acceptance criteria |
| [Design.md](Design.md) | Visual system — theme, typography, color/status tokens, receipt layout |
| [Architecture-Review.md](Architecture-Review.md) | Honest assessment of the architecture: strengths, risks, recommendations |
| [Enhancements.md](Enhancements.md) | Gaps to fix + productivity/efficiency wins to make HRMS better than the base system |
| [Project-Status.md](Project-Status.md) | Folder layout, setup steps, environment isolation, current status |
| [LAN-Server-Client-Setup.md](LAN-Server-Client-Setup.md) | Deploy guide — connect the server & reception-desk clients over the LAN (firewall, IP, discovery, troubleshooting) |
| [Auto-Update.md](Auto-Update.md) | Releases, signing keys, updating a hospital, going back, where settings live |
| [UX-Flow.md](UX-Flow.md) | Role workspaces, navigation, and the automation/flow pattern |
| [Memory.md](Memory.md) | Running progress log so context survives across sessions |

## How to use these
- **PRD / Architecture / Design** = the "what" and "how" — the stable reference.
- **Rules** = guardrails the code must respect.
- **Phases** = the ordered plan; check off phases as they complete.
- **Architecture-Review / Project-Status** = the "state of things" — update as decisions land.
- **Memory.md** = added at first coding phase; the day-to-day progress record.
