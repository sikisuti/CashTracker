package com.cashtracker.saving;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;

/**
 * The read and write sides of the {@code savings} table, as the savings dialog edits it and the
 * balance curve reads it.
 *
 * <p>Overlapping spans are allowed rather than refused: two savings held at once (a bond beside a
 * deposit) are two rows covering the same days, and a day's saving is their sum. Nothing here
 * tries to tell that apart from a span typed by mistake -- only the person typing knows which it
 * is, and the dialog lists every row for them to see.
 */
@Service
public class SavingService {

    private final SavingRepository repository;

    public SavingService(SavingRepository repository) {
        this.repository = repository;
    }

    /** Every saving, earliest span first. */
    @Transactional(readOnly = true)
    public List<SavingDto> findAll() {
        return repository.findAllByOrderByFromAscIdAsc().stream()
                .map(SavingDto::from)
                .toList();
    }

    /**
     * Stores a new saving.
     *
     * @throws IllegalArgumentException if a field is missing or the span ends before it begins
     */
    @Transactional
    public SavingDto add(SavingRequest request) {
        validate(request);

        return SavingDto.from(repository.save(new Saving(
                request.from(), request.to(), request.amount(), comment(request))));
    }

    /**
     * Rewrites a saving whole, or answers empty when there is none by that id. All four fields at
     * once: the dialog edits one in the same form it adds one with, so every field comes back
     * filled and the same checks apply to both.
     *
     * @throws IllegalArgumentException if a field is missing or the span ends before it begins
     */
    @Transactional
    public Optional<SavingDto> update(long id, SavingRequest request) {
        validate(request);

        return repository.findById(id).map(saving -> {
            saving.set(request.from(), request.to(), request.amount(), comment(request));
            return SavingDto.from(repository.save(saving));
        });
    }

    /** Removes a saving, or answers false when there is none to remove. */
    @Transactional
    public boolean delete(long id) {
        if (!repository.existsById(id)) {
            return false;
        }

        repository.deleteById(id);
        return true;
    }

    /**
     * Everything a saving has to say. Checked here rather than left to the database: a span ending
     * before it begins covers no day at all, so it would store a row that counts nowhere and looks
     * like the figure simply failed to show up.
     */
    private static void validate(SavingRequest request) {
        require(request.from() != null, "from");
        require(request.amount() != null, "amount");

        if (request.to() != null && !request.to().isAfter(request.from())) {
            throw new IllegalArgumentException(
                    "'to' must be after 'from' -- it is the first day the amount no longer counts");
        }
    }

    private static void require(boolean given, String field) {
        if (!given) {
            throw new IllegalArgumentException("'" + field + "' is required");
        }
    }

    /** A saving needs no comment to be a figure; an absent one is stored as none rather than null. */
    private static String comment(SavingRequest request) {
        return request.comment() == null ? "" : request.comment().trim();
    }
}
