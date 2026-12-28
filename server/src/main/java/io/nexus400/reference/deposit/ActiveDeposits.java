package io.nexus400.reference.deposit;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.reference.deposit.TermDeposit.Status;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Component;

/** The way every service on a running deposit gets hold of it: existence, branch, then state. */
@Component
class ActiveDeposits {

    record ActiveDeposit(TermDeposit terms, Account account, Account linked) {
    }

    private static final String FIELD = "accountNo";

    private final AccountStore accounts;
    private final TermDepositStore deposits;

    ActiveDeposits(AccountStore accounts, TermDepositStore deposits) {
        this.accounts = accounts;
        this.deposits = deposits;
    }

    ActiveDeposit lock(CommandContext context, String accountNo) {
        // The linked account never changes, so it may be looked up before the locks that have to be taken in one go.
        Optional<String> linkedNo = deposits.find(accountNo).map(TermDeposit::linkedAccountNo);
        Map<String, Account> locked = accounts.lock(linkedNo.map(linked -> List.of(accountNo, linked)).orElse(List.of(accountNo)));
        Account account = AccountRules.existing(locked, accountNo, FIELD);
        context.requireBranch(account.branch(), FIELD);
        return linkedNo.flatMap(linked -> deposits.find(accountNo))
                .filter(deposit -> deposit.status() == Status.ACTIVE)
                .map(deposit -> new ActiveDeposit(deposit, account, locked.get(deposit.linkedAccountNo())))
                .orElseThrow(() -> NxException.onField(ErrorCode.TD_NOT_ACTIVE, FIELD));
    }
}
