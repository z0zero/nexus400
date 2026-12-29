/**
 * Reads the parts of a Markdown file that can be wrong: links, headings, code and tables. Knows the Markdown of this
 * repository and no more.
 */

/** The anchor that GitHub gives a heading. Formatting and punctuation go, spaces become hyphens. */
function slug(heading) {
  const words = heading.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '')
  return words.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M} _-]/gu, '').replace(/ /g, '-')
}

/** Blanks out the text of code, so that nothing in it counts as a link or a claim. The columns stay. */
const withoutCode = (text) => text.replace(/(`+)(?!`)(.*?[^`])\1(?!`)/g, (code) => ' '.repeat(code.length))

const cellsOf = (row) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim())

/** @returns {{ links: {line, target, image, text}[], anchors: Set<string>, code: {line, text, block}[], prose: {line, text}[], tables: {line, head, rows}[] }} */
export function readMarkdown(source) {
  const page = { links: [], anchors: new Set(), code: [], prose: [], tables: [] }
  const seen = new Map()
  const addAnchor = (name) => {
    const count = seen.get(name) ?? 0
    seen.set(name, count + 1)
    page.anchors.add(count ? `${name}-${count}` : name)
  }
  const lines = source.split('\n')
  let fence = null
  let table = null
  for (const [index, text] of lines.entries()) {
    const line = index + 1
    const mark = /^\s*(`{3,}|~{3,})/.exec(text)?.[1]
    if (fence) {
      if (mark?.startsWith(fence)) fence = null
      else page.code.push({ line, text, block: true })
      continue
    }
    if (mark) {
      fence = mark
      continue
    }
    const heading = /^#{1,6} (.+?)( #+)?$/.exec(text)
    if (heading) addAnchor(slug(heading[1]))
    for (const [, name] of text.matchAll(/<a (?:id|name)="([^"]+)"/g)) page.anchors.add(name)
    for (const [, , code] of text.matchAll(/(`+)(?!`)(.*?[^`])\1(?!`)/g)) page.code.push({ line, text: code.trim(), block: false })

    const words = withoutCode(text)
    for (const [, sign, label, target] of words.matchAll(/(!?)\[((?:[^[\]]|\[[^\]]*\])*)\]\(<?([^()\s>]+(?:\([^)]*\))?)>?(?: "[^"]*")?\)/g)) page.links.push({ line, target, image: sign === '!', text: label.trim() })
    for (const [, target] of words.matchAll(/^\s*\[[^\]]+\]:\s*<?(\S+?)>?$/g)) page.links.push({ line, target, image: false, text: '' })
    for (const [tag, target] of words.matchAll(/<(?:img|a|source)\b[^>]*?\b(?:src|href)="([^"]+)"[^>]*>/g)) page.links.push({ line, target, image: tag.startsWith('<img'), text: /\balt="([^"]*)"/.exec(tag)?.[1] ?? '' })

    if (!text.trimStart().startsWith('|')) {
      table = null
      page.prose.push({ line, text: words })
    } else if (!table) {
      table = { line, head: cellsOf(words), rows: [] }
      page.tables.push(table)
    } else if (!/^[\s|:-]+$/.test(text)) table.rows.push({ line, cells: cellsOf(words) })
  }
  return page
}

/** Sentences of the running text with the line on which each begins. A blank line, a heading and a list item end a sentence. */
export function sentences(prose) {
  const found = []
  let open = null
  const close = () => {
    if (open?.text.trim()) found.push({ line: open.line, text: open.text.trim() })
    open = null
  }
  let last = 0
  for (const { line, text } of prose) {
    if (line !== last + 1 || !text.trim() || /^\s*(#|[-*] |\d+\. )/.test(text)) close()
    last = line
    if (!text.trim()) continue
    for (const part of text.split(/(?<=[.:!?])\s+/)) {
      open ??= { line, text: '' }
      open.text += ` ${part}`
      if (/[.:!?]\**$/.test(part.trim())) close()
    }
  }
  close()
  return found
}
