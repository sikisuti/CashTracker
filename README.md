# CashTracker

A personal financial transaction tracker: a Spring Boot backend backed by SQLite, serving an
Angular single-page frontend as static resources from the same jar.

## Stack

- **Backend**: Java 21, Spring Boot 4.1 (Web, Data JPA, Flyway), SQLite via the `xerial` JDBC
  driver + Hibernate's community SQLite dialect.
- **Frontend**: Angular 21, served through `HttpClient` against `/api/*`.
- **Build**: Maven drives the whole pipeline — `frontend-maven-plugin` installs Node/npm and runs
  `ng build`, then `maven-resources-plugin` copies the Angular output into
  `src/main/resources/static` so Spring Boot serves it directly.

## Running

```bash
mvn spring-boot:run
```

This builds the frontend and starts the backend on `http://localhost:8090`.

For frontend-only development with hot reload, run the Angular dev server separately; it proxies
`/api` requests to the backend (see `frontend/proxy.conf.json`):

```bash
cd frontend
npm start
```

The backend must be running separately (`mvn spring-boot:run`) for the proxy to have something to
talk to.

## Installing

```powershell
powershell -ExecutionPolicy Bypass -File deploy\build-dist.ps1 -InstallTo C:\Apps\CashTracker
```

This builds `target\dist\CashTracker` (and a zip of it): the app, its own Java runtime, and two
launchers. `-InstallTo` then installs it into the given folder — the next build wipes `target\`, so
the app is not meant to run from there. Put shortcuts to the launchers where you like:

- **Start CashTracker.cmd** starts the app in the background and opens it in the default browser
  once it is up (or just opens it, if it is running already).
- **Stop CashTracker.cmd** shuts it down.

The app listens on `http://localhost:8090`, from this machine only, and logs to the folder's
`logs\`. To upgrade, run the same command again: if the installed app is running it is stopped,
its program files are replaced and it is started again. Its `config\` and `logs\` are kept — when
the build brings a different `config\application.yml`, it lands beside yours as
`application.yml.new` — and the first start of a new version backs the database up to
`~/.cashtracker/backups` first. A folder that holds anything other than an installation is
refused. The build uses the JDK in `JAVA_HOME` unless given `-JdkHome`, and `-SkipTests` skips
the tests.

## Database

SQLite database file lives at `~/.cashtracker/cashtracker.db` and is created/migrated
automatically by Flyway on startup (migrations in `src/main/resources/db/migration`).

## Legacy data import

A one-off `import-legacy` Spring profile loads a legacy CashCounter JSON export, replacing all
existing category/daily-balance/transaction/correction data:

```bash
java -jar target/cashtracker-0.0.1-SNAPSHOT.jar --spring.profiles.active=import-legacy --legacy.import.path="C:\path\to\export.json"
```

The existing database file is backed up (timestamped `.bak-*` copy) before the import runs.

A second, optional file brings in the savings — amounts held outside the bank account the app
tracks, which the balance curve adds to each day it covers:

```bash
java -jar target/cashtracker-0.0.1-SNAPSHOT.jar --spring.profiles.active=import-legacy --legacy.import.path="C:\path\to\export.json" --legacy.import.savings-path="C:\path\to\savings.jsn"
```

The savings file holds one JSON object per line (blank lines and `#` comments are skipped):

```json
{"from":"2021-08-17","to":"2021-09-01","amount":100000,"comment":"Megtakarítás"}
{"from":"2026-08-27","amount":6000000,"comment":"Megtakarítás"}
```

`from` is inclusive and `to` **exclusive** — the first day the amount no longer counts — so a
figure that changed is two lines whose spans meet on one date. A line with no `to` is the amount
still standing, counting from its start onwards. Given, the file replaces the whole savings table;
left off, savings are left untouched. Both files are read before either is stored, so a bad line
leaves the database exactly as it was.
