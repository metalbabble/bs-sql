# bs-sql

A minimal, SSMS-flavored SQL Server client built with Electron, React, TypeScript and Monaco.

Targets macOS, Linux, as well as Windows (untested).

Intended for experimental / personal / non-production use. Not affiliated with or endorsed by Microsoft. SQL Server and SSMS are trademarks of Microsoft Corporation. Use at your own risk.

![screenshot.png](screenshot.png)

## Features

- **Connections**: SQL login, Entra ID via the Azure CLI (`az login`), or Entra ID interactive browser sign-in.
  Add one with a form, by pasting an ADO.NET connection string, or by browsing Azure subscriptions, SQL servers and databases through `az`.
  Saved in the app's userData folder. SQL passwords are encrypted with the OS keychain (Electron `safeStorage`).
- **Object Explorer**: databases, tables, views, stored procedures and functions, with columns, key and identity markers, expand/collapse chevrons, and a filter box.
- **Query tabs**: Monaco T-SQL editor with schema-aware autocomplete (`alias.` gives columns). `GO` / `GO n` batch splitting.
  Multiple result sets, messages (PRINT, row counts, errors), cancel, and clickable error lines.
  Each tab has its own session, so `#temp` tables, `SET` options and open transactions persist between runs.
- **Results**: virtualized grid with range selection, Ctrl/Cmd+C to copy (TSV; Shift includes headers), "Copy all" and **Export CSV**.
  Fetching stops at 100k rows per result set.
- **Scripting**: right-click an object to Script as CREATE / ALTER (Modify) / DROP / SELECT / EXECUTE.
- **Edit Top N Rows** (tables with a primary key): inline edits, add rows, delete rows. The generated script is shown for review,
  then applied in one transaction. Each UPDATE or DELETE must affect exactly one row, otherwise everything rolls back.
- **Table designer**: create tables, or alter existing ones: add, drop or rename columns, change type, nullability or default, change the primary key, rename the table.
  It generates an ALTER script in a transaction for you to review.

## Run

```bash
npm install
node node_modules/electron/install.js   # only if npm blocked Electron's postinstall (no node_modules/electron/dist)
npm run dev        # dev mode with hot reload
npm run build && npm start   # run the production build
npm run dist       # package an installer (dmg / nsis / AppImage) into dist/
npm run typecheck
npm test           # unit + component tests (Vitest)
npm run check      # everything CI checks: typecheck, 100% coverage, spec traceability, build
```

In VS Code, **F5** runs **Run bs-sql (dev)** from `.vscode/launch.json`: the same `electron-vite dev`, with breakpoints in the main process. To debug the renderer as well, pick **Run bs-sql (dev) + debug renderer** in Run and Debug.

App shortcuts: **F5**, **Ctrl/Cmd+Enter** or **Ctrl/Cmd+E** executes (the selection only, if there is one). **Ctrl/Cmd+N** opens a new query. **Ctrl/Cmd+W** closes the tab.

## Notes and limitations

- Entra auth gets a token for `https://database.windows.net/.default` and refreshes it automatically before it expires.
  If a query tab's token is refreshed, that tab reconnects, which resets its session state.
- Azure SQL doesn't support `USE` across databases. Switch databases with the tab's Database dropdown instead; that opens a new session.
- The driver returns `decimal`/`numeric` values as JS numbers, so very large or high-precision values can lose precision in the grid and CSV.
  `datetimeoffset` is shown in UTC, and `datetime2`/`time` are shown to millisecond precision.
- The table designer can't reorder existing columns or change IDENTITY; SQL Server needs a table rebuild for those.
  Indexes, foreign keys and check constraints aren't editable in the designer; use a query for those.
- Windows integrated auth isn't supported.

## Layout

```
src/main/      Electron main process: IPC, mssql pools/sessions (db.ts), metadata and scripting,
               Entra auth + connection string parsing (auth.ts), az CLI discovery, profile storage
src/preload/   contextBridge API (window.bsSql)
src/shared/    types shared across processes
src/renderer/  React UI: explorer, query tab, grid, edit data, designer, connection dialog; sqlgen.ts builds DML/DDL
```

## Development workflow

Features are developed spec-first with [Spec Kit](https://github.com/github/spec-kit):

```
.specify/memory/constitution.md   project principles every plan is checked against
specs/001-baseline/               spec + plan describing the app as it stands
specs/NNN-feature/                one folder per new feature (spec, plan, tasks)
```

With Claude Code: `/speckit-specify <feature description>`, then `/speckit-plan`, `/speckit-tasks`, `/speckit-implement`.

Tests are part of every feature: each source file must stay at 100% coverage, and every requirement in a spec
(`FR-xxx`) needs a test whose title carries its tag, e.g. `[001/FR-012]`. `npm install` enables a pre-push hook
that runs `npm run check`; GitHub Actions runs the same gate on every push and pull request.

## License

[MIT](LICENSE). Provided "as is", without warranty of any kind. Not intended for production use.
