package com.cashtracker.prediction;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.List;

/**
 * One line of a predictions file: a correction that recurs, and the span of time it recurs over.
 *
 * <p>Exactly one of three recurrences is set, which is what the constructor checks:
 *
 * <ul>
 *   <li>{@code month} + {@code monthDay} -- once a year, on that date;
 *   <li>{@code day} -- once a month, on that day of the month;
 *   <li>{@code dayOfWeek} -- once a week, on that weekday. The file numbers the week from Monday
 *       and from zero; turning that into a {@link DayOfWeek} is the parser's job, so what arrives
 *       here is already a weekday rather than a number to be read one way or the other.
 * </ul>
 *
 * <p>{@code startDate} is the first day the correction may fall on and {@code endDateExclusive} the
 * first day it may not. The end being exclusive is what the file itself says: a figure that changed
 * is written as two lines whose ranges meet on one date -- a salary ending "2025-08-01" is followed
 * by the new salary starting "2025-08-01" -- and only an exclusive end keeps that date out of both
 * the old line and in only the new one. Either bound may be absent, meaning the recurrence has
 * always run or runs for ever.
 *
 * @param category the category the correction is filed under, created if the database has no such
 *     one
 * @param comment what the file calls {@code subCategory} -- the correction's own text, and the only
 *     thing telling two lines of the same category apart on screen
 */
public record CorrectionDefinition(
        String category,
        String comment,
        Integer month,
        Integer monthDay,
        Integer day,
        DayOfWeek dayOfWeek,
        long amount,
        LocalDate startDate,
        LocalDate endDateExclusive) {

    public CorrectionDefinition {
        require(category != null && !category.isBlank(), "hiányzik a 'category'");
        require(comment != null && !comment.isBlank(), "hiányzik a 'subCategory'");

        boolean yearly = month != null || monthDay != null;
        boolean monthly = day != null;
        boolean weekly = dayOfWeek != null;
        require((yearly ? 1 : 0) + (monthly ? 1 : 0) + (weekly ? 1 : 0) == 1,
                "pontosan egy ismétlődést kell megadni: 'month'+'monthDay', 'day' vagy 'dayOfWeek'");
        require(!yearly || (month != null && monthDay != null),
                "a 'month' és a 'monthDay' csak együtt adható meg");

        require(month == null || (month >= 1 && month <= 12), "a 'month' 1 és 12 közötti lehet");
        require(monthDay == null || (monthDay >= 1 && monthDay <= 31), "a 'monthDay' 1 és 31 közötti lehet");
        require(day == null || (day >= 1 && day <= 31), "a 'day' 1 és 31 közötti lehet");

        require(startDate == null || endDateExclusive == null || startDate.isBefore(endDateExclusive),
                "a 'startDate' nem lehet későbbi a 'endDate'-nél");
    }

    private static void require(boolean condition, String problem) {
        if (!condition) {
            throw new IllegalArgumentException(problem);
        }
    }

    /**
     * Every date in {@code [fromInclusive, toInclusive]} this correction falls on, oldest first,
     * narrowed by its own start and end.
     *
     * <p>A day of the month a month is too short for is taken as that month's last day rather than
     * skipped: a charge made monthly on the 31st still happens in February, and dropping it would
     * quietly leave a month unbilled. The same goes for the 29th of February in a common year.
     *
     * <p>These are the dates the line falls due on, weekends included; where its corrections are
     * placed is {@link #placementsBetween}.
     */
    public List<LocalDate> occurrencesBetween(LocalDate fromInclusive, LocalDate toInclusive) {
        LocalDate from = startDate != null && startDate.isAfter(fromInclusive) ? startDate : fromInclusive;
        LocalDate to = endDateExclusive != null && !endDateExclusive.isAfter(toInclusive)
                ? endDateExclusive.minusDays(1)
                : toInclusive;

        if (from.isAfter(to)) {
            return List.of();
        }

        if (dayOfWeek != null) {
            return weekly(from, to);
        }

        return day != null ? monthly(from, to) : yearly(from, to);
    }

    /**
     * Every date in {@code [fromInclusive, toInclusive]} a correction for this line is placed on,
     * oldest first: {@link #occurrencesBetween its occurrences}, with one falling on a Saturday or a
     * Sunday moved back to the Friday before. Nothing is booked at the weekend, and a payment due
     * then goes out on the last working day ahead of it, so a projection that left it on the
     * weekend would show the balance a day or two later than the money actually moves.
     *
     * <p>Which line an occurrence belongs to is decided by its own date, before it moves: a salary
     * changing on a Saturday the 1st still pays the new figure, only on the Friday before. The range
     * is what the dates are placed on, after they move. So an occurrence on a weekend just past
     * {@code toInclusive} is placed on the range's last Friday, and one whose Friday falls before
     * {@code fromInclusive} is not placed at all -- that Friday is a day the caller is not writing.
     */
    public List<LocalDate> placementsBetween(LocalDate fromInclusive, LocalDate toInclusive) {
        return occurrencesBetween(fromInclusive, toInclusive.plusDays(2)).stream()
                .map(CorrectionDefinition::weekdayOnOrBefore)
                .filter(date -> !date.isBefore(fromInclusive) && !date.isAfter(toInclusive))
                .toList();
    }

    /** The date itself on a weekday, and the Friday before on a Saturday or a Sunday. */
    static LocalDate weekdayOnOrBefore(LocalDate date) {
        return switch (date.getDayOfWeek()) {
            case SATURDAY -> date.minusDays(1);
            case SUNDAY -> date.minusDays(2);
            default -> date;
        };
    }

    private List<LocalDate> weekly(LocalDate from, LocalDate to) {
        List<LocalDate> dates = new ArrayList<>();
        for (LocalDate date = from.with(TemporalAdjusters.nextOrSame(dayOfWeek));
                !date.isAfter(to);
                date = date.plusWeeks(1)) {
            dates.add(date);
        }
        return dates;
    }

    private List<LocalDate> monthly(LocalDate from, LocalDate to) {
        List<LocalDate> dates = new ArrayList<>();
        YearMonth last = YearMonth.from(to);
        for (YearMonth month = YearMonth.from(from); !month.isAfter(last); month = month.plusMonths(1)) {
            add(dates, month, day, from, to);
        }
        return dates;
    }

    private List<LocalDate> yearly(LocalDate from, LocalDate to) {
        List<LocalDate> dates = new ArrayList<>();
        for (int year = from.getYear(); year <= to.getYear(); year++) {
            add(dates, YearMonth.of(year, month), monthDay, from, to);
        }
        return dates;
    }

    /** The date this month falls on, kept only when it is inside the narrowed range. */
    private static void add(List<LocalDate> dates, YearMonth month, int dayOfMonth,
            LocalDate from, LocalDate to) {
        LocalDate date = month.atDay(Math.min(dayOfMonth, month.lengthOfMonth()));
        if (!date.isBefore(from) && !date.isAfter(to)) {
            dates.add(date);
        }
    }
}
