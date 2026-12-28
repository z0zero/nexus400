/**
 * Outcome of a statement in the terms of Db2 for i. The codes are those of "SQL messages and codes",
 * https://www.ibm.com/docs/en/i/7.5?topic=programming-sql-messages-codes
 *
 * @typedef {{code: number, state: string, cause?: string}} SqlStatus cause is the SQLSTATE of the second condition
 */

export const OK = { code: 0, state: '00000' };
export const NO_ROW = { code: 100, state: '02000' };
export const TRUNCATED = { code: 0, state: '01004' };
export const MANY_ROWS = { code: -811, state: '21000' };
export const NULL_VALUE = { code: -305, state: '22002' };
export const HOST_OVERFLOW = { code: -304, state: '22003' };
export const CURSOR_OPEN = { code: -502, state: '24502' };
export const CURSOR_CLOSED = { code: -501, state: '24501' };

/** SQLSTATE of PostgreSQL to the answer of Db2 for i. */
const FROM_POSTGRES = {
  '55P03': { code: -913, state: '57033' },
  '40P01': { code: -913, state: '57033' },
  23505: { code: -803, state: '23505' },
  23503: { code: -530, state: '23503' },
  23514: { code: -545, state: '23513' },
  23502: { code: -407, state: '23502' },
  21000: { code: -811, state: '21000' },
  22001: { code: -404, state: '22001' },
  22003: { code: -802, state: '22003' },
  '22P02': { code: -420, state: '22018' },
  22007: { code: -181, state: '22007' },
  22008: { code: -181, state: '22007' },
  // The programs test only the sign of these; the exact codes of the JSON functions are not verified.
  22032: { code: -16402, state: '22032' },
  22034: { code: -16404, state: '22034' },
  22035: { code: -16405, state: '22035' },
  '2203F': { code: -16413, state: '2203F' },
};

/** States that a trigger of this project signals. */
const SIGNALLED = /^7500\d$/;

/** An error inside a trigger that no program can see directly. */
const TRIGGER = { code: -723, state: '09000' };
const IN_TRIGGER = /function "?(?!db2\.)\w+"?\(\)/;

/**
 * @param {{code: string, where?: string|null}} e error answer of the stand-in server
 * @returns {SqlStatus|null} null for an answer that says something about the translation and not about the data
 */
export function statusOf(e) {
  const own = FROM_POSTGRES[e.code] ?? (SIGNALLED.test(e.code) ? { code: -438, state: e.code } : null);
  if (!own) return null;
  return IN_TRIGGER.test(e.where ?? '') ? { ...TRIGGER, cause: own.state } : own;
}
