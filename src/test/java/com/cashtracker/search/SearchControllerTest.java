package com.cashtracker.search;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

import static org.hamcrest.Matchers.hasSize;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(SearchController.class)
class SearchControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private SearchService service;

    @Test
    void returnsBothKindsOfHitInTheOrderTheServiceGivesThem() throws Exception {
        when(service.find("aldi")).thenReturn(List.of(
                new SearchHitDto(SearchHitKind.TRANSACTION, 1L, LocalDate.of(2026, 8, 25),
                        LocalDateTime.of(2026, 8, 25, 10, 0), -3000L, "Bevásárlás", "ALDI 32.SZ.",
                        "ALDI Magyarország"),
                new SearchHitDto(SearchHitKind.CORRECTION, 5L, LocalDate.of(2026, 8, 23), null,
                        -1500L, "Bevásárlás", "ALDI szétosztás", null)));

        mockMvc.perform(get("/api/search").param("text", "aldi"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].kind").value("TRANSACTION"))
                .andExpect(jsonPath("$[0].date").value("2026-08-25"))
                .andExpect(jsonPath("$[0].owner").value("ALDI Magyarország"))
                .andExpect(jsonPath("$[1].kind").value("CORRECTION"))
                .andExpect(jsonPath("$[1].dateTime").doesNotExist())
                .andExpect(jsonPath("$[1].owner").doesNotExist());
    }

    @Test
    void takesAMissingSearchTermRatherThanRefusingTheRequest() throws Exception {
        when(service.find(null)).thenReturn(List.of());

        mockMvc.perform(get("/api/search"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(0)));
        verify(service).find(null);
    }
}
