package com.cashtracker.saving;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(SavingController.class)
class SavingControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private SavingService service;

    @Test
    void returnsEverySaving() throws Exception {
        when(service.findAll()).thenReturn(List.of(
                new SavingDto(1L, LocalDate.of(2024, 7, 1), LocalDate.of(2025, 12, 31), 400_000, "Megtakarítás"),
                new SavingDto(2L, LocalDate.of(2026, 8, 27), null, 6_000_000, "Megtakarítás")));

        mockMvc.perform(get("/api/savings"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].from").value("2024-07-01"))
                .andExpect(jsonPath("$[0].to").value("2025-12-31"))
                .andExpect(jsonPath("$[0].amount").value(400_000))
                // The saving still standing has no end, and says so rather than carrying a date
                // the screen would have to read as "forever".
                .andExpect(jsonPath("$[1].to").value(nullValue()));
    }

    @Test
    void storesANewSaving() throws Exception {
        when(service.add(new SavingRequest(LocalDate.of(2026, 8, 27), null, 6_000_000L, "Megtakarítás")))
                .thenReturn(new SavingDto(7L, LocalDate.of(2026, 8, 27), null, 6_000_000, "Megtakarítás"));

        mockMvc.perform(post("/api/savings")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"from":"2026-08-27","amount":6000000,"comment":"Megtakarítás"}"""))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(7));
    }

    @Test
    void rejectsASavingTheServiceRefuses() throws Exception {
        when(service.add(any())).thenThrow(new IllegalArgumentException("'from' is required"));

        mockMvc.perform(post("/api/savings")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"amount":1000}"""))
                .andExpect(status().isBadRequest());
    }

    @Test
    void rewritesASaving() throws Exception {
        when(service.update(3L, new SavingRequest(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 2, 1), 500L, "Új")))
                .thenReturn(Optional.of(
                        new SavingDto(3L, LocalDate.of(2026, 1, 1), LocalDate.of(2026, 2, 1), 500, "Új")));

        mockMvc.perform(put("/api/savings/3")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"from":"2026-01-01","to":"2026-02-01","amount":500,"comment":"Új"}"""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.comment").value("Új"));
    }

    @Test
    void answersNotFoundForASavingThatIsNotThere() throws Exception {
        when(service.update(anyLong(), any())).thenReturn(Optional.empty());

        mockMvc.perform(put("/api/savings/99")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"from":"2026-01-01","amount":500}"""))
                .andExpect(status().isNotFound());
    }

    @Test
    void removesASaving() throws Exception {
        when(service.delete(3L)).thenReturn(true);

        mockMvc.perform(delete("/api/savings/3"))
                .andExpect(status().isNoContent());

        verify(service, never()).delete(99L);
    }

    @Test
    void answersNotFoundWhenRemovingASavingThatIsNotThere() throws Exception {
        when(service.delete(anyLong())).thenReturn(false);

        mockMvc.perform(delete("/api/savings/99"))
                .andExpect(status().isNotFound());
    }
}
