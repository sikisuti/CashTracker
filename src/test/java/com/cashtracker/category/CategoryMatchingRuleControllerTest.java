package com.cashtracker.category;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

import static org.hamcrest.Matchers.hasSize;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(CategoryMatchingRuleController.class)
class CategoryMatchingRuleControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private CategoryMatchingRuleService service;

    @Test
    void returnsEveryRuleInMatchingOrder() throws Exception {
        when(service.findAll()).thenReturn(List.of(
                new CategoryMatchingRuleDto(10L, "Számlák, rezsi", "MVM"),
                new CategoryMatchingRuleDto(11L, "Bevásárlás", "ALDI")));

        mockMvc.perform(get("/api/category-matching-rules"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].keyword").value("MVM"))
                .andExpect(jsonPath("$[1].category").value("Bevásárlás"));
    }

    @Test
    void answersANewRuleWithHowManyTransactionsItFiled() throws Exception {
        when(service.add("Bevásárlás", "ALDI")).thenReturn(new AddedMatchingRuleDto(
                new CategoryMatchingRuleDto(11L, "Bevásárlás", "ALDI"), 7));

        mockMvc.perform(post("/api/category-matching-rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"category":"Bevásárlás","keyword":"ALDI"}"""))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.rule.id").value(11))
                .andExpect(jsonPath("$.categorised").value(7));
    }

    @Test
    void rejectsARuleWithNoCategoryChosen() throws Exception {
        mockMvc.perform(post("/api/category-matching-rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"keyword":"ALDI"}"""))
                .andExpect(status().isBadRequest());

        verify(service, never()).add(null, "ALDI");
    }

    @Test
    void answersARuleThatIsAlreadyThereApartFromAMalformedOne() throws Exception {
        when(service.add("Bevásárlás", "ALDI"))
                .thenThrow(new DuplicateMatchingRuleException("already there"));

        mockMvc.perform(post("/api/category-matching-rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"category":"Bevásárlás","keyword":"ALDI"}"""))
                .andExpect(status().isConflict());
    }

    @Test
    void rejectsARuleForAnUnknownCategory() throws Exception {
        when(service.add("Nincs ilyen", "ALDI"))
                .thenThrow(new IllegalArgumentException("Unknown category: Nincs ilyen"));

        mockMvc.perform(post("/api/category-matching-rules")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"category":"Nincs ilyen","keyword":"ALDI"}"""))
                .andExpect(status().isBadRequest());
    }

    @Test
    void removesARule() throws Exception {
        when(service.delete(10L)).thenReturn(true);

        mockMvc.perform(delete("/api/category-matching-rules/10"))
                .andExpect(status().isNoContent());
    }

    @Test
    void answersNotFoundForARuleThatIsNotThere() throws Exception {
        when(service.delete(anyLong())).thenReturn(false);

        mockMvc.perform(delete("/api/category-matching-rules/99"))
                .andExpect(status().isNotFound());
    }
}
