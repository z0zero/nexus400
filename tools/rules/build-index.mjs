/**
 * Builds the rule index that the web shows: every business rule with its text, its paragraph of the specification, its
 * code in the three engines and an example with figures of a scenario. The architecture decisions come along, because
 * they lead to rules and the web has to show them without the repository.
 *
 * Declared by hand: index/links.json (what belongs together) and index/texts.<language>.json (the words). Everything else
 * is read from the real files. A symbol, a paragraph, a step or a figure that is gone stops the build.
 *
 * Usage, from the repository root:
 *   node tools/rules/build-index.mjs           writes web/src/data/generated/rules
 *   node tools/rules/build-index.mjs --check   changes nothing and fails when those files are not current
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readDecision } from "./decision.mjs";
import { resolveExample } from "./example.mjs";
import { passage } from "./spec.mjs";
import { excerpt } from "./symbols.mjs";

const LANGUAGES = ["en", "id"];
const ENGINES = ["rpg", "java", "ts"];
const OUTPUT = "web/src/data/generated/rules";
const FIXTURES = "contracts/fixtures";
const CATALOG = "contracts/catalog";
const DECISIONS = "docs/adr";

/** Collects every problem, so one run names them all. */
class Problems {
  found = [];

  try(name, work) {
    try {
      return work();
    } catch (error) {
      this.found.push(`${name}: ${error.message}`);
      return null;
    }
  }

  add(text) {
    this.found.push(text);
  }
}

const unique = (values) => [...new Set(values)];
const duplicates = (values) => unique(values.filter((value, index) => values.indexOf(value) !== index));

/** `ops/nxtrf#nxTransfer`, or `db:jrnlcheck#JRNLCHECK` for a file outside the root of the engine. */
function locate(link, engine, roots, files) {
  const [, prefix = engine, path, symbol] = /^(?:(\w+):)?([^#]+)#(.+)$/.exec(link) ?? [];
  const root = roots[prefix];
  if (!root) throw new Error(`cannot read the link ${link}`);
  const file = root.suffixes.map((suffix) => `${root.root}/${path}${suffix}`).find((candidate) => files.exists(candidate));
  if (!file) throw new Error(`${path} does not exist`);
  return { file, symbol };
}

function checkCoverage(links, catalog, problems) {
  const rules = links.rules;
  const once = (kind, declared, expected) => {
    for (const value of duplicates(declared)) problems.add(`${kind} ${value} belongs to more than one rule`);
    for (const value of declared) if (!expected.includes(value)) problems.add(`${kind} ${value} is not in the catalogue`);
    for (const value of expected) if (!declared.includes(value)) problems.add(`${kind} ${value} has no rule`);
  };
  const all = (field) => rules.flatMap((rule) => rule[field] ?? []);
  once("Rule", rules.map((rule) => rule.id), unique(rules.map((rule) => rule.id)));
  once("Transaction code", all("codes"), catalog.codes);
  once("Message", [...all("errors"), ...links.errorsWithoutRule], catalog.errors);
  once("Reconciliation check", all("check"), catalog.checks);
  once("Risk rule", all("flag"), catalog.flags);
  once("Operation", unique(all("operations")), catalog.operations);
  for (const rule of rules) if (!links.areas.includes(rule.area)) problems.add(`${rule.id}: unknown area ${rule.area}`);
}

function checkTexts(rules, texts, problems) {
  const shape = (text) => JSON.stringify([Object.keys(text).sort(), text.work?.length ?? 0, Object.keys(text.notes ?? {})]);
  for (const language of LANGUAGES) {
    const written = texts[language].rules;
    for (const { id, example } of rules) {
      if (!written[id]) problems.add(`${id} has no text in ${language}`);
      else if ((written[id].work?.length ?? 0) !== (example?.work?.length ?? 0)) problems.add(`${id}: captions and figures differ in ${language}`);
      else if (texts.en.rules[id] && shape(written[id]) !== shape(texts.en.rules[id])) problems.add(`${id}: the languages have different parts`);
    }
    for (const id of Object.keys(written)) if (!rules.some((rule) => rule.id === id)) problems.add(`${language} describes ${id}, which is no rule`);
  }
}

const inBoth = (texts, id, field) => Object.fromEntries(LANGUAGES.map((language) => [language, texts[language].rules[id]?.[field]]));

/** Every decision record, with a sentence in both languages and the rules that follow from it. */
function decisionsOf(files, links, texts, problems) {
  const records = files.list(DECISIONS, ".md").filter((name) => /^\d{4}-/.test(name)).map((name) => problems.try(name, () => readDecision(files.read(`${DECISIONS}/${name}`), `${DECISIONS}/${name}`))).filter(Boolean);
  for (const number of Object.keys(links.decisions)) if (!records.some((record) => record.number === number)) problems.add(`Decision ${number} has no record in ${DECISIONS}`);
  return records.map(({ title, ...record }) => {
    const rules = links.decisions[record.number];
    if (!rules) problems.add(`Decision ${record.number} is not in links.json`);
    for (const id of rules ?? []) if (!links.rules.some((rule) => rule.id === id)) problems.add(`Decision ${record.number} names ${id}, which is no rule`);
    const text = (language) => {
      const written = texts[language].decisions?.[record.number];
      if (!written?.about || (language !== "en" && !written.title)) problems.add(`Decision ${record.number} has no text in ${language}`);
      return written ?? {};
    };
    const [en, id] = [text("en"), text("id")];
    return { ...record, title: { en: title, id: id.title }, about: { en: en.about, id: id.about }, rules: rules ?? [] };
  });
}

/** Reads everything a build needs. `files` stands for the repository, so a test can bring its own. */
export function buildIndex(files) {
  const problems = new Problems();
  const json = (path) => JSON.parse(files.read(path));
  const links = json("tools/rules/index/links.json");
  const texts = Object.fromEntries(LANGUAGES.map((language) => [language, json(`tools/rules/index/texts.${language}.json`)]));
  const spec = files.read("contracts/SPEC.md");
  const seed = json(`${FIXTURES}/seed-core.json`);
  const errors = json(`${CATALOG}/errors.json`).errors.map((error) => error.symbol);
  const rows = (section) => spec.split(/^## /m).find((part) => part.startsWith(`${section}. `)).match(/^\| [A-Z0-9_]+ \|/gm).map((row) => row.slice(2, -2));

  checkCoverage(links, {
    codes: json(`${CATALOG}/txn-codes.json`).txnCodes.map((entry) => entry.code).filter((code) => code !== "OPN"),
    errors,
    checks: rows("9"),
    flags: rows("10"),
    operations: json(`${CATALOG}/operations.json`).operations.map((entry) => entry.code),
  }, problems);
  checkTexts(links.rules, texts, problems);

  const scenarioFiles = files.list(`${FIXTURES}/scenarios`);
  const scenario = (id) => {
    const name = scenarioFiles.find((file) => file.startsWith(`${id}-`));
    if (!name) throw new Error(`there is no scenario ${id}`);
    return { scenario: json(`${FIXTURES}/scenarios/${name}`), expected: json(`${FIXTURES}/expected/${name}`), seed };
  };

  const details = Object.fromEntries(links.areas.map((area) => [area, { rules: {}, sources: {} }]));
  const list = links.rules.map((rule) => {
    const detail = details[rule.area] ?? { rules: {}, sources: {} };
    const passages = rule.spec.map((reference) => problems.try(rule.id, () => passage(spec, reference))).filter(Boolean);
    const code = Object.fromEntries(ENGINES.map((engine) => {
      if (!rule[engine]?.length) problems.add(`${rule.id} has no link to ${engine}`);
      return [engine, (rule[engine] ?? []).map((link) => problems.try(rule.id, () => {
        const { file, symbol } = locate(link, engine, links.roots, files);
        const { start, end, text } = excerpt(files.read(file), file, symbol);
        const key = `${file}#${symbol}`;
        detail.sources[key] = { file, symbol: symbol.split("/")[0], start, end, text };
        return key;
      })).filter(Boolean)];
    }));
    for (const id of rule.scenarios) problems.try(rule.id, () => scenario(id));
    const example = rule.example ? problems.try(rule.id, () => resolveExample(rule.example, scenario(rule.example.scenario))) : null;
    detail.rules[rule.id] = {
      why: inBoth(texts, rule.id, "why"),
      decisions: Object.keys(links.decisions).filter((number) => links.decisions[number].includes(rule.id)).sort(),
      work: inBoth(texts, rule.id, "work"),
      notes: inBoth(texts, rule.id, "notes"),
      spec: passages,
      code,
      example,
    };
    const words = passages.map((part) => part.text).join(" ");
    return {
      id: rule.id,
      area: rule.area,
      title: inBoth(texts, rule.id, "title"),
      what: inBoth(texts, rule.id, "what"),
      sections: unique(passages.map((part) => part.section)),
      codes: rule.codes ?? [],
      errors: rule.errors ?? [],
      mentions: errors.filter((symbol) => !(rule.errors ?? []).includes(symbol) && new RegExp(`\\b${symbol}\\b`).test(words)),
      operations: rule.operations ?? [],
      signs: [rule.check, rule.flag].filter(Boolean),
      symbols: unique(ENGINES.flatMap((engine) => code[engine]).map((key) => key.split("#")[1].split("/")[0])),
      scenarios: rule.scenarios,
    };
  });

  const titles = Object.fromEntries(scenarioFiles.map((name) => {
    const id = name.slice(0, 6);
    const title = texts.id.scenarios[id];
    if (!title) problems.add(`${id} has no title in id`);
    return [id, { en: json(`${FIXTURES}/scenarios/${name}`).title, id: title }];
  }));

  const decisions = decisionsOf(files, links, texts, problems);

  if (problems.found.length > 0) throw new Error(`The rule index cannot be built:\n${problems.found.map((text) => `  ${text}`).join("\n")}`);

  const home = (field) => Object.fromEntries(links.rules.flatMap((rule) => [rule[field] ?? []].flat().map((value) => [value, rule.id])));
  return new Map([
    ["index.json", { areas: links.areas, rules: list, scenarios: titles }],
    ["links.json", { codes: home("codes"), errors: home("errors"), checks: home("check"), flags: home("flag") }],
    ["decisions.json", { decisions }],
    ...links.areas.map((area) => [`area-${area}.json`, details[area]]),
  ]);
}

const serialised = (value) => `${JSON.stringify(value, null, 1)}\n`;

/** Names of the files that differ from what is stored. */
export function outdated(built, stored) {
  return unique([...built.keys(), ...stored.keys()]).filter((name) => !built.has(name) || stored.get(name) !== serialised(built.get(name))).sort();
}

/** The files of this repository. */
export function repository() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  return {
    root,
    read: (path) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n"),
    exists: (path) => existsSync(join(root, path)),
    list: (path, ending = ".json") => readdirSync(join(root, path)).filter((name) => name.endsWith(ending)).sort(),
  };
}

function main() {
  const files = repository();
  const folder = join(files.root, OUTPUT);
  const built = buildIndex(files);
  const stored = new Map(existsSync(folder) ? files.list(OUTPUT).map((name) => [name, files.read(`${OUTPUT}/${name}`)]) : []);
  const changed = outdated(built, stored);
  const count = `${built.get("index.json").rules.length} rules, ${built.get("decisions.json").decisions.length} decisions`;
  if (process.argv.includes("--check")) {
    if (changed.length > 0) throw new Error(`The rule index is not current. Run node tools/rules/build-index.mjs and commit:\n  ${changed.join("\n  ")}`);
    console.log(`The rule index is current: ${count}.`);
    return;
  }
  mkdirSync(folder, { recursive: true });
  for (const name of changed) {
    if (built.has(name)) writeFileSync(join(folder, name), serialised(built.get(name)));
    else rmSync(join(folder, name));
  }
  console.log(`${count}, ${changed.length} files written.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
