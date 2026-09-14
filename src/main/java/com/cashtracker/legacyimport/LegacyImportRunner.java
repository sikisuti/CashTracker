package com.cashtracker.legacyimport;

import tools.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.CommandLineRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;

/**
 * Loads a legacy CashCounter JSON export into the app's SQLite database, replacing whatever is
 * there. Only active under the "import-legacy" profile so it never runs during normal startup.
 *
 * <p>Usage: {@code java -jar cashtracker.jar --spring.profiles.active=import-legacy
 * --legacy.import.path="C:\Apps\CashCounter\data - Copy.json"}, optionally with
 * {@code --legacy.import.savings-path="C:\Apps\CashCounter\savings.jsn"}.
 *
 * <p>The savings file is a second export, of the money held outside the account this database
 * tracks. It is optional: the account's own history says nothing about savings either way, so an
 * import without it leaves the savings table as it stands. Both files are read before either is
 * stored, and stored in one transaction, so a savings file with a bad line leaves the whole import
 * undone.
 *
 * <p>The app stops once this returns rather than staying up: the same profile switches off the web
 * server (see application.yml), so nothing holds the process open and the context closes on its
 * own. Nothing here calls {@code System.exit} -- an import that fails throws, which fails startup
 * and stops the app just the same, but with a non-zero exit code.
 */
@Component
@Profile("import-legacy")
class LegacyImportRunner implements CommandLineRunner {

    private static final String PATH_ARG_PREFIX = "--legacy.import.path=";
    private static final String SAVINGS_PATH_ARG_PREFIX = "--legacy.import.savings-path=";
    private static final Logger log = LoggerFactory.getLogger(LegacyImportRunner.class);

    private final ObjectMapper objectMapper;
    private final LegacyImportService importService;
    private final LegacySavingsReader savingsReader;

    @Value("${spring.datasource.url}")
    private String datasourceUrl;

    LegacyImportRunner(ObjectMapper objectMapper, LegacyImportService importService,
            LegacySavingsReader savingsReader) {
        this.objectMapper = objectMapper;
        this.importService = importService;
        this.savingsReader = savingsReader;
    }

    @Override
    public void run(String... args) throws IOException {
        String path = argument(args, PATH_ARG_PREFIX)
                .orElseThrow(() -> new IllegalArgumentException(
                        "Missing " + PATH_ARG_PREFIX + "<path to legacy export json> argument"));
        String savingsPath = argument(args, SAVINGS_PATH_ARG_PREFIX).orElse(null);

        backUpDatabaseFile();

        log.info("Reading legacy export from {}", path);
        LegacyExportJson export = objectMapper.readValue(new File(path), LegacyExportJson.class);

        // Both files are read before either is stored: a savings file with a bad line then costs
        // nothing, where reading it after the wipe would leave the database half replaced.
        List<LegacySavingJson> savings = readSavings(savingsPath);

        importService.importData(export, savings);

        log.info("Import complete, shutting down");
    }

    private static Optional<String> argument(String[] args, String prefix) {
        return Arrays.stream(args)
                .filter(arg -> arg.startsWith(prefix))
                .map(arg -> arg.substring(prefix.length()))
                .findFirst();
    }

    /** The savings file's lines, or null when no savings file was named. */
    private List<LegacySavingJson> readSavings(String savingsPath) throws IOException {
        if (savingsPath == null) {
            return null;
        }

        log.info("Reading legacy savings from {}", savingsPath);
        try (InputStream file = Files.newInputStream(Path.of(savingsPath))) {
            return savingsReader.read(file);
        }
    }

    private void backUpDatabaseFile() throws IOException {
        Path dbPath = Path.of(datasourceUrl.replaceFirst("^jdbc:sqlite:", "").replaceFirst("\\?.*$", ""));
        if (!Files.exists(dbPath)) {
            log.info("No existing database file at {}, skipping backup", dbPath);
            return;
        }

        String timestamp = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss").format(LocalDateTime.now());
        Path backupPath = dbPath.resolveSibling(dbPath.getFileName() + ".bak-" + timestamp);
        Files.copy(dbPath, backupPath);
        log.info("Backed up existing database to {}", backupPath);
    }
}
