package io.nexus400.reference.schema;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.nexus400.core.error.ErrorCode;
import io.nexus400.support.Bank;
import io.nexus400.support.Database;
import io.nexus400.support.SandboxTest;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * What the login of the running server may do, as PostgreSQL itself reports it. That includes rights through a group, through PUBLIC
 * and through ownership. Every object needs a decision here, so a new table fails this test until somebody made one.
 */
@SandboxTest
class PrivilegesIT {

    /** A right with columns in brackets holds for these columns only. */
    private static final String TABLES = """
            account                 | SELECT, INSERT, UPDATE(ledger_balance accrued_interest accrued_posted status restriction last_customer_txn_on reactivated_on closed_on)
            account_hold            | SELECT, INSERT, UPDATE(status released_at released_by)
            app_user                | SELECT, INSERT, UPDATE(password_hash)
            approval                | SELECT, INSERT, UPDATE(status checker decided_at decision_reason reference)
            audit_log               | SELECT, INSERT(business_date user_id role_code branch_code channel operation request_key outcome replayed error_code reference approval_id correlation_id payload_digest execution_ms)
            audit_seal              | SELECT, INSERT(business_date record_count first_audit_no last_audit_no digest previous_digest)
            batch_run               | SELECT, INSERT, UPDATE(status attempt_count completed_at error_detail)
            batch_step              | SELECT, INSERT, UPDATE(status attempt_count item_count journal_count started_at completed_at error_detail)
            biller                  | SELECT, INSERT
            branch                  | SELECT, INSERT
            business_day            | SELECT, INSERT, UPDATE
            channel_usage           | SELECT, INSERT, UPDATE(amount)
            currency                | SELECT, INSERT
            customer                | SELECT, INSERT, UPDATE(name email phone risk_rating status)
            exception_item          | SELECT, INSERT, UPDATE(status resolution_note resolved_at resolved_by)
            flyway_schema_history   | SELECT
            fx_rate                 | SELECT, INSERT, UPDATE(buy_rate mid_rate sell_rate)
            gl_account              | SELECT, INSERT
            gl_snapshot             | SELECT, INSERT
            idempotency_record      | SELECT, INSERT, UPDATE(result)
            interest_accrual        | SELECT, INSERT
            interest_capitalisation | SELECT, INSERT
            journal                 | SELECT, INSERT(journal_no txn_code business_date value_date origin_branch channel maker checker narrative request_key approval_id correlation_id reversal_of till_id amount currency line_count posted_at)
            journal_line            | SELECT, INSERT
            loan                    | SELECT, INSERT, UPDATE(status)
            loan_instalment         | SELECT, INSERT, UPDATE(status recognised_on penalty paid_on paid_journal_no)
            merchant                | SELECT, INSERT
            monthly_fee             | SELECT, INSERT
            number_series           | SELECT, INSERT, UPDATE(last_number)
            parameter               | SELECT, INSERT, UPDATE(parameter_value updated_at updated_by)
            payment_order           | SELECT, INSERT, UPDATE(status adapter_message settlement_journal_no resolved_at)
            product                 | SELECT, INSERT
            recon_check             | SELECT, INSERT
            recon_run               | SELECT, INSERT
            risk_flag               | SELECT, INSERT, UPDATE(status disposition_note disposed_at disposed_by)
            sandbox_seed            | SELECT, INSERT
            suspense_item           | SELECT, INSERT, UPDATE(status resolution_journal_no resolved_at)
            term_deposit            | SELECT, INSERT, UPDATE(principal rate term_months start_date maturity_date instruction status rollover_count)
            term_deposit_cycle      | SELECT, INSERT
            till                    | SELECT, INSERT, UPDATE(cash_in cash_out status closed_at closed_by counted_amount)
            txn_code                | SELECT, INSERT
            virtual_account         | SELECT, INSERT, UPDATE(status)
            year_end_close          | SELECT, INSERT
            """;

    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private Database database;

    private static final String SEQUENCES = """
            account_hold_seq approval_seq batch_run_seq exception_item_seq journal_no_seq payment_order_seq recon_run_seq risk_flag_seq
            suspense_item_seq till_seq""";

    /** What the engine needs beyond its tables, and what replaces the bank of a sandbox. */
    private static final List<String> FUNCTIONS = List.of("bank_time", "block_audit_log", "discard_batch_run", "is_sandbox",
            "sandbox_next_journal", "sandbox_truncate");

    @BeforeEach
    void reset() {
        bank.reset();
    }

    private List<String> names(String sql) {
        return jdbc.sql(sql).query(String.class).list();
    }

    /** Rights on relations of some kinds, one entry for each relation, also for one without any right. */
    private Map<String, String> rights(String kinds) {
        return jdbc.sql("""
                        select c.relname as name, coalesce(string_agg(p.name || case
                                   when has_table_privilege(c.oid, p.name) then ''
                                   else '(' || k.names || ')' end, ', ' order by p.no)
                               filter (where has_table_privilege(c.oid, p.name) or k.names is not null), '') as rights
                        from pg_class c
                                 cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'])
                                     with ordinality as p (name, no)
                                 cross join lateral (
                                     select string_agg(a.attname, ' ' order by a.attnum) as names
                                     from pg_attribute a
                                     where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                                       and case when p.name in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
                                                then has_column_privilege(c.oid, a.attnum, p.name) end) k
                        where c.relnamespace = 'nexus'::regnamespace and c.relkind = any (string_to_array(?, null)::"char"[])
                        group by c.relname
                        """)
                .param(kinds)
                .query((row, number) -> Map.entry(row.getString("name"), row.getString("rights")))
                .list().stream().collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue, (one, other) -> one, TreeMap::new));
    }

    @Test
    void everyTableHasTheRightsThatWereDecided() {
        Map<String, String> decided = TABLES.lines().map(line -> line.split("\\|"))
                .collect(Collectors.toMap(parts -> parts[0].strip(), parts -> sorted(parts[1].strip())));
        Map<String, String> real = rights("rpfm");
        real.replaceAll((table, right) -> sorted(right));
        assertThat(real).as("Decide in a migration what the server may do with a table, and write it down here")
                .containsExactlyInAnyOrderEntriesOf(decided);
    }

    /** Columns are written here in the order of the statement that needs them. */
    private static String sorted(String rights) {
        return Pattern.compile("\\(([^)]*)\\)").matcher(rights)
                .replaceAll(columns -> "(" + Stream.of(columns.group(1).split(" ")).sorted().collect(Collectors.joining(" ")) + ")");
    }

    @Test
    void viewsAreOnlyRead() {
        assertThat(rights("v")).isNotEmpty().allSatisfy((view, right) -> assertThat(right).as(view).isEqualTo("SELECT"));
    }

    @Test
    void sequencesOnlyGiveTheNextNumber() {
        assertThat(names("""
                select sequencename from pg_sequences
                where schemaname = 'nexus' and has_sequence_privilege(schemaname || '.' || sequencename, 'USAGE') order by 1
                """)).containsExactly(SEQUENCES.split("\\s+"));
        assertThat(names("""
                select sequencename from pg_sequences
                where schemaname = 'nexus' and has_sequence_privilege(schemaname || '.' || sequencename, 'UPDATE')
                """)).as("setval").isEmpty();
    }

    @Test
    void onlyTheseFunctionsCanBeCalled() {
        assertThat(names("""
                select proname from pg_proc where pronamespace = 'nexus'::regnamespace and has_function_privilege(oid, 'EXECUTE') order by 1
                """)).containsExactlyElementsOf(FUNCTIONS);
    }

    /** Otherwise a caller could put a table of his own in front of the one that the function means. */
    @Test
    void aFunctionWithTheRightsOfTheOwnerHasAFixedSearchPath() {
        assertThat(names("select proname || ' ' || array_to_string(proconfig, ' ') from pg_proc where prosecdef order by 1"))
                .hasSize(4).allSatisfy(function -> assertThat(function).endsWith(" search_path=nexus, pg_temp"));
    }

    @Test
    void theLoginOwnsNothingAndIsNobodySpecial() {
        assertThat(names("select current_user")).containsExactly(Database.LOGIN);
        assertThat(names("""
                select rolname from pg_roles
                where rolname = current_user and (rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls)
                """)).isEmpty();
        assertThat(names("select rolname from pg_roles where pg_has_role(oid, 'member') order by 1"))
                .containsExactly(Database.LOGIN, "nexus_engine");
        assertThat(names("""
                select relname from pg_class where pg_has_role(relowner, 'member')
                union all select proname from pg_proc where pg_has_role(proowner, 'member')
                union all select nspname from pg_namespace where pg_has_role(nspowner, 'member') or has_schema_privilege(oid, 'CREATE')
                """)).isEmpty();
        assertThat(names("""
                select right_name from unnest(array['CREATE', 'TEMPORARY']) as right_name
                where has_database_privilege(current_database(), right_name)
                """)).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "update journal set narrative = 'changed'",
        "update journal_line set amount = 1",
        "delete from journal_line",
        "truncate journal_line",
        "alter table journal disable trigger journal_append_only",
        "drop trigger journal_balanced on journal",
        "update audit_log set outcome = 'REJECTED'",
        "delete from audit_seal",
        "delete from batch_run",
        "delete from idempotency_record",
        "update account set cif_no = '0010000002'",
        "update app_user set role_code = 'ADMIN'",
        "insert into journal (journal_no, posting_xid) values (1, '1')",
        "select setval('journal_no_seq', 1)",
        "create table journal_copy as select * from journal",
        "create temporary table journal_line (journal_no bigint)",
        "create function verify_journal() returns trigger language plpgsql as 'begin return null; end'",
        "set session_replication_role = replica",
        "set role " + Database.OWNER,
        "comment on database " + Database.NAME + " is 'mine'"
    })
    void thisIsRefused(String statement) {
        assertThatThrownBy(() -> jdbc.sql(statement).update())
                .hasStackTraceContaining("SQL [" + statement).rootCause()
                .hasMessageMatching("(?s)ERROR: (permission denied|must be owner|must be able to SET ROLE).*");
    }

    /** The login may update the columns that the guard of the function reads. */
    @Test
    void aRunWithAHistoryIsNotDiscarded() {
        bank.startOn("2026-01-30");
        bank.batchFailingAt("PRECHECK", "EOD", "2026-01-30");
        assertPartOfTheHistory("update batch_run set status = 'RUNNING'");
        bank.batchFailingAt("PRECHECK", "EOD", "2026-01-30");
        assertPartOfTheHistory("update batch_run set attempt_count = 1");
        Bank.assertCompleted(bank.batch("EOD", "2026-01-30"));
        assertPartOfTheHistory("update batch_run set status = 'RUNNING', attempt_count = 4, completed_at = null");
        assertPartOfTheHistory("update batch_step set status = 'RUNNING', completed_at = null");
        assertPartOfTheHistory("select discard_batch_run(run_id) from batch_run");
        assertThat(bank.count("batch_run")).isEqualTo(1);
    }

    private void assertPartOfTheHistory(String statement) {
        assertThatThrownBy(() -> jdbc.sql(statement).update()).as(statement).hasStackTraceContaining("has a history");
    }

    /** The limit that operation.md and ADR 0011 name. Whoever closes it has to change both. */
    @Test
    void anInventedRunKeepsTheRealOneFromRunning() {
        bank.closeSeededTill();
        Bank.assertCompleted(bank.batch("EOD", "2026-01-30"));
        assertThat(jdbc.sql("""
                insert into batch_run (kind, business_date, status, started_by, completed_at)
                values ('EOM', '2026-01-30', 'COMPLETED', 'OPER01', now())
                """).update()).isEqualTo(1);
        Bank.assertRefused(bank.batch("EOM", "2026-01-30"), ErrorCode.BATCH_ALREADY_COMPLETED);
        Bank.assertCompleted(bank.batch("SOD", "2026-02-02"));
        assertThat(bank.count("monthly_fee")).as("the month ended without its work").isZero();
        bank.assertReconciled();
    }

    /** The mark is the comment of the database. Without it nobody empties the bank, whatever the settings of the server say. */
    @Test
    void aDatabaseWithoutTheMarkIsNeverEmptied() {
        database.withoutMark(() -> {
            assertThatThrownBy(bank::reset).hasStackTraceContaining("is not marked as a sandbox");
            assertThatThrownBy(() -> jdbc.sql("select sandbox_next_journal(1)").query((row, number) -> number).single())
                    .hasStackTraceContaining("is not marked as a sandbox");
            assertThat(bank.count("journal")).isPositive();
        });
    }
}
