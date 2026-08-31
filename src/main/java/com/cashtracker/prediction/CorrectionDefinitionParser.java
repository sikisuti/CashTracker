package com.cashtracker.prediction;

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
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;

/**
 * Reads a predictions file: one JSON object per line, each describing a correction that recurs.
 *
 * <p>Not a JSON document but a list of them, which is why it is read a line at a time rather than
 * handed to Jackson whole. Blank lines and lines whose first non-space character is {@code #} are
 * comments and are passed over -- the file is written and edited by hand, and its sections are
 * labelled.
 *
 * <p>Read as UTF-8. The categories and comments are Hungarian and full of accented characters, and
 * the platform default encoding on Windows is not UTF-8.
 *
 * <p>The whole file is parsed before the caller writes anything, so a file with one bad line
 * changes nothing rather than leaving half a year of corrections behind.
 */
@Component
public class CorrectionDefinitionParser {

    private static final String COMMENT_MARKER = "#";

    private final ObjectReader reader;

    public CorrectionDefinitionParser(ObjectMapper objectMapper) {
        // Read strictly, whatever the shared mapper is configured to do elsewhere: an unknown field
        // here means a misspelled one, and the line it is on would otherwise be quietly wrong.
        this.reader = objectMapper.readerFor(Line.class)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
    }

    public List<CorrectionDefinition> parse(InputStream input) {
        List<CorrectionDefinition> definitions = new ArrayList<>();

        try (BufferedReader lines = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
            String line;
            int number = 0;
            while ((line = lines.readLine()) != null) {
                number++;
                String stripped = line.strip();
                if (stripped.isEmpty() || stripped.startsWith(COMMENT_MARKER)) {
                    continue;
                }

                definitions.add(definition(stripped, number));
            }
        } catch (IOException | UncheckedIOException exception) {
            throw new PredictionFileException("A feltöltött fájl nem olvasható.", exception);
        }

        if (definitions.isEmpty()) {
            throw new PredictionFileException("A fájl egyetlen korrekció-definíciót sem tartalmaz.");
        }

        return definitions;
    }

    /**
     * One line as a definition. Everything that can go wrong -- malformed JSON, an unknown field, a
     * date that is not a date, a line naming no recurrence -- becomes one message saying which line
     * is at fault, since that is what the user needs to go and fix.
     */
    private CorrectionDefinition definition(String line, int number) {
        Line parsed;
        try {
            parsed = reader.readValue(line);
        } catch (RuntimeException exception) {
            throw new PredictionFileException(
                    "A fájl " + number + ". sora nem értelmezhető JSON objektum.", exception);
        }

        try {
            return new CorrectionDefinition(
                    parsed.category(),
                    parsed.subCategory(),
                    parsed.month(),
                    parsed.monthDay(),
                    parsed.day(),
                    dayOfWeek(parsed.dayOfWeek()),
                    amount(parsed.amount()),
                    date(parsed.startDate()),
                    date(parsed.endDate()));
        } catch (IllegalArgumentException exception) {
            throw new PredictionFileException(
                    "A fájl " + number + ". sora hibás: " + exception.getMessage() + ".", exception);
        }
    }

    /**
     * The file counts the week from Monday and from zero: 0 is Monday, 1 Tuesday, and so on to 6
     * for Sunday. {@link DayOfWeek} counts the same days in the same order but from one, so every
     * value shifts up by one.
     */
    private static DayOfWeek dayOfWeek(Integer dayOfWeek) {
        if (dayOfWeek == null) {
            return null;
        }
        if (dayOfWeek < 0 || dayOfWeek > 6) {
            throw new IllegalArgumentException("a 'dayOfWeek' 0 (hétfő) és 6 (vasárnap) közötti lehet");
        }
        return DayOfWeek.of(dayOfWeek + 1);
    }

    /** Required, and distinguished from a line that says nothing about it -- unlike a bare zero. */
    private static long amount(Long amount) {
        if (amount == null) {
            throw new IllegalArgumentException("hiányzik az 'amount'");
        }
        return amount;
    }

    private static LocalDate date(String value) {
        if (value == null) {
            return null;
        }
        try {
            return LocalDate.parse(value);
        } catch (DateTimeParseException exception) {
            throw new IllegalArgumentException("nem értelmezhető dátum: '" + value + "'");
        }
    }

    /**
     * One line as the file writes it, before anything is checked. Every field is boxed so a missing
     * one reads as absent rather than as zero, and {@code month} is deliberately read as a number
     * even where the file quotes it ({@code "month":"10"}), which it does in places.
     */
    record Line(
            String category,
            String subCategory,
            Integer month,
            Integer monthDay,
            Integer day,
            Integer dayOfWeek,
            Long amount,
            String startDate,
            String endDate) {
    }
}
