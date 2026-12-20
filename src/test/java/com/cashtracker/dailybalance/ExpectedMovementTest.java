package com.cashtracker.dailybalance;

import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;

import static org.assertj.core.api.Assertions.assertThat;

class ExpectedMovementTest {

    private static final LocalDate DAY = LocalDate.of(2026, 9, 15);

    private final NavigableMap<LocalDate, DailyBalance> days = new TreeMap<>();
    private final Map<Long, Long> movements = new HashMap<>();
    private long nextId = 1;

    @Test
    void roundsTheAverageOfTheSamplesRatherThanTruncatingIt() {
        // Three samples of -10 000, -10 000 and -10 002 a day average -10 000.67: rounded that is
        // -10 001, where long division would have truncated it towards zero, to -10 000.
        reviewedWeek(DAY.minusMonths(1), -70_000);
        reviewedWeek(DAY.minusMonths(2), -70_000);
        reviewedWeek(DAY.minusMonths(3), -70_014);

        assertThat(ExpectedMovement.over(days, movements).on(DAY)).isEqualTo(-10_001);
    }

    @Test
    void roundsAnAverageHalfwayBetweenTwoFigures() {
        // -10 001 and -10 002 average -10 001.5, which Math.round takes upwards, to -10 001.
        reviewedWeek(DAY.minusMonths(1), -70_007);
        reviewedWeek(DAY.minusMonths(2), -70_014);

        assertThat(ExpectedMovement.over(days, movements).on(DAY)).isEqualTo(-10_001);
    }

    /** A week of reviewed days centred on the given date, the whole week's movement on its centre. */
    private void reviewedWeek(LocalDate centre, long weekTotal) {
        for (int offset = -ExpectedMovement.WINDOW_RADIUS; offset <= ExpectedMovement.WINDOW_RADIUS; offset++) {
            DailyBalance day = new DailyBalance(centre.plusDays(offset), 0, false, false, true);
            ReflectionTestUtils.setField(day, "id", nextId++);
            days.put(day.getDate(), day);
            if (offset == 0) {
                movements.put(day.getId(), weekTotal);
            }
        }
    }
}
