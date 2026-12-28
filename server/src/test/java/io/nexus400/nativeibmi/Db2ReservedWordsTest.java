package io.nexus400.nativeibmi;

import static org.assertj.core.api.Assertions.assertThat;

import io.nexus400.core.contract.ContractFiles;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;

/**
 * The queries run on PostgreSQL and on Db2 for i, and Db2 reserves words that PostgreSQL does not. The word list is the one of the
 * SQL reference of IBM i 7.5, appendix "Reserved schema names and reserved words". A reserved word needs quotes and upper case.
 */
class Db2ReservedWordsTest {

    private static final Path SOURCES = Path.of("src/main/java/io/nexus400");
    /** A name after AS that is no data type with a length. */
    private static final Pattern ALIAS = Pattern.compile("\\bas ([a-z_]+)\\b(?!\\s*\\()");

    private final Set<String> reserved = reservedWords();

    private static Set<String> reservedWords() {
        try {
            return Set.copyOf(Files.readAllLines(Path.of("src/test/resources/db2-for-i-reserved-words.txt")));
        } catch (IOException problem) {
            throw new UncheckedIOException(problem);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"query", "parity"})
    void noAliasIsAReservedWord(String directory) throws IOException {
        try (Stream<Path> files = Files.walk(SOURCES.resolve(directory))) {
            List<String> aliases = files.filter(file -> file.toString().endsWith(".java"))
                    .flatMap(Db2ReservedWordsTest::code)
                    .flatMap(line -> ALIAS.matcher(line).results().map(found -> found.group(1).toUpperCase(Locale.ROOT)))
                    .toList();
            assertThat(aliases).isNotEmpty().doesNotContainAnyElementsOf(reserved);
        }
    }

    private static Stream<String> code(Path file) {
        try {
            return Files.readAllLines(file).stream().filter(line -> !line.strip().startsWith("*") && !line.strip().startsWith("/"));
        } catch (IOException problem) {
            throw new UncheckedIOException(problem);
        }
    }

    @Test
    void noColumnOfTheReadContractIsAReservedWord() {
        List<String> columns = ContractFiles.read("read-views.json", JsonNode.class).required("views").valueStream()
                .flatMap(JsonNode::valueStream)
                .map(column -> column.required("name").stringValue().toUpperCase(Locale.ROOT))
                .toList();
        assertThat(columns).isNotEmpty().doesNotContainAnyElementsOf(reserved);
    }
}
