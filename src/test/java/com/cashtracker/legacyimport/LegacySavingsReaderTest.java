package com.cashtracker.legacyimport;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

class LegacySavingsReaderTest {

    private final LegacySavingsReader reader = new LegacySavingsReader(new ObjectMapper());

    private List<LegacySavingJson> read(String... lines) {
        return reader.read(new ByteArrayInputStream(
                String.join("\n", lines).getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void readsOneSavingPerLine() {
        List<LegacySavingJson> savings = read(
                "{\"from\":\"2021-08-17\",\"to\":\"2021-09-01\",\"amount\":100000,\"comment\":\"Megtakarítás\"}",
                "{\"from\":\"2026-08-27\",\"amount\":6000000,\"comment\":\"Megtakarítás\"}");

        assertThat(savings).containsExactly(
                new LegacySavingJson("2021-08-17", "2021-09-01", 100_000L, "Megtakarítás"),
                // The figure still standing: no "to" at all, which is what counts forever.
                new LegacySavingJson("2026-08-27", null, 6_000_000L, "Megtakarítás"));
    }

    @Test
    void passesOverBlankLinesAndComments() {
        assertThat(read(
                "# a megtakarítások",
                "",
                "   ",
                "{\"from\":\"2026-08-27\",\"amount\":6000000,\"comment\":\"Megtakarítás\"}"))
                .hasSize(1);
    }

    @Test
    void keepsAccentedHungarianTextAsUtf8() {
        assertThat(read("{\"from\":\"2020-05-22\",\"amount\":5000000,\"comment\":\"Magyar állampapír\"}"))
                .singleElement()
                .extracting(LegacySavingJson::comment)
                .isEqualTo("Magyar állampapír");
    }

    /** An empty file is not an error: it says there were no savings, which is a thing to import. */
    @Test
    void readsAnEmptyFileAsNoSavings() {
        assertThat(read("", "# semmi")).isEmpty();
    }

    @Test
    void namesTheLineThatIsNotAJsonObject() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> read(
                        "{\"from\":\"2026-08-27\",\"amount\":1}",
                        "nem json"))
                .withMessageContaining("Line 2");
    }

    /** A misspelled field would otherwise store a span holding nothing. */
    @Test
    void refusesAnUnknownField() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> read("{\"from\":\"2026-08-27\",\"ammount\":6000000}"))
                .withMessageContaining("Line 1");
    }

    @Test
    void refusesALineWithNoAmountOrNoStart() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> read("{\"from\":\"2026-08-27\"}"))
                .withMessageContaining("'amount' is missing");

        assertThatIllegalArgumentException()
                .isThrownBy(() -> read("{\"amount\":1000}"))
                .withMessageContaining("'from' is missing");
    }

    @Test
    void refusesADateThatIsNotOne() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> read("{\"from\":\"2026-08-32\",\"amount\":1000}"))
                .withMessageContaining("'from' is not a date");
    }

    /** The end is the first day the amount no longer counts, so it has to be after the start. */
    @Test
    void refusesASpanThatCoversNoDay() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> read(
                        "{\"from\":\"2026-08-27\",\"to\":\"2026-08-27\",\"amount\":1000}"))
                .withMessageContaining("is not after");
    }
}
