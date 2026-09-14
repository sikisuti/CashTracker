package com.cashtracker.legacyimport;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;

/**
 * Reads the legacy savings export: one JSON object per line, each an amount held over a span of
 * days.
 *
 * <p>Not a JSON document but a list of them, which is why it is read a line at a time rather than
 * handed to Jackson whole -- the same shape as the predictions file, and read the same way, down to
 * skipping blank lines and ones whose first non-space character is {@code #}, and to reading UTF-8
 * explicitly, the comments being Hungarian and the platform default on Windows not being UTF-8.
 *
 * <p>The whole file is parsed before the import writes anything, so a file with one bad line leaves
 * the database exactly as it was.
 *
 * <p>Only under the import profile, as the runner that calls it is: nothing in the running app
 * reads this file.
 */
@Component
@Profile("import-legacy")
class LegacySavingsReader {

    private static final String COMMENT_MARKER = "#";

    private final ObjectReader reader;

    LegacySavingsReader(ObjectMapper objectMapper) {
        // Read strictly: an unknown field here is a misspelled one, and a saving whose "amount"
        // was typed "ammount" would otherwise be stored as a span holding nothing.
        this.reader = objectMapper.readerFor(LegacySavingJson.class)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
    }

    List<LegacySavingJson> read(InputStream input) {
        List<LegacySavingJson> savings = new ArrayList<>();

        try (BufferedReader lines = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
            String line;
            int number = 0;
            while ((line = lines.readLine()) != null) {
                number++;
                String stripped = line.strip();
                if (stripped.isEmpty() || stripped.startsWith(COMMENT_MARKER)) {
                    continue;
                }

                savings.add(saving(stripped, number));
            }
        } catch (IOException | UncheckedIOException exception) {
            throw new IllegalArgumentException("The savings file cannot be read", exception);
        }

        return savings;
    }

    /**
     * One line as a saving, with everything that can go wrong -- malformed JSON, an unknown field, a
     * date that is not a date, a span ending before it begins -- reported as which line is at fault.
     */
    private LegacySavingJson saving(String line, int number) {
        LegacySavingJson parsed;
        try {
            parsed = reader.readValue(line);
        } catch (RuntimeException exception) {
            throw new IllegalArgumentException(
                    "Line " + number + " of the savings file is not a JSON object", exception);
        }

        try {
            check(parsed);
        } catch (IllegalArgumentException exception) {
            throw new IllegalArgumentException(
                    "Line " + number + " of the savings file is invalid: " + exception.getMessage(), exception);
        }

        return parsed;
    }

    /**
     * That the line says everything a saving needs, and that its span covers at least one day --
     * {@code to} being the first day the amount no longer counts, a row whose end is not after its
     * start counts nowhere and would look like the figure simply failed to show up.
     */
    private static void check(LegacySavingJson saving) {
        if (saving.amount() == null) {
            throw new IllegalArgumentException("'amount' is missing");
        }

        LocalDate from = date(saving.from(), "from");
        if (from == null) {
            throw new IllegalArgumentException("'from' is missing");
        }

        LocalDate to = date(saving.to(), "to");
        if (to != null && !to.isAfter(from)) {
            throw new IllegalArgumentException("'to' (" + to + ") is not after 'from' (" + from + ")");
        }
    }

    /** The date a field holds, or null when it holds nothing -- which only {@code to} may. */
    static LocalDate date(String value, String field) {
        if (value == null || value.isBlank()) {
            return null;
        }

        try {
            return LocalDate.parse(value);
        } catch (DateTimeParseException exception) {
            throw new IllegalArgumentException("'" + field + "' is not a date: '" + value + "'");
        }
    }
}
