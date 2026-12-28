package io.nexus400.reference.ledger;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Currency;
import io.nexus400.core.money.Money;
import java.math.BigDecimal;
import java.util.Map;

/** The common account checks of the contract. Each method checks exactly one stage, so handlers can keep the defined order. */
public final class AccountRules {

    private AccountRules() {
    }

    /** Two accounts of one command that passed existence, difference and side checks. */
    public record Pair(Account debit, Account credit) {

        public Pair requireSameCurrency() {
            if (!debit.currency().equals(credit.currency())) {
                throw new NxException(ErrorCode.CURRENCY_MISMATCH, null, debit.currency() + " and " + credit.currency() + ".");
            }
            return this;
        }
    }

    /** Existence of both accounts, then difference, then the debit side, then the credit side. */
    public static Pair pair(Map<String, Account> locked, String debitNo, String debitField, String creditNo, String creditField) {
        Account debit = existing(locked, debitNo, debitField);
        Account credit = existing(locked, creditNo, creditField);
        if (debit.accountNo().equals(credit.accountNo())) {
            throw NxException.onField(ErrorCode.SAME_ACCOUNT, creditField);
        }
        requireDebitable(debit, debitField);
        requireCreditable(credit, creditField);
        return new Pair(debit, credit);
    }

    public static Account existing(Map<String, Account> locked, String accountNo, String field) {
        Account account = locked.get(accountNo);
        if (account == null) {
            throw NxException.onField(ErrorCode.ACCOUNT_NOT_FOUND, field);
        }
        return account;
    }

    public static void requireDebitable(Account account, String field) {
        requireUnrestrictedDebit(account, field);
        refuseWhen(account.status() == AccountStatus.INACTIVE, ErrorCode.ACCOUNT_INACTIVE, field);
        refuseWhen(account.status() == AccountStatus.DORMANT, ErrorCode.ACCOUNT_DORMANT, field);
    }

    /** The debit checks without inactivity and dormancy, for services that the customer need not have used the account for. */
    public static void requireUnrestrictedDebit(Account account, String field) {
        requireOpenTransactional(account, field);
        refuseWhen(account.restriction().blocksDebit(), ErrorCode.ACCOUNT_RESTRICTED, field);
    }

    public static void requireCreditable(Account account, String field) {
        requireOpenTransactional(account, field);
        refuseWhen(account.restriction().blocksCredit(), ErrorCode.ACCOUNT_RESTRICTED, field);
        refuseWhen(account.status() == AccountStatus.DORMANT, ErrorCode.ACCOUNT_DORMANT, field);
    }

    /** Savings or giro and not closed. */
    public static void requireOpenTransactional(Account account, String field) {
        refuseWhen(!account.kind().transactional(), ErrorCode.PRODUCT_NOT_ELIGIBLE, field);
        requireNotClosed(account, field);
    }

    public static void requireNotClosed(Account account, String field) {
        refuseWhen(account.status() == AccountStatus.CLOSED, ErrorCode.ACCOUNT_CLOSED, field);
    }

    public static void requireCurrency(Account account, Currency currency, String field) {
        if (!account.currency().equals(currency.code())) {
            throw new NxException(ErrorCode.CURRENCY_MISMATCH, field, "Expected " + currency.code() + ", found " + account.currency() + ".");
        }
    }

    public static void requireScale(BigDecimal amount, Currency currency, String field) {
        if (!Money.fitsPostingScale(amount, currency)) {
            throw new NxException(ErrorCode.AMOUNT_SCALE, field, currency.code() + " allows " + currency.postingScale() + " decimals.");
        }
    }

    public static void requireFunds(Account account, BigDecimal needed, String field) {
        if (account.available().compareTo(needed) < 0) {
            throw new NxException(ErrorCode.INSUFFICIENT_FUNDS, field,
                    "Available " + Money.text(account.available()) + ", required " + Money.text(needed) + ".");
        }
    }

    private static void refuseWhen(boolean refused, ErrorCode code, String field) {
        if (refused) {
            throw NxException.onField(code, field);
        }
    }
}
