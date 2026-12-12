# bs-sql

Minimal SSMS-flavored SQL Server client: Electron + React + TypeScript + Monaco, `mssql` driver.

## Spec-driven development (Spec Kit)

This project is driven by [Spec Kit](https://github.com/github/spec-kit). Read these first:

- `.specify/memory/constitution.md`: non-negotiable project principles (review-before-write,
  secure by default, typed IPC boundary, minimal/SSMS-familiar, honest limits). Plans must pass its
  Constitution Check.
- `specs/001-baseline/spec.md`: what the app does today (requirement IDs FR-xxx to reference).
- `specs/001-baseline/plan.md`: how it is built (architecture, key design decisions, IPC checklist).

Workflow for new features or behavior changes:
`/speckit-specify` → (`/speckit-clarify`) → `/speckit-plan` → `/speckit-tasks` → (`/speckit-analyze`)
→ `/speckit-implement`. Specs go in `specs/NNN-short-name/` (sequential numbering). Small bug fixes
and pure refactors may skip the workflow.

## Commands

```bash
npm run dev         # dev mode with hot reload
npm run typecheck   # must pass for every change
npm run build       # must succeed for every change
npm run dist        # package installers into dist/
```

There is no automated test suite; verify against a real SQL Server / Azure SQL instance.

## Rules of thumb

- All DB / fs / child-process work lives in `src/main/`. The renderer talks only via `window.bsSql`;
  new capabilities touch `src/shared/types.ts`, `src/preload/index.ts` and `registerIpc()` together.
- Generated DDL/DML is shown for review, runs in one `XACT_ABORT` transaction, and quotes identifiers
  and literals via the existing `q()` / `lit()` / `literal()` helpers.
- Update `README.md` (Features / Notes and limitations) with every user-visible change.
