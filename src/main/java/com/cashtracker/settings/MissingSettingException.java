package com.cashtracker.settings;

/** A setting a feature cannot run without is not configured. */
public class MissingSettingException extends RuntimeException {

    private final String name;

    public MissingSettingException(String name) {
        super("no value configured for setting '" + name + "'");
        this.name = name;
    }

    public String getName() {
        return name;
    }
}
