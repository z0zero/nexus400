package io.nexus400.api;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.support.Api;
import io.nexus400.support.Database;
import io.nexus400.support.SandboxTest;
import java.util.function.UnaryOperator;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;

@SandboxTest
@ExtendWith(OutputCaptureExtension.class)
class SessionApiIT {

    @Autowired
    private Api api;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private Database database;

    @Test
    void aSignedInUserLearnsRoleAndPermissions() {
        Api.Answer session = api.login("TELLER01", Api.PASSWORD).expect(200);
        assertThat(session.text("/user/role")).isEqualTo("TELLER");
        Api.Answer me = api.get("TELLER01", "/api/v1/auth/me").expect(200);
        assertThat(me.body()).isEqualTo(session.body().required("user"));
        assertThat(me.body().required("permissions").toString()).contains("transfer:post").doesNotContain("approval:decide");
    }

    @Test
    void aNewRoleAppliesAtTheNextSignIn() {
        api.token("CSR21");
        JdbcClient owner = JdbcClient.create(database.owner());
        owner.sql("update app_user set role_code = 'AUDITOR' where user_id = 'CSR21'").update();
        try {
            assertThat(api.get("CSR21", "/api/v1/auth/me").expect(200).text("/role")).isEqualTo("CUSTOMER_SERVICE");
            assertThat(api.login("CSR21", Api.PASSWORD).expect(200).text("/user/role")).isEqualTo("AUDITOR");
        } finally {
            owner.sql("update app_user set role_code = 'CUSTOMER_SERVICE' where user_id = 'CSR21'").update();
        }
    }

    @Test
    void aWrongPasswordAndAnUnknownUserLookTheSame() {
        Api.Answer wrong = api.login("TELLER01", "guess").expectError(401, "UNAUTHENTICATED");
        Api.Answer unknown = api.login("NOBODY", Api.PASSWORD).expectError(401, "UNAUTHENTICATED");
        assertThat(unknown.body().required("error")).isEqualTo(wrong.body().required("error"));
    }

    /** People type a password into the field of the user name, so an unknown name is not repeated. */
    @Test
    void theLogShowsWhoTriedToSignIn(CapturedOutput output) {
        api.login("TELLER02", "guess-4711").expectError(401, "UNAUTHENTICATED");
        api.login("SECRET99", "guess-4711").expectError(401, "UNAUTHENTICATED");
        api.login("TELLER02", Api.PASSWORD).expect(200);
        assertThat(output).contains("Sign-in of TELLER02 from 127.0.0.1 refused", "Sign-in of an unknown user from 127.0.0.1 refused",
                "TELLER02 signed in from 127.0.0.1").doesNotContain("SECRET99", "guess-4711", Api.PASSWORD);
    }

    @Test
    void aMissingOrForeignTokenIsRefusedWithTheUsualEnvelope() {
        api.call("GET", "/api/v1/auth/me", UnaryOperator.identity()).expectError(401, "UNAUTHENTICATED");
        String foreign = "eyJhbGciOiJub25lIn0.eyJzdWIiOiJURUxMRVIwMSIsInJvbGUiOiJBRE1JTiJ9.";
        api.call("GET", "/api/v1/auth/me", request -> request.header(HttpHeaders.AUTHORIZATION, "Bearer " + foreign))
                .expectError(401, "UNAUTHENTICATED");
        api.call("POST", "/api/v1/commands/reconcile", request -> request.contentType(MediaType.APPLICATION_JSON).content("{}"))
                .expectError(401, "UNAUTHENTICATED");
    }

    @Test
    void messagesFollowTheRequestedLanguage() {
        Api.Answer english = api.get("TELLER01", "/api/v1/sandbox/state").expectError(403, "FORBIDDEN");
        Api.Answer indonesian = api.get("TELLER01", "/api/v1/sandbox/state", request -> request.header("Accept-Language", "id-ID"))
                .expectError(403, "FORBIDDEN");
        Api.Answer other = api.get("TELLER01", "/api/v1/sandbox/state", request -> request.header("Accept-Language", "fr"));
        assertThat(indonesian.text("/error/message")).isNotEqualTo(english.text("/error/message"));
        assertThat(other.text("/error/message")).isEqualTo(english.text("/error/message"));
    }
}
