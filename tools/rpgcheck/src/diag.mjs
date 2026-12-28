/**
 * @typedef {{file: string, line: number, col: number}} Pos
 * @typedef {'error'|'warning'|'info'} Severity
 * @typedef {{rule: string, severity: Severity, file: string, line: number, col: number, message: string, suppressed?: string}} Diagnostic
 */

/** Collects findings for one run. Each finding carries a rule identifier so it can be suppressed with a reason. */
export class Diagnostics {
  constructor() {
    /** @type {Diagnostic[]} */
    this.items = [];
    this.seen = new Set();
  }

  /**
   * @param {Severity} severity
   * @param {string} rule
   * @param {Pos} pos
   * @param {string} message
   */
  add(severity, rule, pos, message) {
    const file = pos?.file ?? '';
    const line = pos?.line ?? 1;
    const col = pos?.col ?? 1;
    // A copy member is analysed once per including module; its own defects are reported once.
    const key = `${rule}|${file}|${line}|${col}|${message}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.items.push({ rule, severity, file, line, col, message });
  }

  error(rule, pos, message) { this.add('error', rule, pos, message); }
  warning(rule, pos, message) { this.add('warning', rule, pos, message); }
  info(rule, pos, message) { this.add('info', rule, pos, message); }

  /** @param {{rule: string, file?: string, match?: string, reason: string}[]} allow */
  applyAllowList(allow, allowFile) {
    for (const entry of allow) {
      let used = false;
      if (!entry.reason || !entry.rule) {
        this.error('ALLOW-REASON', { file: allowFile, line: 1, col: 1 }, `Suppression of ${entry.rule ?? '?'} needs a rule and a reason`);
        continue;
      }
      for (const d of this.items) {
        if (d.rule !== entry.rule) continue;
        if (entry.file && !d.file.endsWith(entry.file)) continue;
        if (entry.match && !d.message.includes(entry.match)) continue;
        d.suppressed = entry.reason;
        used = true;
      }
      if (!used) {
        this.warning('ALLOW-UNUSED', { file: allowFile, line: 1, col: 1 }, `Suppression of ${entry.rule} for ${entry.file ?? 'any file'} matches nothing`);
      }
    }
  }

  active() { return this.items.filter((d) => !d.suppressed); }

  count(severity) { return this.active().filter((d) => d.severity === severity).length; }

  sorted() {
    const rank = { error: 0, warning: 1, info: 2 };
    return [...this.items].sort((a, b) =>
      a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col || rank[a.severity] - rank[b.severity]);
  }
}
