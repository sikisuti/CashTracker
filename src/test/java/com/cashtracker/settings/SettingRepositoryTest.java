package com.cashtracker.settings;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.jpa.test.autoconfigure.TestEntityManager;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.nio.file.Path;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Runs against a real (throwaway) SQLite file rather than an embedded database. The point is the
 * mapping itself: {@code settings} names its columns "name" and "value", and "value" is close
 * enough to SQL's reserved words to be worth proving that SQLite and Hibernate's community dialect
 * accept it unquoted. The migration that seeds the table runs here too, so the account number the
 * import needs is asserted as actually shipped rather than assumed.
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
class SettingRepositoryTest {

    private static final Path DB_FILE = Path.of(System.getProperty("java.io.tmpdir"))
            .resolve("cashtracker-test-" + UUID.randomUUID() + ".db");

    @DynamicPropertySource
    static void useThrowawayDatabase(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> "jdbc:sqlite:" + DB_FILE + "?date_class=TEXT");
    }

    @Autowired
    private SettingRepository repository;

    @Autowired
    private TestEntityManager entityManager;

    @Test
    void roundTripsASettingKeyedByItsName() {
        entityManager.persist(new Setting("teszt.beallitas", "érték"));
        entityManager.flush();
        entityManager.clear();

        assertThat(repository.findById("teszt.beallitas"))
                .get()
                .extracting(Setting::getValue)
                .isEqualTo("érték");
    }

    @Test
    void shipsWithTheImportAccountNumberAlreadySeeded() {
        assertThat(repository.findById("excel-import.account-number"))
                .get()
                .extracting(Setting::getValue)
                .isEqualTo("1177353504210012");
    }
}
