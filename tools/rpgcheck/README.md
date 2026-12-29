# rpgcheck

Static checker for the IBM i sources of Nexus400 (`native/ibmi`), and an interpreter for the pure rule
modules. Node 22 or later, no runtime dependencies.

**This is not a compiler.** It knows the subset of RPG, SQL, CL and DDS that this project uses. A clean
run means "statically reviewed". It does not prove that a source compiles, binds or runs on IBM i. Only
the build on an IBM i can prove that, see `native/ibmi/README.md`.

## Use

```
node tools/rpgcheck/cli.mjs check                     all sources
node tools/rpgcheck/cli.mjs check qrpglesrc/core      show only findings below a path
node tools/rpgcheck/cli.mjs check --info --suppressed also show notes and allowed findings
node tools/rpgcheck/cli.mjs graph --mermaid           programs, service programs, modules, tables
node tools/rpgcheck/cli.mjs run-vectors               interpret the rules against tools/rules/vectors.json
node tools/rpgcheck/cli.mjs run-vectors annuity       only vectors whose id starts with "annuity"
cd tools/rpgcheck && node --test                      unit tests
```

| Exit code | Meaning |
|---|---|
| 0 | No error. With `--strict` also no warning. |
| 1 | At least one error, or a vector that failed or was not interpreted |
| 2 | Wrong usage, or an input that cannot be read |

A finding has the form `file:line:col: severity RULE: message`. `--json` gives the same data as
`{file, line, col, severity, rule, message}`.

The whole tree is always analysed, because most rules compare files with each other. A path argument
only limits the output. Syntax outside the subset is an error with its position. Nothing is skipped in
silence.

## What is checked

| Prefix | Source | Checks |
|---|---|---|
| `RPG-` | `*.rpgle`, `*.sqlrpgle`, `*.rpgleinc` | `**FREE` in column 1, syntax, control options, copy members and their guards, names, types, sizes, call arity and passing mode, prototype against interface, lost digits and decimals, intermediate precision, missing returns, dead code, unused names, order of declarations |
| `SQL-` | embedded SQL, `qsqlsrc` | Tables, columns and host variables, types and lengths, null indicators, SQLCODE and not-found handling, errors that look like a missing row, cursors, isolation level, locks searched by a column that changes, order and cache of numbers, keys, rows left without their parent by a script, check constraints, triggers, system names of 10 characters, names that are [reserved words](../../server/src/test/resources/db2-for-i-reserved-words.txt) of Db2 for i, views against `contracts/read-views.json` |
| `TXN-` | all | COMMIT and ROLLBACK outside the module that owns the transaction |
| `DDS-` | `*.dspf` | Column positions, keywords and their level, option indicators, function keys, field length and place on the 24 x 80 screen, overlaps, subfile rules, indicators and fields against the program |
| `CL-` | `*.clle` | Commands and parameters against the IBM command pages, variables, continuation, groups, labels, subroutines, MONMSG places, unmonitored commands, handler loops, messages |
| `BND-` | `*.bnd` | Binder syntax, signatures, export order between levels, symbols against module exports including their case |
| `LINK-`, `OBJ-` | all | Calls between programs, modules and service programs that CRTPGM and CRTSRVPGM bind, parameters byte by byte, service program cycles, programs that adopt authority and call through the library list, message identifiers, object names, operations, error constants and message texts against `contracts/catalog` |

`data/cl-commands.json` holds parameter names, positions and closed value lists of the CL commands in
use. `scripts/fetch-cl-commands.mjs` rebuilds it from the IBM documentation and contains the list.
A command that is not in the table is an error.

## Configuration

`native/ibmi/.static-allow.json` has two parts.

`config` describes the project:

| Key | Meaning |
|---|---|
| `commitModules`, `commitProcedures` | Modules that may end a transaction, and the procedures that do it |
| `statusProcedures` | Procedures that test SQLCODE for their caller |
| `rowProcedures` | Those of them that also tell a missing row from a row |
| `ownObject` | The procedure that gives an object name with the library of the running program |
| `noReturn` | Procedures that always end with an escape message |
| `setOption` | Values that `SET OPTION` must have. A list allows several values. |
| `servicePrograms` | Service program to the directory of its modules |
| `systemProcedures` | Procedures of IBM service programs: `Service program NAME, documentation page` |
| `errorConstantPrefix`, `messageCatalog` | Constants and message files that copy `catalog/errors.json` |
| `messageSymbolInSecondLevel` | The second-level text of every such message is the symbol of the error |
| `allowPtfFeatures` | Language features that need a PTF after 7.5 GA and are accepted anyway |
| `includeDirs` | More directories for `/include` |

`allow` lists accepted findings as `{rule, file, reason}`, and optionally `match` for a part of the
message. An entry without a reason is an error. An entry that matches nothing is a warning.

## Interpreter

`run-vectors` runs the modules in `qrpglesrc/rules` and compares every result with the golden vectors.
The output starts and ends with:

> Interpreted by the project subset interpreter. Not an IBM compiler result.

The same machine can run the RPG test program `tests/rules/nxrulet.pgm.rpgle`, and `test/native.test.mjs` runs the
JSON sort of `qrpglesrc/core/nxsort.rpgle` on it. Files, SQL, system calls
other than QMHSNDPM, floating point, timestamps and pointers are outside the subset. The interpreter
stops with a position when it meets one. It never guesses.

### Arithmetic rules

Values are exact integers with a scale. The precision comes from the declaration, not from the value,
because the compiler fixes it.

| Rule | Implementation | Source |
|---|---|---|
| `+` and `-` | T = min(max(L1-D1, L2-D2) + 1, 63), decimals = min(max(D1, D2), 63-T), length = T + decimals | [1] |
| `*` | Length = min(L1+L2, 63), decimals = min(D1+D2, 63 - min((L1-D1)+(L2-D2), 63)) | [1] |
| `/` | Length = 63, decimals = max(63 - ((L1-D1)+D2), 0) | [1] |
| Lost decimals | Cut, not rounded. The worked example of the reference is a unit test. | [2] |
| `*RESDECPOS`, extender `R` | Intermediate results keep at least the decimals of the target, one more with half-adjust | [3] |
| Integers | Operations on integers use 8 bytes. In a decimal operation an integer has 10 digits, or 20 when it is an 8-byte field. | [4] |
| Store | Extra decimals are cut. With `(H)` 5 is added one position to the right, with the sign of the value. | [5] |
| Overflow | A value that does not fit raises status 103. Digits are never dropped on the left. | [5] [6] |
| Division by zero | Status 102 | [6] |
| `%DEC`, `%INT`, `%DECH`, `%INTH` | The first two cut toward zero, the others half-adjust. Text that is no number raises status 105. | [7] [8] |
| `%REM`, `%DIV` | Quotient cut toward zero, remainder with the sign of the dividend | [9] |
| `%CHAR` of a number | No leading zeros. `DECEDIT('0.')` keeps the zero before the decimal point. | [10] [11] |
| Month arithmetic | A day that the month lacks becomes its last day. `%DIFF` counts complete months. | [12] |
| `AND`, `OR` | The second operand is not evaluated when the first decides | [13] |
| Uninitialised structure | A numeric or date subfield without INZ is invalid until it is set. Reading it raises status 907 or 112. | [6] |
| Call errors | An unhandled error reaches the caller as status 202 | [6] |

[1]: https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/prectdf.htm
[2]: https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/precxdf.htm
[3]: https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/precurd.htm
[4]: https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/hintprc.htm
[5]: https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/arithacc.htm
[6]: https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/ptacode.htm
[7]: https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/bbdech.htm
[8]: https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/chartonumbifs.htm
[9]: https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/bbrem.htm
[10]: https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/bbcharnum.htm
[11]: https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/hdeced.htm
[12]: https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/dtz_unexp.htm
[13]: https://www.ibm.com/docs/en/ssw_ibm_i_75/rzasd/sceval.htm

### Limits

- A numeric literal without decimals and with at most 18 digits counts as an integer. The reference does
  not say how the compiler types every literal, so a result that depends on it can differ.
- The interpreter applies the documented precision formulas literally. No result of the real compiler was
  available for comparison.
- Data in a structure without INZ is modelled as "invalid". The real bytes are blanks, which some
  operations accept without an error.
- Character comparison uses the order of CCSID 37. A job with another sort sequence compares differently.
- A program that writes to a printer file is interpreted without page control.

## Known limits of the checks

- Type rules are strict where the reference is clear, and silent where it leaves room. A missing finding
  is not proof.
- SQL is checked against the DDL in `qsqlsrc`. Authorities, statistics, plans and lock behaviour are not
  modelled. Isolation level and commitment control are compared with the configuration only.
- Dynamic SQL is checked only when its text is a literal.
- CL values that come from a variable are not checked against the value list of the parameter.
- DDS is limited to display files of 24 x 80. Printer files must be program-described.
