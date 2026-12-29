import assert from "node:assert/strict";
import { test } from "node:test";
import { passage } from "./spec.mjs";

const SPEC = `# Contract

## 3. Journals

A journal has lines. A line has an amount.

| Code | Lines |
| --- | --- |
| TRF | D from, C to |

## 6. Interest

- **Tax.** Rounded half up. Exempt when the balance is small. Always taxed otherwise.
- **Fee.** Charged once.
`;

test("the opening words of a paragraph stand for all of it", () => {
  assert.deepEqual(passage(SPEC, "6: **Tax.**"), {
    section: "6", title: "Interest", line: 13, before: "", after: "",
    text: "**Tax.** Rounded half up. Exempt when the balance is small. Always taxed otherwise.",
  });
});

test("other words stand for their sentence, with the paragraph around it", () => {
  const { before, text, after } = passage(SPEC, "6: Exempt when");
  assert.deepEqual([before, text, after], ["**Tax.** Rounded half up. ", "Exempt when the balance is small.", " Always taxed otherwise."]);
});

test("two ends mark everything between", () => {
  assert.equal(passage(SPEC, "6: Rounded … is small.").text, "Rounded half up. Exempt when the balance is small.");
});

test("a table row comes as its cells", () => {
  assert.deepEqual(passage(SPEC, "3: | TRF |").cells, ["TRF", "D from, C to"]);
});

test("words that fit nowhere, twice or in another section are refused", () => {
  assert.throws(() => passage(SPEC, "6: Waived when"), /fit 0 paragraphs/);
  assert.throws(() => passage(SPEC, "6: ed"), /fit 2 paragraphs/);
  assert.throws(() => passage(SPEC, "3: **Tax.**"), /fit 0 paragraphs/);
  assert.throws(() => passage(SPEC, "9: **Tax.**"), /no section 9/);
  assert.throws(() => passage(SPEC, "6: Rounded … is large."), /do not follow/);
  assert.throws(() => passage(SPEC, "**Tax.**"), /names no section/);
});
