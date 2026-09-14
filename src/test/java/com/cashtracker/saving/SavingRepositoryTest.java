package com.cashtracker.saving;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.jpa.test.autoconfigure.TestEntityManager;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.nio.file.Path;
import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Runs against a real (throwaway) SQLite file rather than an embedded database: what is under test
 * is the mapping itself. The span's ends are dates in a text-stored column, one of them nullable,
 * and "from"/"to" are reserved words the columns are named around -- all three are things only
 * SQLite and Hibernate's community dialect together can prove.
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class SavingRepositoryTest {

    private static final Path DB_FILE = Path.of(System.getProperty("java.io.tmpdir"))
            .resolve("cashtracker-test-" + UUID.randomUUID() + ".db");

    @DynamicPropertySource
    static void useThrowawayDatabase(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> "jdbc:sqlite:" + DB_FILE + "?date_class=TEXT");
    }

    @Autowired
    private SavingRepository repository;

    @Autowired
    private TestEntityManager entityManager;

    @Test
    void roundTripsASpanWithBothItsEnds() {
        entityManager.persist(new Saving(
                LocalDate.of(2021, 8, 17), LocalDate.of(2021, 9, 1), 100_000, "Megtakarítás"));
        entityManager.flush();
        entityManager.clear();

        assertThat(repository.findAllByOrderByFromAscIdAsc())
                .singleElement()
                .extracting(Saving::getFrom, Saving::getTo, Saving::getAmount, Saving::getComment)
                .containsExactly(LocalDate.of(2021, 8, 17), LocalDate.of(2021, 9, 1), 100_000L, "Megtakarítás");
    }

    /** The saving still standing: no end at all, rather than a date meaning "forever". */
    @Test
    void roundTripsASpanWithNoEnd() {
        entityManager.persist(new Saving(LocalDate.of(2026, 8, 27), null, 6_000_000, ""));
        entityManager.flush();
        entityManager.clear();

        assertThat(repository.findAllByOrderByFromAscIdAsc())
                .singleElement()
                .extracting(Saving::getTo)
                .isNull();
    }

    @Test
    void listsSavingsEarliestSpanFirst() {
        entityManager.persist(new Saving(LocalDate.of(2026, 8, 27), null, 6_000_000, "harmadik"));
        entityManager.persist(new Saving(LocalDate.of(2020, 5, 22), LocalDate.of(2021, 5, 26), 5_000_000, "első"));
        entityManager.persist(new Saving(LocalDate.of(2024, 7, 1), LocalDate.of(2025, 12, 31), 400_000, "második"));
        entityManager.flush();
        entityManager.clear();

        assertThat(repository.findAllByOrderByFromAscIdAsc())
                .extracting(Saving::getComment)
                .containsExactly("első", "második", "harmadik");
    }

    /** Two savings held at once are two rows over the same days; nothing about that is refused. */
    @Test
    void keepsSavingsWhoseSpansOverlap() {
        LocalDate day = LocalDate.of(2026, 3, 1);
        entityManager.persist(new Saving(day, null, 1_000_000, "állampapír"));
        entityManager.persist(new Saving(day, null, 500_000, "lekötés"));
        entityManager.flush();
        entityManager.clear();

        assertThat(repository.findAllByOrderByFromAscIdAsc())
                .extracting(Saving::getAmount)
                .containsExactly(1_000_000L, 500_000L);
    }
}
