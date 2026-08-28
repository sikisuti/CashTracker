package com.cashtracker.settings;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Optional;

/**
 * Reads the app's own configuration out of the {@code settings} table.
 *
 * <p>This is for values a user of an installation may want to change -- the bank account an import
 * takes its rows from, and whatever joins it later -- as against the wiring in
 * {@code application.yml}, which belongs to the deployment and stays there.
 *
 * <p>Read-only on purpose: nothing in the app edits a setting yet, so values are seeded and
 * changed by migration. Add a writer here when a screen needs one, rather than in advance.
 */
@Service
public class SettingsService {

    private final SettingRepository repository;

    public SettingsService(SettingRepository repository) {
        this.repository = repository;
    }

    /**
     * The value configured under {@code name}, stripped of surrounding whitespace. Empty when no
     * row holds it, and equally when the row holds nothing but whitespace: a setting blanked out is
     * one that was not configured, and every caller would otherwise have to check for both.
     */
    @Transactional(readOnly = true)
    public Optional<String> find(String name) {
        return repository.findById(name)
                .map(Setting::getValue)
                .map(String::strip)
                .filter(value -> !value.isEmpty());
    }

    /** As {@link #find}, for a setting the caller cannot do without. */
    @Transactional(readOnly = true)
    public String require(String name) {
        return find(name).orElseThrow(() -> new MissingSettingException(name));
    }
}
