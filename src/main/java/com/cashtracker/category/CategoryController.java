package com.cashtracker.category;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/categories")
public class CategoryController {

    private final CategoryService service;

    public CategoryController(CategoryService service) {
        this.service = service;
    }

    /** Every category, name-ordered, for the pickers that have to offer them all. */
    @GetMapping
    public List<CategoryDto> getAll() {
        return service.findAll();
    }
}
