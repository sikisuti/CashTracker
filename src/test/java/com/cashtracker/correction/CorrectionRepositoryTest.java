package com.cashtracker.correction;

import com.cashtracker.category.Category;
import com.cashtracker.dailybalance.DailyBalance;
import com.cashtracker.transaction.Transaction;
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
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Runs against a real (throwaway) SQLite file rather than an embedded database: what is under test
 * is the join table behind the correction-to-transaction pairings, which the V2 migration creates
 * and Hibernate reads back. Mocked repositories cannot show that the mapping and the schema agree.
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class CorrectionRepositoryTest {

    private static final Path DB_FILE = Path.of(System.getProperty("java.io.tmpdir"))
            .resolve("cashtracker-pairing-test-" + UUID.randomUUID() + ".db");

    @DynamicPropertySource
    static void useThrowawayDatabase(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> "jdbc:sqlite:" + DB_FILE + "?date_class=TEXT");
    }

    @Autowired
    private CorrectionRepository repository;

    @Autowired
    private TestEntityManager entityManager;

    private DailyBalance day;
    private Category category;

    private DailyBalance day(LocalDate date) {
        return entityManager.persist(new DailyBalance(date, 1000, false, false, false));
    }

    private Transaction transaction(String owner, long amount) {
        return entityManager.persist(new Transaction(day, "kartyas vasarlas",
                LocalDateTime.of(2026, 8, 19, 10, 30), amount, "1234", owner, "", category));
    }

    private Correction correction(Set<Transaction> paired) {
        return entityManager.persist(new Correction(day, category, "keszpenz", -500, false, paired));
    }

    private Correction reload(Correction correction) {
        entityManager.flush();
        entityManager.clear();
        return repository.findById(correction.getId()).orElseThrow();
    }

    private void setUpDay() {
        category = entityManager.persist(new Category("Elelmiszer-" + UUID.randomUUID()));
        day = day(LocalDate.of(2026, 8, 19).plusDays(counter++));
    }

    /** Each test needs its own day: the date column is unique and the file is shared by the class. */
    private static int counter = 0;

    @Test
    void roundTripsSeveralPairedTransactions() {
        setUpDay();
        Transaction first = transaction("Bolt", -3200);
        Transaction second = transaction("Benzinkut", -8000);

        Correction stored = reload(correction(Set.of(first, second)));

        assertThat(stored.getPairedTransactions())
                .extracting(Transaction::getOwner)
                .containsExactlyInAnyOrder("Bolt", "Benzinkut");
    }

    @Test
    void roundTripsACorrectionWithNoPairingAtAll() {
        setUpDay();

        assertThat(reload(correction(Set.of())).getPairedTransactions()).isEmpty();
    }

    /** Nothing constrains the transaction side: one charge may be split across two corrections. */
    @Test
    void letsTwoCorrectionsClaimTheSameTransaction() {
        setUpDay();
        Transaction shared = transaction("Bolt", -3200);
        Correction first = correction(Set.of(shared));
        Correction second = correction(Set.of(shared));

        entityManager.flush();
        entityManager.clear();

        assertThat(repository.findById(first.getId()).orElseThrow().getPairedTransactions()).hasSize(1);
        assertThat(repository.findById(second.getId()).orElseThrow().getPairedTransactions()).hasSize(1);
    }

    /** Setting the collection replaces it: what was paired before and is not named now is gone. */
    @Test
    void replacesThePairingsWithTheOnesGiven() {
        setUpDay();
        Transaction dropped = transaction("Bolt", -3200);
        Transaction kept = transaction("Benzinkut", -8000);
        Correction stored = reload(correction(Set.of(dropped, kept)));

        Transaction survivor = stored.getPairedTransactions().stream()
                .filter(transaction -> transaction.getOwner().equals("Benzinkut"))
                .findFirst()
                .orElseThrow();
        stored.setPairedTransactions(Set.of(survivor));
        repository.save(stored);

        assertThat(reload(stored).getPairedTransactions())
                .extracting(Transaction::getOwner)
                .containsExactly("Benzinkut");
    }

    /** The rewritten amount is stored, not merely computed: it is what every later read returns. */
    @Test
    void storesTheSumOfThePairedTransactionsAsTheAmount() {
        setUpDay();
        Transaction first = transaction("Bolt", -3200);
        Transaction second = transaction("Benzinkut", -6600);
        Correction stored = reload(correction(Set.of()));

        stored.setPairedTransactions(Set.of(
                entityManager.getEntityManager().getReference(Transaction.class, first.getId()),
                entityManager.getEntityManager().getReference(Transaction.class, second.getId())));
        repository.save(stored);

        assertThat(reload(stored).getAmount()).isEqualTo(-9800);
    }

    /** Nothing keeps the figure the pairing overwrote, so releasing them leaves the sum standing. */
    @Test
    void keepsTheSummedAmountAfterThePairingsAreReleased() {
        setUpDay();
        Correction stored = reload(correction(Set.of(transaction("Bolt", -3200))));
        stored.setPairedTransactions(Set.of(
                entityManager.getEntityManager().getReference(Transaction.class,
                        stored.getPairedTransactions().iterator().next().getId())));
        repository.save(stored);

        Correction summed = reload(stored);
        summed.setPairedTransactions(Set.of());
        repository.save(summed);

        assertThat(reload(summed).getAmount()).isEqualTo(-3200);
        assertThat(reload(summed).getPairedTransactions()).isEmpty();
    }

    @Test
    void releasesEveryPairingWhenSetToNothing() {
        setUpDay();
        Correction stored = reload(correction(Set.of(transaction("Bolt", -3200))));

        stored.setPairedTransactions(Set.of());
        repository.save(stored);

        assertThat(reload(stored).getPairedTransactions()).isEmpty();
    }

    @Test
    void growsACorrectionFromOnePairingToTwo() {
        setUpDay();
        Transaction first = transaction("Bolt", -3200);
        Transaction second = transaction("Benzinkut", -8000);
        Correction stored = reload(correction(Set.of(first)));

        stored.setPairedTransactions(Set.of(
                entityManager.getEntityManager().getReference(Transaction.class, first.getId()),
                entityManager.getEntityManager().getReference(Transaction.class, second.getId())));
        repository.save(stored);

        assertThat(reload(stored).getPairedTransactions()).hasSize(2);
    }

    /**
     * Deleting the entity has to take its join rows with it. SQLite leaves foreign keys
     * unenforced, so nothing cascades in the database -- what clears them is Hibernate emptying the
     * collection it owns, which it only does for an entity deleted through the persistence context.
     */
    @Test
    void takesThePairingsWithItWhenTheCorrectionIsDeleted() {
        setUpDay();
        Transaction paired = transaction("Bolt", -3200);
        Correction stored = reload(correction(Set.of(paired)));
        Long correctionId = stored.getId();

        repository.delete(stored);
        entityManager.flush();
        entityManager.clear();

        assertThat(repository.findById(correctionId)).isEmpty();
        assertThat(joinRowsOf(correctionId)).isZero();
        // Only the correction goes: the transaction it pointed at is the bank's row, not its own.
        assertThat(entityManager.find(Transaction.class, paired.getId())).isNotNull();
    }

    private long joinRowsOf(Long correctionId) {
        return ((Number) entityManager.getEntityManager()
                .createNativeQuery("SELECT COUNT(*) FROM correction_paired_transactions WHERE correction_id = ?1")
                .setParameter(1, correctionId)
                .getSingleResult()).longValue();
    }

    /** The legacy import's wipe leans on this: a bare DELETE would leave the join rows behind. */
    @Test
    void clearsEveryPairingWhenTheJoinTableIsEmptied() {
        setUpDay();
        Correction stored = reload(correction(Set.of(transaction("Bolt", -3200))));

        repository.deleteAllPairedTransactions();

        assertThat(reload(stored).getPairedTransactions()).isEmpty();
    }
}
