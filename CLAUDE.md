# bs-sql

Minimal SSMS-flavored SQL Server client: Electron + React + TypeScript + Monaco, `mssql` driver.

## Spec-driven development (Spec Kit)

This project is driven by [Spec Kit](https://github.com/github/spec-kit). Read these first:

- `.specify/memory/constitution.md`: non-negotiable project principles (review-before-write,
  secure by default, typed IPC boundary, minimal/SSMS-familiar, honest limits, tested behavior). Plans must pass its
  Constitution Check.
- `specs/001-baseline/spec.md`: what the app does today (requirement IDs FR-xxx to reference).
- `.specify/templates/overrides/`: project overrides that make tests required in every spec and tasks.md.
- `specs/001-baseline/plan.md`: how it is built (architecture, key design decisions, IPC checklist).

Workflow for new features or behavior changes:
`/speckit-specify` → (`/speckit-clarify`) → `/speckit-plan` → `/speckit-tasks` → (`/speckit-analyze`)
→ `/speckit-implement`. Specs go in `specs/NNN-short-name/` (sequential numbering). Small bug fixes
and pure refactors may skip the workflow (but not the tests). When a feature is finished, set its spec's
**Status** to `Implemented`; from then on `npm run check:specs` enforces its requirement tags.

## Commands

```bash
npm run dev            # dev mode with hot reload
npm test               # run all tests once (npm run test:watch while developing)
npm run test:coverage  # tests + 100% per-file coverage gate (HTML report in coverage/)
npm run check:specs    # every spec requirement FR-xxx has a test tagged [NNN/FR-xxx]
npm run check          # typecheck + coverage + spec check + build: the gate CI and the pre-push hook run
npm run dist           # npm run check, then package installers into dist/
```

## Testing (Constitution Principle VI: non-negotiable)

- 100% statement/branch/function/line coverage **per file** for `src/**` and `scripts/*.mjs`. Never lower the
  thresholds in `vitest.config.mts`. Prefer deleting unreachable defensive code over `/* v8 ignore */`; any
  ignore needs an inline `-- reason`.
- Tag tests with the requirements they verify: `it('splits on GO [001/FR-012]', ...)`. Unknown tags fail the check.
- Write tests first for new behavior; every bug fix gets a regression test.
- Layout: `tests/main/*.test.ts` (node; fake `mssql`, `electron`, `child_process`, `@azure/identity` via `vi.mock`),
  `tests/preload/`, `tests/renderer/**/*.test.tsx` (jsdom; `window.bsSql` mocked in `tests/renderer/setup.ts`,
  Monaco replaced by `tests/renderer/fakes/`), `scripts/__tests__/`.
- Module state in main-process code: load it fresh per test with `vi.resetModules()` + dynamic `import()`.
- Still verify against a real SQL Server / Azure SQL instance before calling a feature done.

## Rules of thumb

- All DB / fs / child-process work lives in `src/main/`. The renderer talks only via `window.bsSql`;
  new capabilities touch `src/shared/types.ts`, `src/preload/index.ts` and `registerIpc()` together.
- Generated DDL/DML is shown for review, runs in one `XACT_ABORT` transaction, and quotes identifiers
  and literals via the existing `q()` / `lit()` / `literal()` helpers.
- Update `README.md` (Features / Notes and limitations) with every user-visible change.

## Cross-platform (macOS, Windows, Linux)

CI runs `npm run check` on all three OSes; keep it green everywhere.

- Paths: build them with `path.join` / `app.getPath(...)`; never hardcode `/`, `~` or `/tmp`. In tests use
  `os.tmpdir()` and compare paths via `path.join(...)`, not slash-separated string literals.
- Platform branches: every `process.platform` check is tested with each relevant value faked
  (see `tests/main/azure.test.ts`). Don't add platform branches without those tests.
- Child processes: `execFile`/`spawn` with an argument array; Windows CLIs installed as `.cmd` shims
  (e.g. `az.cmd`) need the `.cmd` name and `shell: true` on Windows only.
- Keyboard: `e.metaKey || e.ctrlKey` / `monaco.KeyMod.CtrlCmd`; label shortcuts `Ctrl/Cmd+…`.
- Text: accept `\r\n` wherever text is parsed (SQL scripts, files); the repo itself is LF (`.gitattributes`).
- npm scripts and git hooks: Node scripts or POSIX `sh` only; no `rm -rf`, `cp`, `VAR=x cmd` or bash-isms.
- Manual verification (gate 5) states which OS it was done on; changes to platform-specific code are checked
  on the affected platform.
