package com.cashtracker.transaction;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Optional;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(TransactionController.class)
class TransactionControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private TransactionService service;

    private static final LocalDate DATE = LocalDate.of(2026, 8, 19);

    private static TransactionDto transaction(String category) {
        return new TransactionDto(7L, DATE, "kartyas vasarlas", LocalDateTime.of(2026, 8, 19, 10, 30),
                -3200, "1234", "Bolt", "kenyer", category);
    }

    @Test
    void answersWithTheTransactionAsItWasFiled() throws Exception {
        when(service.setCategory(7L, "Elelmiszer")).thenReturn(Optional.of(transaction("Elelmiszer")));

        mockMvc.perform(put("/api/transactions/7/category")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"category\":\"Elelmiszer\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(7))
                .andExpect(jsonPath("$.category").value("Elelmiszer"));
    }

    @Test
    void passesOnNoCategoryAtAll() throws Exception {
        when(service.setCategory(eq(7L), isNull())).thenReturn(Optional.of(transaction(null)));

        mockMvc.perform(put("/api/transactions/7/category")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"category\":null}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.category").doesNotExist());

        verify(service).setCategory(7L, null);
    }

    @Test
    void answersNotFoundForATransactionThatIsNotThere() throws Exception {
        when(service.setCategory(7L, "Elelmiszer")).thenReturn(Optional.empty());

        mockMvc.perform(put("/api/transactions/7/category")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"category\":\"Elelmiszer\"}"))
                .andExpect(status().isNotFound());
    }

    /** The service refuses a settled day; the controller answers that as it does any bad ask. */
    @Test
    void answersBadRequestForADayAlreadyReviewed() throws Exception {
        when(service.setCategory(7L, "Elelmiszer"))
                .thenThrow(new IllegalArgumentException("day 2026-08-19 is already reviewed"));

        mockMvc.perform(put("/api/transactions/7/category")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"category\":\"Elelmiszer\"}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void answersBadRequestForANameNoCategoryGoesBy() throws Exception {
        when(service.setCategory(7L, "Nincs ilyen"))
                .thenThrow(new IllegalArgumentException("no category named 'Nincs ilyen'"));

        mockMvc.perform(put("/api/transactions/7/category")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"category\":\"Nincs ilyen\"}"))
                .andExpect(status().isBadRequest());
    }
}
