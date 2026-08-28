package com.cashtracker.settings;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class SettingsServiceTest {

    private static final String NAME = "excel-import.account-number";

    @Mock
    private SettingRepository repository;

    @InjectMocks
    private SettingsService service;

    @Test
    void readsTheValueStoredUnderTheName() {
        stored("1177353504210012");

        assertThat(service.find(NAME)).contains("1177353504210012");
    }

    @Test
    void stripsWhitespaceAroundAStoredValue() {
        stored("  1177353504210012\n");

        assertThat(service.find(NAME)).contains("1177353504210012");
    }

    @Test
    void treatsAnUnknownNameAsUnconfigured() {
        when(repository.findById(NAME)).thenReturn(Optional.empty());

        assertThat(service.find(NAME)).isEmpty();
    }

    @Test
    void treatsABlankedOutValueAsUnconfiguredRatherThanAsAnEmptyString() {
        stored("   ");

        assertThat(service.find(NAME)).isEmpty();
    }

    @Test
    void handsBackARequiredValueTheSameWay() {
        stored("1177353504210012");

        assertThat(service.require(NAME)).isEqualTo("1177353504210012");
    }

    @Test
    void namesTheSettingWhenARequiredOneIsNotThere() {
        when(repository.findById(NAME)).thenReturn(Optional.empty());

        assertThatExceptionOfType(MissingSettingException.class)
                .isThrownBy(() -> service.require(NAME))
                .withMessageContaining(NAME)
                .satisfies(exception -> assertThat(exception.getName()).isEqualTo(NAME));
    }

    private void stored(String value) {
        when(repository.findById(NAME)).thenReturn(Optional.of(new Setting(NAME, value)));
    }
}
