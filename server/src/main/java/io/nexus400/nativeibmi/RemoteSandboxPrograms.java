package io.nexus400.nativeibmi;

import com.ibm.as400.access.AS400;
import com.ibm.as400.access.AS400Exception;
import com.ibm.as400.access.AS400Message;
import com.ibm.as400.access.AS400SecurityException;
import com.ibm.as400.access.AS400Text;
import com.ibm.as400.access.CharacterDataArea;
import com.ibm.as400.access.CommandCall;
import com.ibm.as400.access.ProgramCall;
import com.ibm.as400.access.ProgramParameter;
import com.ibm.as400.access.SocketProperties;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import java.beans.PropertyVetoException;
import java.time.Duration;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.event.Level;

/**
 * Calls the sandbox programs through the remote command host server. It signs on with a profile of its own, because the profile of the
 * server may read views and call the two procedures and nothing else.
 */
class RemoteSandboxPrograms implements SandboxPrograms {

    private static final Logger LOG = LoggerFactory.getLogger(RemoteSandboxPrograms.class);

    private static final int ATTEMPTS = 5;
    private static final Duration PAUSE = Duration.ofSeconds(2);
    private static final Duration LONGEST_RESET = Duration.ofMinutes(5);

    @FunctionalInterface
    private interface Work<T> {
        T on(AS400 system) throws Exception;
    }

    private final NativeProperties properties;
    private final String library;
    private volatile boolean passwordRefused;

    RemoteSandboxPrograms(NativeProperties properties) {
        this.properties = properties;
        this.library = "/QSYS.LIB/" + properties.reset().programLibrary() + ".LIB/";
    }

    /**
     * NXRESET needs the ledger tables for itself and changes nothing when a job has them open. The jobs behind closed connections end
     * a moment later than the connections, so a refusal is worth another attempt.
     */
    @Override
    public void reset(LocalDate businessDate) {
        run("NXRESET", system -> {
            for (int attempt = 1; !callReset(system, businessDate); attempt++) {
                if (attempt == ATTEMPTS) {
                    throw new NxException(ErrorCode.NATIVE_UNAVAILABLE, null, "NXRESET failed. Its job log on the IBM i has the reason.");
                }
                Thread.sleep(PAUSE);
            }
            return null;
        });
    }

    private boolean callReset(AS400 system, LocalDate businessDate) throws Exception {
        ProgramCall call = new ProgramCall(system, library + "NXRESET.PGM", resetParameters(system, businessDate));
        boolean done = call.run();
        LOG.atLevel(done ? Level.INFO : Level.WARN)
                .log("NXRESET in job {} {}: {}", call.getServerJob(), done ? "is done" : "failed", messages(call.getMessageList()));
        return done;
    }

    /** As NXRESET declares them. A blank date means the day of the data. */
    ProgramParameter[] resetParameters(AS400 system, LocalDate businessDate) {
        return new ProgramParameter[] {
            parameter(system, properties.reset().sourceRoot(), 200),
            parameter(system, properties.reset().programLibrary(), 10),
            parameter(system, properties.schema(), 10),
            parameter(system, businessDate == null ? "" : businessDate.toString(), 10)};
    }

    private static ProgramParameter parameter(AS400 system, String value, int length) {
        return new ProgramParameter(new AS400Text(length, system).toBytes(value));
    }

    /** The texts name objects of the installation and no customer. */
    private static String messages(AS400Message[] messages) {
        return Arrays.stream(messages).map(message -> message.getID() + " " + message.getText()).collect(Collectors.joining("; "));
    }

    @Override
    public String fault() {
        return run("NXFAULT", system -> new CharacterDataArea(system, library + "NXFAULT.DTAARA").read().strip());
    }

    @Override
    public void setFault(String value) {
        run("NXFAULT", system -> {
            CommandCall command = new CommandCall(system, faultCommand(properties.reset().programLibrary(), value));
            if (!command.run()) {
                throw new NxException(ErrorCode.NATIVE_UNAVAILABLE, null,
                        "NXFAULT cannot be changed: " + messages(command.getMessageList()));
            }
            return null;
        });
    }

    /** The data area class of JTOpen replaces only as many characters as it is given, so a shorter value would leave a rest. */
    static String faultCommand(String programLibrary, String value) {
        return "CHGDTAARA DTAARA(" + programLibrary + "/NXFAULT *ALL) VALUE('" + value + "')";
    }

    private <T> T run(String object, Work<T> work) {
        if (passwordRefused) {
            throw new NxException(ErrorCode.NATIVE_UNAVAILABLE, null,
                    "The password for the reset was refused before and is not tried again.");
        }
        AS400 system = null;
        try {
            system = signOn();
            return work.on(system);
        } catch (NxException described) {
            throw described;
        } catch (InterruptedException interruption) {
            Thread.currentThread().interrupt();
            throw new NxException(ErrorCode.NATIVE_UNAVAILABLE, null, "The server is shutting down.");
        } catch (AS400SecurityException refused) {
            passwordRefused = SignOnGuard.wrongPassword(refused.getReturnCode());
            throw failed(object, refused);
        } catch (Exception failure) {
            throw failed(object, failure);
        } finally {
            if (system != null) {
                system.disconnectAllServices();
            }
        }
    }

    private AS400 signOn() throws PropertyVetoException {
        SignOn signOn = properties.reset().signOn();
        AS400 system = AS400.newInstance(properties.secure(), properties.host());
        system.setUserId(signOn.user());
        system.setPassword(signOn.password().toCharArray());
        system.setGuiAvailable(false);
        SocketProperties socket = new SocketProperties();
        socket.setLoginTimeout(Math.toIntExact(properties.connectTimeout().toMillis()));
        socket.setSoTimeout(Math.toIntExact(LONGEST_RESET.toMillis()));
        system.setSocketProperties(socket);
        return system;
    }

    private static NxException failed(String object, Exception failure) {
        NativeFailure reason = NativeFailure.of(failure);
        List<AS400Message> messages = failure instanceof AS400Exception refused ? List.of(refused.getAS400MessageList()) : List.of();
        LOG.error("{} on the IBM i cannot be used: {} [{}] {}", object, reason.reason(), reason.identifiers(),
                messages.stream().map(AS400Message::getID).toList());
        return new NxException(ErrorCode.NATIVE_UNAVAILABLE, null, object + " cannot be used. " + reason.reason());
    }
}
