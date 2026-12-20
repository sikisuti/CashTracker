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
- `powershell -ExecutionPolicy Bypass -File deploy\build-dist.ps1 [-SkipTests] [-JdkHome <jdk>] [-InstallTo <folder>]`
  — the installable folder, `target\dist\CashTracker`, and a zip of it; with `-InstallTo`, also
  installed or upgraded in place (see *Deployment* below). `-JdkHome` (default `JAVA_HOME`) must be
  a JDK 25 or later — the `<java.version>` the jar is compiled for — and is the one Maven runs on
  as well as the one `jlink` cuts the runtime from.

Frontend (run from `frontend/`):
- `npm start` — Angular dev server on `http://localhost:4200` with `/api` proxied to `:8090`
  (`proxy.conf.json`). Requires the backend running separately.
- `npm run build` — production build to `frontend/dist/frontend/browser`.
- `npm test` — unit tests via Vitest (Angular CLI's `ng test`).
- `npx ng test --include path/to/some.spec.ts` — run a single spec file. The path is an option
  and not a positional argument (which `ng test` reads as the project name), and there is no
  `--watch=false`: watching is off already outside a TTY.

Legacy data import (one-off, wipes and replaces all category/daily-balance/transaction/correction
data; `--legacy.import.savings-path` is optional and replaces the savings as well):
```bash
java -jar target/cashtracker-0.0.1-SNAPSHOT.jar --spring.profiles.active=import-legacy --legacy.import.path="C:\path\to\export.json" --legacy.import.savings-path="C:\path\to\savings.jsn"
```

## Architecture

**Build pipeline**: Maven is the single entry point. `frontend-maven-plugin` installs a
project-local Node/npm and runs `ng build` during Maven's `generate-resources` phase; immediately
after (same phase, later plugin declaration — order matters), `maven-resources-plugin` copies
`frontend/dist/frontend/browser` into `target/classes/static`. The result is one jar containing
both the API and the compiled SPA. `src/main/resources/static/` in source control only holds a
`.gitkeep` — the real content is generated, never edited directly.

**Deployment**: the app is installed as a folder one person starts and stops by hand on their own
Windows machine — no service, no installer, nothing registered. `deploy\build-dist.ps1` builds it:
the jar (renamed `cashtracker.jar`), a Java runtime trimmed out of the JDK by `jlink` (`runtime\`,
so the machine needs no Java of its own), the scripts in `deploy\`, and `deploy\config\application.yml`,
the installation's own settings, read on top of the jar's because the scripts start the app with
the folder as its working directory. The data is not in the folder: it stays in
`%USERPROFILE%\.cashtracker`, so an upgrade is replacing the folder.

`target\dist` is wiped by every build, so the app is not run from there: `-InstallTo <folder>`
copies the build to where it lives. It refuses a folder inside `target\` and one that is neither
empty nor an installation (no `cashtracker.jar`), and checks that before building. Over an
installation, it asks the installed `common.ps1` (in a child PowerShell, so as not to dot-source
its variables over the build's) whether that copy is running, stops it with its own `stop.ps1`,
deletes and recopies the program files only (`$ProgramItems`: the runtime, the jar, the scripts),
and starts it again only if it was running. `config\application.yml` is the installation's own and
is kept; a build bringing a different one puts it beside it as `application.yml.new`. `logs\` and
anything else in the folder are left alone.

- `Start CashTracker.cmd` runs `start.ps1`, which starts `runtime\bin\java.exe -jar` in a hidden
  console (stdout/stderr to `logs\console.*.log`, the PID to `cashtracker.pid`;
  `--enable-native-access=ALL-UNNAMED` for the SQLite driver's DLL), polls `/actuator/health` until
  it answers UP and opens `http://localhost:8090/` in the default browser. A start that fails
  prints the last error in the log without its stack frames, and the `.cmd` keeps its window open.
  Pressed while the app is up it only opens the page; pressed while it is starting it waits for
  that start. Before starting a jar whose SHA-256 differs from the one it started last
  (`.cashtracker\last-started-jar.sha256`) it copies the database to `.cashtracker\backups`, keeping
  the newest ten: Flyway migrations only go forward.
- `Stop CashTracker.cmd` runs `stop.ps1`: `POST /actuator/shutdown`, so Spring closes down in order
  (killing a process on Windows skips every shutdown hook), and a kill only if the process is still
  there 20 seconds later. A PID is trusted only while it belongs to the folder's own `java.exe`.
- The scripts are plain ASCII, as Windows PowerShell 5.1 reads a script without a BOM in the ANSI
  code page, and talk to `127.0.0.1` with the proxy turned off.

Actuator exposes `health` and `shutdown` and nothing else, and `server.address` binds the app to
`127.0.0.1` — in development too — so neither is reachable from another machine. (Hence
`proxy.conf.json` targets `127.0.0.1`: `localhost` may resolve to `::1`, where nothing listens.) The `jlink`
module list in `build-dist.ps1` is fixed, not computed: a dependency that needs a module it lacks
fails only when that code runs, so after adding one, run `jdeps` again. Run over the jars
themselves it stops at the first library declaring a module whose `requires` cannot be resolved
(POI → `commons.math3`), with or without `--module-path`; what works is unpacking every
`BOOT-INF\lib` jar and `BOOT-INF\classes` into directories of their own, deleting each
`module-info.class` and `META-INF\versions`, and running `jdeps -s --ignore-missing-deps` over all
the directories at once (slow: ~40 000 classes). It cannot see `jdk.localedata`, `jdk.charsets` or
`jdk.zipfs`, which are loaded as services or through the file system API, so those stay in the
list by hand.

**Package-by-feature backend**: each package under `com.cashtracker` is a vertical slice
(`transaction`, `category`, `dailybalance`, `correction`, `legacyimport`, `excelimport`,
`prediction`, `saving`, `settings`), not a horizontal layer. `transaction`, `dailybalance`,
`excelimport`, `prediction` and `saving` expose a REST controller/service; the others are
entity+repository pairs consumed
internally (by `legacyimport`, by `dailybalance` for the day detail view, which reads the
transaction and correction repositories to assemble `DayDetailsDto`, by `excelimport` for
`settings`, and by `prediction`, which writes through the daily balance repository).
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

The savings export (`--legacy.import.savings-path`, `LegacySavingsReader`) is a second, optional
file of the same shape as the predictions file — one JSON object per line, blank lines and `#`
comments skipped, read as UTF-8 — each line `from`, optional `to`, `amount` and `comment`. Given,
it replaces the whole `savings` table; left off, the table is not touched, an import of the
account's own history saying nothing about money held outside it either way. Both files are read
before either is stored, and stored in the one transaction, so a savings file with a bad line
leaves the whole import undone rather than half of it; a rejected line is named by number, in
English as the rest of the runner's messages are (nothing here reaches a browser).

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
— the export lists movements, not balances. That carried-forward figure is only a starting point:
the recalculation at the end of the import (below) adds the movements up day by day and writes the
real balance over it.

Nothing the import touches stays `predicted` — that flag marks a day the app projected ahead, and
an export is the bank's account of what actually happened. So a day the import creates is settled
from the start, and when it stores anything it also clears the flag from **every** day up to and
including the last one it wrote to, including days in between and before that the file said
nothing about (`findByPredictedTrueAndDateLessThan`). Days after it are left alone. Settling a day
works no balance out by itself; what it changes is that the figure stops being labelled a
projection and the day becomes reviewable. The figure is then the recalculation's to work out from
what was booked, which the import asks for once it has settled the days.

Re-importing a file, or one overlapping an earlier import, is the normal case rather than a
mistake — the skipped unbooked rows come back with a booking date in the next export. A row already
held is recognised in two steps, and the import is taken **a day at a time** so that what the
database holds for a day is read once for the whole of it: the rows are grouped by booking date,
and each day costs one `findByDate` and one `findFingerprintsByDailyBalanceId`, however many rows
the file files there. Either step counts the row into `ExcelImportResult.skipped`.

First the bank's own identifier. `transactions.bank_id` stores the export's "Banki azonosító"
(column 6) and the import asks `findStoredBankIds` once per file for the identifiers it already
holds. The column is nullable and **not** unique: rows with no identifier take no part in this
comparison, since `IN` never holds for NULL, and a bank that ever reused an identifier gives a
skipped row rather than a failed import.

Then, and only for the rows the identifier answered nothing for, the fields themselves —
`TransactionFingerprint`, which is a transaction's **owner, comment, transaction datetime and
amount**. That is what recognises a transaction stored without an identifier: everything from the
CashCounter import and everything stored before V4 carries none, so an identifier comparison can
say nothing at all about those. The booking date is no part of the fingerprint because the
comparison is only ever made within one day, between the rows the import would file there and what
is stored against that day already.

The day's stored transactions are **counted** by fingerprint rather than merely listed, so one of
them answers for at most one row of the file: a day can hold two transactions alike in all four
fields (two charges booked together at the same second, say), and were the fingerprint a
yes-or-no, a file bringing both while the database held one would lose the other for good. Nothing
the import writes is added to that count — two rows of one file alike in every field are two
transactions, told apart by the identifiers the first step has already had from them.

Unlike the rest of the backend, `ExcelImportException` messages are written in Hungarian: the
controller hands them to the browser, which shows them verbatim in a toast.

**Balance projection**: `BalancePredictionService`, run on demand from the **Előrejelzés** button
at the foot of the sidebar, under the import and the matching rules, which opens a file picker and
uploads the chosen predictions file (`POST /api/predictions`, multipart, answering with how many
days it wrote and how many corrections it placed). Deliberately not on a schedule or at startup: it
rewrites a year of balances, so when that happens is the user's to decide. It sits in the rail
because it is an occasional errand like the import beside it, and the three stack there in the
order one comes to them — a file is imported, whatever it left uncategorised is filed by the
rules, and only then is there anything settled to project the days ahead from. Running it again
over the same file writes the same balances and the same corrections, so it is safe to press
twice.

**The buffer.** A run never touches anything before the first day of the month **two months on**
from today (`BUFFER_MONTHS`), however early the first predicted day is — on 2026-08-29 it starts at
2026-10-01. That leaves a month or more of forecast standing in front of the user that no run can
move under them, and it is what makes rewriting the rest safe: what protects a correction entered
by hand is being inside the buffer, not being recognised as hand-made. A run leaves a visible step
at the boundary — the buffer keeps whatever figures it already had, which need not agree with what
the run works out from the day after — and the first edit made afterwards works it away, the
recalculation below covering the buffer as it covers everything else. What the buffer protects is
the *corrections* on those days, not the balances read off them.

The outcome is a toast, as the import's is, and the run goes through `DataRefreshService`
afterwards so the month list reads its balances again — the rail is on every page and part of none
of them, which is exactly what that service is for (see its own comment). A run that projected
nothing wrote nothing, so it tells no one.

A projected day moves by **two** things added together: what days around that time of the month
have historically cost, and the recurring corrections the predictions file describes. The two do
not overlap, and that is the point. The historical figure is taken over what *no correction
accounts for* (`UnpairedSpendService#perDay`, below), and a planned, recurring movement is exactly
the kind that gets a correction written against it when it lands — so the average measures the
unplanned remainder and the file supplies the planned part, rather than both counting the same
salary. (Verified against the real database:
`sum(unpaired incoming)` is exactly zero in every month, i.e. every salary and transfer is claimed
by a correction. Without the file the projection is spending-only and falls off a cliff.)

It runs from the later of the buffer's first day and the first day still marked `predicted` — or,
when no day is predicted, the day after the last one stored, which is what a fresh import leaves
behind — to the end of the month a year past today, creating the days in between that have no row
yet (predicted, unreviewed). Adding both parts to the day before's balance gives the day's own, so
`balance` stays a running total on predicted days as it is on settled ones.

*The historical half.* `ExpectedMovement` (in `dailybalance`, not `prediction` — the day list asks
it too, see below) works it out. Each day's is the average of up to six samples taken one, two,
three… months back from it, every one of them counted back from the day itself rather than a month
at a time from the date reached, so a month too short for the day of the month clamps without
costing the walk that date for good; each sample is the week centred on that date (±3 days) divided
by seven and rounded half up, over what no correction accounts for, and the average of the samples
is rounded half up again — truncating either would shave every day towards zero and a year of
projected days adds that up. (CashCounter rounded both the same way.) Sampling the same date in earlier months rather than the immediately preceding days is what makes
the figure follow the shape of a month — a projection for the 5th is built from earlier 5ths, so a
salary or a rent landing then is in the sample rather than smeared across it. A sample is only
taken from a week whose **last day is reviewed**: an unreviewed week may hold only part of what
happened, and averaging it in would drag the projection towards zero. Such a week is stepped over
and the walk carries on a month further back, whereas a month whose centre date has no row at all
ends the walk — past a gap in the record there is nothing dependable left to read. Fewer than six
samples is not a failure; the average is taken over however many were gathered, and a walk that
gathers none reports no movement rather than inventing one.

Two kinds of day inside the range are read rather than written: one that is not `predicted` (an
account of what happened, not ours to overwrite) and one whose `balanceSetManually` is set
(somebody's own figure for a day still to come). Either way the balance found there is what the
days after it build on, so a manually set figure shifts the whole projection following it.

The whole of `daily_balances` and one per-day figure for the whole table
(`UnpairedSpendService#perDay`, itself two grouped queries — see below) are read once and the rest
is done in memory: consecutive sample windows overlap in six days out of seven, so a query per
window would be thousands of them for a year's projection. `ExpectedMovement` holds that map
rather than copying it, and the run relies on that: it adds the days it creates to the same map as
it walks forward, so a day it created is a day that *exists* to a later day's samples —
unreviewed, hence never sampled, but not the gap in the record that would cut a walk short.

**Unpaired spend**: what a day cost that no correction accounts for. `UnpairedSpendService` owns
the one definition of it, and everything asking comes there — the last column of the day rows (via
a field on `DailyBalanceDto`) and the history the projection averages.

A day's is its transactions added up (`TransactionRepository#sumAmountsPerDay`) less what the
corrections claiming any of them are worth (`CorrectionRepository#sumPairedAmountsPerDay`), the two
grouped over the whole table and subtracted in memory. The subtraction is by **amount**, not by
row: a correction need not be worth the whole of the transaction it claims — a bank charge split
across two categories, a withdrawal only part of which was a known expense — and the remainder is
spending like any other. Filtering to "transactions no correction touched" instead loses that
remainder, and loses it silently; the query that did so is gone. Corrections claiming nothing take
no part, being adjustments in their own right that no transaction answers to.

That is the whole of the column only on a **reviewed** day. Until the tick, the day's
`ExpectedMovement` is added on top of whatever its transactions come to
(`UnpairedSpendService#movementOf`, the one statement of the rule): what was booked to a day nobody
has gone over may be only part of what it will turn out to have cost. A predicted day has no
transactions, so its figure is the forecast alone — the same figure the projection built its balance
from; a day an import settled but nobody has ticked yet shows its transactions *plus* the forecast.
Added rather than substituted, which was the user's decision: a large or unusual movement shows in
the balance the moment it is imported, and the price is that a day whose every transaction is in
counts its forecast too until it is ticked. A reviewed day never counts the forecast, even one still
flagged `predicted`. One mild seam remains: a predicted day inside the buffer has its figure
recomputed from history as it stands now, which need not be what the run that wrote that day's
balance used.

*The predictions file* (`CorrectionDefinitionParser` → `CorrectionDefinition`) is one JSON object
per line, not a JSON document — hence read a line at a time, as UTF-8, skipping blank lines and
ones whose first non-space character is `#`. Each line is `category` (the correction's category,
created if the database has none such), `subCategory` (its comment), `amount`, one of three
recurrences, and an optional span:

| recurrence | means |
| --- | --- |
| `month` + `monthDay` | once a year, on that date |
| `day` | once a month, on that day |
| `dayOfWeek` | once a week, Monday = 0 … Sunday = 6 |

Exactly one of the three, which the record's constructor enforces. `startDate` is inclusive and
`endDate` **exclusive** — the file itself says so, writing a figure that changed as two lines whose
spans meet on one date (a salary ending `2025-08-01` followed by its replacement starting
`2025-08-01`). A day of the month a month is too short for is taken as that month's last day rather
than skipped, so a charge made on the 31st still falls due in February.

**No correction is ever placed on a weekend.** One falling due on a Saturday or a Sunday is placed
on the Friday before (`CorrectionDefinition#placementsBetween`, over the plain recurrence
`occurrencesBetween`), nothing being booked at the weekend. Which line an occurrence belongs to is
still decided by the date it falls due on — a salary changing on a Saturday the 1st pays the new
figure, on the Friday the 31st — while the projected range is applied to the date it is placed on:
a weekend just past the horizon lands on its last Friday, and one whose Friday is inside the buffer
is not placed (an earlier run, made while that Friday was still outside it, placed it there).

Unknown fields are rejected rather than ignored: a misspelled `dayOfMonth` would leave the line with no recurrence at all, and
a silently dropped salary is worse than a rejected file. The whole file is parsed before a row is
written, and a rejected one names the line at fault in Hungarian, which the browser shows verbatim
in a toast (as with `ExcelImportException`).

*Re-running.* Every day a run rewrites is rebuilt whole: **all** of that day's corrections are
deleted first (`findByDailyBalanceIdIn`, deleted through the persistence context so Hibernate clears
the pairing join rows SQLite would not cascade), then written again from the file. Not just the ones
an earlier run wrote — a day whose balance is worked out again from nothing must not keep a
correction that neither the new figure nor the file accounts for, and this is what clears the stale
CashCounter forecast the legacy import left on the days ahead. Days the projection reads rather than
writes, and every day inside the buffer, are left alone entirely.

`corrections.generated` (V5) marks a correction the projection wrote, as against one a person
entered. It is no longer what the deletion keys on — the buffer is what protects hand-made rows —
but the day panel shows generated corrections as **ELŐREJELZETT**, since the next run replaces them
and an edit made to one would not survive it.

**Recalculating the balances**: a day's balance is the day before's plus what the day moved by,
all the way down the table, so a change to one day's movement is a change to every balance after
it. `BalanceRecalculationService` (in `dailybalance`, beside `ExpectedMovement` and
`UnpairedSpendService`, which it reads) is the one thing that works them out again, and three kinds
of edit call it inside their own transaction, so a write that lands and a recalculation that does
not cannot leave the figures saying something no rule accounts for:

- **every write to a correction** — added, rewritten, paired, unpaired, moved to another day,
  brought forward onto a transaction, deleted. All but the first and the last go through
  `DailyBalanceService#editCorrection`, which is where the call sits for them.
- **an import that stored anything**, at the end of `ExcelImportService`, after the days it wrote
  to are settled. This is where those days' balances come from at all: an export holds movements
  and no balances. The rows are also the history a projection is averaged over. A file every row of
  which was already held changes neither and recalculates nothing.
- **a day ticked reviewed or unticked**, which decides whether the day's own forecast is added to
  what it moved by (see *Unpaired spend*), and whether the week ending on that day may be sampled as
  history, and so what every day after it not yet reviewed is expected to cost.

**A reviewed day is not an anchor.** The tick makes a day take no further edit — no correction, no
pairing, no category picker — and makes it move by what was booked to it alone, its forecast no
longer added, even were it still flagged `predicted`. It does not pin the balance: a reviewed day's figure is
worked out like any other, so an edit made before it (on a day unticked to take it) reaches it and
every day after. That was the user's decision; a tick that pinned the figure left every day after
an edit standing at its old balance, with nothing to say the two no longer added up.

*What a day moves by* is *the figure the day list shows in its last column, plus what the day's
corrections add*. The first half is `UnpairedSpendService`'s pair of readings (see *Unpaired
spend*): a day's transactions less what the corrections claiming any of them are worth, with its
`ExpectedMovement` added on top until it is reviewed — on a projected day, which has no transactions,
the forecast is all there is. Adding the corrections
back on top means a settled day moves by **its transactions plus whatever corrections claim none of
them** — which is exactly what a correction is, a manual adjustment unless it is paired, and then
only a re-filing of money the transactions already account for. A paired correction therefore
cannot move a balance twice, and the step from one row's balance to the next is the figure the row
itself names.

*The walk* runs over every day stored, and **no buffer applies**: the buffer is there to stop a
projection run deleting a hand-entered correction, and those are entered on the days just ahead, so
a recalculation that stopped short of them would never count them. It rewrites days and never
creates one — the horizon and the recurring movements to fill it with come out of a predictions
file, which is the projection's business. Two kinds of day are read rather than written, each of
them then the figure the days after it build on: one whose **`balanceSetManually`** is set
(somebody's own figure), and the **earliest day stored** — nothing precedes it to build its own
figure on, what the account opened at not being in the database. Only the days whose figure
actually moved are saved.

The consequence worth knowing: the whole history is the transactions and corrections added up, so
where the record of a stretch is incomplete, the balances after it drift from what the bank said
until the next `balanceSetManually` day resets them. In the real database the CashCounter history
adds up exactly from 2021-06-01 (a manual day) on; before it, 2020 to mid-2021 is short of
transactions in places and its figures are rewritten by tens of thousands.

The corrections are added up by `CorrectionRepository#sumAmountsPerDay`, grouped over the whole
table as every per-day total here is. It leaves out the ones marked **only move**: such a
correction is not new money, only money the day already holds filed under another category, which
is what the form that writes one says of it. **Unless it claims transactions**: the first half has
every paired correction taken off already, flag or no flag, so leaving one out here would take its
transaction's money off the day altogether. The CashCounter import's savings transfers are paired
only-move corrections, and before this each one was a whole transfer missing from every balance
after it (millions, on the real database).

One thing is duplicated on purpose. `BalancePredictionService` works out what a projected day moves
by inside its own walk, from the definitions it is writing rather than from the corrections already
stored — which comes to the same thing, since the day's corrections after a rewrite are exactly
those. The two rewrite different days (that one the predicted ones past the buffer, this one every
day) but they have to agree on the figure.

**Savings**: `saving` holds what is put by *outside* the bank account the rest of this database
tracks — a bond, a deposit, cash in a drawer. Nothing books a transaction for such money, so it
reaches no `DailyBalance`; what is stored instead is one row per amount over the span of days it
counted for (`from`, optional `to`, `amount`, `comment`), and only the balance curve adds it in.
The month list is an account of the account, where a figure nothing was booked for would not
belong.

`from` is inclusive and **`to` exclusive**, so a figure that changed is two rows whose spans meet
on one date — which is exactly how the legacy export writes a climbing ladder of savings, and what
the predictions file means by its own `endDate`. A null `to` is the figure still standing, counting
from its start onwards forever; a span whose end is not after its start covers no day at all and is
refused rather than stored. Overlapping spans are *not* refused: two savings held at once (a bond
beside a deposit) are two rows over the same days, and a day's figure is their sum. A day no span
covers is worth nought — a gap between two savings is a day nothing was put by, not a day to carry
the figure before it forward.

The columns are `from_date`/`to_date` (`from` and `to` being reserved words) and there is no index
on either: nothing queries them by date. `GET /api/savings` answers the whole table, earliest span
first, and the spans are applied in memory — there are a few dozen rows at most, the curve needs a
year of days answered at once, and this keeps savings away from SQLite's text-stored dates, where a
range comparison has to be written with care.

The table is edited from a modal opened by the money-box button at the foot of the rail
(`savings/savings-dialog.component`), last of the four and apart from the three above it: those are
the account's own errands in the order one comes to them, while this is money no import brings in.
One form writes a saving whether it is new (`POST`) or already stored (`PUT …/{id}`, all four
fields, as the correction form does it), the pencil at the end of a row filling it from that row
and marking the row as the one a save will overwrite. The list is not reloaded after a write: a new
row is appended and an edited one replaces itself, the sort then carrying it to its place among the
spans. A span covering no day disables the button and says why, rather than being refused by the
server after the fact. Every write goes through `DataRefreshService` — the curve is on another
page, and these figures are part of what it draws.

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

**Which months the list shows** is picked beside the page's own heading, as a start and an end
month (`<input type="month">`, so both hold a `YYYY-MM` key — the same string `month.util` builds
the list from, and nothing is converted between the two). The range is whole months either way:
the start month's first day through the end month's last, which is what the line under the heading
names and what the one `GET /api/daily-balances` asks for.

Nothing is stored. The pickers open on the current month less two through the current month plus
one, every visit — a picked range lasts as long as the page does, and reloading gets the default
back. A draft only reaches the list when **Alkalmaz** is pressed (or Enter in either picker, the
form's own submit), and a range that cannot be shown says why in Hungarian and disables the button
rather than being quietly corrected: an end before the start, an emptied picker, or more than
`MAX_MONTHS` at once — every month in the range is a rendered row whether or not it is expanded,
so that last one is the page's limit and not the data's. Pressing the button on the range already
on show re-reads nothing.

The open months and the selected day are signals of their own, so a new range leaves them alone:
a month outside it is simply not rendered and comes back open if the range reaches it again, and
the panel falls back to its placeholder when the selected day drops out of range.

A day row runs date, balance, review checkbox, unpaired spend, details arrow. The spend column is
right-aligned where the balance beside it is left-aligned — it is the one figures are scanned down
the list and compared — and it renders a dash rather than "0 Ft" for a day that spent nothing,
quiet days being most of the list. A predicted day's figure is italic and muted, as its balance is.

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

A transaction's **category is picked from the panel**, in the cell that used to only name it
(`PUT /api/transactions/{id}/category`, the name or `null`, answering with the stored row). It is
written as soon as it is chosen -- one field, nothing else on the row to save alongside it -- and
the day is not reloaded: filing moves no money, so neither the balance nor the unpaired spend can
have changed. The row does move, to its place in the category order the list is sorted by. A
**reviewed day is offered no picker**, as it takes no other edit the panel offers: the day was
gone over, and what its rows are filed under was settled with it. The server refuses one too,
where the rule cannot be got round. What still re-files a settled day's rows is a matching rule
added later, reaching back over every uncategorised transaction whatever day it sits on -- the
rules table catching up with itself rather than one day being edited. The pickers are also held
back until the categories arrive, and if they never do: one that did not yet hold the category a
row carries would show that row as filed under nothing, so until then -- and after a failed load,
which offers a retry -- the cell reads as plain text, as it does on a settled day. A category the
table no longer holds is offered too, for the row that carries it.

The **pairing listbox offers a narrowed list**: of the day's transactions, the ones filed under
the correction's own category -- a pairing says the money the correction names is that
transaction's, so the two are filed alike -- and, of those, the ones the day's corrections do not
already claim the whole of. What is claimed is counted by amount rather than by row, as spending
is everywhere else (see *Unpaired spend*): a correction worth less than what it points at leaves
the remainder there to be claimed, and one pointing at several transactions claims of each its
share of their sum. A correction the filter leaves nothing for draws no listbox at all, as a
settled or a predicted day does. The consequence to know is that a **cross-category pairing cannot
be made from the listbox** -- an "Egyéb" row a "Megtakarítás" correction accounts for has to be
filed under that category first, from the picker in the transactions table above, or claimed by a
correction written from that row's own button (below), which carries its claim whatever category
the form is left on. The listbox never stands one row tall, however few it offers: at that height
the browser draws a multiple select closed, reading "1 selected" over an empty selection.

**One form writes a correction, whether it is new or already stored**
(`correction-dialog.component`, a modal over the panel). The pencil at the end of a correction's
row opens it filled with that row (`PUT …/corrections/{id}`, the same four fields the POST takes,
answering with the stored row); the button in the day's summary opens the same form on nothing.
Both are offered on the days the delete button beside them is -- a settled day takes no edit, and
the server refuses one. The panel is not reloaded either way: a new row is appended and an edited
one replaces itself, the sort then carrying it to its place among the rows of its category, which
is where a changed category moves it to.

What a correction *claims* is no part of that form: pairing is edited in the panel, beside the
transactions it points at, and the write leaves it alone. The amount is taken as typed even on a
paired correction, where pairing had set it to the sum of what it claims -- a correction may be
worth less than what it points at, and the remainder is spending like any other (see *Unpaired
spend*). A generated correction is editable too, and stays generated: the next projection replaces
it either way, which is what the flag is there to say.

**The same form writes a correction against one transaction**, from the button at the end of that
transaction's row in the panel's lower table. It opens filled from the row -- its category and its
amount, the two things the transaction can answer for -- and names the row it will claim above the
fields. The comment is left to be typed: the bank's own wording is what the row beside it already
says, and what the field is for is what the money was actually for. Both filled fields stay
editable, and what is sent is what stands in them.

The claim travels with the fields in the one POST (`pairedTransactionIds`, the only request that
carries pairings alongside a correction's own fields) rather than as a second request pairing the
stored row. Two things follow. A correction is never left standing without the claim it was written
for. And the amount is the one typed -- unlike `PUT …/paired-transactions`, which carries no
amount and so stores the sum of what it claims (`Correction#setPairedTransactions`) -- so a
correction worth less than the transaction it points at can be written here, and a cross-category
one can be written here and nowhere else in the panel. An *edit* naming transactions is refused rather than
quietly ignored: pairing a stored correction is the panel's own job, and a caller that sent them
meant them stored. The button is offered on every row of an open day, one a correction already
claims included -- a transaction may be split across several -- and on none of a reviewed day's,
which takes no correction at all.

**That same form offers the corrections already standing further on**, and only that opening of it
does (`GET …/{date}/corrections/upcoming?category=…`): the list answers "was this transaction the
movement the projection already expected?", which is a question nothing but a transaction can
raise, so the day summary's own form shows none. What it lists are the corrections filed under the
**transaction's** category -- not the category left standing in the picker above -- on the days
**after** this one, oldest first. The day itself is left out: its own corrections are paired from
the panel, where they are already on screen. So are the rows a bring-forward could only fail on --
one already claiming transactions (those are its day's rows, and they do not travel with it) and
anything on a reviewed day -- so nothing is offered that the server would refuse. A transaction
filed under nothing matches no category and asks for nothing.

A **double click** on a row brings that correction back (`PUT …/{date}/corrections/{id}/claimed-transaction`,
addressed at the day it is being taken from, as every edit to a correction is): it is filed under
the transaction's day, claims the transaction, and comes to be worth what the transaction is worth
-- the projection's figure was an estimate of this movement and the transaction is what actually
happened. A single click does nothing, the row moving money the moment it is touched being a hard
thing to have touched by accident.

One request rather than a move and then a pairing, because half of it stored is a correction
standing on a day nobody chose it for. It is also the one gesture in the panel that writes nothing
the form holds: the correction being moved already says what it is for, so the stored row goes
straight back to the panel's list and the form closes with it. A refused one leaves the form as it
stands, a comment away from being written out by hand instead.

**The list reads its balances again after every write, and the panel does not.** A correction
written, edited, paired, moved or deleted has the server work out every balance afresh (see
*Recalculating the balances*), so what moved
is never only the row the edit was made on — and neither is it only the day it was made on. The panel says so and no more,
through a `balancesChanged` output, since it knows what became of the row and the figures are the
list's to draw; the list answers by re-reading the range it is showing. The tick on the review
checkbox and a correction dropped on a day row are the list's own writes and take the same route.

That read is **quiet** — no loading line, the rows staying where they are — because they are a
moment behind rather than missing, and swapping them for a status line would move the list under
the pointer that has just clicked in it. It is deliberately not a `DataRefreshService` refresh:
that is for writes made from the rail, off the page that shows their result, and it would have the
day panel reload the day it already knows.

For the same reason the panel's **summary reads the list's figures** — the balance and the
`becsült`/`kézi` chips, as the `ELLENŐRZÖTT` chip already read the list's reviewed flag. The day
the panel loaded is the snapshot it opened on, and a correction written from the panel moves that
very day's balance, so the summary would otherwise go on naming the figure the day had before.

The panel is reused as the selection moves, so it loads through an effect rather than
`ngOnInit`, and that effect deliberately keys on the day's *key* and its *reviewed flag* rather
than on the `DayEntry` object: those objects are rebuilt whenever any balance changes, so a review
tick anywhere else in the list must not re-request the open day — whereas one on the open day
itself changes which edits it may offer, so there the day is read again and the panel redrawn from
what came back.

What the panel *offers* on that day, though, is decided by the list's flag and not by the day it
loaded: a settled day takes no correction, no pairing and no category picker, and it is the
checkbox — set the moment it is ticked, rolled back if the write does not land — that says which
it is. The day the panel holds is a snapshot from before that tick, and a reload is not a
dependable way to replace it: the request is made alongside the write rather than after it, so it
can be answered from before the write committed, and a day ticked and unticked faster than the
panel can read it is never re-requested at all (the flag is back where it started, so nothing
changed to reload for). Going by the flag means none of that can leave the panel offering an edit
the server would refuse. The summary's **ELLENŐRZÖTT** chip reads the same flag, so the chip and
the buttons under it cannot say different things.

A correction is filed under another day by dragging it out of the panel onto a row of the month
list (`PUT …/corrections/{id}/day`). Only a correction that claims no transaction offers the grip:
its pairings are its own day's transactions, and those do not travel with it, so the server
refuses the move as well. The row is picked up by that grip rather than anywhere on the row, which
holds the pairing listbox and would otherwise fight the gesture for the same press.

The same move is made without the drag by the **»** button among the row's own operations, which
files the correction under the **next weekday** — the request and the rules are the drag's, so it
is offered on exactly the rows the grip is. Weekends are stepped over rather than landed on
(`nextWeekdayKey` in [month.util.ts](frontend/src/app/home/month.util.ts)): a Friday's correction
goes to the Monday, there being nothing booked in between. What the button cannot know beforehand
is the day it is aiming at — one the database holds no row for, or one already reviewed, is
refused, and says so in the panel like any other failed edit to that row.

**Pointer events, never HTML5 drag and drop.** The native kind froze the tab on this page the
instant a drag began — with one month expanded, no drag image of our own, and every other drag in
the same browser working — and it froze before an event reached the app, so there was nothing to
catch or work around. Nothing here sets `draggable`; if it comes back, so does the freeze. What
replaced it is smaller anyway: a press on the grip, a drag from the first movement past a few
pixels (a press that never moves is a click, and shading half the list under one is a flicker),
`pointerenter`/`pointerup` on the day rows, and Escape or a release anywhere else to abandon it.
The gesture is also the only kind a test can raise the way the browser does, which the drag events
never were.

The panel does no more than say which row is travelling, through
[correction-drag.service.ts](frontend/src/app/home/correction-drag.service.ts); from there the
gesture is the month list's, since the list owns the days a row can land on (a stored, unreviewed
day that is not the one it came from — every other row takes nothing). The list follows the
pointer, stores the move, and reports it back so the panel stops listing the row. Its window
listeners are added while a correction is in hand and not before: bound in the template they would
run change detection over the whole month list on every pointer move. The label that follows the
pointer is placed by writing to the element rather than through a signal, for the same reason, and
is hidden until that first placement rather than flashing at the corner of the screen.

**The balance curve** is the second page in the rail (`/chart`, `chart/balance-chart.component`),
under the home link and above the search button: the rail lists the places to go first and the
question one asks over whichever of them is on screen after them. It draws the stored daily
balances from a year back to a year ahead, over one `GET /api/daily-balances`, and that span is
fixed rather than picked — the view asks one question, where the balance has been and where it is
going, and the month list is where a chosen span is read. Like the month list it reloads through
`DataRefreshService`, a projection run being a rewrite of a year of exactly these balances.

**The savings are added to it, and to nothing else.** The page loads `GET /api/savings` beside the
balances, in one `forkJoin` — a day's figure is the two added, so a curve drawn from whichever
arrived first would be wrong until the other did — and `withSavings` turns each stored day into a
`DayFigure` carrying both what was held altogether and the savings alone. Either request failing
fails the load: a curve missing its savings is not a smaller answer but a different one. A figure
read off the balance line therefore will not match the month list's balance for that day, which is
why the line under the heading says so.

**Both figures are drawn, one over the other.** The balance line is the sum, and a second line
underneath it is the savings alone — the savings being a part of that sum and not a thing beside
it, the two are read against each other and the gap between them is what the account itself held.
The savings line has a colour of its own (`--success`) rather than a second style of the balance's,
and takes one stroke throughout: settled and predicted mean nothing to a saving, which is an amount
somebody says is held over a span of days rather than an account of what the bank did or a
projection of what it will do. It still breaks where the record has a gap, as the balance does. A
range with nothing put by anywhere draws no second line and names none — and neither line is made
to fit the other: the axis holds the band described below and is scrolled down to whatever falls
under it, so the savings (usually a long way under the balance) are read by scrolling to them
rather than by flattening the balance line to fit them both on screen at once.

The crosshair reads both lines at once — a marker on each, and the readout naming the savings under
the total ("ebből megtakarítás"), on every day of the line including the ones worth nought, a day
the savings ran out being exactly what one would look at the second line to find. The readout is
placed by its own height, which is why that height is a constant in the component rather than a
number in the template: at the foot of the plot a box measured one line short would have its last
line clipped.

The geometry is a pure function of the stored days and one measured box
([balance-chart.util.ts](frontend/src/app/chart/balance-chart.util.ts)), as the day panel's
connector is, so it is unit-tested without a browser; the component only measures, through a
`ResizeObserver`, and the SVG is drawn at whatever size that gives rather than scaled into a
`viewBox`, which would stretch the labels and the strokes with the plot.

What the drawing says, and why:

- **A stroke covers consecutive days of one kind and nothing else.** A gap in the record ends a
  run — drawing across it would invent the balances it spans — and so does the change from settled
  to predicted, which is what gives the projected days their own dashed, lighter stroke. The two
  meet on the settled run's last point, so the change reads as a change of stroke and not as a
  missing day. A day standing alone between two gaps is a line to itself, which under a round cap
  is a dot.
- **The value axis is a window onto the figures, not a band fitted to them.** It opens on the days
  **still to come** — from the lowest of them less 300 000 rounded down to the ten thousand, up to
  the highest rounded up to the hundred thousand — because what the curve is opened to find out is
  what the balance is about to do, drawn large enough to read a month's movement in. The year behind
  is drawn on the same axis and is generally nowhere near it, which is what the scrolling is for: a
  band fitted to a year and a half at once would flatten the part one came to look at, and a
  zero-based one would flatten all of it. (A range with nothing ahead of today — a database not yet
  projected — is framed by every day it does hold instead.) It is also why nothing is filled in
  under the curve: the area between the line and a floor that is not zero measures nothing.
- **The window scrolls down to nought and back, and no further either way.** Down, because nought is
  the floor a balance is read against and the one place worth stopping at; up, only as far as the
  band it opened on, whose top is the highest day the curve reaches. A view that already opens under
  nought (`initialValueWindow` leaves 300 000 of headroom, so a small balance does) is its own floor
  and does not scroll at all — what is on screen from the start is never scrolled out of reach. The
  wheel moves the band with the hand rather than by notches, the up and down arrows move it a tenth
  of a band (taken to the nearest gridline), and a gesture the window cannot take is left to the
  page rather than swallowed. A
  slim bar down the right says where the band sits in what can be reached; it is an indicator, not a
  control. What falls outside the window is drawn outside the plot and clipped to it — a day above
  or below is scrolled to, never squeezed in.
- **The gridlines are fixed figures, not fitted ones**: a labelled line every 1 000 000 and a fainter
  one every 100 000, so a height on the plot means the same thing wherever the view is scrolled to.
  Either is dropped where the band is too deep to fit it — the figures first (under 24 pixels apart),
  then the minor lines themselves (under 6) — the majors outlasting the minors. The zero rule is
  drawn whenever the window reaches it.
- **Month labels are dropped a whole stride at a time**, and only at a stride that divides twelve
  (1, 2, 3, 4, 6, 12, then whole years) — which is what keeps the same months named each year, and
  January always among them, however narrow the window.
- **A crosshair snapping to the nearest day** carries the readout, which follows it across the plot
  but keeps to the top (or the foot, when the curve is what the top holds) rather than riding the
  point and covering the line it is reading. The same reading is on the left and right arrow keys,
  announced in a live region under the chart: the figures are not held behind a pointer. (Up and
  down are the value axis's, above — there is no day above or below the one being read.)

Standalone Angular components (no NgModules), calling `/api/*` through injected
`HttpClient` services (`inject()`-style DI, e.g.
[transaction.service.ts](frontend/src/app/transactions/transaction.service.ts)). `ng serve` proxies
`/api` to the backend per `frontend/proxy.conf.json`; in production the same paths are served by
Spring Boot from the same origin, so no CORS configuration exists or is needed.
