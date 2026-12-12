# bs-sql Constitution

## Core Principles

### I. Review Before Write

Any change bs-sql generates against a user's database (data edits, table design, object creation)
MUST be shown to the user as a T-SQL script before it runs, and MUST give the user a way to open that
script in a query editor instead of applying it.

- Generated multi-statement changes MUST run inside a single transaction with `SET XACT_ABORT ON`,
  so any failure rolls back everything.
- Row-targeted UPDATE/DELETE MUST identify rows by primary key and MUST verify that exactly one
  row was affected, rolling back otherwise. Tables without a primary key MUST NOT be editable.
- Identifiers MUST be bracket-quoted and string literals MUST be escaped (`N'...'` with doubled
  quotes) by shared helpers; generated SQL MUST NOT concatenate unescaped user input.
- Features that cannot be expressed safely (e.g. changing IDENTITY, reordering columns) MUST be
  refused or emitted as an explanatory comment, never approximated silently.

**Rationale**: bs-sql points at real databases. The user, not the tool, decides what is written.

### II. Secure by Default

- The renderer MUST run with `contextIsolation: true`, `nodeIntegration: false` and `sandbox: true`.
  These settings MUST NOT be relaxed.
- Passwords MUST be persisted only in encrypted form via the OS keychain (Electron `safeStorage`),
  only when the user opts in, and MUST never be returned to the renderer process.
- Entra ID tokens MUST stay in the main process and be refreshed before expiry.
- Connections MUST default to `Encrypt=true` and `TrustServerCertificate=false`.
- External links MUST open in the system browser; the app MUST NOT open new in-app windows for
  arbitrary URLs.
- Credentials, tokens and connection strings MUST NOT be logged.

**Rationale**: a database client holds keys to production-adjacent data even when it is "only" a
personal tool.

### III. Process Boundary & Typed IPC Contract

- All database, file system, network and child-process access (`mssql`, `az`, dialogs, profile
  storage) MUST live in the Electron main process (`src/main/`).
- The renderer MUST reach that functionality only through the `window.bsSql` API defined by
  `BsSqlApi` in `src/shared/types.ts` and exposed by `src/preload/index.ts`.
- Any new capability MUST be added to all three places (shared type, preload channel, main handler)
  in the same change. Types crossing the boundary MUST be defined in `src/shared/types.ts`.
- Values sent to the renderer MUST be serializable plain data (`CellValue` = string | number | null),
  with lossy conversions documented (see Principle V).

**Rationale**: one narrow, typed seam keeps the security model enforceable and the code navigable.

### IV. Minimal and Familiar

- bs-sql is a minimal, SSMS-flavored client. New features SHOULD follow SSMS conventions for naming,
  menu placement and shortcuts (F5, Ctrl/Cmd+E, Ctrl/Cmd+N, Ctrl/Cmd+W) unless there is a stated reason
  not to.
- Prefer the smallest change that delivers the user story. New runtime dependencies MUST be justified
  in the feature's plan (Complexity Tracking) against implementing the behavior directly.
- Do not add abstractions, settings or extension points for hypothetical future needs (YAGNI).
- Behavior MUST work against both on-premises SQL Server and Azure SQL Database, or the plan MUST
  state the limitation explicitly.

**Rationale**: the project's value is being small, fast to understand, and unsurprising to SSMS users.

### V. Honest Limits and Clear Errors

- When the app truncates, rounds, or otherwise alters what the server returned (row caps,
  decimal precision, UTC display, binary truncation), the UI or README MUST say so.
- Server errors MUST be surfaced with SQL Server's number, level, state and line, mapped to the
  editor line when possible. Connection failures MUST include the underlying cause and an actionable
  hint where one is known (e.g. macOS Local Network permission, `az login`).
- User-visible features and known limitations MUST be reflected in `README.md` in the same change
  that introduces them.

**Rationale**: a minimal tool earns trust by being explicit about what it does not do.

## Technical Constraints

- **Stack**: Electron + electron-vite, React 19, TypeScript (strict), Monaco editor, `mssql`
  (tedious) driver, `@azure/identity`. Changing any of these is a MAJOR architectural decision that
  requires a feature spec and plan.
- **Platforms**: macOS (dmg), Windows (nsis) and Linux (AppImage) builds via electron-builder.
  Platform-specific code paths (e.g. `az.cmd` on Windows) MUST be handled explicitly.
- **Authentication**: SQL login, Entra ID via Azure CLI, Entra ID interactive browser. Windows
  integrated auth is out of scope unless a future spec adds it.
- **Sessions**: each query tab owns a dedicated single-connection session so session state persists;
  shared pools serve metadata and generated scripts.
- **Scope**: experimental / personal / non-production use. The app MUST NOT imply affiliation with
  Microsoft.

## Development Workflow & Quality Gates

- **Spec-driven**: new features and behavior changes start with `/speckit-specify` and proceed
  through `/speckit-plan` → `/speckit-tasks` → `/speckit-implement`. Use `/speckit-clarify` when the
  spec has open questions, and `/speckit-analyze` before implementing non-trivial features. Small bug
  fixes and refactors that do not change behavior MAY skip the spec workflow.
- **Baseline**: `specs/001-baseline/` records the product as it existed when Spec Kit was adopted.
  New specs SHOULD reference the baseline requirement IDs (e.g. "extends FR-012") they change.
- **Gates** for every change:
  1. `npm run typecheck` MUST pass.
  2. `npm run build` MUST succeed.
  3. The change MUST be verified manually against a real SQL Server or Azure SQL instance, following
     the feature's `quickstart.md` when one exists.
  4. `README.md` MUST be updated for user-visible behavior (Principle V).
- **Testing**: the project currently has no automated test suite. Pure logic (batch splitting,
  connection string parsing, SQL generation in `sqlgen.ts`) is the first candidate for unit tests;
  a plan that introduces a test runner MUST keep it lightweight and dev-only.

## Governance

- This constitution supersedes other practice documents for this repository. Every `/speckit-plan`
  MUST include a Constitution Check against these principles; violations MUST be justified in
  Complexity Tracking or the design changed.
- Amendments are made with `/speckit-constitution`, recorded in a Sync Impact Report, and versioned:
  MAJOR for removing or redefining a principle, MINOR for adding a principle or materially expanding
  guidance, PATCH for clarifications.
- `CLAUDE.md` provides runtime guidance for coding agents and MUST stay consistent with this file.

**Version**: 1.0.0 | **Ratified**: 2026-12-12 | **Last Amended**: 2026-12-12
