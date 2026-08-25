package com.cashtracker.category;

/** One spending category, as offered wherever a category has to be picked. */
public record CategoryDto(Long id, String name) {

    public static CategoryDto from(Category category) {
        return new CategoryDto(category.getId(), category.getName());
    }
}
