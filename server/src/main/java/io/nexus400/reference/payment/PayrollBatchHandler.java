package io.nexus400.reference.payment;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.core.money.Currency;
import io.nexus400.reference.engine.ApprovalTerms;
import io.nexus400.reference.engine.CommandContext;
import io.nexus400.reference.engine.CommandHandler;
import io.nexus400.reference.engine.Effect;
import io.nexus400.reference.engine.Prepared;
import io.nexus400.reference.ledger.Account;
import io.nexus400.reference.ledger.AccountRules;
import io.nexus400.reference.ledger.AccountStore;
import io.nexus400.reference.ledger.JournalDraft;
import io.nexus400.reference.ledger.LedgerPoster;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;

/** Pays many employees from one account in one journal. The first line that cannot be paid refuses the whole batch. */
@Component
class PayrollBatchHandler implements CommandHandler<PayrollBatchHandler.Payload> {

    record Payload(String fromAccountNo, String batchName, List<Line> lines) {
    }

    record Line(String accountNo, BigDecimal amount) {
    }

    private record Credit(Account account, BigDecimal amount) {
    }

    private static final String LINE_FEE = "PAYROLL_LINE";

    private final Catalog catalog;
    private final AccountStore accounts;
    private final LedgerPoster ledger;

    PayrollBatchHandler(Catalog catalog, AccountStore accounts, LedgerPoster ledger) {
        this.catalog = catalog;
        this.accounts = accounts;
        this.ledger = ledger;
    }

    @Override
    public Operation operation() {
        return Operation.PAYROLL_BATCH;
    }

    @Override
    public Class<Payload> payloadType() {
        return Payload.class;
    }

    @Override
    public Prepared prepare(CommandContext context, Payload payload) {
        Map<String, Account> locked = accounts.lock(accountNumbers(payload));
        Account from = AccountRules.existing(locked, payload.fromAccountNo(), "fromAccountNo");
        AccountRules.requireDebitable(from, "fromAccountNo");
        Currency currency = catalog.currency(from.currency());
        List<Credit> credits = credits(payload.lines(), locked, from, currency);
        BigDecimal total = credits.stream().map(Credit::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal fees = catalog.fee(LINE_FEE, currency.code()).multiply(BigDecimal.valueOf(credits.size()));
        AccountRules.requireFunds(from, total.add(fees), "fromAccountNo");

        String origin = context.originBranch(from.branch());
        String summary = "Payroll " + payload.batchName() + " from " + from.accountNo() + ", lines: " + credits.size();
        return new Prepared(new ApprovalTerms(origin, total, currency.code(), summary), () -> {
            JournalDraft draft = ledger.draft("PAY").narrative(payload.batchName()).debit(from, total);
            credits.forEach(credit -> draft.credit(credit.account(), credit.amount()));
            return Effect.postedOrCompleted(ledger.post(context.journalHeader(origin), draft.fee(from, fees)));
        });
    }

    private static Set<String> accountNumbers(Payload payload) {
        Set<String> numbers = new HashSet<>();
        numbers.add(payload.fromAccountNo());
        payload.lines().forEach(line -> numbers.add(line.accountNo()));
        return numbers;
    }

    private static List<Credit> credits(List<Line> lines, Map<String, Account> locked, Account from, Currency currency) {
        List<Credit> credits = new ArrayList<>(lines.size());
        for (int index = 0; index < lines.size(); index++) {
            Line line = lines.get(index);
            String accountField = "lines[" + index + "].accountNo";
            Account employee = AccountRules.existing(locked, line.accountNo(), accountField);
            if (employee.accountNo().equals(from.accountNo())) {
                throw NxException.onField(ErrorCode.SAME_ACCOUNT, accountField);
            }
            AccountRules.requireCreditable(employee, accountField);
            AccountRules.requireCurrency(employee, currency, accountField);
            AccountRules.requireScale(line.amount(), currency, "lines[" + index + "].amount");
            credits.add(new Credit(employee, line.amount()));
        }
        return credits;
    }
}
