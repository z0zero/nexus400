/** Which kind of file it is decides what counts as a comment. */
type Kind = 'dds' | 'rpg' | 'cl' | 'binder' | 'java' | 'text'

/** Lines of a file that belong together, found by their text, so that they are still right after the file grew. */
export interface Passage {
  /** Its title and its margin note in the dictionary. */
  id: string
  from: string
  to: string
}

export interface SourceFile {
  path: string
  kind: Kind
  load: () => Promise<{ default: string }>
  passages: readonly Passage[]
}

export interface Source {
  id: string
  /** Which engine the file belongs to. Nothing native has run on IBM i. */
  mode: 'REFERENCE' | 'PENDING'
  files: readonly SourceFile[]
}

/** Real files of the repository, bundled as they are and loaded when someone opens them. */
export const SOURCES: readonly Source[] = [
  {
    id: 'command',
    mode: 'REFERENCE',
    files: [
      {
        path: 'server/src/main/java/io/nexus400/reference/engine/CommandTransaction.java',
        kind: 'java',
        load: () => import('../../../../server/src/main/java/io/nexus400/reference/engine/CommandTransaction.java?raw'),
        passages: [{ id: 'perform', from: 'Outcome perform(', to: 'return new Outcome(result, effect.followUp());' }],
      },
      {
        path: 'server/src/main/java/io/nexus400/reference/engine/TransactionRetry.java',
        kind: 'java',
        load: () => import('../../../../server/src/main/java/io/nexus400/reference/engine/TransactionRetry.java?raw'),
        passages: [{ id: 'retry', from: 'private <T> T run(', to: 'pause(attempt);' }],
      },
    ],
  },
  {
    id: 'display',
    mode: 'PENDING',
    files: [
      {
        path: 'native/ibmi/qddssrc/nxtrf01d.dspf',
        kind: 'dds',
        load: () => import('../../../../native/ibmi/qddssrc/nxtrf01d.dspf?raw'),
        passages: [
          { id: 'entry', from: 'R ENTRY', to: 'CURRENCY       3A' },
          { id: 'confirm', from: 'R CONFIRM', to: 'Nothing has been posted yet.' },
        ],
      },
    ],
  },
  {
    id: 'program',
    mode: 'PENDING',
    files: [
      {
        path: 'native/ibmi/qrpglesrc/screen/nxtrf01.pgm.sqlrpgle',
        kind: 'rpg',
        load: () => import('../../../../native/ibmi/qrpglesrc/screen/nxtrf01.pgm.sqlrpgle?raw'),
        passages: [
          { id: 'loop', from: 'PGMQ = PROGRAM;', to: 'enddo;' },
          { id: 'send', from: 'dcl-proc postTransfer;', to: 'end-proc;' },
        ],
      },
    ],
  },
  {
    id: 'gate',
    mode: 'PENDING',
    files: [
      {
        path: 'native/ibmi/qrpglesrc/nxcmd.pgm.sqlrpgle',
        kind: 'rpg',
        load: () => import('../../../../native/ibmi/qrpglesrc/nxcmd.pgm.sqlrpgle?raw'),
        passages: [
          { id: 'owner', from: 'The activation group of this program owns', to: 'dcl-proc nxCommandGate;' },
          { id: 'attempts', from: 'Work that an earlier call left open', to: 'endif;' },
          { id: 'commit', from: 'if not nxCheckDay(ctx: res);', to: 'httpStatus = 200;' },
        ],
      },
    ],
  },
  {
    id: 'transfer',
    mode: 'PENDING',
    files: [
      {
        path: 'native/ibmi/qrpglesrc/ops/nxtrf.rpgle',
        kind: 'rpg',
        load: () => import('../../../../native/ibmi/qrpglesrc/ops/nxtrf.rpgle?raw'),
        passages: [
          { id: 'checks', from: 'if not nxCheckDebit(debited', to: 'if not nxAuthorise(' },
          { id: 'draft', from: 'nxDraftOpen(draft', to: 'end-proc;' },
        ],
      },
    ],
  },
  {
    id: 'journal',
    mode: 'PENDING',
    files: [
      {
        path: 'native/ibmi/qrpglesrc/core/nxjrn.sqlrpgle',
        kind: 'rpg',
        load: () => import('../../../../native/ibmi/qrpglesrc/core/nxjrn.sqlrpgle?raw'),
        passages: [
          { id: 'balanced', from: 'Proves the business lines per currency', to: 'dcl-proc balanceDraft;' },
          { id: 'proof', from: 'if not isBalanced(totals);', to: 'return *on;' },
          { id: 'balances', from: 'Loans are assets and grow with debits', to: "if not nxSqlOk(sqlstate: sqlcode: 'update balance': res);" },
          { id: 'fault', from: 'if line.side = NX_DEBIT and not debited;', to: 'return *off;' },
        ],
      },
    ],
  },
  {
    id: 'binder',
    mode: 'PENDING',
    files: [
      {
        path: 'native/ibmi/qsrvsrc/nxcore.bnd',
        kind: 'binder',
        load: () => import('../../../../native/ibmi/qsrvsrc/nxcore.bnd?raw'),
        passages: [{ id: 'exports', from: 'Append new exports at the end', to: "EXPORT SYMBOL('NXSQLOK')" }],
      },
      {
        path: 'native/ibmi/qclsrc/nxbuild.pgm.clle',
        kind: 'cl',
        load: () => import('../../../../native/ibmi/qclsrc/nxbuild.pgm.clle?raw'),
        passages: [
          { id: 'service', from: "VALUE('binding NXCORE')", to: 'TGTRLS(V7R5M0)' },
          { id: 'program', from: 'NXCMD commits and rolls back.', to: 'ACTGRP(NXAG)' },
        ],
      },
    ],
  },
  {
    id: 'batch',
    mode: 'PENDING',
    files: [
      {
        path: 'native/ibmi/qclsrc/nxday.pgm.clle',
        kind: 'cl',
        load: () => import('../../../../native/ibmi/qclsrc/nxday.pgm.clle?raw'),
        passages: [
          { id: 'queue', from: 'A queue of its own', to: 'ENDDO' },
          { id: 'loop', from: 'DOUNTIL', to: 'CHGVAR     VAR(&LASTDATE) VALUE(&DATE)' },
          { id: 'failed', from: 'FAILED:     CALLSUBR', to: 'RETURN' },
        ],
      },
    ],
  },
  {
    id: 'status',
    mode: 'PENDING',
    files: [
      {
        path: 'native/ibmi/README.md',
        kind: 'text',
        load: () => import('../../../../native/ibmi/README.md?raw'),
        passages: [
          { id: 'pending', from: '**Status: NATIVE VERIFICATION PENDING.**', to: 'What was checked, and how' },
          { id: 'checked', from: '## What was checked', to: 'There are none.' },
          { id: 'unchecked', from: 'Not checked: whether anything compiles', to: 'and performance.' },
        ],
      },
    ],
  },
  {
    id: 'own',
    mode: 'PENDING',
    files: [
      {
        path: 'native/ibmi/README.md',
        kind: 'text',
        load: () => import('../../../../native/ibmi/README.md?raw'),
        passages: [{ id: 'first', from: '1. **Prove the toolchain:**', to: 'identifier, the release, the business date' }],
      },
      {
        path: 'native/ibmi/evidence/README.md',
        kind: 'text',
        load: () => import('../../../../native/ibmi/evidence/README.md?raw'),
        passages: [{ id: 'capture', from: 'OUT=../../evidence/native/', to: 'build/build.sh testclean' }],
      },
    ],
  },
]

export const sourceOf = (id: string | undefined): Source | undefined => SOURCES.find((source) => source.id === id)

export interface Lines {
  /** Number of the first line in the file. */
  first: number
  lines: readonly string[]
}

/** The lines of a passage, or nothing when the file no longer holds its first or last line. A test keeps that from happening. */
export function linesOf(file: string, { from, to }: Passage): Lines | undefined {
  const all = file.replace(/\n$/, '').split('\n')
  const start = all.findIndex((line) => line.includes(from))
  const length = start < 0 ? -1 : all.slice(start).findIndex((line, index) => line.includes(to) && (index > 0 || from === to))
  return length < 0 ? undefined : { first: start + 1, lines: all.slice(start, start + length + 1) }
}

const COMMENTS: Readonly<Record<Kind, RegExp>> = {
  dds: /^.{5}A\*/,
  rpg: /^\s*\/\//,
  cl: /^\/\*.*\*\/\s*$/,
  binder: /^\/\*.*\*\/\s*$/,
  java: /^\s*(\/\/|\/?\*)/,
  text: /^$/,
}
export const isComment = (kind: Kind, line: string): boolean => COMMENTS[kind].test(line)
