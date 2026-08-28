package com.cashtracker.excelimport;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.io.InputStream;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(ExcelImportController.class)
class ExcelImportControllerTest {

    private static final String XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private ExcelImportService service;

    @Test
    void answersWithHowManyTransactionsWereStoredAndHowManyWereAlreadyThere() throws Exception {
        when(service.importTransactions(any(InputStream.class)))
                .thenReturn(new ExcelImportResult(5, 3));

        mockMvc.perform(multipart("/api/transactions/import").file(file("valami")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.imported").value(5))
                .andExpect(jsonPath("$.skipped").value(3));
    }

    @Test
    void handsBackTheReasonAFileWasRejectedForTheToastToShow() throws Exception {
        when(service.importTransactions(any(InputStream.class)))
                .thenThrow(new ExcelImportException("A fájl 15. sorában nem található a várt fejléc."));

        mockMvc.perform(multipart("/api/transactions/import").file(file("valami")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("A fájl 15. sorában nem található a várt fejléc."));
    }

    @Test
    void rejectsAnEmptyUploadWithoutTroublingTheParser() throws Exception {
        mockMvc.perform(multipart("/api/transactions/import").file(file("")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").isNotEmpty());

        verify(service, never()).importTransactions(any());
    }

    private static MockMultipartFile file(String content) {
        return new MockMultipartFile("file", "transactions.xlsx", XLSX, content.getBytes());
    }
}
