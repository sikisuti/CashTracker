package com.cashtracker.settings;

import org.springframework.data.jpa.repository.JpaRepository;

/** Settings by name -- the name is the id, so {@code findById} is the lookup. */
public interface SettingRepository extends JpaRepository<Setting, String> {
}
