package com.cashtracker.settings;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/**
 * One configured value, keyed by its own name -- there is no surrogate id, since the name is what
 * every reader already has in hand.
 *
 * <p>The value is text whatever it stands for: a table of mixed settings has no one type, and the
 * feature that declares a setting is the only place that knows how to read it.
 */
@Entity
@Table(name = "settings")
public class Setting {

    @Id
    @Column(nullable = false)
    private String name;

    @Column(nullable = false)
    private String value;

    protected Setting() {
    }

    public Setting(String name, String value) {
        this.name = name;
        this.value = value;
    }

    public String getName() {
        return name;
    }

    public String getValue() {
        return value;
    }

    public void setValue(String value) {
        this.value = value;
    }
}
