package com.cashtracker.prediction;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;

class CorrectionDefinitionParserTest {

    private final CorrectionDefinitionParser parser = new CorrectionDefinitionParser(new ObjectMapper());

    private List<CorrectionDefinition> parse(String... lines) {
        return parser.parse(new ByteArrayInputStream(
                String.join("\n", lines).getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void readsOneDefinitionPerLine() {
        List<CorrectionDefinition> definitions = parse(
                "{\"category\":\"Siki bér\",\"subCategory\":\"Siki bér\",\"day\":10,\"amount\":1078446,"
                        + "\"startDate\":\"2026-07-01\"}",
                "{\"category\":\"Hitel\",\"subCategory\":\"Autó lízing\",\"day\":28,\"amount\":-61915,"
                        + "\"startDate\":\"2021-08-01\",\"endDate\":\"2026-09-01\"}");

        assertThat(definitions).containsExactly(
                new CorrectionDefinition("Siki bér", "Siki bér", null, null, 10, null, 1078446,
                        LocalDate.of(2026, 7, 1), null),
                new CorrectionDefinition("Hitel", "Autó lízing", null, null, 28, null, -61915,
                        LocalDate.of(2021, 8, 1), LocalDate.of(2026, 9, 1)));
    }

    @Test
    void keepsAccentedHungarianTextAsUtf8() {
        assertThat(parse("{\"category\":\"Üzemanyag\",\"subCategory\":\"Tankolás\",\"dayOfWeek\":4,"
                + "\"amount\":-30000}"))
                .singleElement()
                .satisfies(definition -> {
                    assertThat(definition.category()).isEqualTo("Üzemanyag");
                    assertThat(definition.comment()).isEqualTo("Tankolás");
                });
    }

    @Test
    void readsDayOfWeekAsMondayThroughSundayCountedFromZero() {
        assertThat(parse("{\"category\":\"Ruházat\",\"subCategory\":\"Ruha\",\"dayOfWeek\":4,\"amount\":-10000}"))
                .singleElement()
                .extracting(CorrectionDefinition::dayOfWeek)
                .isEqualTo(DayOfWeek.FRIDAY);
    }

    /** The whole week, since the file counts from zero where {@link DayOfWeek} counts from one. */
    @Test
    void readsEveryWeekdayNumberTheFileCanCarry() {
        assertThat(List.of(0, 1, 2, 3, 4, 5, 6).stream().map(this::weekdayFor).toList())
                .containsExactly(
                        DayOfWeek.MONDAY,
                        DayOfWeek.TUESDAY,
                        DayOfWeek.WEDNESDAY,
                        DayOfWeek.THURSDAY,
                        DayOfWeek.FRIDAY,
                        DayOfWeek.SATURDAY,
                        DayOfWeek.SUNDAY);
    }

    private DayOfWeek weekdayFor(int dayOfWeek) {
        return parse("{\"category\":\"Kutya\",\"subCategory\":\"Kutya\",\"dayOfWeek\":" + dayOfWeek
                + ",\"amount\":-1}").getFirst().dayOfWeek();
    }

    /** The file quotes the month on some lines and not on others; both mean the same month. */
    @Test
    void readsAQuotedMonthAsANumber() {
        assertThat(parse("{\"category\":\"Kulcs rezsi\",\"subCategory\":\"Kulcs biztosítás\",\"month\":\"10\","
                + "\"monthDay\":15,\"amount\":-40000}"))
                .singleElement()
                .extracting(CorrectionDefinition::month)
                .isEqualTo(10);
    }

    @Test
    void passesOverCommentsAndBlankLines() {
        assertThat(parse(
                "# Bér",
                "",
                "   ",
                "  # indented comment",
                "{\"category\":\"Kutya\",\"subCategory\":\"Kutya\",\"day\":5,\"amount\":-50000}",
                "#{\"category\":\"Kikapcsolt\",\"subCategory\":\"Kikapcsolt\",\"day\":5,\"amount\":-1}"))
                .singleElement()
                .extracting(CorrectionDefinition::category)
                .isEqualTo("Kutya");
    }

    @Test
    void namesTheLineThatIsNotJson() {
        assertThatExceptionOfType(PredictionFileException.class)
                .isThrownBy(() -> parse(
                        "# Bér",
                        "{\"category\":\"Kutya\",\"subCategory\":\"Kutya\",\"day\":5,\"amount\":-50000}",
                        "{ nem json"))
                .withMessageContaining("3. sora");
    }

    @Test
    void namesTheLineWhoseFieldsDoNotDescribeARecurrence() {
        assertThatExceptionOfType(PredictionFileException.class)
                .isThrownBy(() -> parse("{\"category\":\"Kutya\",\"subCategory\":\"Kutya\",\"amount\":-50000}"))
                .withMessageContaining("1. sora hibás")
                .withMessageContaining("pontosan egy ismétlődést");
    }

    /** A misspelled field would otherwise leave the line describing something else entirely. */
    @Test
    void rejectsALineCarryingAFieldTheFormatDoesNotHave() {
        assertThatExceptionOfType(PredictionFileException.class)
                .isThrownBy(() -> parse("{\"category\":\"Kutya\",\"subCategory\":\"Kutya\",\"dayOfMonth\":5,"
                        + "\"amount\":-50000}"))
                .withMessageContaining("1. sora");
    }

    @Test
    void rejectsALineWithNoAmount() {
        assertThatExceptionOfType(PredictionFileException.class)
                .isThrownBy(() -> parse("{\"category\":\"Kutya\",\"subCategory\":\"Kutya\",\"day\":5}"))
                .withMessageContaining("amount");
    }

    @Test
    void rejectsALineWhoseDateIsNotADate() {
        assertThatExceptionOfType(PredictionFileException.class)
                .isThrownBy(() -> parse("{\"category\":\"Kutya\",\"subCategory\":\"Kutya\",\"day\":5,"
                        + "\"amount\":-1,\"startDate\":\"2026-13-01\"}"))
                .withMessageContaining("2026-13-01");
    }

    /** 7 is the one to guard: it is a weekday under {@link DayOfWeek} but off the end here. */
    @Test
    void rejectsADayOfWeekOutsideZeroToSix() {
        assertThatExceptionOfType(PredictionFileException.class)
                .isThrownBy(() -> parse("{\"category\":\"Kutya\",\"subCategory\":\"Kutya\",\"dayOfWeek\":7,"
                        + "\"amount\":-1}"))
                .withMessageContaining("dayOfWeek");
        assertThatExceptionOfType(PredictionFileException.class)
                .isThrownBy(() -> parse("{\"category\":\"Kutya\",\"subCategory\":\"Kutya\",\"dayOfWeek\":-1,"
                        + "\"amount\":-1}"))
                .withMessageContaining("dayOfWeek");
    }

    @Test
    void rejectsAFileHoldingNothingButComments() {
        assertThatExceptionOfType(PredictionFileException.class)
                .isThrownBy(() -> parse("# Bér", "", "# Hitel"))
                .withMessageContaining("egyetlen korrekció-definíciót sem");
    }
}
