package com.cashtracker.category;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface CategoryMatchingRuleRepository extends JpaRepository<CategoryMatchingRule, Long> {

    /**
     * Every rule, oldest first. The order matters: a text may contain the keywords of several
     * rules, and the first of them is the one that decides the category.
     */
    List<CategoryMatchingRule> findAllByOrderByIdAsc();
}
