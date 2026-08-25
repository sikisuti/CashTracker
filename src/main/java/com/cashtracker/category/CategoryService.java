package com.cashtracker.category;

import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
public class CategoryService {

    private final CategoryRepository repository;

    public CategoryService(CategoryRepository repository) {
        this.repository = repository;
    }

    /** Every category by name -- the order a picker offers them in, sorted once here for all. */
    public List<CategoryDto> findAll() {
        return repository.findAll(Sort.by("name")).stream()
                .map(CategoryDto::from)
                .toList();
    }
}
