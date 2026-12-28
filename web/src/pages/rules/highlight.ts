/** Splits source text into comments, strings, keywords and the rest. Enough to read an excerpt, not a parser. */
export type Kind = 'comment' | 'string' | 'keyword' | 'plain'

export interface Piece {
  kind: Kind
  text: string
}

type Language = 'rpg' | 'java' | 'ts' | 'sql'

const words = (text: string) => new Set(text.split(' '))

const SQL = words(
  'add after all alter and as asc atomic before begin between by call case check column commit constraint count create cross current cursor declare default delete desc distinct do each else elseif end exec execute exists fetch first for foreign from function group having if in index inner insert into is join key language left like limit lock merge mode new next no not null of old on only open or order out over partition primary procedure raise references referencing replace return returns row rows schema select set share signal skip locked sqlstate sum table then trigger union unique update using values view when where while with without',
)
const KEYWORDS: Readonly<Record<Language, ReadonlySet<string>>> = {
  rpg: words(
    'and ascend by callp chain clear commit const ctl-opt dcl-c dcl-ds dcl-f dcl-pi dcl-pr dcl-proc dcl-s dcl-subf delete dim dou dow downto else elseif end-ds end-pi end-pr end-proc enddo endfor endif endmon endsl eval exec export exsr ext extname extproc for for-each if import in inz iter leave leavesr like likeds likerec monitor not on-error on-exit options opdesc or other otherwise pgm qualified read reade reset return rollback rtnparm select setll sorta sql static template to update value varying when when-in when-is write',
  ),
  java: words(
    'abstract and assert boolean break byte case catch char class continue default do double else enum extends final finally float for if implements import instanceof int interface long native new null package permits private protected public record return sealed short static super switch synchronized this throw throws transient true false try var void volatile when while yield',
  ),
  ts: words(
    'as async await boolean break case catch class const continue default do else export extends false finally for function if implements import in instanceof interface keyof let new null number of private protected public readonly return satisfies string super switch this throw true try typeof undefined unknown var void while yield bigint',
  ),
  sql: SQL,
}

export const languageOf = (file: string): Language => {
  const ending = file.slice(file.lastIndexOf('.') + 1)
  return ending === 'java' ? 'java' : ending.startsWith('ts') ? 'ts' : ending.startsWith('sql') && !ending.endsWith('rpgle') ? 'sql' : 'rpg'
}

const WORD = String.raw`(?<word>[*%@#$]?[A-Za-z_][\w$@#]*(?:-[A-Za-z]+)*)`
const QUOTED = String.raw`'(?:[^'\n]|'')*'?`
const PATTERNS: Readonly<Record<Language, RegExp>> = {
  rpg: new RegExp(String.raw`(?<comment>//[^\n]*|--[^\n]*)|(?<string>${QUOTED})|${WORD}`, 'g'),
  java: new RegExp(String.raw`(?<comment>//[^\n]*|/\*[^]*?(?:\*/|$))|(?<string>"""[^]*?(?:"""|$)|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)|(?<word>@?[A-Za-z_]\w*)`, 'g'),
  ts: new RegExp(String.raw`(?<comment>//[^\n]*|/\*[^]*?(?:\*/|$))|(?<string>\x60(?:[^\x60\\]|\\.)*\x60?|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)|(?<word>[A-Za-z_$][\w$]*)`, 'g'),
  sql: new RegExp(String.raw`(?<comment>--[^\n]*|/\*[^]*?(?:\*/|$))|(?<string>${QUOTED})|(?<word>[A-Za-z_]\w*)`, 'g'),
}

const indentOf = (row: string): number => row.length - row.trimStart().length

/** The end of an embedded SQL statement, which starts with exec sql in RPG. */
const statementEnd = (text: string, from: number): number => {
  const end = text.indexOf(';', from)
  return end < 0 ? text.length : end
}

function scan(text: string, language: Language): Piece[] {
  const pieces: Piece[] = []
  const push = (kind: Kind, part: string) => {
    const last = pieces.at(-1)
    if (part === '') return
    if (last?.kind === kind) last.text += part
    else pieces.push({ kind, text: part })
  }
  let done = 0
  let sqlUntil = 0
  for (const match of text.matchAll(PATTERNS[language])) {
    const { comment, string, word } = match.groups!
    push('plain', text.slice(done, match.index))
    done = match.index + match[0].length
    if (comment !== undefined) push('comment', comment)
    else if (string !== undefined) push('string', string)
    else {
      // RPG and SQL do not care about capitals, Java and TypeScript do.
      const name = language === 'rpg' || language === 'sql' ? word!.toLowerCase() : word!
      if (language === 'rpg' && name === 'sql') sqlUntil = statementEnd(text, done)
      const known = KEYWORDS[language].has(name) || (match.index < sqlUntil && SQL.has(name))
      push(known ? 'keyword' : 'plain', match[0])
    }
  }
  push('plain', text.slice(done))
  return pieces
}

export interface Line {
  pieces: Piece[]
  /** Blanks at the beginning. A line that wraps continues below its own first character. */
  indent: number
}

/** The text of all pieces together is the source again, without the indentation every line shares. */
export function highlight(source: string, file: string): Line[] {
  const rows = source.split('\n')
  const shared = Math.min(...rows.filter((row) => row.trim() !== '').map(indentOf))
  const text = Number.isFinite(shared) ? rows.map((row) => row.slice(shared)).join('\n') : source
  const lines: Line[] = text.split('\n').map((row) => ({ pieces: [], indent: indentOf(row) }))
  let at = 0
  for (const { kind, text: part } of scan(text, languageOf(file))) {
    for (const [index, row] of part.split('\n').entries()) {
      if (index > 0) at += 1
      if (row !== '') lines[at]!.pieces.push({ kind, text: row })
    }
  }
  return lines
}
