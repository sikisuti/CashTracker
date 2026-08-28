package com.cashtracker.search;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/search")
public class SearchController {

    private final SearchService service;

    public SearchController(SearchService service) {
        this.service = service;
    }

    /**
     * The transactions and corrections mentioning {@code text}, newest day first.
     *
     * <p>A missing or blank term is an empty list rather than a 400: the search box sends whatever
     * is in it, and "nothing found" is a truthful answer to "nothing asked for" -- one the screen
     * already knows how to show.
     */
    @GetMapping
    public List<SearchHitDto> search(@RequestParam(required = false) String text) {
        return service.find(text);
    }
}
