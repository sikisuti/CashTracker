package com.cashtracker.dailybalance;

import com.cashtracker.category.Category;
import com.cashtracker.correction.Correction;
import com.cashtracker.transaction.Transaction;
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
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * What a day cost that no correction accounts for, over a real (throwaway) SQLite file rather than
 * an embedded database: the figure is two grouped queries subtracted, one of them over the pairing
 * join table, and whether Hibernate can build those against the schema the migrations create is
 * exactly the question. Mocked repositories would answer nothing.
 *
 * <p>The service rather than the repositories on their own, because the subtraction is where the
 * meaning is -- either total alone says very little.
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import(UnpairedSpendService.class)
class UnpairedSpendSumRepositoryTest {

    private static final Path DB_FILE = Path.of(System.getProperty("java.io.tmpdir"))
            .resolve("cashtracker-spend-sum-test-" + UUID.randomUUID() + ".db");

    @DynamicPropertySource
    static void useThrowawayDatabase(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> "jdbc:sqlite:" + DB_FILE + "?date_class=TEXT");
    }

    /** Each test needs its own days: the date column is unique and the file is shared by the class. */
    private static int counter = 0;

    @Autowired
    private UnpairedSpendService service;

    @Autowired
    private TestEntityManager entityManager;

    private Category category;

    @Test
    void addsUpEachDayOnItsOwn() {
        DailyBalance first = day();
        DailyBalance second = day();
        transaction(first, -3_200);
        transaction(first, -6_600);
        transaction(second, 450_000);

        assertThat(spend())
                .containsEntry(first.getId(), -9_800L)
                .containsEntry(second.getId(), 450_000L);
    }

    @Test
    void takesOffWhatACorrectionClaimingATransactionIsWorth() {
        DailyBalance day = day();
        Transaction claimed = transaction(day, -3_200);
        transaction(day, -6_600);
        entityManager.persist(new Correction(day, category, "atsorolas", -3_200, false, Set.of(claimed)));

        assertThat(spend()).containsEntry(day.getId(), -6_600L);
    }

    /** The whole point of the figure: what a correction leaves behind is spending like any other. */
    @Test
    void keepsTheUncoveredRemainderOfAPartlyClaimedTransaction() {
        DailyBalance day = day();
        Transaction claimed = transaction(day, -20_000);
        entityManager.persist(new Correction(day, category, "atsorolas", -15_893, false, Set.of(claimed)));

        assertThat(spend()).containsEntry(day.getId(), -4_107L);
    }

    @Test
    void leavesNothingOfATransactionSeveralCorrectionsSplitBetweenThem() {
        DailyBalance day = day();
        Transaction shared = transaction(day, -27_100);
        entityManager.persist(new Correction(day, category, "elso", -4_525, false, Set.of(shared)));
        entityManager.persist(new Correction(day, category, "masodik", -22_575, false, Set.of(shared)));

        assertThat(spend()).containsEntry(day.getId(), 0L);
    }

    /** A correction that claims nothing is an adjustment of its own; no transaction answers to it. */
    @Test
    void ignoresACorrectionThatClaimsNoTransaction() {
        DailyBalance day = day();
        transaction(day, -3_200);
        entityManager.persist(new Correction(day, category, "keszpenz", -5_000, false, Set.of()));

        assertThat(spend()).containsEntry(day.getId(), -3_200L);
    }

    @Test
    void omitsADayHoldingNoTransactionAndNoPairedCorrectionAtAll() {
        DailyBalance day = day();
        entityManager.persist(new Correction(day, category, "keszpenz", -5_000, false, Set.of()));

        assertThat(spend()).doesNotContainKey(day.getId());
    }

    private Map<Long, Long> spend() {
        entityManager.flush();
        entityManager.clear();

        return service.perDay();
    }

    private DailyBalance day() {
        if (category == null) {
            category = entityManager.persist(new Category("Elelmiszer-" + UUID.randomUUID()));
        }
        return entityManager.persist(
                new DailyBalance(LocalDate.of(2026, 1, 1).plusDays(counter++), 1000, false, false, false));
    }

    private Transaction transaction(DailyBalance day, long amount) {
        return entityManager.persist(new Transaction(day, "kartyas vasarlas",
                LocalDateTime.of(2026, 8, 19, 10, 30), amount, "1234", "Bolt", "", category));
    }
}
