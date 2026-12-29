/**
 * Finds a declaration in a source file by its name and returns the lines it covers.
 *
 * The sources are formatted by rule, so a declaration reaches from its first line to the last line that is indented
 * deeper or closes it. That needs no parser per language. A name that is missing, or that fits more than one
 * declaration, is an error: a link never points to a guess.
 *
 * Symbols: `nxPost` for an RPG procedure, `measure/TILL` for the branch of its select that names 'TILL', `prepare` or `Pair.requireSameCurrency` for a member of the class of a Java
 * file, `lock/Set<String>` for the overload whose signature holds that text, `ReconCheck` for that class itself, `postJournal`, `handlers.TRANSFER_INTERNAL` or `Pipeline.run` in TypeScript,
 * `journal_line_balanced` for an object of an SQL file and `*` for a whole file.
 */

/** @typedef {{ start: number, end: number, declared: number }} Range One-based and inclusive. `declared` is the line of the name, below its comment. */

const blank = (line) => line.trim() === "";
const indentOf = (line) => line.length - line.trimStart().length;
const escaped = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Comments and annotations directly above a declaration belong to it. */
function withLead(lines, start, isLead) {
  let first = start;
  while (first > 0 && isLead(lines[first - 1])) first -= 1;
  return first;
}

function only(matches, symbol) {
  if (matches.length === 0) throw new Error(`${symbol} is not declared`);
  if (matches.length > 1) throw new Error(`${symbol} is declared ${matches.length} times, on lines ${matches.map((index) => index + 1).join(", ")}`);
  return matches[0];
}

const indexesOf = (lines, test) => lines.flatMap((line, index) => (test(line, index) ? [index] : []));

function rpg(lines, symbol) {
  const [name, branch] = symbol.split("/");
  const whole = procedure(lines, name);
  if (branch === undefined) return whole;
  const inside = lines.slice(whole.declared, whole.end + 1);
  const start = only(indexesOf(inside, (line) => new RegExp(`^\\s*when\\b.*'${escaped(branch)}'`, "i").test(line)), symbol);
  const next = inside.findIndex((line, index) => index > start && indentOf(line) <= indentOf(inside[start]) && !blank(line));
  const end = inside.slice(0, next).findLastIndex((line) => !blank(line));
  return { start: whole.declared + start, declared: whole.declared + start, end: whole.declared + end };
}

function procedure(lines, symbol) {
  const start = only(indexesOf(lines, (line) => new RegExp(`^\\s*dcl-proc\\s+${escaped(symbol)}\\b`, "i").test(line)), symbol);
  const length = lines.slice(start).findIndex((line) => /^\s*end-proc\b/i.test(line));
  if (length < 0) throw new Error(`${symbol} has no end-proc`);
  return { start: withLead(lines, start, (line) => /^\s*\/\//.test(line)), declared: start, end: start + length };
}

/** An object of a migration or an install script, up to the semicolon that ends its statement. */
function sql(lines, symbol) {
  const start = only(indexesOf(lines, (line) => new RegExp(`^create(?: (?:or|replace|unique|constraint|function|trigger|index|table|view|sequence))+ ${escaped(symbol)}\\b`, "i").test(line)), symbol);
  let quoted = false;
  for (let index = start; index < lines.length; index += 1) {
    if ((lines[index].match(/\$\$/g) ?? []).length % 2 === 1) quoted = !quoted;
    if (!quoted && /;\s*$/.test(lines[index])) return { start: withLead(lines, start, (line) => /^\s*--/.test(line)), declared: start, end: index };
  }
  throw new Error(`${symbol} has no end`);
}

const JAVA_TYPE = "(?:class|record|enum|interface)";
/** Declarations of a type, a method, an enum constant or a field, in this order of preference. */
const javaForms = (name) => [
  new RegExp(`^\\s*(?:[a-z]+ )*${JAVA_TYPE} ${name}\\b`),
  new RegExp(`^\\s*(?:(?:public|protected|private|static|final|abstract|synchronized|default) )*(?:<[^(]+> )?[A-Za-z][\\w.<>?,\\[\\] ]* ${name}\\(`),
  new RegExp(`^\\s*${name}(?:\\(|,|;|$| \\{)`),
  new RegExp(`^\\s*(?:(?:public|protected|private|static|final) )+[\\w.<>?,\\[\\] ]+ ${name}(?: =|;)`),
];
const scriptForms = (name) => [
  new RegExp(`^\\s*(?:export )?(?:default )?(?:async )?(?:function\\*?|const|let|class|interface|type) ${name}\\b`),
  new RegExp(`^\\s*(?:(?:private|public|protected|readonly|static|async|get|set) )*\\*?#?['"]?${name}['"]?\\s*(?:[(:=<?]|,$|$)`),
];
const LEAD = /^\s*(?:\/\*\*|\*|\/\/|@\w)/;

/** A signature may run over several lines. It ends where its body starts. */
function signatureAt(lines, start) {
  const last = lines.slice(start).findIndex((line) => /[{;]\s*$/.test(line));
  return lines.slice(start, start + last + 1).join(" ");
}

/** Walks into a block for every part of the name. Members are indented one level deeper than their block. */
function block(lines, symbol, step, forms) {
  let from = 0;
  let to = lines.length - 1;
  let indent = 0;
  let found = -1;
  for (const part of symbol.split(".")) {
    const [name, signature] = part.split("/");
    const inside = (line, index) => index >= from && index <= to && indentOf(line) === indent && !blank(line) && !LEAD.test(line);
    const matches = forms(escaped(name)).map((form) => indexesOf(lines, (line, index) => inside(line, index) && form.test(line))).find((hits) => hits.length > 0) ?? [];
    found = only(signature === undefined ? matches : matches.filter((index) => signatureAt(lines, index).includes(signature)), symbol);
    to = endOf(lines, found, to);
    from = found + 1;
    indent += step;
  }
  return { start: withLead(lines, found, (line) => LEAD.test(line) && !blank(line)), declared: found, end: to };
}

/** The last line of a declaration: everything deeper, and the lines that only close it. */
function endOf(lines, start, limit) {
  const indent = indentOf(lines[start]);
  let end = start;
  for (let index = start + 1; index <= limit; index += 1) {
    const line = lines[index];
    if (blank(line)) continue;
    const depth = indentOf(line);
    if (depth < indent || (depth === indent && !/^\s*[)\]}]/.test(line))) break;
    end = index;
    if (depth === indent && /^\s*[)\]}]+[;,]?\s*$/.test(line)) break;
  }
  return end;
}

/** @returns {Range} */
function locate(lines, path, symbol) {
  if (symbol === "*") {
    const end = lines.findLastIndex((line) => !blank(line));
    return { start: 0, declared: 0, end };
  }
  if (path.endsWith("rpgle")) return rpg(lines, symbol);
  if (path.endsWith(".sql") || /\.(sqltrg|sqlprc|view|table|index)$/.test(path)) return sql(lines, symbol);
  if (path.endsWith(".java")) {
    const type = path.split("/").at(-1).replace(".java", "");
    return block(lines, symbol === type ? type : `${type}.${symbol}`, 4, javaForms);
  }
  if (path.endsWith(".ts")) return block(lines, symbol, 2, scriptForms);
  throw new Error(`No way to read ${path}`);
}

/** The declaration of a symbol with its text. Line numbers are those of the file. */
export function excerpt(source, path, symbol) {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const { start, end, declared } = locate(lines, path, symbol);
  return { start: start + 1, end: end + 1, declared: declared + 1, text: lines.slice(start, end + 1).join("\n") };
}
