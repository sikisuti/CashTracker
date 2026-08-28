# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Backend (run from repo root):
- `mvn spring-boot:run` — build the Angular frontend, copy it into Spring Boot static resources,
  and start the app on `http://localhost:8090`.
- `mvn test` — run backend tests (JUnit via `spring-boot-starter-test`); `src/test/java/...`
  mirrors `src/main/java/...`. Spring Boot 4 moved the old `@DataJpaTest`/`@WebMvcTest` slices out
  of `spring-boot-test-autoconfigure` into per-technology modules, so those annotations come from
  the extra `spring-boot-starter-data-jpa-test` / `spring-boot-starter-webmvc-test` test-scope
  dependencies and live in new packages (`org.springframework.boot.data.jpa.test.autoconfigure`,
  `org.springframework.boot.webmvc.test.autoconfigure`, …).
- `mvn test -Dtest=ClassName` — run a single test class.
- `mvn package` — full build producing `target/cashtracker-0.0.1-SNAPSHOT.jar` (runs the frontend
  build as part of `generate-resources`).

Frontend (run from `frontend/`):
- `npm start` — Angular dev server on `http://localhost:4200` with `/api` proxied to `:8090`
  (`proxy.conf.json`). Requires the backend running separately.
- `npm run build` — production build to `frontend/dist/frontend/browser`.
- `npm test` — unit tests via Vitest (Angular CLI's `ng test`).
- `npx ng test --watch=false path/to/some.spec.ts` — run a single spec file.

Legacy data import (one-off, wipes and replaces all category/daily-balance/transaction/correction
data):
```bash
java -jar target/cashtracker-0.0.1-SNAPSHOT.jar --spring.profiles.active=import-legacy --legacy.import.path="C:\path\to\export.json"
```

## Architecture

**Build pipeline**: Maven is the single entry point. `frontend-maven-plugin` installs a
project-local Node/npm and runs `ng build` during Maven's `generate-resources` phase; immediately
after (same phase, later plugin declaration — order matters), `maven-resources-plugin` copies
`frontend/dist/frontend/browser` into `target/classes/static`. The result is one jar containing
both the API and the compiled SPA. `src/main/resources/static/` in source control only holds a
`.gitkeep` — the real content is generated, never edited directly.

**Package-by-feature backend**: each package under `com.cashtracker` is a vertical slice
(`transaction`, `category`, `dailybalance`, `correction`, `legacyimport`, `excelimport`,
`settings`), not a horizontal layer. `transaction`, `dailybalance` and `excelimport` expose a
REST controller/service; the others are entity+repository pairs consumed internally (by
`legacyimport`, by `dailybalance` for the day detail view, which reads the transaction and
correction repositories to assemble `DayDetailsDto`, and by `excelimport` for `settings`).
Follow this package-per-feature shape rather than introducing
`controller`/`service`/`repository` packages.

Per-day lookups of transactions and corrections go through `daily_balance_id`, not the day's
date, so those queries never have to compare SQLite's text-stored date column (see below).

**Domain model**: `DailyBalance` is the anchor of the schema — every `Transaction` and
`Correction` belongs to exactly one `DailyBalance` (one row per calendar day, holding that day's
end-of-day balance and whether it was predicted/manually set/reviewed). A `Correction` represents
a manual balance adjustment that can optionally be paired with a `Transaction`
(`pairedTransactionId`) to mark it as a re-categorization of that transaction rather than a new
amount. `Category` has a one-to-many set of `CategoryMatchingRule` keywords: text containing a
rule's keyword belongs to that rule's category. `CategoryMatcher` is the one implementation of
that rule — the .xlsx import files each row by it — and it takes several texts to search, since a
transaction offers more than one. All monetary amounts are `long` — whole-unit currency
(HUF), no decimal/cents handling.

**SQLite via JPA — non-obvious constraints** (see comments in
[application.yml](src/main/resources/application.yml) and
[V1__create_schema.sql](src/main/resources/db/migration/V1__create_schema.sql) for the full
reasoning):
- The datasource URL pins `?date_class=TEXT`; without it, temporal columns round-trip as epoch
  millis, which Hibernate's community `SQLiteDialect` cannot parse back.
- Hand-written SQL date/datetime literals (seed data, manual fixes) must match what Hibernate
  writes, character for character: `YYYY-MM-DD HH:MM:SS.fff` — three decimals, not six, and not a
  bare date. `findByDate` and every other exact match compares the column as text, so a row seeded
  with `.000000` is simply invisible to a lookup whose parameter renders as `.000` (verified: such
  a row 404s from `GET /api/daily-balances/{date}` while range queries still find it). Inserts made
  through JPA entities handle this on their own. (The comment at the top of `V1__create_schema.sql`
  still says six decimals and is wrong, but that file is an applied migration — editing it changes
  its Flyway checksum and fails validation on every existing database, so it has to stay as it is.)
- For the same reason, date columns are compared as text. Range queries should use a half-open
  bound (`date >= :from AND date < :toExclusive`, i.e. Spring Data
  `…GreaterThanEqualAnd…LessThan`) rather than `BETWEEN`: a closed upper bound is only correct if
  the bound parameter is rendered with the same time suffix as the stored value, whereas a
  half-open one is right either way. See `DailyBalanceRepository`.
- SQLite has limited `ALTER TABLE` support. Schema changes to existing columns should use the
  create-new-table/copy/drop/rename pattern instead of `ALTER TABLE ... MODIFY/DROP COLUMN`.
- `sqlite-jdbc` and `hibernate-community-dialects` are both pinned explicitly (not managed by
  Spring Boot's BOM) — their versions must stay in sync; check
  `mvn dependency:tree -Dincludes=org.hibernate.orm` before bumping either.
- `TomcatConnectorConfig` forces the NIO2 (`Http11Nio2Protocol`) connector because Tomcat's default
  NIO connector fails to open its wakeup selector on some Windows VPN/EDR setups.

**Legacy import**: `LegacyImportRunner` (a `CommandLineRunner`, active only under the
`import-legacy` Spring profile) reads a legacy CashCounter JSON export
(`LegacyExportJson`/Jackson) and hands it to `LegacyImportService`, which wipes all existing
category/daily-balance/transaction/correction data and reloads it inside one `@Transactional`
call. Source transaction IDs are not globally unique across days, so correction-to-transaction
pairing is resolved with a per-day ID map, not a global one.

**Bank .xlsx import**: `excelimport` takes the bank's transaction export (`POST
/api/transactions/import`, multipart, driven from the button at the foot of the sidebar). The
export is not a bare table — its first rows describe the query that produced it, and the
transactions sit under a header on sheet row 15, which `TransactionExcelParser` verifies by
label *and* column position before reading anything. Rows booked against another account
(the `excel-import.account-number` setting) and rows with no booking date — authorised but not
yet booked, and due to reappear in a later export — are skipped; any other row that will not map
fails the whole import, which is parsed in full before a single row is written.

A row is filed by `category_matching_rules` on two of its fields: its **comment** first and, only
for the rows the comment leaves unfiled, the **counterparty's name**
(`CategoryMatcher.Rules#firstMatch`, matched case-insensitively, rules read once per file and
tried oldest first — insertion order is what "first" means, since that is the order a person
editing the table can predict). Precedence is the field's, not the rule's: every rule is offered
the comment before any is offered the name, so searching the name as well only ever files rows
that had no category, and never re-files one the comment already decided. A row neither field
matches is left uncategorised, to be filed by hand from the day panel. The export's own
"Tranzakció kategória" column is deliberately ignored — it is the bank's vocabulary, not this
app's.

A transaction is filed under its **booking date**, not the time it happened, and a booking date
the database holds no `DailyBalance` for gets one created carrying the last known balance forward
— the export lists movements, not balances.

Nothing the import touches stays `predicted` — that flag marks a day the app projected ahead, and
an export is the bank's account of what actually happened. So a day the import creates is settled
from the start, and when it stores anything it also clears the flag from **every** day up to and
including the last one it wrote to, including days in between and before that the file said
nothing about (`findByPredictedTrueAndDateLessThan`). Days after it are left alone. A settled day
keeps whatever balance it was projected to have — the import works no balances out; what changes
is that the figure stops being labelled a projection and the day becomes reviewable.

Re-importing a file, or one overlapping an earlier import, is the normal case rather than a
mistake — the skipped unbooked rows come back with a booking date in the next export. So
`transactions.bank_id` stores the export's "Banki azonosító" (column 6) and the import asks
`findStoredBankIds` once per file for the identifiers it already holds, skipping those rows and
counting them into `ExcelImportResult.skipped`. The column is nullable and **not** unique: rows
with no identifier — everything from the CashCounter import and everything stored before V4 — take
no part in the comparison and are always imported, and a bank that ever reused an identifier
should give a skipped row rather than a failed import.

Unlike the rest of the backend, `ExcelImportException` messages are written in Hungarian: the
controller hands them to the browser, which shows them verbatim in a toast.

**Settings**: the `settings` table is one row per configured value, `name` and `value` both text
(`name`/`value`, not `key`/`value` — `KEY` is reserved in SQLite). It holds what a *user of an
installation* may want to change, as against the wiring in `application.yml`, which belongs to
the deployment and stays there. `SettingsService` is the read side (`find`/`require`); nothing in
the app writes a setting yet, so values are seeded and changed by migration — add a writer when a
screen needs one. Each setting's name is declared by the feature that reads it (e.g.
`ExcelImportService.ACCOUNT_NUMBER_SETTING`), not centrally in `settings`.

**Frontend**: the UI is Hungarian-only. `LOCALE_ID` is pinned to `hu` in
[locale.ts](frontend/src/app/locale.ts), so `DatePipe`/`CurrencyPipe` already produce Hungarian
month names, a non-breaking space as the thousands separator and a trailing `Ft` — don't
hand-format any of that. All user-visible strings are written in Hungarian directly in the
templates (no i18n extraction), and the shared `FORMATS` constant in the same file holds the
display formats (`yyyy MMM dd` for dates, `yyyy MMMM` for month headings, whole-forint currency)
so they cannot drift between templates.

The home page shows a day's detail in a panel pinned beside the month list
(`day-details-panel`), not in a modal, with an SVG elbow drawn in the gutter from the selected row
to the panel. That geometry is a pure function of three measured rectangles in
[connector.util.ts](frontend/src/app/home/connector.util.ts), so it is unit-tested without a
browser; the component only measures — after every render, and again on scroll (captured on
`window`, since the list scrolls inside the shell's `<main>` and scroll events do not bubble), on
resize, and whenever the panel's own height changes. Once the selected row scrolls off the screen
the line is not dropped but cut short at the edge, tipped with a chevron pointing the way back to
the row. Under 64rem the columns stack, the panel pins to the top of the scrollport instead (the
column itself is what sticks there — stacked, it is only as tall as the panel, so the wrapper
inside it has nowhere to slide), and the connector goes for want of a gutter to draw it in.

The panel is reused as the selection moves, so it loads through an effect rather than
`ngOnInit`, and that effect deliberately keys on the day's *key*: the `DayEntry` objects are
rebuilt whenever any balance changes, and ticking a review checkbox must not re-request the open
day.

A correction is filed under another day by dragging it out of the panel and dropping it on a row
of the month list (`PUT …/corrections/{id}/day`). Only a correction that claims no transaction
offers the grip: its pairings are its own day's transactions, and those do not travel with it, so
the server refuses the move as well. The drag is grabbed by that grip rather than by the row,
which holds the pairing listbox and would otherwise fight the drag for the same gesture. Since the
two ends of it are separate components, what is being dragged travels through
[correction-drag.service.ts](frontend/src/app/home/correction-drag.service.ts) rather than through
the drag's own `dataTransfer`, which cannot be read until the drop — the list has to know *during*
the drag which days will take the row (a stored, unreviewed day that is not the one it came from;
every other row simply refuses the drop). The list is what stores the move, being where the drop
happens, and the panel drops the row from its list only once that is done.

Standalone Angular components (no NgModules), calling `/api/*` through injected
`HttpClient` services (`inject()`-style DI, e.g.
[transaction.service.ts](frontend/src/app/transactions/transaction.service.ts)). `ng serve` proxies
`/api` to the backend per `frontend/proxy.conf.json`; in production the same paths are served by
Spring Boot from the same origin, so no CORS configuration exists or is needed.
