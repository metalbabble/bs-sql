# Feature Specification: bs-sql Baseline (as built)

**Feature Branch**: `main` (baseline; no feature branch)

**Created**: 2026-12-12

**Status**: Implemented (baseline): documents the product as of commit `951433a`

**Tests**: Required (Constitution Principle VI). Each requirement is covered by tests tagged `[001/FR-xxx]`.

**Input**: Retroactive specification of the existing application, written when Spec Kit was adopted.
Future specs build on it and cite its requirement IDs (e.g. "changes FR-021").

## Overview

bs-sql is a minimal desktop client for Microsoft SQL Server and Azure SQL Database, modelled on the
familiar SSMS workflow: connect, browse objects, write and run T-SQL, inspect results, and make
reviewed changes to data and schema. It is intended for experimental and personal use.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Connect to a SQL Server (Priority: P1)

A user adds a connection to an on-premises SQL Server or an Azure SQL database, using whichever
sign-in method their environment requires, and the app remembers it for next time.

**Why this priority**: nothing else works without a connection.

**Independent Test**: add a connection by each method, use Test, save it, restart the app, and confirm
it is still listed and connects without re-entering a saved password.

**Acceptance Scenarios**:

1. **Given** no saved connections, **When** the app starts, **Then** the New Connection dialog opens.
2. **Given** the New Connection dialog, **When** the user enters server, optional port and database,
   chooses SQL login and enters user and password, **Then** Test reports the login, database and server
   version, and Save adds the connection to the Object Explorer and opens a query tab for it.
3. **Given** the user pastes an ADO.NET connection string, **When** it is parsed, **Then** server,
   port, database, user, password, authentication type and encryption settings fill the form.
4. **Given** the Azure CLI is installed, **When** the user browses Azure, **Then** they can pick a
   subscription, a SQL server and a database, and the form fills in for Entra ID sign-in.
5. **Given** the Azure CLI is not signed in, **When** the user chooses "az login", **Then** the CLI
   sign-in runs and browsing can continue afterwards.
6. **Given** a saved SQL-login connection with "save password" enabled, **When** the app restarts,
   **Then** it connects without asking for the password again.
7. **Given** an existing connection, **When** the user edits it and leaves the password blank,
   **Then** the stored password is kept.
8. **Given** a connection, **When** the user disconnects or deletes it, **Then** its open sessions
   close; deleting it also closes its tabs and removes it from the list after confirmation.

---

### User Story 2 - Write and run T-SQL (Priority: P1)

A user opens a query tab, writes T-SQL with schema-aware assistance, runs all or part of it, and
sees result sets and server messages, much as they would in SSMS.

**Why this priority**: running queries is the core job of the tool.

**Independent Test**: open a query tab, run a multi-batch script with `GO`, a `PRINT`, an
error and several SELECTs, and confirm the results, messages, error line and elapsed time.

**Acceptance Scenarios**:

1. **Given** a query tab, **When** the user presses F5, Ctrl/Cmd+Enter or Ctrl/Cmd+E, **Then** the
   whole script runs, or only the selection if there is one.
2. **Given** a script with `GO` and `GO n` separators, **When** it runs, **Then** each batch is sent
   separately and `GO n` repeats the preceding batch n times; `GO` inside strings or block comments is
   ignored.
3. **Given** a script that returns several result sets, **When** it completes, **Then** each result set
   is available separately, and messages (PRINT output, row counts, errors) appear in a Messages view.
4. **Given** a script with an error, **When** it runs, **Then** the message shows the error number,
   level, state and line, and the line is highlighted in the editor and can be jumped to.
5. **Given** a long-running query, **When** the user clicks Cancel, **Then** execution stops and the
   messages say the query was canceled.
6. **Given** a tab that created a `#temp` table, changed a `SET` option or opened a transaction,
   **When** the user runs another script in the same tab, **Then** that session state is still there.
7. **Given** a query tab, **When** the user picks another database from the tab's Database
   dropdown, **Then** later runs use that database in a new session.
8. **Given** the user types `alias.` after a table alias, **When** autocomplete appears, **Then** it
   lists that table's columns; table, view and routine names are also suggested.
9. **Given** a script containing CREATE/ALTER/DROP of a table, view, procedure or function, or
   `sp_rename`, **When** it runs, **Then** autocomplete metadata refreshes.

---

### User Story 3 - Inspect, copy and export results (Priority: P2)

A user scrolls through large result sets, selects ranges, copies them into other tools, and exports
to CSV.

**Why this priority**: results are only useful if they can be read and moved elsewhere.

**Independent Test**: run a query that returns more than 100,000 rows, then select a range, copy
it with and without headers, and export to CSV.

**Acceptance Scenarios**:

1. **Given** a result set, **When** the user drags or shift-clicks or uses the arrow keys with Shift,
   **Then** a rectangular range is selected; Ctrl/Cmd+A selects everything.
2. **Given** a selection, **When** the user presses Ctrl/Cmd+C, **Then** it is copied as
   tab-separated text; Ctrl/Cmd+Shift+C includes column headers.
3. **Given** a result set, **When** the user chooses Export CSV, **Then** a save dialog opens and the
   file is written with correct CSV quoting.
4. **Given** a query returning more than 100,000 rows in one result set, **When** it completes,
   **Then** only the first 100,000 rows are kept and a banner says the rest were not fetched.
5. **Given** a result set, **When** the user drags a column edge, **Then** the column is resized.

---

### User Story 4 - Explore database objects (Priority: P2)

A user browses servers, databases and objects in a tree, finds objects by name, and sees their
columns.

**Why this priority**: browsing is how users find what to query, script or edit.

**Independent Test**: expand a connection and a database, filter by a partial name, expand a table
and check its column, key and identity markers.

**Acceptance Scenarios**:

1. **Given** a connection, **When** it is expanded, **Then** online databases the login can access
   are listed, user databases before system databases.
2. **Given** a database, **When** it is expanded, **Then** Tables, Views, Stored Procedures and
   Functions folders list user objects by schema and name.
3. **Given** a table or view, **When** it is expanded, **Then** its columns show type, nullability,
   and primary-key and identity markers.
4. **Given** text in the filter box, **When** the user types, **Then** only matching objects are shown.
5. **Given** any node, **When** the user picks Refresh, **Then** its metadata reloads from the server.
6. **Given** an object or column, **When** the user picks "Copy name", **Then** its (quoted) name is
   on the clipboard.

---

### User Story 5 - Script objects (Priority: P3)

A user generates T-SQL for an existing object from its context menu.

**Why this priority**: it speeds up common tasks but isn't essential.

**Independent Test**: right-click a table, view, procedure and function, choose each scripting option,
and check the script that opens in a new query tab.

**Acceptance Scenarios**:

1. **Given** a table or view, **When** the user picks "Select Top 1000 Rows", **Then** a query tab
   opens with a SELECT listing the columns and runs it.
2. **Given** any object, **When** the user picks Script as CREATE, **Then** its definition opens;
   tables include columns, identity, defaults, primary key and foreign keys.
3. **Given** a view, procedure or function, **When** the user picks Script as ALTER, **Then** the
   definition opens with CREATE changed to ALTER.
4. **Given** any object, **When** the user picks Script as DROP, **Then** a `DROP ... IF EXISTS` opens.
5. **Given** a procedure, **When** the user picks Script as EXECUTE, **Then** an EXEC with one named
   parameter per line (with its type as a comment) opens; functions get a SELECT template.
6. **Given** an encrypted module or missing VIEW DEFINITION permission, **When** scripting it,
   **Then** the script explains that the definition is unavailable.

---

### User Story 6 - Edit table rows (Priority: P3)

A user edits, adds and deletes rows in a table with a primary key, reviews the generated script,
and applies it safely.

**Why this priority**: handy for small data fixes; queries can do the same job.

**Independent Test**: open Edit Top 200 Rows on a table with a primary key, change one cell, add a
row, mark one row for deletion, review the script, then apply it and check the data.

**Acceptance Scenarios**:

1. **Given** a table with a primary key, **When** the user picks "Edit Top 200 Rows", **Then** an
   edit tab shows the first N rows (N adjustable, default 200) with editable cells.
2. **Given** pending edits, inserts and deletions, **When** the user applies them, **Then** the
   generated script is shown for review and can be applied or opened in a query editor.
3. **Given** the user applies the script, **When** any UPDATE or DELETE affects anything other than
   exactly one row, **Then** the whole transaction rolls back and the error is shown.
4. **Given** a table without a primary key, **When** it is opened for editing, **Then** changes are
   disabled, because rows cannot be identified safely.
5. **Given** a cell, **When** the user enters `NULL`, **Then** the value is set to NULL.

---

### User Story 7 - Design tables (Priority: P3)

A user creates a new table, or alters an existing one, in a visual designer and reviews the
generated DDL before it runs.

**Why this priority**: helpful for routine schema work; DDL can always be written by hand.

**Independent Test**: create a table with a primary key and a default, then reopen it in the
designer: rename a column, change a type, add and drop columns, change the primary key, rename the
table, and check the generated script and the result.

**Acceptance Scenarios**:

1. **Given** a database or its Tables folder, **When** the user picks "New Table…", **Then** a
   designer opens with name, schema and an editable column list (name, type, nullability, identity,
   default, primary key).
2. **Given** an existing table, **When** the user picks Design and makes changes, **Then** an
   ALTER script is generated that drops and recreates the primary key and defaults as needed, drops,
   renames, alters and adds columns, and finally renames or moves the table, all in one transaction.
3. **Given** a column marked as primary key, **When** saved, **Then** it is NOT NULL.
4. **Given** empty column names, missing types, duplicate names or no table name, **When** the user
   tries to save, **Then** a validation error is shown and nothing runs.
5. **Given** an existing column, **When** the user tries to change IDENTITY or reorder columns,
   **Then** the designer does not allow it (SQL Server would need a table rebuild).

---

### User Story 8 - Create a database (Priority: P4)

A user creates a new database on a server, optionally with a collation.

**Why this priority**: rarely needed, but easy to provide.

**Independent Test**: on a server where the login may create databases, use "New Database…" and
confirm it appears in the explorer.

**Acceptance Scenarios**:

1. **Given** a connection, **When** the user picks "New Database…" and enters a name and optional
   collation, **Then** the CREATE DATABASE statement is shown, and creating it runs against `master`.
2. **Given** the dialog, **When** the user picks "Open in query editor", **Then** the statement opens
   in a query tab instead of running.

### Edge Cases

- Entra ID access token nearing expiry: it is refreshed automatically; a query tab whose token was
  refreshed reconnects and the user is told that session state was reset.
- macOS blocks local-network access: the connection error names the cause and points to the Local
  Network privacy setting.
- Azure CLI not on PATH, or not signed in: a clear message says which.
- Azure SQL does not support `USE` across databases: switch databases with the tab's Database
  dropdown instead.
- `decimal`/`numeric` values beyond JS number precision may be rounded in the grid and CSV;
  `datetimeoffset` is shown in UTC; `datetime2`/`time` are shown to milliseconds; binary values are
  shown as hex, truncated after 8 KB.
- Columns without a name are shown as "(No column name)".
- The saved-password key changes (OS keychain reset): the password is dropped and the user must
  re-enter it.
- The app quits while sessions are open: all connections close before exit.

## Requirements *(mandatory)*

### Functional Requirements

**Connections**

- **FR-001**: Users MUST be able to create, edit, test, disconnect and delete connection profiles.
- **FR-002**: The system MUST support SQL login, Entra ID via the Azure CLI, and Entra ID interactive
  browser sign-in (optional tenant and login hint).
- **FR-003**: The system MUST parse ADO.NET-style connection strings, including braced and quoted
  values, `tcp:` prefixes, `server,port` and the common key aliases.
- **FR-004**: The system MUST let users discover Azure subscriptions, SQL servers and databases
  through the Azure CLI, and start the CLI sign-in.
- **FR-005**: The system MUST persist profiles locally. SQL passwords MUST be stored only when the user
  opts in, encrypted with the OS keychain, and MUST never be exposed to the UI layer.
- **FR-006**: Connections MUST default to encrypted transport with server certificate validation,
  configurable per profile.
- **FR-007**: Editing credentials MUST close existing sessions for that profile, so the next use
  reconnects with the new credentials.

**Query execution**

- **FR-010**: Each query tab MUST have its own dedicated server session that persists between runs.
- **FR-011**: The system MUST run the selection if there is one, otherwise the whole editor content.
- **FR-012**: The system MUST split scripts on `GO` / `GO n` lines, ignoring `GO` inside strings,
  line comments and block comments.
- **FR-013**: The system MUST return every result set and every message (info, row counts,
  errors) in order, along with elapsed time.
- **FR-014**: Error messages MUST include number, level, state, procedure (if any) and line, and MUST
  map the line to the editor document, taking the selection offset into account.
- **FR-015**: Users MUST be able to cancel a running query.
- **FR-016**: Queries MUST NOT have a client-side timeout (cancel instead); connecting MUST time out
  after 30 seconds.
- **FR-017**: The system MUST keep at most 100,000 rows per result set and tell the user when more
  were not fetched.
- **FR-018**: The editor MUST offer T-SQL syntax highlighting and schema-aware completion, including
  alias-qualified column completion.
- **FR-019**: Users MUST be able to change a tab's database; doing so starts a new session.

**Results**

- **FR-020**: Results MUST be shown in a virtualized grid with keyboard navigation, range
  selection, column resizing and copy as TSV (optionally with headers).
- **FR-021**: Users MUST be able to export a result set to a CSV file chosen in a save dialog.

**Object Explorer & scripting**

- **FR-030**: The explorer MUST list connections → databases → Tables / Views / Stored Procedures /
  Functions → columns, with a name filter and per-node refresh.
- **FR-031**: Users MUST be able to script objects as CREATE, ALTER (non-tables), DROP, SELECT
  (tables, views, functions) and EXECUTE (procedures).

**Data editing & design**

- **FR-040**: Users MUST be able to edit, insert and delete rows of the first N rows of a table that
  has a primary key.
- **FR-041**: All generated data and schema changes MUST be shown as a script before running, MUST run
  in one transaction that rolls back on any error, and MUST be openable in a query editor instead.
- **FR-042**: Each generated UPDATE/DELETE MUST affect exactly one row, or the transaction rolls back.
- **FR-043**: The table designer MUST create tables and alter existing ones: add, drop and rename
  columns; change type, nullability and default; change the primary key; rename the table or move
  it to another schema.
- **FR-044**: Users MUST be able to create a database with an optional collation.

**Application**

- **FR-050**: The app MUST support multiple tabs (query, edit data, design), with Ctrl/Cmd+N for a new
  query and Ctrl/Cmd+W or middle-click to close a tab.
- **FR-051**: The app MUST run on macOS, Windows and Linux.
- **FR-052**: External links MUST open in the system browser.

### Out of Scope (current baseline)

- Windows integrated authentication.
- Reordering columns or changing IDENTITY in the designer.
- Editing indexes, foreign keys or check constraints in the designer.
- Editing tables without a primary key.

### Key Entities

- **Connection Profile**: a named target server with optional port and default database,
  authentication method, user, optional tenant, encryption settings and an optional saved password.
- **Query Session**: a server session owned by one query tab and bound to one profile and database;
  it keeps session state until the tab closes, the database changes or the token is refreshed.
- **Result Set**: named, typed columns plus rows of display values, flagged if truncated.
- **Query Message**: an info, row-count or error message, optionally tied to an editor line.
- **Database Object**: a table, view, procedure or function, identified by schema and name, with
  columns (type, nullability, identity, computed, primary key).
- **Table Design**: the editable column definitions, defaults and primary key of a table,
  compared with the original to produce changes.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A user with a connection string can go from launching the app to seeing query results in
  under 1 minute.
- **SC-002**: A result set of 100,000 rows can be scrolled and selected without visible stalls.
- **SC-003**: No generated change can partially apply: every review-before-write script either
  completes fully or leaves the database unchanged.
- **SC-004**: Saved passwords never appear in plain text on disk or in the UI layer.
- **SC-005**: Users familiar with SSMS can find connect, run, script, edit and design actions without
  documentation, because they are in the same menus and shortcuts.

## Assumptions

- Users have network access to their servers and appropriate SQL permissions; the Azure features
  need the Azure CLI on PATH.
- Single user on a single machine; there is no sync or sharing of profiles.
- Not for production-critical use; the README carries the disclaimer and trademark notice.
