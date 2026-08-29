package com.cashtracker.prediction;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(BalancePredictionController.class)
class BalancePredictionControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private BalancePredictionService service;

    private static MockMultipartFile file(String content) {
        return new MockMultipartFile("file", "predictions.jsn", "application/json",
                content.getBytes(StandardCharsets.UTF_8));
    }

    @Test
    void answersWithHowManyDaysAndCorrectionsTheProjectionWrote() throws Exception {
        when(service.fillPredictedDays(any(InputStream.class)))
                .thenReturn(new BalancePredictionResult(369, 812));

        mockMvc.perform(multipart("/api/predictions").file(file("{}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.days").value(369))
                .andExpect(jsonPath("$.corrections").value(812));
    }

    /** Nothing to project is an ordinary answer, not an error: no day was predicted, and none is. */
    @Test
    void answersWithZeroWhenThereWasNothingToProject() throws Exception {
        when(service.fillPredictedDays(any(InputStream.class)))
                .thenReturn(new BalancePredictionResult(0, 0));

        mockMvc.perform(multipart("/api/predictions").file(file("{}")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.days").value(0));
    }

    @Test
    void handsBackTheReasonAFileWasRejectedForTheToastToShow() throws Exception {
        when(service.fillPredictedDays(any(InputStream.class)))
                .thenThrow(new PredictionFileException("A fájl 12. sora nem értelmezhető JSON objektum."));

        mockMvc.perform(multipart("/api/predictions").file(file("nonsense")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("A fájl 12. sora nem értelmezhető JSON objektum."));
    }

    @Test
    void refusesAnEmptyFileWithoutReadingIt() throws Exception {
        mockMvc.perform(multipart("/api/predictions").file(file("")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("A kiválasztott fájl üres."));

        verify(service, never()).fillPredictedDays(any(InputStream.class));
    }

    /** The file is the other half of the projection, so a request without one is not a request. */
    @Test
    void refusesARequestCarryingNoFileAtAll() throws Exception {
        mockMvc.perform(multipart("/api/predictions"))
                .andExpect(status().isBadRequest());

        verify(service, never()).fillPredictedDays(any(InputStream.class));
    }
}
