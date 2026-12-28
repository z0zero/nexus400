import assert from "node:assert/strict";
import { test } from "node:test";
import { readDecision } from "./decision.mjs";

const RECORD = `# 0042. A title

Status: accepted

## Context

First line
and its end.

Second paragraph.

## Decision

\`one\` thing.

## Consequences

- First.
- Second, which
  goes on.
`;

test("reads the parts of a record", () => {
  assert.deepEqual(readDecision(RECORD, "docs/adr/0042-a.md"), {
    number: "0042",
    title: "A title",
    file: "docs/adr/0042-a.md",
    status: "accepted",
    context: ["First line and its end.", "Second paragraph."],
    decision: ["`one` thing."],
    consequences: ["First.", "Second, which goes on."],
  });
});

test("names a record with other parts", () => {
  assert.throws(() => readDecision(RECORD.replace("## Decision", "## Choice"), "x.md"), /x\.md has the parts Context, Choice, Consequences instead of/);
  assert.throws(() => readDecision(RECORD.replace("# 0042. ", "# "), "x.md"), /no numbered title/);
});
