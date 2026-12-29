import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const at = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url))

/** Puts new text between the two marks of a written block. The rest of the document stays as somebody wrote it. */
export function withBlock(document, name, content) {
  const block = new RegExp(`(<!-- ${name}: written by [^\\n]+ -->\\n)[\\s\\S]*?(\\n<!-- end of ${name} -->)`)
  if (!block.test(document)) throw new Error(`There is no block ${name}`)
  return document.replace(block, (_, begin, end) => `${begin}\n${content.trim()}\n${end}`)
}

/** Writes the block of a document, or with check only says whether it is current. */
export function keepBlock(path, name, content, check) {
  const before = readFileSync(at(path), 'utf8')
  const after = withBlock(before, name, content)
  if (before === after) return console.log(`${path} is current`)
  if (!check) {
    writeFileSync(at(path), after)
    return console.log(`${path} was written`)
  }
  console.error(`${path} is not current. Run the command that its block ${name} names.`)
  process.exitCode = 1
}
