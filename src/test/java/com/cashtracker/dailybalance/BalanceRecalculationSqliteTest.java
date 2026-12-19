package com.cashtracker.dailybalance;

import com.cashtracker.category.Category;
import com.cashtracker.category.CategoryRepository;
import com.cashtracker.correction.CorrectionDto;
import com.cashtracker.transaction.Transaction;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.jpa.test.autoconfigure.TestEntityManager;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.nio.file.Path;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A correction written from the day panel, over a real (throwaway) SQLite file rather than mocked
 * repositories: what is under test is that the write and the recalculation that follows it agree
 * inside one transaction. The correction is only in the persistence context when the grouped
 * totals are asked for, the totals are queries against the tables it has not reached yet, and
 * whether the days ahead come out right turns on the flush between the two -- which nothing mocked
 * can show.
 *
 * <p>No history is stored, so what a projected day is expected to cost is nought (see
 * {@link ExpectedMovement}) and the transactions and corrections are the only thing moving these
 * balances. That is deliberate: it makes the figures below exact.
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import({DailyBalanceService.class, BalanceRecalculationService.class, UnpairedSpendService.class})
class BalanceRecalculationSqliteTest {

    private static final Path DB_FILE = Path.of(System.getProperty("java.io.tmpdir"))
            .resolve("cashtracker-recalculation-test-" + UUID.randomUUID() + ".db");

    @DynamicPropertySource
    static void useThrowawayDatabase(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> "jdbc:sqlite:" + DB_FILE + "?date_class=TEXT");
    }

    /** Each test needs its own days: the date column is unique and the file is shared by the class. */
    private static int counter = 0;

    @Autowired
    private DailyBalanceService service;

    @Autowired
    private DailyBalanceRepository dailyBalanceRepository;

    @Autowired
    private CategoryRepository categoryRepository;

    @Autowired
    private BalanceRecalculationService recalculation;

    @Autowired
    private TestEntityManager entityManager;

    private Category category;

    /**
     * A reviewed day -- the earliest stored, so the one the walk builds on -- then four projected
     * ones at the same balance.
     */
    private LocalDate first;

    @BeforeEach
    void seed() {
        category = categoryRepository.save(new Category("Kategoria-" + UUID.randomUUID()));
        first = LocalDate.of(2026, 1, 1).plusDays(counter++ * 10L);

        entityManager.persist(new DailyBalance(first, 500_000, false, false, true));
        for (int offset = 1; offset <= 4; offset++) {
            entityManager.persist(new DailyBalance(first.plusDays(offset), 500_000, false, true, false));
        }
        entityManager.flush();
    }

    @Test
    void movesTheDayACorrectionIsWrittenOnAndEveryProjectedDayAfterIt() {
        service.addCorrection(first.plusDays(2), request(-20_000));

        assertThat(balances()).containsExactly(500_000L, 500_000L, 480_000L, 480_000L, 480_000L);
    }

    @Test
    void addsUpSeveralCorrectionsOfOneDay() {
        service.addCorrection(first.plusDays(1), request(-20_000));
        service.addCorrection(first.plusDays(1), request(350_000));

        assertThat(balances()).containsExactly(500_000L, 830_000L, 830_000L, 830_000L, 830_000L);
    }

    @Test
    void putsTheBalancesBackWhenTheCorrectionIsDeleted() {
        CorrectionDto stored = service.addCorrection(first.plusDays(2), request(-20_000)).orElseThrow();

        assertThat(service.deleteCorrection(first.plusDays(2), stored.id())).isTrue();

        assertThat(balances()).containsExactly(500_000L, 500_000L, 500_000L, 500_000L, 500_000L);
    }

    @Test
    void followsTheAmountACorrectionIsRewrittenTo() {
        CorrectionDto stored = service.addCorrection(first.plusDays(2), request(-20_000)).orElseThrow();

        service.updateCorrection(first.plusDays(2), stored.id(), request(-5_000));

        assertThat(balances()).containsExactly(500_000L, 500_000L, 495_000L, 495_000L, 495_000L);
    }

    @Test
    void movesTheStepWithACorrectionFiledUnderAnotherDay() {
        CorrectionDto stored = service.addCorrection(first.plusDays(1), request(-20_000)).orElseThrow();

        service.moveCorrection(first.plusDays(1), stored.id(), first.plusDays(3));

        assertThat(balances()).containsExactly(500_000L, 500_000L, 500_000L, 480_000L, 480_000L);
    }

    /** Not new money, only money the day already holds filed elsewhere, so no balance moves. */
    @Test
    void leavesTheBalancesAloneForACorrectionThatOnlyRefilesMoney() {
        service.addCorrection(first.plusDays(2),
                new CorrectionRequest(category.getName(), "csak atsorolas", -20_000L, true));

        assertThat(balances()).containsExactly(500_000L, 500_000L, 500_000L, 500_000L, 500_000L);
    }

    /** Somebody's own figure for a day to come is read, not rewritten, and shifts what follows. */
    @Test
    void buildsOnADayWhoseBalanceWasSetByHand() {
        // Persisted rather than edited: nothing sets that flag on a stored day, so the seeded row
        // goes and one carrying it takes its place.
        entityManager.remove(dailyBalanceRepository.findByDate(first.plusDays(2)).orElseThrow());
        entityManager.flush();
        entityManager.persist(new DailyBalance(first.plusDays(2), 0, true, true, false));
        entityManager.flush();

        service.addCorrection(first.plusDays(1), request(-20_000));

        assertThat(balances()).containsExactly(500_000L, 480_000L, 0L, 0L, 0L);
    }

    /**
     * A day the bank has booked to but nobody has checked is worked out from those bookings. The
     * recalculation is asked for directly here rather than through a write to a correction: what is
     * under test is the transaction total, and an import is what would ordinarily bring it.
     */
    @Test
    void movesAnUnreviewedSettledDayByWhatTheBankBookedToIt() {
        transaction(settle(first.plusDays(1)), -3_000);

        recalculation.recalculate();

        assertThat(balances()).containsExactly(500_000L, 497_000L, 497_000L, 497_000L, 497_000L);
    }

    /**
     * A correction claiming a transaction only re-files money that transaction already moved, so
     * the day must not move by both. Written the way the panel writes one against a row -- the
     * claim travelling with the fields -- so the whole path is under test.
     */
    @Test
    void countsATransactionOnceThoughACorrectionClaimsIt() {
        Transaction claimed = transaction(settle(first.plusDays(1)), -3_000);
        entityManager.flush();

        service.addCorrection(first.plusDays(1), new CorrectionRequest(
                category.getName(), "kenyer", -3_000L, false, List.of(claimed.getId())));

        assertThat(balances()).containsExactly(500_000L, 497_000L, 497_000L, 497_000L, 497_000L);
    }

    /** A correction claiming nothing is an adjustment of its own, and moves the day like one. */
    @Test
    void addsACorrectionClaimingNothingToADaysTransactions() {
        transaction(settle(first.plusDays(1)), -3_000);
        entityManager.flush();

        service.addCorrection(first.plusDays(1), request(-500));

        assertThat(balances()).containsExactly(500_000L, 496_500L, 496_500L, 496_500L, 496_500L);
    }

    /** The tick pins nothing: an edit before a reviewed day reaches it and every day after it. */
    @Test
    void carriesAnEditOnThroughAReviewedDay() {
        service.setReviewed(first.plusDays(2), true);

        service.addCorrection(first.plusDays(1), request(-20_000));

        assertThat(balances()).containsExactly(500_000L, 480_000L, 480_000L, 480_000L, 480_000L);
    }

    /**
     * A correction marked "only move" that claims a transaction still leaves that transaction's
     * money on the day -- the savings transfers the CashCounter import brought in are such rows.
     */
    @Test
    void movesTheDayByATransactionAnOnlyMoveCorrectionClaims() {
        Transaction transfer = transaction(settle(first.plusDays(1)), -300_000);
        entityManager.flush();

        service.addCorrection(first.plusDays(1), new CorrectionRequest(
                category.getName(), "megtakaritas", -300_000L, true, List.of(transfer.getId())));

        assertThat(balances()).containsExactly(500_000L, 200_000L, 200_000L, 200_000L, 200_000L);
    }

    /** Replaces one of the seeded projected days with a settled one nobody has checked yet. */
    private DailyBalance settle(LocalDate date) {
        entityManager.remove(dailyBalanceRepository.findByDate(date).orElseThrow());
        entityManager.flush();

        DailyBalance day = entityManager.persist(new DailyBalance(date, 500_000, false, false, false));
        entityManager.flush();
        return day;
    }

    private Transaction transaction(DailyBalance day, long amount) {
        return entityManager.persist(new Transaction(day, "kartyas vasarlas",
                LocalDateTime.of(2026, 8, 19, 10, 30), amount, "1234", "Bolt", "kenyer", category));
    }

    private CorrectionRequest request(long amount) {
        return new CorrectionRequest(category.getName(), "keszpenz", amount, false);
    }

    /** The five seeded days' balances as the database now holds them, earliest first. */
    private List<Long> balances() {
        entityManager.flush();
        entityManager.clear();

        return dailyBalanceRepository
                .findByDateGreaterThanEqualAndDateLessThanOrderByDateAsc(first, first.plusDays(5))
                .stream()
                .map(DailyBalance::getBalance)
                .toList();
    }
}
