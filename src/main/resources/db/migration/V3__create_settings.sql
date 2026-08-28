-- A single place for the app's own configuration: values a user of this installation may want to
-- change, as against the wiring in application.yml, which belongs to the deployment. One row per
-- setting, name and value both text -- callers parse the value into whatever shape they need.
--
-- "name"/"value" rather than "key"/"value": KEY is a reserved word in SQLite, and a column called
-- that would have to be quoted in every hand-written statement and mapped with an escaped
-- @Column name.

CREATE TABLE settings (
    name  TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- The account whose rows are taken out of a bank .xlsx export. One export can list several
-- accounts' movements; every row booked against another account is skipped. Read by
-- com.cashtracker.excelimport.ExcelImportService, which is where the name is declared.
INSERT INTO settings (name, value) VALUES ('excel-import.account-number', '1177353504210012');
