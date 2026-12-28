import java.io.BufferedReader;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.sql.Types;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;

/**
 * Loads a data set by batched JDBC inserts, following the plan of prepare_db2i.py. Run it as a single source file, see README.md.
 *
 * <p>Every trigger and constraint stays active. A journal and its lines are in one transaction. The business day is written last, so
 * no engine can work with a load that was interrupted.
 */
public final class LoadPlan {

    private static final int SMALL = 10_000;
    private static final int BATCH = 1_000;

    private record Column(String name, String type, int position, String prefix, int length, String constant) {

        String value(List<String> row) {
            if (constant != null) {
                return constant;
            }
            String text = row.get(position);
            return text.isEmpty() ? null : prefix + (length > 0 ? text.substring(0, length) : text);
        }
    }

    private record Table(String name, Path file, long rows, String digest, String role, List<Column> columns) {

        String insert() {
            return "insert into " + name + " (" + String.join(", ", columns.stream().map(Column::name).toList()) + ") values ("
                    + String.join(", ", columns.stream().map(column -> "?").toList()) + ")";
        }
    }

    /** One line of the plan that is not about a table. */
    private record Instruction(String kind, List<String> fields) {
    }

    private static final class Refused extends Exception {
        private static final long serialVersionUID = 1L;

        Refused(String message) {
            super(message);
        }
    }

    private final Connection connection;
    private final List<Table> tables = new ArrayList<>();
    private final List<Instruction> instructions = new ArrayList<>();

    private LoadPlan(Connection connection, Path plan) throws IOException {
        this.connection = connection;
        for (String line : Files.readAllLines(plan, StandardCharsets.UTF_8)) {
            List<String> fields = List.of(line.split("\t", -1));
            List<Column> columns = tables.isEmpty() ? List.of() : tables.getLast().columns();
            switch (fields.getFirst()) {
                case "table" -> tables.add(new Table(fields.get(1), plan.resolveSibling(fields.get(2)), Long.parseLong(fields.get(3)),
                        fields.get(4), fields.get(5), new ArrayList<>()));
                case "column" -> columns.add(new Column(fields.get(1), fields.get(2), Integer.parseInt(fields.get(3)), fields.get(4),
                        fields.get(5).isEmpty() ? 0 : Integer.parseInt(fields.get(5)), null));
                case "constant" -> columns.add(new Column(fields.get(1), "text", 0, "", 0, fields.get(2)));
                default -> instructions.add(new Instruction(fields.getFirst(), fields.subList(1, fields.size())));
            }
        }
    }

    public static void main(String[] arguments) throws Exception {
        Map<String, String> options = new HashMap<>();
        for (String argument : arguments) {
            String[] parts = argument.replaceFirst("^--", "").split("=", 2);
            options.put(parts[0], parts.length > 1 ? parts[1] : "yes");
        }
        if (!options.keySet().containsAll(List.of("plan", "url", "schema", "user"))) {
            System.err.println("Usage: LoadPlan.java --plan=FILE --url=JDBC_URL --schema=NAME --user=NAME [--allow-large] [--check-only]\n"
                    + "The password comes from the environment variable NEXUS_LOAD_PASSWORD.");
            System.exit(2);
        }
        // Times in the files are bank local time.
        TimeZone.setDefault(TimeZone.getTimeZone("Asia/Jakarta"));
        try (Connection connection = DriverManager.getConnection(options.get("url"), options.get("user"),
                System.getenv("NEXUS_LOAD_PASSWORD"))) {
            connection.setSchema(options.get("schema"));
            connection.setAutoCommit(false);
            connection.setTransactionIsolation(Connection.TRANSACTION_READ_COMMITTED);
            LoadPlan plan = new LoadPlan(connection, Path.of(options.get("plan")));
            plan.guard(options.containsKey("allow-large"));
            plan.compareColumns(options.get("schema"));
            if (options.containsKey("check-only")) {
                System.out.println("The plan fits the database. Nothing was changed.");
                return;
            }
            plan.load();
            plan.validate();
        } catch (Refused | SQLException | IOException problem) {
            System.err.println("Not loaded. " + problem.getMessage());
            System.exit(1);
        }
    }

    // ---- before the load

    private List<List<String>> of(String kind) {
        return instructions.stream().filter(instruction -> instruction.kind().equals(kind)).map(Instruction::fields).toList();
    }

    private String value(String query) throws SQLException {
        try (Statement statement = connection.createStatement(); ResultSet rows = statement.executeQuery(query)) {
            rows.next();
            return rows.getString(1);
        }
    }

    private void guard(boolean allowLarge) throws SQLException, Refused, IOException {
        List<String> dataSet = of("dataset").getFirst();
        if (Integer.parseInt(dataSet.get(1)) > SMALL && !allowLarge) {
            throw new Refused(dataSet.getFirst() + " has " + dataSet.get(1) + " transactions, which needs --allow-large.");
        }
        for (List<String> guard : of("guard")) {
            String found = value(guard.get(2));
            if (!guard.getFirst().equals(found)) {
                throw new Refused(guard.get(1) + " (found " + found + ", expected " + guard.getFirst() + ").");
            }
        }
        for (Table table : tables) {
            if (!table.digest().equals(digest(table.file()))) {
                throw new Refused(table.file() + " differs from the plan.");
            }
        }
        connection.rollback();
    }

    private static String digest(Path file) throws IOException {
        try (var input = Files.newInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] block = new byte[1 << 16];
            for (int read = input.read(block); read >= 0; read = input.read(block)) {
                digest.update(block, 0, read);
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Every planned column must exist, and every other column must get along without a value. */
    private void compareColumns(String schema) throws SQLException, Refused {
        DatabaseMetaData metadata = connection.getMetaData();
        boolean upper = metadata.storesUpperCaseIdentifiers();
        List<String> problems = new ArrayList<>();
        for (Table table : tables) {
            List<String> missing = new ArrayList<>(table.columns().stream().map(Column::name).toList());
            String name = upper ? table.name().toUpperCase(Locale.ROOT) : table.name();
            try (ResultSet rows = metadata.getColumns(null, schema, name.replace("_", metadata.getSearchStringEscape() + "_"), "%")) {
                while (rows.next()) {
                    String column = rows.getString("COLUMN_NAME").toLowerCase(Locale.ROOT);
                    boolean needsValue = rows.getInt("NULLABLE") == DatabaseMetaData.columnNoNulls && rows.getString("COLUMN_DEF") == null
                            && !"YES".equals(rows.getString("IS_GENERATEDCOLUMN"));
                    if (!missing.remove(column) && needsValue) {
                        problems.add(table.name() + "." + column + " needs a value the plan does not have");
                    }
                }
            }
            missing.forEach(column -> problems.add(table.name() + "." + column + " does not exist"));
        }
        connection.rollback();
        if (!problems.isEmpty()) {
            throw new Refused("The schema differs from the plan:\n  " + String.join("\n  ", problems));
        }
    }

    // ---- load

    private void load() throws SQLException, IOException, Refused {
        for (int index = 0; index < tables.size(); index++) {
            Table table = tables.get(index);
            long started = System.nanoTime();
            if (table.role().equals("header")) {
                loadJournals(table, tables.get(++index));
            } else {
                loadPlain(table);
            }
            System.out.printf(Locale.ROOT, "%,12d rows into %s in %.1f s%n", table.rows(), table.name(), (System.nanoTime() - started) / 1e9);
        }
        for (List<String> sequence : of("sequence")) {
            try (Statement statement = connection.createStatement()) {
                statement.execute(sequence.getFirst());
            }
        }
        connection.commit();
    }

    private void loadPlain(Table table) throws SQLException, IOException, Refused {
        try (Rows rows = new Rows(table.file()); PreparedStatement insert = connection.prepareStatement(table.insert())) {
            long count = 0;
            for (List<String> row = rows.next(); row != null; row = rows.next()) {
                add(insert, table, row);
                if (++count % BATCH == 0) {
                    insert.executeBatch();
                    connection.commit();
                }
            }
            insert.executeBatch();
            requireRows(table, count);
            connection.commit();
        }
    }

    /** Writes the headers of a batch, then all their lines in order, then commits. Both files are ordered by journal number. */
    private void loadJournals(Table headers, Table lines) throws SQLException, IOException, Refused {
        try (Rows headerRows = new Rows(headers.file()); Rows lineRows = new Rows(lines.file());
                PreparedStatement insertHeader = connection.prepareStatement(headers.insert());
                PreparedStatement insertLine = connection.prepareStatement(lines.insert())) {
            long headerCount = 0;
            long lineCount = 0;
            List<String> line = lineRows.next();
            for (List<String> header = headerRows.next(); header != null;) {
                long last = 0;
                for (int index = 0; index < BATCH && header != null; index++, header = headerRows.next()) {
                    add(insertHeader, headers, header);
                    last = Long.parseLong(header.getFirst());
                    headerCount++;
                }
                insertHeader.executeBatch();
                for (; line != null && Long.parseLong(line.getFirst()) <= last; line = lineRows.next()) {
                    add(insertLine, lines, line);
                    if (++lineCount % BATCH == 0) {
                        insertLine.executeBatch();
                    }
                }
                insertLine.executeBatch();
                connection.commit();
            }
            requireRows(headers, headerCount);
            requireRows(lines, lineCount);
        }
    }

    private static void requireRows(Table table, long count) throws Refused {
        if (count != table.rows()) {
            throw new Refused(table.name() + " got " + count + " of " + table.rows() + " rows.");
        }
    }

    private static void add(PreparedStatement insert, Table table, List<String> row) throws SQLException {
        for (int index = 0; index < table.columns().size(); index++) {
            Column column = table.columns().get(index);
            String text = column.value(row);
            int parameter = index + 1;
            switch (column.type()) {
                case "int" -> set(insert, parameter, Types.INTEGER, text == null ? null : Integer.valueOf(text));
                case "bigint" -> set(insert, parameter, Types.BIGINT, text == null ? null : Long.valueOf(text));
                case "money", "signed", "accrual", "rate" -> set(insert, parameter, Types.DECIMAL, text == null ? null : new BigDecimal(text));
                case "date" -> set(insert, parameter, Types.DATE, text == null ? null : java.sql.Date.valueOf(text));
                case "timestamp" -> set(insert, parameter, Types.TIMESTAMP, text == null ? null : Timestamp.valueOf(text));
                case "flag" -> insert.setBoolean(parameter, Boolean.parseBoolean(text));
                default -> set(insert, parameter, Types.VARCHAR, text);
            }
        }
        insert.addBatch();
    }

    private static void set(PreparedStatement insert, int parameter, int type, Object value) throws SQLException {
        if (value == null) {
            insert.setNull(parameter, type);
        } else {
            insert.setObject(parameter, value);
        }
    }

    // ---- after the load

    private void validate() throws SQLException, Refused {
        List<String> problems = new ArrayList<>();
        for (Table table : tables) {
            String count = value("select count(*) from " + table.name());
            if (Long.parseLong(count) != table.rows()) {
                problems.add(table.name() + " has " + count + " of " + table.rows() + " rows");
            }
        }
        Map<String, String> totals = new HashMap<>();
        try (Statement statement = connection.createStatement(); ResultSet rows = statement.executeQuery(
                "select gl_code, currency, sum(debit_total), sum(credit_total) from v_gl_movement group by gl_code, currency")) {
            while (rows.next()) {
                totals.put(rows.getString(1) + " " + rows.getString(2), rows.getBigDecimal(3) + " " + rows.getBigDecimal(4));
            }
        }
        for (List<String> total : of("total")) {
            String found = totals.remove(total.get(0) + " " + total.get(1));
            if (!(total.get(2) + " " + total.get(3)).equals(found)) {
                problems.add("GL " + total.get(0) + " " + total.get(1) + " has the totals " + found);
            }
        }
        totals.keySet().forEach(key -> problems.add("GL " + key + " has unexpected journals"));
        for (List<String> check : of("check")) {
            String found = value(check.get(1));
            if (!"0".equals(found)) {
                problems.add(check.getFirst() + " found " + found + " problems");
            }
        }
        connection.rollback();
        if (!problems.isEmpty()) {
            throw new Refused("The rows are loaded, but the validation failed. Empty the schema again:\n  " + String.join("\n  ", problems));
        }
        System.out.println("Validation passed: row counts, control totals per GL code and currency, " + of("check").size()
                + " checks on the read views");
    }

    /** The rows of a CSV file after its header. Fields may be quoted and hold no line breaks. */
    private static final class Rows implements AutoCloseable {

        private final BufferedReader reader;

        Rows(Path file) throws IOException {
            reader = Files.newBufferedReader(file, StandardCharsets.UTF_8);
            reader.readLine();
        }

        List<String> next() throws IOException {
            String line = reader.readLine();
            if (line == null) {
                return null;
            }
            List<String> fields = new ArrayList<>();
            StringBuilder field = new StringBuilder();
            boolean quoted = false;
            for (int index = 0; index < line.length(); index++) {
                char character = line.charAt(index);
                if (character == '"') {
                    // A doubled quote inside a quoted field stands for one quote.
                    if (quoted && index + 1 < line.length() && line.charAt(index + 1) == '"') {
                        field.append(character);
                        index++;
                    } else {
                        quoted = !quoted;
                    }
                } else if (character == ',' && !quoted) {
                    fields.add(field.toString());
                    field.setLength(0);
                } else {
                    field.append(character);
                }
            }
            fields.add(field.toString());
            return fields;
        }

        @Override
        public void close() throws IOException {
            reader.close();
        }
    }
}
