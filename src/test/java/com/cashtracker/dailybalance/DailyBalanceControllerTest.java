package com.cashtracker.dailybalance;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import com.cashtracker.correction.CorrectionDto;
import com.cashtracker.transaction.TransactionDto;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

import static org.hamcrest.Matchers.hasSize;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(DailyBalanceController.class)
class DailyBalanceControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private DailyBalanceService service;

    private static final LocalDate DATE = LocalDate.of(2026, 8, 19);

    @Test
    void returnsBalancesForTheRequestedRangeWithIsoDates() throws Exception {
        when(service.findInRange(any(), any())).thenReturn(
                List.of(new DailyBalanceDto(LocalDate.of(2026, 8, 19), 4818549, false, true, false, -12345)));

        mockMvc.perform(get("/api/daily-balances").param("from", "2026-08-01").param("to", "2026-08-31"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].date").value("2026-08-19"))
                .andExpect(jsonPath("$[0].balance").value(4818549))
                .andExpect(jsonPath("$[0].predicted").value(true))
                .andExpect(jsonPath("$[0].reviewed").value(false))
                .andExpect(jsonPath("$[0].unpairedSpend").value(-12345));

        verify(service).findInRange(LocalDate.of(2026, 8, 1), LocalDate.of(2026, 8, 31));
    }

    @Test
    void rejectsAnInvertedRangeWithBadRequest() throws Exception {
        when(service.findInRange(any(), any())).thenThrow(new IllegalArgumentException("inverted"));

        mockMvc.perform(get("/api/daily-balances").param("from", "2026-09-01").param("to", "2026-08-01"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void rejectsAMissingRangeParameterWithBadRequest() throws Exception {
        mockMvc.perform(get("/api/daily-balances").param("from", "2026-08-01"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void returnsTheTransactionsAndCorrectionsOfOneDay() throws Exception {
        when(service.findDetails(DATE)).thenReturn(Optional.of(new DayDetailsDto(
                new DailyBalanceDto(DATE, 4818549, false, false, true, -3700),
                List.of(new TransactionDto(7L, DATE, "kartyas vasarlas",
                        LocalDateTime.of(2026, 8, 19, 10, 30), -3200, "1234", "Bolt", "kenyer", "Elelmiszer")),
                List.of(new CorrectionDto(3L, "Elelmiszer", "keszpenz", -500, false, false, List.of())))));

        mockMvc.perform(get("/api/daily-balances/2026-08-19"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.balance.balance").value(4818549))
                .andExpect(jsonPath("$.balance.reviewed").value(true))
                .andExpect(jsonPath("$.transactions[0].amount").value(-3200))
                .andExpect(jsonPath("$.transactions[0].category").value("Elelmiszer"))
                .andExpect(jsonPath("$.corrections[0].amount").value(-500));
    }

    @Test
    void reportsNotFoundForADayWithoutAStoredBalance() throws Exception {
        when(service.findDetails(DATE)).thenReturn(Optional.empty());

        mockMvc.perform(get("/api/daily-balances/2026-08-19"))
                .andExpect(status().isNotFound());
    }

    @Test
    void marksADayReviewed() throws Exception {
        when(service.setReviewed(DATE, true))
                .thenReturn(Optional.of(new DailyBalanceDto(DATE, 4818549, false, false, true, -3700)));

        mockMvc.perform(patch("/api/daily-balances/2026-08-19")
                        .contentType(APPLICATION_JSON)
                        .content("{\"reviewed\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reviewed").value(true));

        verify(service).setReviewed(DATE, true);
    }

    @Test
    void reportsNotFoundWhenReviewingADayWithoutAStoredBalance() throws Exception {
        when(service.setReviewed(DATE, false)).thenReturn(Optional.empty());

        mockMvc.perform(patch("/api/daily-balances/2026-08-19")
                        .contentType(APPLICATION_JSON)
                        .content("{\"reviewed\":false}"))
                .andExpect(status().isNotFound());
    }

    private static final String CORRECTIONS = "/api/daily-balances/2026-08-19/corrections";

    private static final String NEW_CORRECTION =
            "{\"category\":\"Elelmiszer\",\"comment\":\"keszpenz\",\"amount\":-500,\"onlyMove\":false}";

    @Test
    void addsACorrectionToADayAndReportsItCreated() throws Exception {
        when(service.addCorrection(any(), any())).thenReturn(Optional.of(
                new CorrectionDto(3L, "Elelmiszer", "keszpenz", -500, false, false, List.of())));

        mockMvc.perform(post(CORRECTIONS).contentType(APPLICATION_JSON).content(NEW_CORRECTION))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(3))
                .andExpect(jsonPath("$.category").value("Elelmiszer"))
                .andExpect(jsonPath("$.amount").value(-500))
                .andExpect(jsonPath("$.pairedTransactionIds", hasSize(0)));

        verify(service).addCorrection(DATE,
                new CorrectionRequest("Elelmiszer", "keszpenz", -500L, false));
    }

    @Test
    void reportsNotFoundWhenAddingACorrectionToADayWithoutAStoredBalance() throws Exception {
        when(service.addCorrection(any(), any())).thenReturn(Optional.empty());

        mockMvc.perform(post(CORRECTIONS).contentType(APPLICATION_JSON).content(NEW_CORRECTION))
                .andExpect(status().isNotFound());
    }

    @Test
    void reportsBadRequestWhenAddingACorrectionToAReviewedDay() throws Exception {
        when(service.addCorrection(any(), any())).thenThrow(new IllegalArgumentException("reviewed"));

        mockMvc.perform(post(CORRECTIONS).contentType(APPLICATION_JSON).content(NEW_CORRECTION))
                .andExpect(status().isBadRequest());
    }

    /** A nameless correction would be a blank row in the panel, which names them by comment. */
    @Test
    void rejectsACorrectionWithABlankCommentAsBadRequest() throws Exception {
        mockMvc.perform(post(CORRECTIONS).contentType(APPLICATION_JSON)
                        .content("{\"category\":\"Elelmiszer\",\"comment\":\"  \",\"amount\":-500,\"onlyMove\":false}"))
                .andExpect(status().isBadRequest());

        verify(service, never()).addCorrection(any(), any());
    }

    /** An omitted amount must not be read as nought, nor an omitted flag as new money. */
    @Test
    void rejectsACorrectionMissingItsAmountOrFlagAsBadRequest() throws Exception {
        mockMvc.perform(post(CORRECTIONS).contentType(APPLICATION_JSON)
                        .content("{\"category\":\"Elelmiszer\",\"comment\":\"keszpenz\",\"onlyMove\":false}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post(CORRECTIONS).contentType(APPLICATION_JSON)
                        .content("{\"category\":\"Elelmiszer\",\"comment\":\"keszpenz\",\"amount\":-500}"))
                .andExpect(status().isBadRequest());

        verify(service, never()).addCorrection(any(), any());
    }

    /** The button on a transaction's row writes the correction and its claim in one request. */
    @Test
    void addsACorrectionAlreadyClaimingATransaction() throws Exception {
        when(service.addCorrection(any(), any())).thenReturn(Optional.of(
                new CorrectionDto(3L, "Elelmiszer", "keszpenz", -500, false, false, List.of(7L))));

        mockMvc.perform(post(CORRECTIONS).contentType(APPLICATION_JSON)
                        .content("{\"category\":\"Elelmiszer\",\"comment\":\"keszpenz\",\"amount\":-500,"
                                + "\"onlyMove\":false,\"pairedTransactionIds\":[7]}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.pairedTransactionIds[0]").value(7));

        verify(service).addCorrection(DATE,
                new CorrectionRequest("Elelmiszer", "keszpenz", -500L, false, List.of(7L)));
    }

    @Test
    void rejectsACorrectionWithoutACategoryAsBadRequest() throws Exception {
        mockMvc.perform(post(CORRECTIONS).contentType(APPLICATION_JSON)
                        .content("{\"comment\":\"keszpenz\",\"amount\":-500,\"onlyMove\":false}"))
                .andExpect(status().isBadRequest());

        verify(service, never()).addCorrection(any(), any());
    }

    private static final String ONE_CORRECTION = "/api/daily-balances/2026-08-19/corrections/3";

    @Test
    void rewritesACorrectionsOwnFields() throws Exception {
        when(service.updateCorrection(any(), anyLong(), any())).thenReturn(Optional.of(
                new CorrectionDto(3L, "Elelmiszer", "keszpenz", -500, false, false, List.of(7L))));

        mockMvc.perform(put(ONE_CORRECTION).contentType(APPLICATION_JSON).content(NEW_CORRECTION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(3))
                .andExpect(jsonPath("$.comment").value("keszpenz"))
                // What it claims is no part of the edit, and comes back as it was.
                .andExpect(jsonPath("$.pairedTransactionIds", hasSize(1)));

        verify(service).updateCorrection(DATE, 3L,
                new CorrectionRequest("Elelmiszer", "keszpenz", -500L, false));
    }

    /** Pairing has its own endpoint; an edit that named transactions would store none of them. */
    @Test
    void rejectsAnEditThatNamesTransactionsAsBadRequest() throws Exception {
        mockMvc.perform(put(ONE_CORRECTION).contentType(APPLICATION_JSON)
                        .content("{\"category\":\"Elelmiszer\",\"comment\":\"keszpenz\",\"amount\":-500,"
                                + "\"onlyMove\":false,\"pairedTransactionIds\":[7]}"))
                .andExpect(status().isBadRequest());

        verify(service, never()).updateCorrection(any(), anyLong(), any());
    }

    @Test
    void reportsNotFoundWhenRewritingACorrectionThatIsNotThere() throws Exception {
        when(service.updateCorrection(any(), anyLong(), any())).thenReturn(Optional.empty());

        mockMvc.perform(put(ONE_CORRECTION).contentType(APPLICATION_JSON).content(NEW_CORRECTION))
                .andExpect(status().isNotFound());
    }

    @Test
    void reportsBadRequestWhenRewritingACorrectionOfAReviewedDay() throws Exception {
        when(service.updateCorrection(any(), anyLong(), any()))
                .thenThrow(new IllegalArgumentException("reviewed"));

        mockMvc.perform(put(ONE_CORRECTION).contentType(APPLICATION_JSON).content(NEW_CORRECTION))
                .andExpect(status().isBadRequest());
    }

    /** The same fields are required of an edit as of a new correction -- it is the same form. */
    @Test
    void rejectsAnEditMissingAFieldAsBadRequest() throws Exception {
        mockMvc.perform(put(ONE_CORRECTION).contentType(APPLICATION_JSON)
                        .content("{\"category\":\"Elelmiszer\",\"comment\":\"  \",\"amount\":-500,\"onlyMove\":false}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(put(ONE_CORRECTION).contentType(APPLICATION_JSON)
                        .content("{\"category\":\"Elelmiszer\",\"comment\":\"keszpenz\",\"onlyMove\":false}"))
                .andExpect(status().isBadRequest());

        verify(service, never()).updateCorrection(any(), anyLong(), any());
    }

    @Test
    void removesACorrectionFromItsDay() throws Exception {
        when(service.deleteCorrection(DATE, 3L)).thenReturn(true);

        mockMvc.perform(delete(ONE_CORRECTION)).andExpect(status().isNoContent());

        verify(service).deleteCorrection(DATE, 3L);
    }

    @Test
    void reportsNotFoundWhenDeletingACorrectionThatIsNotThere() throws Exception {
        when(service.deleteCorrection(DATE, 3L)).thenReturn(false);

        mockMvc.perform(delete(ONE_CORRECTION)).andExpect(status().isNotFound());
    }

    @Test
    void reportsBadRequestWhenDeletingOnAReviewedDay() throws Exception {
        when(service.deleteCorrection(DATE, 3L)).thenThrow(new IllegalArgumentException("reviewed"));

        mockMvc.perform(delete(ONE_CORRECTION)).andExpect(status().isBadRequest());
    }

    private static final String PAIRINGS = "/api/daily-balances/2026-08-19/corrections/3/paired-transactions";

    @Test
    void setsEveryTransactionOfACorrectionAtOnce() throws Exception {
        when(service.setPairedTransactions(DATE, 3L, List.of(7L, 9L))).thenReturn(Optional.of(
                new CorrectionDto(3L, "Elelmiszer", "keszpenz", -500, false, false, List.of(7L, 9L))));

        mockMvc.perform(put(PAIRINGS).contentType(APPLICATION_JSON).content("{\"transactionIds\":[7,9]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pairedTransactionIds", hasSize(2)))
                .andExpect(jsonPath("$.pairedTransactionIds[0]").value(7))
                .andExpect(jsonPath("$.pairedTransactionIds[1]").value(9));

        verify(service).setPairedTransactions(DATE, 3L, List.of(7L, 9L));
    }

    @Test
    void reportsNotFoundWhenPairingACorrectionThatIsNotThere() throws Exception {
        when(service.setPairedTransactions(DATE, 3L, List.of(7L))).thenReturn(Optional.empty());

        mockMvc.perform(put(PAIRINGS).contentType(APPLICATION_JSON).content("{\"transactionIds\":[7]}"))
                .andExpect(status().isNotFound());
    }

    @Test
    void reportsBadRequestWhenTheChosenTransactionIsNotAllowed() throws Exception {
        when(service.setPairedTransactions(DATE, 3L, List.of(7L)))
                .thenThrow(new IllegalArgumentException("other day"));

        mockMvc.perform(put(PAIRINGS).contentType(APPLICATION_JSON).content("{\"transactionIds\":[7]}"))
                .andExpect(status().isBadRequest());
    }

    /** An omitted list must not be read as an empty one, which would release every pairing. */
    @Test
    void rejectsAPairingWithoutTheTransactionListAsBadRequest() throws Exception {
        mockMvc.perform(put(PAIRINGS).contentType(APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());

        verify(service, never()).setPairedTransactions(any(), anyLong(), any());
    }

    @Test
    void releasesEveryTransactionOfACorrection() throws Exception {
        when(service.clearPairedTransactions(DATE, 3L)).thenReturn(Optional.of(
                new CorrectionDto(3L, "Elelmiszer", "keszpenz", -500, false, false, List.of())));

        mockMvc.perform(delete(PAIRINGS))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pairedTransactionIds", hasSize(0)))
                .andExpect(jsonPath("$.amount").value(-500));

        verify(service).clearPairedTransactions(DATE, 3L);
    }

    @Test
    void reportsNotFoundWhenUnpairingACorrectionThatIsNotThere() throws Exception {
        when(service.clearPairedTransactions(DATE, 3L)).thenReturn(Optional.empty());

        mockMvc.perform(delete(PAIRINGS)).andExpect(status().isNotFound());
    }

    @Test
    void reportsBadRequestWhenUnpairingOnAReviewedDay() throws Exception {
        when(service.clearPairedTransactions(DATE, 3L)).thenThrow(new IllegalArgumentException("reviewed"));

        mockMvc.perform(delete(PAIRINGS)).andExpect(status().isBadRequest());
    }

    @Test
    void rejectsAPatchWithoutTheReviewedFlagAsBadRequest() throws Exception {
        mockMvc.perform(patch("/api/daily-balances/2026-08-19")
                        .contentType(APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isBadRequest());
    }

    private static final String DAY_OF_CORRECTION = "/api/daily-balances/2026-08-19/corrections/3/day";
    private static final LocalDate TARGET = LocalDate.of(2026, 8, 22);

    @Test
    void movesACorrectionToTheDayNamedInTheBody() throws Exception {
        when(service.moveCorrection(DATE, 3L, TARGET)).thenReturn(Optional.of(
                new CorrectionDto(3L, "Elelmiszer", "keszpenz", -500, false, false, List.of())));

        mockMvc.perform(put(DAY_OF_CORRECTION).contentType(APPLICATION_JSON).content("{\"date\":\"2026-08-22\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(3))
                .andExpect(jsonPath("$.amount").value(-500));

        verify(service).moveCorrection(DATE, 3L, TARGET);
    }

    @Test
    void reportsNotFoundWhenMovingACorrectionThatIsNotThere() throws Exception {
        when(service.moveCorrection(DATE, 3L, TARGET)).thenReturn(Optional.empty());

        mockMvc.perform(put(DAY_OF_CORRECTION).contentType(APPLICATION_JSON).content("{\"date\":\"2026-08-22\"}"))
                .andExpect(status().isNotFound());
    }

    /** A paired correction, a settled day, a day with no balance to drop it on -- all bad requests. */
    @Test
    void reportsBadRequestWhenTheMoveIsNotAllowed() throws Exception {
        when(service.moveCorrection(DATE, 3L, TARGET)).thenThrow(new IllegalArgumentException("paired"));

        mockMvc.perform(put(DAY_OF_CORRECTION).contentType(APPLICATION_JSON).content("{\"date\":\"2026-08-22\"}"))
                .andExpect(status().isBadRequest());
    }

    /** An omitted date must not be read as the day in the path, which would store nothing at all. */
    @Test
    void rejectsAMoveWithoutATargetDayAsBadRequest() throws Exception {
        mockMvc.perform(put(DAY_OF_CORRECTION).contentType(APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());

        verify(service, never()).moveCorrection(any(), anyLong(), any());
    }
}
