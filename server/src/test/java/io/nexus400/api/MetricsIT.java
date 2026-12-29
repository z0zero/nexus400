package io.nexus400.api;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalManagementPort;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.client.RestTestClient;

/** What the server counts, read the way Prometheus reads it. */
@SandboxTest
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT, properties = "management.server.port=0")
class MetricsIT {

    @Autowired
    private Api api;
    @Autowired
    private Bank bank;
    @Autowired
    private JdbcClient database;
    @LocalManagementPort
    private int actuatorPort;

    @BeforeEach
    void startWithTheSeed() {
        bank.reset();
    }

    @Test
    void theDurationOfCommandsIsKnownByBuckets() {
        post();
        String posted = "operation=\"TRANSFER_INTERNAL\",status=\"POSTED\"";
        assertThat(sample("nexus_commands_seconds_bucket", posted + ",le=\"+Inf\"")).isPositive()
                .isEqualTo(sample("nexus_commands_seconds_count", posted));
    }

    @Test
    void aControlTotalIsCountedByItsResult() {
        double passed = sample("nexus_reconciliations_total", "result=\"PASS\"");
        double failed = sample("nexus_reconciliations_total", "result=\"FAIL\"");
        api.command("BACKOFC01", "reconcile", Bank.newKey(), Map.of()).expect(200);
        database.sql("update account set ledger_balance = ledger_balance + 7 where account_no = '001400000001'").update();
        api.command("BACKOFC01", "reconcile", Bank.newKey(), Map.of()).expect(200);
        assertThat(sample("nexus_reconciliations_total", "result=\"PASS\"")).isEqualTo(passed + 1);
        assertThat(sample("nexus_reconciliations_total", "result=\"FAIL\"")).isEqualTo(failed + 1);
    }

    /** The definitions stand outside the server, so nothing else would notice that a metric got another name. */
    @Test
    void dashboardAndAlertsAskForMetricsThatExist() throws IOException {
        String key = Bank.newKey();
        for (int call = 0; call < 2; call++) {
            api.command(Bank.TELLER, "transfer-internal", key, Bank.transferPayload("001400000001", "001400000002", "1.00")).expect(200);
        }
        api.command("BACKOFC01", "reconcile", Bank.newKey(), Map.of()).expect(200);
        bank.batch("EOD", "2026-01-30");
        Path definitions = Path.of("..", "deploy", "observability");
        String queries = Files.readString(definitions.resolve("alerts.yml"))
                + Files.readString(definitions.resolve("grafana/nexus400.json"));
        Set<String> wanted = Pattern.compile("\\b(nexus|http_server|hikaricp|jvm|process|system)_[a-z_]+\\b").matcher(queries)
                .results().map(MatchResult::group).collect(Collectors.toCollection(TreeSet::new));
        assertThat(wanted).hasSizeGreaterThan(8);
        assertThat(metrics().lines().filter(line -> !line.startsWith("#")).map(line -> line.split("[{ ]")[0])
                .collect(Collectors.toSet())).containsAll(wanted);
    }

    private void post() {
        api.command(Bank.TELLER, "transfer-internal", Bank.newKey(), Bank.transferPayload("001400000001", "001400000002", "1.00"))
                .expect(200);
    }

    private String metrics() {
        return RestTestClient.bindToServer().baseUrl("http://127.0.0.1:" + actuatorPort).build().get().uri("/actuator/prometheus")
                .exchange().expectStatus().isOk().expectBody(String.class).returnResult().getResponseBody();
    }

    private double sample(String name, String tag) {
        return metrics().lines().filter(line -> line.startsWith(name + "{") && line.contains(tag))
                .mapToDouble(line -> Double.parseDouble(line.substring(line.lastIndexOf(' ') + 1))).sum();
    }
}
