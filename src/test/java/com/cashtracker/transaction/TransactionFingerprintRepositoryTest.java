package com.cashtracker.transaction;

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
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * What a day already holds, read over a real (throwaway) SQLite file rather than an embedded
 * database: the query names four columns in a constructor expression, one of them the nullable
 * datetime SQLite stores as text, and whether Hibernate can build and read that against the schema
 * the migrations create is exactly the question. A mocked repository would answer nothing.
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class TransactionFingerprintRepositoryTest {

    private static final Path DB_FILE = Path.of(System.getProperty("java.io.tmpdir"))
            .resolve("cashtracker-fingerprint-test-" + UUID.randomUUID() + ".db");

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

    @Test
    void readsTheFourFieldsATransactionIsRecognisedBy() {
        DailyBalance day = day();
        transaction(day, "Bolt", "kenyer", LocalDateTime.of(2026, 8, 25, 8, 40, 27), -2363);

        assertThat(fingerprintsOf(day)).containsExactly(new TransactionFingerprint(
                "Bolt", "kenyer", LocalDateTime.of(2026, 8, 25, 8, 40, 27), -2363));
    }

    @Test
    void readsOneForEveryRowEvenWhenTwoOfThemAreAlike() {
        DailyBalance day = day();
        LocalDateTime booked = LocalDateTime.of(2026, 8, 25, 0, 0);
        transaction(day, "Bank", "tranzakcios illetek", booked, -120);
        transaction(day, "Bank", "tranzakcios illetek", booked, -120);

        // Two charges booked together at the same second are two transactions, and the import
        // counts them: one of them can only account for one row of an export.
        assertThat(fingerprintsOf(day)).hasSize(2);
    }

    @Test
    void readsNothingOfAnotherDay() {
        DailyBalance day = day();
        transaction(day(), "Bolt", "kenyer", LocalDateTime.of(2026, 8, 25, 8, 40, 27), -2363);

        assertThat(fingerprintsOf(day)).isEmpty();
    }

    /** The column is nullable -- a transaction may carry no time of its own. */
    @Test
    void readsATransactionWithNoTimeOfItsOwn() {
        DailyBalance day = day();
        transaction(day, "Bolt", "kenyer", null, -2363);

        assertThat(fingerprintsOf(day))
                .containsExactly(new TransactionFingerprint("Bolt", "kenyer", null, -2363));
    }

    private List<TransactionFingerprint> fingerprintsOf(DailyBalance day) {
        entityManager.flush();
        entityManager.clear();

        return repository.findFingerprintsByDailyBalanceId(day.getId());
    }

    private DailyBalance day() {
        return entityManager.persist(
                new DailyBalance(LocalDate.of(2026, 1, 1).plusDays(counter++), 1000, false, false, false));
    }

    private Transaction transaction(DailyBalance day, String owner, String comment,
            LocalDateTime transactionDateTime, long amount) {
        return entityManager.persist(new Transaction(
                day, "kartyas vasarlas", transactionDateTime, amount, "1234", owner, comment, null));
    }
}
