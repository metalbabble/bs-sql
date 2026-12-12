# Implementation Plan: bs-sql Baseline (as built)

**Branch**: `main` | **Date**: 2026-12-12 | **Spec**: [spec.md](spec.md)

**Input**: Retroactive record of the existing implementation (commit `951433a`). It is not a plan for
new work; it is the technical baseline that future `/speckit-plan` runs build on.

## Summary

An Electron desktop app. The main process owns every connection to SQL Server (via `mssql`/tedious),
profile storage, Entra ID token acquisition and Azure CLI discovery. A sandboxed React renderer
provides the SSMS-style UI and reaches the main process only through a typed `window.bsSql` IPC API.

## Technical Context

**Language/Version**: TypeScript ~5.9 (strict), ES2022 target

**Primary Dependencies**: Electron 45, electron-vite 6, React 19, Monaco editor (`@monaco-editor/react`),
`@tanstack/react-virtual`, `mssql` 12 (tedious), `@azure/identity` 4

**Storage**: `connections.json` in Electron `userData`; SQL passwords encrypted with `safeStorage`

**Testing**: Vitest + v8 coverage (100% per file), Testing Library/jsdom for the renderer; requirement tags `[001/FR-xxx]` in test titles; plus manual verification against a real server

**Target Platform**: macOS (dmg), Windows (nsis), Linux (AppImage) via electron-builder

**Project Type**: desktop app (Electron: main / preload / renderer)

**Performance Goals**: smooth scrolling of 100k-row result sets (virtualized grid)

**Constraints**: 100,000-row cap per result set; binary values truncated after 8 KB for display;
no request timeout (cancel instead); 30 s connect timeout

**Scale/Scope**: single user, ~6.3k lines of TypeScript

## Constitution Check

The baseline is the reference the constitution was derived from.

| Principle | Status | Evidence |
|-----------|--------|----------|
| I. Review Before Write | ✅ | `ScriptPreview`; `sqlgen.ts` wraps changes in `XACT_ABORT` transactions with `@@ROWCOUNT <> 1` guards |
| II. Secure by Default | ✅ | `index.ts` webPreferences; `store.ts` safeStorage, passwords stripped from `listProfiles` |
| III. Typed IPC Contract | ✅ | `BsSqlApi` in `shared/types.ts` ↔ `preload/index.ts` ↔ `registerIpc()` |
| IV. Minimal and Familiar | ✅ | 2 runtime deps; SSMS menu names and shortcuts |
| V. Honest Limits | ✅ | truncation banner; README "Notes and limitations" |
| VI. Tested Behavior | ✅ | `tests/` covers every file at 100%; all 29 baseline FRs tagged (`npm run check:specs`) |

## Key Design Decisions

- **Sessions vs pools** (`src/main/db.ts`): each query tab gets a dedicated pool with `max: 1`, keyed by
  tab id, so `#temp` tables, `SET` options and transactions persist. Metadata, scripting and generated
  scripts use shared pools (`max: 4`) keyed by `profileId|database`.
- **Raw batches**: execution uses `request.batch()` rather than `query()`, because `sp_executesql` would
  scope `#temp` tables to a single call.
- **GO splitting**: done client-side in `splitBatches()`, tracking string and comment state; `GO n` repeats.
- **Streaming rows**: `stream` + `arrayRowMode`; values are serialized in the main process into `CellValue`
  (string | number | null), with dates formatted in UTC by declared type.
- **Token refresh**: Entra tokens are treated as stale 5 minutes before expiry; stale pools are
  reopened, and a session reopened this way reports that its state was reset.
- **Connection errors**: `connectPool()` unwraps tedious's AggregateError to show socket codes, and
  adds a macOS Local Network hint on `EHOSTUNREACH`.
- **multiSubnetFailover**: on, so all resolved addresses are tried in parallel (avoids IPv6
  link-local hangs with mDNS names).
- **SQL generation**: renderer-side `sqlgen.ts` (DML for Edit Data, DDL for Designer); main-side
  `metadata.ts` (object scripting). Both quote identifiers with `[...]` and literals with `N'...'`.
- **Metadata cache**: renderer `metaStore.ts` caches per profile/database for the explorer and
  autocomplete; it refreshes after DDL is detected in a query.

## Project Structure

### Documentation

```text
specs/001-baseline/
├── spec.md                  # What the product does today
├── plan.md                  # This file: how it is built
└── checklists/requirements.md
```

### Tests

```text
tests/
├── main/                    # node: db, metadata, auth, azure, store, index (mssql/electron/az faked)
├── preload/                 # contextBridge channel mapping
└── renderer/                # jsdom + Testing Library
    ├── setup.ts             # window.bsSql mock, clipboard stub, jest-dom
    ├── fakes/               # monaco-editor, @monaco-editor/react, worker stand-ins
    ├── components/          # one file per component
    └── *.test.ts(x)         # sqlgen, monaco completion, metaStore/api, entry
scripts/__tests__/           # spec traceability checker, git hook installer
```

### Source Code (repository root)

```text
src/
├── main/                    # Electron main process
│   ├── index.ts             # window creation, IPC registration, CSV export, shutdown
│   ├── db.ts                # pools, sessions, batch splitting, execution, value serialization
│   ├── metadata.ts          # explorer metadata, object scripting, table design / edit loading
│   ├── auth.ts              # Entra ID credentials, connection string parsing
│   ├── azure.ts             # az CLI discovery and login
│   └── store.ts             # profile persistence + safeStorage encryption
├── preload/index.ts         # contextBridge: window.bsSql → ipcRenderer.invoke channels
├── shared/types.ts          # all cross-process types, BsSqlApi contract
└── renderer/
    ├── index.html
    └── src/
        ├── App.tsx          # layout, tabs, global shortcuts
        ├── api.ts           # window.bsSql accessor
        ├── metaStore.ts     # metadata cache
        ├── monaco.ts        # T-SQL completion provider
        ├── sqlgen.ts        # DML / DDL generation
        └── components/      # ObjectExplorer, QueryTab, DataGrid, EditDataTab, TableDesigner,
                             # ConnectionDialog, NewDatabaseDialog, ScriptPreview, Modal, ContextMenu
build/                       # app icons, electron-builder afterPack hook
```

**Structure Decision**: a single Electron project split by process. New features add the main-process
logic under `src/main/`, contract types in `src/shared/types.ts`, a channel in `src/preload/index.ts`,
and UI under `src/renderer/src/`.

### Adding an IPC capability (checklist for future plans)

1. Add the method signature to `BsSqlApi` (and any new types) in `src/shared/types.ts`.
2. Map it to a channel name in `src/preload/index.ts` (`noun:verb`, e.g. `db:script`).
3. Register the handler in `registerIpc()` in `src/main/index.ts`.
4. Call it via `api` from the renderer.

## Complexity Tracking

No violations.
