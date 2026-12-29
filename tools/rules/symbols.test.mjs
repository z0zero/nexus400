import assert from "node:assert/strict";
import { test } from "node:test";
import { excerpt } from "./symbols.mjs";

const text = (lines) => `${lines.join("\n")}\n`;

const RPG = text([
  "**free",
  "dcl-pr nxPost ind extproc(*dclcase);",
  "end-pr;",
  "",
  "// Posts one journal.",
  "// Returns *off on failure.",
  "dcl-proc nxPost export;",
  "  select;",
  "    when code = 'TRF';",
  "      first();",
  "",
  "    when code = 'REV';",
  "      second();",
  "  endsl;",
  "end-proc;",
  "",
  "dcl-proc nxPostAll;",
  "end-proc;",
]);

test("an RPG procedure reaches from its comment to end-proc", () => {
  assert.deepEqual(excerpt(RPG, "ops/a.sqlrpgle", "nxPost"), {
    start: 5, declared: 7, end: 15, text: RPG.split("\n").slice(4, 15).join("\n"),
  });
});

test("a branch of a select ends before the next one, without the empty line", () => {
  const { start, end } = excerpt(RPG, "ops/a.sqlrpgle", "nxPost/TRF");
  assert.deepEqual([start, end], [9, 10]);
  assert.deepEqual(excerpt(RPG, "ops/a.sqlrpgle", "nxPost/REV").end, 13);
});

const JAVA = text([
  "package a;",
  "",
  "/** Charges. */",
  "public final class Charges {",
  "",
  "    public record Payoff(BigDecimal principal) {",
  "        public BigDecimal total() {",
  "            return principal;",
  "        }",
  "    }",
  "",
  "    /** Half up. */",
  "    @Override",
  "    public static BigDecimal penalty(",
  "            BigDecimal base,",
  "            int days) {",
  "        return total(base);",
  "    }",
  "",
  "    private BigDecimal twice(int a) {",
  "        return penalty(a);",
  "    }",
  "",
  "    private BigDecimal twice(long a) {",
  "        return null;",
  "    }",
  "}",
]);

test("a Java member includes its comment, annotations and a signature over several lines", () => {
  const { start, declared, end } = excerpt(JAVA, "rules/Charges.java", "penalty");
  assert.deepEqual([start, declared, end], [12, 14, 18]);
});

test("a member of a nested type is named with its type, and the class by itself", () => {
  assert.equal(excerpt(JAVA, "rules/Charges.java", "Payoff.total").start, 7);
  assert.deepEqual([excerpt(JAVA, "rules/Charges.java", "Charges").start, excerpt(JAVA, "rules/Charges.java", "Charges").end], [3, 27]);
});

const SCRIPT = text([
  "/** Moves money. */",
  "export function transfer(",
  "  context: Context,",
  "): Journal {",
  "  return post(context)",
  "}",
  "",
  "export const handlers = {",
  "  TRANSFER: (context, payload) => {",
  "    return transfer(context)",
  "  },",
  "  PAYMENT: (context) => transfer(context),",
  "}",
  "",
  "const rate = (days: number): Minor =>",
  "  days * 2",
]);

test("one of several overloads is named by a text of its signature", () => {
  assert.equal(excerpt(JAVA, "rules/Charges.java", "twice/long").start, 24);
});

test("functions, entries of an object and arrow functions of TypeScript", () => {
  const range = (symbol) => { const { start, end } = excerpt(SCRIPT, "transfers.ts", symbol); return [start, end]; };
  assert.deepEqual(range("transfer"), [1, 6]);
  assert.deepEqual(range("handlers.TRANSFER"), [9, 11]);
  assert.deepEqual(range("handlers.PAYMENT"), [12, 12]);
  assert.deepEqual(range("rate"), [15, 16]);
});

test("a statement of an SQL file ends at its last semicolon, also with a quoted body", () => {
  const source = text(["create table a (", "  b int", ");", "", "-- Checks.", "create function verify() returns trigger as", "$$", "begin", "  return null;", "end;", "$$ language plpgsql;", "create table c (d int);"]);
  const { start, end } = excerpt(source, "db/V1.sql", "verify");
  assert.deepEqual([start, end], [5, 11]);
});

test("a name that is gone, or that fits twice, is refused", () => {
  assert.throws(() => excerpt(RPG, "ops/a.rpgle", "nxGone"), /nxGone is not declared/);
  assert.throws(() => excerpt(RPG, "ops/a.rpgle", "nxPost/GONE"), /nxPost\/GONE is not declared/);
  assert.throws(() => excerpt(JAVA, "rules/Charges.java", "twice"), /twice is declared 2 times/);
  assert.throws(() => excerpt("select 1", "notes.txt", "a"), /No way to read/);
});
