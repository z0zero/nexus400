import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate, gives, tokens } from "./formula.mjs";

test("multiplies before it divides and rounds once, half away from zero", () => {
  assert.ok(gives("round(12500000 * 1.5 * 3 / 36500)", "1541"));
  assert.ok(gives("round6(15000000 * 1.5 * 3 / 36500)", "1849.315068"));
  assert.ok(gives("round(100.45 * 19450)", "1953753"));
  assert.ok(gives("round(5 / 2)", "3"));
  assert.ok(gives("0 - round(0 - 5 / 2)", "3"));
});

test("a wrong result is noticed to the last decimal", () => {
  assert.equal(gives("round6(15000000 * 1.5 * 3 / 36500)", "1849.315069"), false);
  assert.equal(gives("1 / 3", "0.333333"), false);
});

test("the annuity of section 7", () => {
  assert.ok(gives("annuity(12000000, 12, 12)", "1066185"));
});

test("min, max, brackets and signs", () => {
  assert.ok(gives("min(10000, max(700 - 900, 0))", "0"));
  assert.ok(gives("(1 + 2) * 3 - 4", "5"));
});

test("what it cannot read is refused", () => {
  assert.throws(() => tokens("2 ^ 3"), /Cannot read/);
  assert.throws(() => evaluate("power(2)"), /Unknown word power/);
  assert.throws(() => evaluate("1 +"), /Unknown word at the end/);
  assert.throws(() => evaluate("(1"), /Expected \)/);
  assert.throws(() => evaluate("1 / 0"), /Division by zero/);
});
