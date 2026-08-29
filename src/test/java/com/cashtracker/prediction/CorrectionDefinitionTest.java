package com.cashtracker.prediction;

import org.junit.jupiter.api.Test;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

class CorrectionDefinitionTest {

    private static final LocalDate FROM = LocalDate.of(2026, 1, 1);
    private static final LocalDate TO = LocalDate.of(2026, 12, 31);

    private static CorrectionDefinition monthly(int day, LocalDate start, LocalDate endExclusive) {
        return new CorrectionDefinition("Hitel", "Autó lízing", null, null, day, null, -61915,
                start, endExclusive);
    }

    private static CorrectionDefinition yearly(int month, int monthDay, LocalDate start, LocalDate endExclusive) {
        return new CorrectionDefinition("Autó", "Kia CASCO", month, monthDay, null, null, -320000,
                start, endExclusive);
    }

    private static CorrectionDefinition weekly(DayOfWeek dayOfWeek, LocalDate start, LocalDate endExclusive) {
        return new CorrectionDefinition("Üzemanyag", "Tankolás", null, null, null, dayOfWeek, -30000,
                start, endExclusive);
    }

    @Test
    void repeatsAMonthlyDefinitionOnThatDayOfEveryMonth() {
        assertThat(monthly(8, null, null).occurrencesBetween(FROM, LocalDate.of(2026, 3, 31)))
                .containsExactly(
                        LocalDate.of(2026, 1, 8),
                        LocalDate.of(2026, 2, 8),
                        LocalDate.of(2026, 3, 8));
    }

    @Test
    void repeatsAYearlyDefinitionOnceInItsOwnMonth() {
        assertThat(yearly(7, 15, null, null).occurrencesBetween(FROM, LocalDate.of(2027, 12, 31)))
                .containsExactly(LocalDate.of(2026, 7, 15), LocalDate.of(2027, 7, 15));
    }

    @Test
    void repeatsAWeeklyDefinitionOnThatWeekdayFromTheFirstOneInRange() {
        // 2026-01-01 is a Thursday, so a Thursday line starts on the range's own first day.
        assertThat(weekly(DayOfWeek.THURSDAY, null, null).occurrencesBetween(FROM, LocalDate.of(2026, 1, 21)))
                .containsExactly(
                        LocalDate.of(2026, 1, 1),
                        LocalDate.of(2026, 1, 8),
                        LocalDate.of(2026, 1, 15));
    }

    @Test
    void startsAWeeklyDefinitionAtTheFirstMatchingWeekdayAfterTheRangeBegins() {
        assertThat(weekly(DayOfWeek.MONDAY, null, null).occurrencesBetween(FROM, LocalDate.of(2026, 1, 14)))
                .containsExactly(LocalDate.of(2026, 1, 5), LocalDate.of(2026, 1, 12));
    }

    /** A monthly charge on the 31st still falls due in a month that has no 31st. */
    @Test
    void takesADayOfMonthTheMonthIsTooShortForAsItsLastDay() {
        assertThat(monthly(31, null, null).occurrencesBetween(LocalDate.of(2026, 2, 1), LocalDate.of(2026, 4, 30)))
                .containsExactly(
                        LocalDate.of(2026, 2, 28),
                        LocalDate.of(2026, 3, 31),
                        LocalDate.of(2026, 4, 30));
    }

    @Test
    void takesTheTwentyNinthOfFebruaryAsTheTwentyEighthInACommonYear() {
        assertThat(yearly(2, 29, null, null).occurrencesBetween(FROM, TO))
                .containsExactly(LocalDate.of(2026, 2, 28));
    }

    @Test
    void startsNoEarlierThanItsOwnStartDate() {
        assertThat(monthly(8, LocalDate.of(2026, 3, 1), null).occurrencesBetween(FROM, LocalDate.of(2026, 4, 30)))
                .containsExactly(LocalDate.of(2026, 3, 8), LocalDate.of(2026, 4, 8));
    }

    /**
     * The end is exclusive, which is what lets the file write a changed figure as two lines meeting
     * on one date: a salary ending 2026-04-01 and its replacement starting 2026-04-01.
     */
    @Test
    void treatsTheEndDateAsTheFirstDayItNoLongerFallsOn() {
        assertThat(monthly(1, null, LocalDate.of(2026, 4, 1)).occurrencesBetween(FROM, TO))
                .containsExactly(
                        LocalDate.of(2026, 1, 1),
                        LocalDate.of(2026, 2, 1),
                        LocalDate.of(2026, 3, 1));
    }

    @Test
    void handsBackNothingWhenItsSpanFallsWhollyOutsideTheRange() {
        assertThat(monthly(8, LocalDate.of(2018, 11, 1), LocalDate.of(2019, 5, 1)).occurrencesBetween(FROM, TO))
                .isEmpty();
    }

    @Test
    void handsBackNothingWhenTheRangeIsInverted() {
        assertThat(monthly(8, null, null).occurrencesBetween(TO, FROM)).isEmpty();
    }

    @Test
    void rejectsALineNamingNoRecurrenceAtAll() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new CorrectionDefinition("Hitel", "Autó", null, null, null, null, -1, null, null))
                .withMessageContaining("pontosan egy ismétlődést");
    }

    @Test
    void rejectsALineNamingTwoRecurrences() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new CorrectionDefinition(
                        "Hitel", "Autó", 7, 15, 8, null, -1, null, null))
                .withMessageContaining("pontosan egy ismétlődést");
    }

    @Test
    void rejectsAMonthWithoutItsDayAndADayWithoutItsMonth() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new CorrectionDefinition("Autó", "Kia", 7, null, null, null, -1, null, null))
                .withMessageContaining("csak együtt");
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new CorrectionDefinition("Autó", "Kia", null, 15, null, null, -1, null, null))
                .withMessageContaining("csak együtt");
    }

    @Test
    void rejectsAMissingCategoryOrComment() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new CorrectionDefinition(" ", "Autó", null, null, 8, null, -1, null, null))
                .withMessageContaining("category");
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new CorrectionDefinition("Hitel", null, null, null, 8, null, -1, null, null))
                .withMessageContaining("subCategory");
    }

    @Test
    void rejectsAMonthOrDayOutsideItsRange() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new CorrectionDefinition("Autó", "Kia", 13, 15, null, null, -1, null, null));
        assertThatIllegalArgumentException()
                .isThrownBy(() -> new CorrectionDefinition("Hitel", "Autó", null, null, 32, null, -1, null, null));
    }

    @Test
    void rejectsAStartDateThatIsNotBeforeTheEndDate() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> monthly(8, LocalDate.of(2026, 5, 1), LocalDate.of(2026, 5, 1)))
                .withMessageContaining("startDate");
    }

    /** Together: the file's own "Kulcs kuka" pattern -- one line per quarter, same day. */
    @Test
    void placesFourQuarterlyLinesOnTheirOwnMonths() {
        List<LocalDate> dates = List.of(2, 5, 8, 11).stream()
                .flatMap(month -> yearly(month, 7, null, null).occurrencesBetween(FROM, TO).stream())
                .toList();

        assertThat(dates).containsExactly(
                LocalDate.of(2026, 2, 7),
                LocalDate.of(2026, 5, 7),
                LocalDate.of(2026, 8, 7),
                LocalDate.of(2026, 11, 7));
    }
}
