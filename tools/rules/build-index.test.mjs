import assert from "node:assert/strict";
import { test } from "node:test";
import { buildIndex, outdated, repository } from "./build-index.mjs";

/** The real repository with some files changed. */
function changed(edits) {
  const files = repository();
  return {
    ...files,
    read: (path) => {
      const source = files.read(path);
      const edit = edits[path];
      if (!edit) return source;
      const [from, to] = edit;
      assert.ok(source.includes(from), `${path} no longer holds ${from}`);
      return source.replaceAll(from, to);
    },
  };
}

const LINKS = "tools/rules/index/links.json";
const built = buildIndex(repository());
const { rules } = built.get("index.json");
const detail = (id) => built.get(`area-${rules.find((rule) => rule.id === id).area}.json`).rules[id];

test("every rule has its paragraph, its code in three engines and a text in two languages", () => {
  assert.ok(rules.length > 100);
  for (const rule of rules) {
    const { spec, code, why } = detail(rule.id);
    assert.ok(spec.length > 0 && [code.rpg, code.java, code.ts].every((links) => links.length > 0), rule.id);
    for (const text of [rule.title.en, rule.title.id, rule.what.en, rule.what.id, why.en, why.id]) assert.ok(text.trim() !== "", rule.id);
  }
});

test("the lines of an excerpt are the lines of the file", () => {
  const files = repository();
  const { sources } = built.get("area-posting.json");
  const transfer = sources["native/ibmi/qrpglesrc/ops/nxtrf.rpgle#nxTransfer"];
  assert.equal(files.read(transfer.file).split("\n").slice(transfer.start - 1, transfer.end).join("\n"), transfer.text);
  assert.match(transfer.text, /dcl-proc nxTransfer/);
});

test("figures come from the scenario", () => {
  const { example } = detail("POST-LNR");
  assert.deepEqual(example.steps[0], { id: "repay-late", operation: "LOAN_REPAY", actor: "TELLER01", channel: "TELLER", status: "POSTED", error: null, replayed: false });
  assert.equal(example.journal.lines.find((line) => line.gl === "4030").amount, "146.00");
  assert.deepEqual(example.work[0].terms, ["946185", "+", "120000", "+", "146"]);
});

test("a renamed procedure stops the build and is named", () => {
  assert.throws(() => buildIndex(changed({ "native/ibmi/qrpglesrc/ops/nxtrf.rpgle": ["nxTransfer", "nxMoveMoney"] })), /POST-TRF: nxTransfer is not declared/);
});

test("a rewritten paragraph stops the build", () => {
  assert.throws(() => buildIndex(changed({ "contracts/SPEC.md": ["**Tax.**", "**Levy.**"] })), /INT-TAX: 6: \*\*Tax\.\*\*: the words fit 0 paragraphs/);
});

test("a figure that the formula does not give stops the build", () => {
  assert.throws(() => buildIndex(changed({ [LINKS]: ['"1541"', '"1542"'] })), /POST-INC: SC-012: round\(12500000 \* 1\.5 \* 3 \/ 36500\) does not give 1542/);
});

test("a message or transaction code without a rule stops the build", () => {
  assert.throws(() => buildIndex(changed({ [LINKS]: ['"codes": ["TRF"], ', ""] })), /Transaction code TRF has no rule/);
  assert.throws(() => buildIndex(changed({ [LINKS]: ['"errorsWithoutRule": ["NOT_FOUND", ', '"errorsWithoutRule": ['] })), /Message NOT_FOUND has no rule/);
});

test("a rule that one language does not describe stops the build", () => {
  assert.throws(() => buildIndex(changed({ "tools/rules/index/texts.id.json": ['"INT-TAX"', '"INT-PAJAK"'] })), /INT-TAX has no text in id[\s\S]*id describes INT-PAJAK, which is no rule/);
});

test("a changed, a missing and a superfluous file are not current", () => {
  const stored = new Map([...built].map(([name, value]) => [name, `${JSON.stringify(value, null, 1)}\n`]));
  assert.deepEqual(outdated(built, stored), []);
  stored.set("index.json", "{}\n");
  stored.delete("links.json");
  stored.set("area-gone.json", "{}\n");
  assert.deepEqual(outdated(built, stored), ["area-gone.json", "index.json", "links.json"]);
});

test("every decision record comes with a sentence in both languages and with rules that exist", () => {
  const { decisions } = built.get("decisions.json");
  assert.ok(decisions.length >= 10);
  for (const { number, title, about, rules: ids } of decisions) {
    for (const text of [title.en, title.id, about.en, about.id]) assert.ok(text?.trim(), number);
    for (const id of ids) assert.ok(rules.some((rule) => rule.id === id), id);
  }
  assert.throws(() => buildIndex(changed({ [LINKS]: ['"0004": ["CMD-ATOMIC"', '"0004": ["CMD-ATOM"'] })), /Decision 0004 names CMD-ATOM, which is no rule/);
  assert.throws(() => buildIndex(changed({ "tools/rules/index/texts.id.json": ['"0009"', '"9999"'] })), /Decision 0009 has no text in id/);
});
