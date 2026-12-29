/** Reads an architecture decision record: number, title, status, and the paragraphs and list items of its three parts. */

const PARTS = ["Context", "Decision", "Consequences"];

export function readDecision(source, path) {
  const title = /^# (\d{4})\. (.+)$/m.exec(source);
  const status = /^Status: (\w+)$/m.exec(source);
  if (!title || !status) throw new Error(`${path} has no numbered title or no status`);
  const [, ...sections] = source.split(/^## /m);
  const names = sections.map((section) => section.slice(0, section.indexOf("\n")));
  if (names.join() !== PARTS.join()) throw new Error(`${path} has the parts ${names.join(", ")} instead of ${PARTS.join(", ")}`);
  const blocks = sections.map((section) =>
    section
      .slice(section.indexOf("\n"))
      .trim()
      .split(/\n\n+|\n(?=- )/)
      .map((block) => block.replace(/^- /, "").replace(/\s*\n\s*/g, " ")),
  );
  return { number: title[1], title: title[2], file: path, status: status[1], context: blocks[0], decision: blocks[1], consequences: blocks[2] };
}
