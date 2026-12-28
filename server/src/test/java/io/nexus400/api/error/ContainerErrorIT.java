package io.nexus400.api.error;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.support.Api;
import io.nexus400.support.Bank;
import io.nexus400.support.SandboxTest;
import java.io.IOException;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.TreeMap;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Requests no controller ever sees are refused by Tomcat or by the firewall, and still get the documented error. */
@SandboxTest
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT, properties = "management.server.port=0")
@ExtendWith(OutputCaptureExtension.class)
class ContainerErrorIT {

    private record Answer(int status, Map<String, String> headers, String body) {
    }

    @Autowired
    private Api api;
    @Autowired
    private JsonMapper mapper;
    @LocalServerPort
    private int port;

    /** HTTP/1.0 keeps the answers in one piece. A client library would repair or refuse most of these requests itself. */
    private Answer send(String head) throws IOException {
        try (Socket socket = new Socket("127.0.0.1", port)) {
            socket.setSoTimeout(10_000);
            socket.getOutputStream().write((head + "\r\nHost: localhost\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            String[] parts = new String(socket.getInputStream().readAllBytes(), StandardCharsets.UTF_8).split("\r\n\r\n", 2);
            String[] lines = parts[0].split("\r\n");
            Map<String, String> headers = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
            for (int line = 1; line < lines.length; line++) {
                String[] header = lines[line].split(": ?", 2);
                headers.put(header[0], header[1]);
            }
            return new Answer(Integer.parseInt(lines[0].split(" ")[1]), headers, parts[1]);
        }
    }

    private JsonNode documented(Answer answer) {
        assertThat(answer.headers().get("Content-Type")).as("%s", answer).startsWith("application/json");
        assertThat(answer.headers()).containsEntry("X-Nexus-Execution-Mode", "REFERENCE").containsKey("X-Correlation-Id");
        JsonNode body = mapper.readTree(answer.body());
        assertThat(body.required("correlationId").stringValue()).isEqualTo(answer.headers().get("X-Correlation-Id"));
        return body.required("error");
    }

    @ParameterizedTest
    @CsvSource(textBlock = """
            GET /api/v1/accounts/a|b HTTP/1.0,             400
            GET /api/v1/accounts/%2e%2e/x HTTP/1.0,        400
            GET /api/v1/accounts;a=b HTTP/1.0,             400
            GET /api//v1/accounts HTTP/1.0,                400
            FETCH /api/v1/accounts HTTP/1.0,               400
            TRACE /api/v1/accounts HTTP/1.0,               405
            HELLO,                                         400
            """)
    void aRefusalOfTheContainerHasTheUsualForm(String requestLine, int status) throws IOException {
        Answer answer = send(requestLine);
        assertThat(answer.status()).isEqualTo(status);
        assertThat(documented(answer).required("symbol").stringValue()).isEqualTo("VALIDATION_FAILED");
    }

    @Test
    void aHeaderOfAnySizeIsNotAccepted() throws IOException {
        Answer answer = send("GET /api/v1/accounts HTTP/1.0\r\nX-Filler: " + "x".repeat(10_000));
        assertThat(answer.status()).isBetween(400, 431);
        assertThat(documented(answer).required("symbol").stringValue()).isEqualTo("VALIDATION_FAILED");
    }

    /** The log is the place where a real failure must stand out. */
    @ParameterizedTest
    @CsvSource({"query=%zz", "query=%ff", "query=a%00b", "%01=x"})
    void aBrokenParameterIsAMistakeOfTheClient(String query, CapturedOutput output) throws IOException {
        Answer answer = send("GET /api/v1/accounts?" + query + " HTTP/1.0\r\nAuthorization: Bearer " + api.token(Bank.TELLER));
        assertThat(answer.status()).isEqualTo(400);
        assertThat(documented(answer).required("symbol").stringValue()).isEqualTo("VALIDATION_FAILED");
        assertThat(output).doesNotContain("Request failed unexpectedly");
    }

    @Test
    void theEngineJudgesHeadersOfACommand() throws IOException {
        String command = "POST /api/v1/commands/reconcile HTTP/1.0\r\nContent-Length: 0\r\nAuthorization: Bearer ";
        Answer key = send(command + api.token("OPER01") + "\r\nIdempotency-Key: \u043a\u043b\u044e\u04471234");
        assertThat(documented(key).required("symbol").stringValue()).isEqualTo("IDEMPOTENCY_KEY_REQUIRED");
        assertThat(mapper.readTree(key.body()).required("operation").stringValue()).isEqualTo("RECONCILE");
        Answer channel = send(command + api.token("OPER01") + "\r\nIdempotency-Key: " + Bank.newKey() + "\r\nX-Nexus-Channel: \u043a\u0430\u0441\u0441\u0430");
        assertThat(documented(channel).required("field").stringValue()).isEqualTo("X-Nexus-Channel");
    }
}
