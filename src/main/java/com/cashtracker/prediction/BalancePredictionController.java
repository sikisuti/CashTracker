package com.cashtracker.prediction;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;

@RestController
@RequestMapping("/api/predictions")
public class BalancePredictionController {

    private static final Logger log = LoggerFactory.getLogger(BalancePredictionController.class);

    private final BalancePredictionService service;

    public BalancePredictionController(BalancePredictionService service) {
        this.service = service;
    }

    /**
     * Projects the days ahead from the uploaded predictions file, answering with how many days it
     * wrote and how many recurring corrections it placed.
     *
     * <p>The file is required: what the days ahead move by is the everyday spending worked out from
     * history <em>plus</em> what the file says recurs, and a projection missing the second half
     * would quietly leave out every salary and bill.
     *
     * <p>A POST rather than a PUT even though running it twice over the same file leaves the same
     * balances: what the request asks for is the run, not a state to put the days into, and the
     * answer is about that run.
     *
     * <p>Nothing here is asynchronous. A year of days over several years of history takes a fraction
     * of a second, so the button waits for it rather than the app growing a job to poll.
     */
    @PostMapping
    public BalancePredictionResult predict(@RequestParam("file") MultipartFile file) {
        if (file.isEmpty()) {
            throw new PredictionFileException("A kiválasztott fájl üres.");
        }

        try (InputStream input = file.getInputStream()) {
            return service.fillPredictedDays(input);
        } catch (IOException exception) {
            throw new PredictionFileException("A feltöltött fájl nem olvasható.", exception);
        }
    }

    /** A JSON body rather than bare text, so the browser can read the message off one known field. */
    @ExceptionHandler(PredictionFileException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public PredictionFileError handleUnreadableFile(PredictionFileException exception) {
        log.warn("Predictions file rejected: {}", exception.getMessage(), exception);
        return new PredictionFileError(exception.getMessage());
    }
}
