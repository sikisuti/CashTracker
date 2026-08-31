package com.cashtracker.dailybalance;

import java.time.LocalDate;

public record DailyBalanceDto(
        LocalDate date,
        long balance,
        boolean balanceSetManually,
        boolean predicted,
        boolean reviewed,
        /**
         * What the day cost that no correction accounts for -- measured on a settled day, projected
         * on a predicted one. Signed as the bank writes it, so ordinary spending is negative. Not
         * read off the entity like the rest: it is worked out over the day's transactions and
         * corrections, or over the months before it, so the service hands it in. See
         * {@link UnpairedSpendService}.
         */
        long unpairedSpend) {

    static DailyBalanceDto from(DailyBalance dailyBalance, long unpairedSpend) {
        return new DailyBalanceDto(
                dailyBalance.getDate(),
                dailyBalance.getBalance(),
                dailyBalance.isBalanceSetManually(),
                dailyBalance.isPredicted(),
                dailyBalance.isReviewed(),
                unpairedSpend);
    }
}
