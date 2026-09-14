package com.cashtracker.saving;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class SavingServiceTest {

    @Mock
    private SavingRepository repository;

    @InjectMocks
    private SavingService service;

    @Test
    void listsEverySavingEarliestFirst() {
        when(repository.findAllByOrderByFromAscIdAsc()).thenReturn(List.of(
                new Saving(LocalDate.of(2024, 7, 1), LocalDate.of(2025, 12, 31), 400_000, "Megtakarítás"),
                new Saving(LocalDate.of(2026, 8, 27), null, 6_000_000, "Megtakarítás")));

        assertThat(service.findAll())
                .extracting(SavingDto::from, SavingDto::to, SavingDto::amount)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple(
                                LocalDate.of(2024, 7, 1), LocalDate.of(2025, 12, 31), 400_000L),
                        org.assertj.core.groups.Tuple.tuple(LocalDate.of(2026, 8, 27), null, 6_000_000L));
    }

    @Test
    void storesASavingWithNoEnd() {
        when(repository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        SavingDto stored = service.add(
                new SavingRequest(LocalDate.of(2026, 8, 27), null, 6_000_000L, "Megtakarítás"));

        assertThat(stored.to()).isNull();
        assertThat(stored.amount()).isEqualTo(6_000_000);
    }

    @Test
    void rejectsASavingWithNoStart() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> service.add(new SavingRequest(null, null, 1000L, "")))
                .withMessageContaining("'from'");

        verify(repository, never()).save(any());
    }

    @Test
    void rejectsASavingWithNoAmount() {
        assertThatIllegalArgumentException()
                .isThrownBy(() -> service.add(new SavingRequest(LocalDate.of(2026, 1, 1), null, null, "")))
                .withMessageContaining("'amount'");
    }

    /**
     * The end is the first day the amount no longer counts, so a span ending on the day it starts
     * covers nothing -- a row that would look like the figure never showed up.
     */
    @Test
    void rejectsASpanThatEndsBeforeItCountsAnywhere() {
        assertThatIllegalArgumentException().isThrownBy(() -> service.add(new SavingRequest(
                LocalDate.of(2026, 1, 10), LocalDate.of(2026, 1, 10), 1000L, "")));

        assertThatIllegalArgumentException().isThrownBy(() -> service.add(new SavingRequest(
                LocalDate.of(2026, 1, 10), LocalDate.of(2026, 1, 9), 1000L, "")));
    }

    /** A saving is a figure; it needs no words, and an absent comment is stored as none. */
    @Test
    void storesAMissingCommentAsNone() {
        when(repository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        assertThat(service.add(new SavingRequest(LocalDate.of(2026, 1, 1), null, 1000L, null)).comment())
                .isEmpty();
    }

    @Test
    void rewritesEveryFieldOfAStoredSaving() {
        Saving stored = new Saving(LocalDate.of(2026, 1, 1), null, 1000, "Régi");
        when(repository.findById(4L)).thenReturn(Optional.of(stored));
        when(repository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        Optional<SavingDto> updated = service.update(4L, new SavingRequest(
                LocalDate.of(2026, 2, 1), LocalDate.of(2026, 3, 1), 2000L, "Új"));

        assertThat(updated).get().extracting(SavingDto::from, SavingDto::to, SavingDto::amount,
                        SavingDto::comment)
                .containsExactly(LocalDate.of(2026, 2, 1), LocalDate.of(2026, 3, 1), 2000L, "Új");

        ArgumentCaptor<Saving> saved = ArgumentCaptor.forClass(Saving.class);
        verify(repository).save(saved.capture());
        assertThat(saved.getValue()).isSameAs(stored);
    }

    @Test
    void answersEmptyWhenRewritingASavingThatIsNotThere() {
        when(repository.findById(99L)).thenReturn(Optional.empty());

        assertThat(service.update(99L, new SavingRequest(LocalDate.of(2026, 1, 1), null, 1000L, "")))
                .isEmpty();
    }

    @Test
    void removesASavingAndAnswersFalseForOneThatIsNotThere() {
        when(repository.existsById(4L)).thenReturn(true);
        when(repository.existsById(99L)).thenReturn(false);

        assertThat(service.delete(4L)).isTrue();
        assertThat(service.delete(99L)).isFalse();

        verify(repository).deleteById(4L);
        verify(repository, never()).deleteById(99L);
    }
}
