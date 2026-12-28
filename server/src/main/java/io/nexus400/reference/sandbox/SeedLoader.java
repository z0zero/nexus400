package io.nexus400.reference.sandbox;

import io.nexus400.core.catalog.Catalog;
import io.nexus400.core.catalog.GlAccount.GlClass;
import io.nexus400.core.money.Money;
import io.nexus400.reference.numbering.NumberSeries;
import io.nexus400.rules.CalendarRules;
import io.nexus400.sandbox.CoreSeed;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Writes the catalogue and the core seed into empty tables. Every trigger and constraint is active while it does. */
@Component
class SeedLoader {

    private final JdbcTemplate jdbc;
    private final Catalog catalog;
    private final NumberSeries numbers;

    SeedLoader(JdbcTemplate jdbc, Catalog catalog, NumberSeries numbers) {
        this.jdbc = jdbc;
        this.catalog = catalog;
        this.numbers = numbers;
    }

    void load(CoreSeed seed, LocalDate businessDate, String passwordHash) {
        loadCatalogue();
        loadBankWideData(seed, businessDate, passwordHash);
        loadCustomersAndAccounts(seed);
        loadProducts(seed);
        loadTillsAndJournals(seed);
        seed.customers().forEach(customer -> numbers.continueAfterCif(customer.cifNo()));
        seed.accounts().forEach(account -> numbers.continueAfterAccount(account.accountNo()));
        seed.virtualAccounts().forEach(va -> numbers.continueAfterVirtualAccount(va.vaNo()));
    }

    private void loadCatalogue() {
        insert("branch (code, name, city, kind)", catalog.branches(),
                branch -> row(branch.code(), branch.name(), branch.city(), branch.kind()));
        insert("currency (code, name, posting_scale)", catalog.currencies(),
                currency -> row(currency.code(), currency.name(), currency.postingScale()));
        insert("gl_account (code, name, gl_class, centralised, manual)", catalog.glAccounts(),
                gl -> row(gl.code(), gl.name(), gl.glClass().name(), gl.centralised(), gl.manual()));
        insert("txn_code (code, name, customer_initiated, reversible)", catalog.txnCodes(),
                code -> row(code.code(), code.name(), code.customerInitiated(), code.reversible()));
        insert("product (code, name, account_class, kind, control_gl, min_balance)", catalog.products(),
                product -> row(product.code(), product.name(), product.accountClass(), product.kind().name(), product.controlGl(),
                        product.minBalance() == null ? Money.ZERO : product.minBalance()));
        insert("parameter (parameter_key, parameter_value, parameter_type, min_value, max_value, description)", catalog.parameters(),
                parameter -> row(parameter.key(), parameter.value(), parameter.type().name(), parameter.min(), parameter.max(),
                        parameter.description()));
    }

    private void loadBankWideData(CoreSeed seed, LocalDate businessDate, String passwordHash) {
        insert("business_day (business_date, state, previous_date)", List.of(businessDate),
                date -> row(date, seed.dayState(), CalendarRules.previous(date, catalog.calendar())));
        insert("app_user (user_id, name, role_code, branch_code, password_hash)", seed.users(),
                user -> row(user.userId(), user.name(), user.role(), user.branch(), passwordHash));
        insert("fx_rate (currency, rate_date, buy_rate, mid_rate, sell_rate)", seed.fxRates(),
                rate -> row(rate.currency(), rate.rateDate(), rate.buy(), rate.mid(), rate.sell()));
        insert("biller (biller_code, name)", seed.billers(), biller -> row(biller.billerCode(), biller.name()));
        insert("merchant (merchant_id, name, city)", seed.merchants(),
                merchant -> row(merchant.merchantId(), merchant.name(), merchant.city()));
    }

    private void loadCustomersAndAccounts(CoreSeed seed) {
        insert("customer (cif_no, branch_code, name, type, risk_rating, status, email, phone, opened_on)", seed.customers(),
                customer -> row(customer.cifNo(), customer.branch(), customer.name(), customer.type(), customer.riskRating(),
                        customer.status(), customer.email(), customer.phone(), customer.openedOn()));
        insert("account (account_no, cif_no, branch_code, product_code, control_gl, currency, status, restriction, ledger_balance,"
                        + " accrued_interest, accrued_posted, opened_on, last_customer_txn_on)", seed.accounts(),
                account -> row(account.accountNo(), account.cifNo(), account.branch(), account.productCode(),
                        catalog.product(account.productCode()).controlGl(), account.currency(), account.status(), account.restriction(),
                        account.ledgerBalance(), account.accruedInterest(), account.accruedPosted(), account.openedOn(),
                        account.lastCustomerTxnOn()));
        insert("virtual_account (va_no, name, account_no, status)", seed.virtualAccounts(),
                va -> row(va.vaNo(), va.name(), va.accountNo(), va.status()));
    }

    private void loadProducts(CoreSeed seed) {
        insert("term_deposit (account_no, linked_account_no, principal, rate, term_months, start_date, maturity_date, instruction, status)",
                seed.termDeposits(),
                deposit -> row(deposit.accountNo(), deposit.linkedAccountNo(), deposit.principal(), deposit.rate(), deposit.termMonths(),
                        deposit.startDate(), deposit.maturityDate(), deposit.instruction(), deposit.status()));
        insert("loan (account_no, settlement_account_no, principal, rate, penalty_rate, term_months, start_date, payment, status)",
                seed.loans(),
                loan -> row(loan.accountNo(), loan.settlementAccountNo(), loan.principal(), loan.rate(), loan.penaltyRate(),
                        loan.termMonths(), loan.startDate(), loan.payment(), loan.status()));
        seed.loans().forEach(loan -> insert("loan_instalment (account_no, instalment_no, due_date, principal, interest, status)",
                loan.instalments(),
                instalment -> row(loan.accountNo(), instalment.number(), instalment.dueDate(), instalment.principal(),
                        instalment.interest(), instalment.status())));
    }

    private void loadTillsAndJournals(CoreSeed seed) {
        insert("till (user_id, branch_code, business_date, currency, opening_amount, cash_in, cash_out, status)", seed.tills(),
                till -> row(till.userId(), till.branch(), till.businessDate(), till.currency(), till.opening(), till.cashIn(),
                        till.cashOut(), till.status()));
        Map<String, String> tillsByUser = new HashMap<>();
        jdbc.query("select user_id, till_id from till", till -> {
            tillsByUser.put(till.getString("user_id"), till.getString("till_id"));
        });
        insert("journal (journal_no, txn_code, business_date, value_date, origin_branch, channel, maker, checker, narrative, till_id,"
                        + " amount, currency, line_count, posted_at)", seed.journals(),
                journal -> row(journalNo(journal), journal.txnCode(), journal.businessDate(), journal.businessDate(),
                        journal.originBranch(), journal.channel(), journal.maker(), journal.checker(), journal.narrative(),
                        "TIL".equals(journal.txnCode()) ? tillsByUser.get(journal.maker()) : null, headline(journal),
                        journal.lines().getFirst().currency(), journal.lines().size(), journal.postedAt()));
        RunningBalances balances = new RunningBalances();
        seed.journals().forEach(journal -> loadLines(journal, balances));
        jdbc.update("""
                insert into channel_usage (account_no, channel, business_date, amount)
                select l.account_no, j.channel, j.business_date, sum(l.amount)
                from journal_line l
                         join journal j on j.journal_no = l.journal_no
                         join txn_code t on t.code = j.txn_code
                where l.account_no is not null and l.dr_cr = 'D' and t.customer_initiated
                group by l.account_no, j.channel, j.business_date
                """);
        jdbc.queryForObject("select setval('journal_no_seq', ?, false)", Long.class, seed.nextReferenceNumber());
    }

    private void loadLines(CoreSeed.Journal journal, RunningBalances balances) {
        int[] lineNo = new int[1];
        insert("journal_line (journal_no, line_no, business_date, branch_code, gl_code, account_no, currency, dr_cr, amount, balance_after)",
                journal.lines(),
                line -> row(journalNo(journal), ++lineNo[0], journal.businessDate(), line.branch(), line.gl(), line.accountNo(),
                        line.currency(), line.drCr(), line.amount(), balances.after(line)));
    }

    private static long journalNo(CoreSeed.Journal journal) {
        return Long.parseLong(journal.reference().substring("NX".length()));
    }

    /** Seeded journals hold one currency each and no inter-branch lines. */
    private static BigDecimal headline(CoreSeed.Journal journal) {
        return journal.lines().stream().filter(line -> "D".equals(line.drCr())).map(CoreSeed.Line::amount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private final class RunningBalances {
        private final Map<String, BigDecimal> balances = new HashMap<>();

        BigDecimal after(CoreSeed.Line line) {
            if (line.accountNo() == null) {
                return null;
            }
            String increasingSide = catalog.glAccount(line.gl()).glClass() == GlClass.ASSET ? "D" : "C";
            BigDecimal change = increasingSide.equals(line.drCr()) ? line.amount() : line.amount().negate();
            return balances.merge(line.accountNo(), change, BigDecimal::add);
        }
    }

    private <T> void insert(String target, List<T> entries, Function<T, Object[]> columns) {
        long placeholders = target.chars().filter(character -> character == ',').count();
        jdbc.batchUpdate("insert into " + target + " values (?" + ", ?".repeat((int) placeholders) + ")",
                entries.stream().map(columns).toList());
    }

    private static Object[] row(Object... columns) {
        return columns;
    }
}
