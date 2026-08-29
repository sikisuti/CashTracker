package com.cashtracker.transaction;

import com.cashtracker.category.Category;
import com.cashtracker.correction.Correction;
import com.cashtracker.dailybalance.DailyBalance;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.jpa.test.autoconfigure.TestEntityManager;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.nio.file.Path;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Runs against a real (throwaway) SQLite file rather than an embedded database: what is under test
 * is a grouped query with a correlated subquery over the pairing join table, and whether Hibernate
 * can build that against the schema the migrations create is exactly the question. A mocked
 * repository would answer nothing.
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class UnpairedDailySumRepositoryTest {

    private static final Path DB_FILE = Path.of(System.getProperty("java.io.tmpdir"))
            .resolve("cashtracker-unpaired-sum-test-" + UUID.randomUUID() + ".db");

    @DynamicPropertySource
    static void useThrowawayDatabase(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> "jdbc:sqlite:" + DB_FILE + "?date_class=TEXT");
    }

    /** Each test needs its own days: the date column is unique and the file is shared by the class. */
    private static int counter = 0;

    @Autowired
    private TransactionRepository repository;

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

        Map<Long, Long> sums = sums();

        assertThat(sums).containsEntry(first.getId(), -9_800L);
        assertThat(sums).containsEntry(second.getId(), 450_000L);
    }

    @Test
    void leavesOutATransactionSomeCorrectionClaims() {
        DailyBalance day = day();
        Transaction paired = transaction(day, -3_200);
        transaction(day, -6_600);
        entityManager.persist(new Correction(day, category, "atsorolas", -3_200, false, Set.of(paired)));

        assertThat(sums()).containsEntry(day.getId(), -6_600L);
    }

    @Test
    void omitsADayWhoseEveryTransactionIsClaimed() {
        DailyBalance day = day();
        Transaction paired = transaction(day, -3_200);
        entityManager.persist(new Correction(day, category, "atsorolas", -3_200, false, Set.of(paired)));

        assertThat(sums()).doesNotContainKey(day.getId());
    }

    @Test
    void countsATransactionOutOnceHoweverManyCorrectionsClaimIt() {
        DailyBalance day = day();
        Transaction shared = transaction(day, -3_200);
        transaction(day, -6_600);
        entityManager.persist(new Correction(day, category, "elso", -1_600, false, Set.of(shared)));
        entityManager.persist(new Correction(day, category, "masodik", -1_600, false, Set.of(shared)));

        assertThat(sums()).containsEntry(day.getId(), -6_600L);
    }

    @Test
    void omitsADayHoldingNoTransactionAtAll() {
        DailyBalance day = day();

        assertThat(sums()).doesNotContainKey(day.getId());
    }

    private Map<Long, Long> sums() {
        entityManager.flush();
        entityManager.clear();

        List<DailyAmountSum> rows = repository.sumUnpairedAmountsPerDay();
        return rows.stream().collect(Collectors.toMap(DailyAmountSum::dailyBalanceId, DailyAmountSum::amount));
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
