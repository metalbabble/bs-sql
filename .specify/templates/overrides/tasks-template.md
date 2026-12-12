---

description: "Task list template for feature implementation (bs-sql: tests required)"
---

# Tasks: [FEATURE NAME]

**Input**: Design documents from `/specs/[###-feature-name]/`

**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md, data-model.md, contracts/

**Tests**: REQUIRED (Constitution Principle VI). Every user story phase starts with test tasks that are written
first and fail before implementation. Every functional requirement (FR-xxx) in spec.md gets at least one test whose
title carries the tag `[###/FR-xxx]`. `npm run check` (typecheck, 100% coverage per file, spec traceability, build)
must pass before the feature is done.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions
- Test tasks name the requirement tags they cover, e.g. `(covers [###/FR-003], [###/FR-004])`

## Path Conventions (bs-sql)

- Main process: `src/main/<module>.ts` → tests in `tests/main/<module>.test.ts` (node environment; mock `electron`,
  `mssql`, `child_process`, `@azure/identity` with `vi.mock`)
- Preload bridge: `src/preload/index.ts` → `tests/preload/index.test.ts`
- Shared types / IPC contract: `src/shared/types.ts` (types only; covered through main, preload and renderer tests)
- Renderer logic: `src/renderer/src/<module>.ts` → `tests/renderer/<module>.test.ts`
- Renderer components: `src/renderer/src/components/<Name>.tsx` → `tests/renderer/components/<Name>.test.tsx`
  (jsdom + Testing Library; `window.bsSql` is mocked in `tests/renderer/setup.ts`; Monaco is replaced by
  `tests/renderer/fakes/`)
- Repo scripts: `scripts/<name>.mjs` → `scripts/__tests__/<name>.test.ts`

<!--
  ============================================================================
  IMPORTANT: The tasks below are SAMPLE TASKS for illustration purposes only.

  The /speckit-tasks command MUST replace these with actual tasks based on:
  - User stories from spec.md (with their priorities P1, P2, P3...)
  - Functional requirements (FR-xxx) from spec.md: each one is covered by a test task
  - Feature requirements from plan.md
  - Entities from data-model.md
  - IPC channels / contracts from contracts/

  Tasks MUST be organized by user story so each story can be:
  - Implemented independently
  - Tested independently
  - Delivered as an MVP increment

  DO NOT keep these sample tasks in the generated tasks.md file.
  ============================================================================
-->

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [ ] T001 Create any new folders and files named in plan.md
- [ ] T002 [P] Add new dependencies (justified in plan.md Complexity Tracking per Constitution IV)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core infrastructure that MUST be complete before ANY user story can be implemented

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

Examples of foundational tasks (adjust based on the plan):

- [ ] T003 Add new cross-process types and `BsSqlApi` methods in src/shared/types.ts
- [ ] T004 [P] Expose new IPC channels in src/preload/index.ts and extend tests/preload/index.test.ts
- [ ] T005 [P] Register handlers in src/main/index.ts and extend tests/main/index.test.ts
- [ ] T006 Add the new methods to the `window.bsSql` mock in tests/renderer/setup.ts

**Checkpoint**: Foundation ready - user story implementation can now begin in parallel

---

## Phase 3: User Story 1 - [Title] (Priority: P1) 🎯 MVP

**Goal**: [Brief description of what this story delivers]

**Independent Test**: [How to verify this story works on its own]

### Tests for User Story 1 (REQUIRED) ⚠️

> **Write these tests FIRST and make sure they FAIL before implementation.**

- [ ] T010 [P] [US1] Unit tests for [main-process behavior] in tests/main/[module].test.ts (covers [###/FR-001])
- [ ] T011 [P] [US1] Component tests for [user journey] in tests/renderer/components/[Name].test.tsx (covers [###/FR-002])

### Implementation for User Story 1

- [ ] T012 [P] [US1] Implement [main-process logic] in src/main/[module].ts
- [ ] T013 [US1] Implement [UI] in src/renderer/src/components/[Name].tsx (depends on T012)
- [ ] T014 [US1] Add validation and error handling (with tests for each error path)

**Checkpoint**: User Story 1 is fully functional, its tests pass, and `npm run test:coverage` stays at 100%

---

## Phase 4: User Story 2 - [Title] (Priority: P2)

**Goal**: [Brief description of what this story delivers]

**Independent Test**: [How to verify this story works on its own]

### Tests for User Story 2 (REQUIRED) ⚠️

- [ ] T018 [P] [US2] Unit tests for [behavior] in tests/[area]/[module].test.ts (covers [###/FR-00x])

### Implementation for User Story 2

- [ ] T020 [US2] Implement [feature] in src/[area]/[file]
- [ ] T021 [US2] Integrate with User Story 1 components (if needed)

**Checkpoint**: User Stories 1 AND 2 both work independently; coverage stays at 100%

---

[Add more user story phases as needed, following the same pattern]

---

## Phase N: Polish & Verification (REQUIRED)

**Purpose**: Close the feature against the constitution's quality gates

- [ ] TXXX Run `npm run check:specs`: every FR-xxx in spec.md has a tagged test (or is marked `[manual]` with how it is verified)
- [ ] TXXX Run `npm run check`: typecheck, tests with 100% per-file coverage, spec traceability, build all pass
- [ ] TXXX Any `v8 ignore` comment added is justified inline and called out in the PR description
- [ ] TXXX [P] Update README.md (Features / Notes and limitations) for user-visible changes (Constitution V)
- [ ] TXXX Manually verify against a real SQL Server or Azure SQL instance following quickstart.md
- [ ] TXXX Set **Status** in spec.md to `Implemented`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies - can start immediately
- **Foundational (Phase 2)**: Depends on Setup completion - BLOCKS all user stories
- **User Stories (Phase 3+)**: All depend on Foundational phase completion
  - User stories can then proceed in parallel (if staffed)
  - Or sequentially in priority order (P1 → P2 → P3)
- **Polish & Verification (Final Phase)**: Depends on all desired user stories being complete

### Within Each User Story

- Tests MUST be written and FAIL before implementation
- Main-process logic before the IPC wiring that exposes it, before the UI that calls it
- Core implementation before integration
- Story complete (tests green, coverage 100%) before moving to next priority

### Parallel Opportunities

- All Setup tasks marked [P] can run in parallel
- All Foundational tasks marked [P] can run in parallel (within Phase 2)
- Once Foundational phase completes, all user stories can start in parallel (if team capacity allows)
- All tests for a user story marked [P] can run in parallel

---

## Parallel Example: User Story 1

```bash
# Launch all tests for User Story 1 together:
Task: "Unit tests for [behavior] in tests/main/[module].test.ts (covers [###/FR-001])"
Task: "Component tests for [journey] in tests/renderer/components/[Name].test.tsx (covers [###/FR-002])"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup
2. Complete Phase 2: Foundational (CRITICAL - blocks all stories)
3. Complete Phase 3: User Story 1 (tests first)
4. **STOP and VALIDATE**: `npm run check` passes; verify User Story 1 against a real server

### Incremental Delivery

1. Complete Setup + Foundational → Foundation ready
2. Add User Story 1 → Tests green, coverage 100% → Demo (MVP!)
3. Add User Story 2 → Tests green, coverage 100% → Demo
4. Each story adds value without breaking previous stories (the full suite guards regressions)

---

## Notes

- [P] tasks = different files, no dependencies
- [Story] label maps task to specific user story for traceability; `[###/FR-xxx]` tags map tests to requirements
- Verify tests fail before implementing
- Prefer testing through public behavior; remove unreachable defensive code rather than excluding it from coverage
- Commit after each task or logical group; the pre-push hook runs `npm run check`
