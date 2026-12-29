/**
 * Finds a passage of the specification by its words. A reference is `section: words`, for example `6: **Tax.**`.
 *
 * Words that open a paragraph or a table row stand for all of it. Other words stand for the sentence that starts with
 * them, and `first words … last words` for everything between. The words must fit exactly one place of the section.
 */

const plain = (line) => line.replace(/^- /, "");

function sections(source) {
  const found = new Map();
  let current = null;
  source.split("\n").forEach((text, index) => {
    const heading = /^## (\d+)\. (.+)$/.exec(text);
    if (heading) {
      current = { number: heading[1], title: heading[2], lines: [] };
      found.set(heading[1], current);
    } else if (current && text.trim() !== "") current.lines.push({ number: index + 1, text });
  });
  return found;
}

/** The end of the sentence that starts at a position: its full stop, or the end of the paragraph. */
function sentenceEnd(text, start) {
  const stop = /[.:](?= (?:[A-Z`]|\*\*))/g;
  stop.lastIndex = start;
  const match = stop.exec(text);
  return match ? match.index + 1 : text.length;
}

/** @returns {{ section: string, title: string, line: number, before: string, text: string, after: string, cells?: string[] }} */
export function passage(source, reference) {
  const parts = /^(\d+): (.+)$/.exec(reference);
  if (!parts) throw new Error(`${reference} names no section`);
  const section = sections(source).get(parts[1]);
  if (!section) throw new Error(`${reference}: there is no section ${parts[1]}`);
  const [first, last] = parts[2].split(" … ");
  const fits = section.lines.filter((line) => line.text.includes(first));
  if (fits.length !== 1) throw new Error(`${reference}: the words fit ${fits.length} paragraphs`);
  const [line] = fits;
  const text = plain(line.text);
  const start = text.indexOf(first);
  if (text.indexOf(first, start + 1) >= 0) throw new Error(`${reference}: the words occur twice in the paragraph`);
  const place = { section: section.number, title: section.title, line: line.number };
  if (text.startsWith("| ")) return { ...place, before: "", text: "", after: "", cells: text.split("|").slice(1, -1).map((cell) => cell.trim()) };
  let end = start === 0 ? text.length : sentenceEnd(text, start);
  if (last !== undefined) {
    const found = text.indexOf(last, start + first.length);
    if (found < 0) throw new Error(`${reference}: the last words do not follow`);
    end = found + last.length;
  }
  return { ...place, before: text.slice(0, start), text: text.slice(start, end), after: text.slice(end) };
}
