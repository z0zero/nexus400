/**
 * CL source parser. Rules: CL overview and concepts 7.5,
 * https://www.ibm.com/docs/en/ssw_ibm_i_75/pdf/rbam6pdf.pdf, "CL command syntax" and "Writing CL procedures".
 */

/** Parameters whose value is itself a command. */
const COMMAND_VALUES = { IF: ['THEN'], ELSE: ['CMD'], MONMSG: ['EXEC'], SBMJOB: ['CMD'], WHEN: ['THEN'], OTHERWISE: ['CMD'] };

/**
 * @typedef {{k: 'str'|'word'|'var'|'op'|'group'|'bif', v: string, items?: ClValue[], pos: object, sp?: boolean}} ClValue
 * @typedef {{name: string, label: string|null, parms: {kw: string|null, values: ClValue[], command?: ClCommand, pos: object}[], pos: object}} ClCommand
 */

/** @returns {{file: string, commands: ClCommand[]}} */
export function parseCl(text, file, diags) {
  const commands = [];
  for (const chars of statements(text, file, diags)) {
    try {
      const c = new CommandReader(chars, file).statement();
      if (c) commands.push(c);
    } catch (e) {
      if (!(e instanceof ClProblem)) throw e;
      diags.error(e.rule, e.pos, e.message);
      commands.push({ name: '?', label: null, parms: [], pos: e.pos, broken: true });
    }
  }
  return { file, commands };
}

class ClProblem extends Error { constructor(pos, message, rule = 'CL-SYNTAX') { super(message); this.pos = pos; this.rule = rule; } }

/** Joins continued lines and removes comments, keeping the origin of every character. */
function* statements(text, file, diags) {
  let cur = [];
  let comment = null;
  let quote = null;
  let open = null;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].replace(/\r$/, '');
    const line = i + 1;
    let col = 0;
    if (open === '+') while (col < raw.length && raw[col] === ' ') col++;
    if (raw.includes('\t')) diags.warning('CL-TAB', { file, line, col: raw.indexOf('\t') + 1 }, 'Tab character in CL source');
    let lastMark = null;
    const start = cur.length;
    for (; col < raw.length; col++) {
      const ch = raw[col];
      const pos = { file, line, col: col + 1 };
      if (comment) {
        if (ch === '*' && raw[col + 1] === '/') { comment = null; col++; cur.push({ ch: ' ', pos }); }
        continue;
      }
      if (quote) {
        if (ch === "'") quote = null;
        cur.push({ ch, pos, q: true });
        continue;
      }
      if (ch === '/' && raw[col + 1] === '*' && (col === 0 || /[\s(]/.test(raw[col - 1]) || cur.length === start)) { comment = pos; col++; continue; }
      if (ch === "'") quote = pos;
      cur.push({ ch, pos, q: ch === "'" });
    }
    let end = cur.length;
    while (end > start && cur[end - 1].ch === ' ') end--;
    if (end > start && (cur[end - 1].ch === '+' || cur[end - 1].ch === '-') && (!comment)) {
      const m = cur[end - 1];
      const before = cur[end - 2];
      // A sign that belongs to a number or an operator does not end a line in this project.
      lastMark = m.ch;
      cur = cur.slice(0, end - 1);
      void before;
      if (raw.trimEnd().slice(-1) !== m.ch) diags.error('CL-CONTINUE', m.pos, 'The continuation character must be the last character of the line; a comment follows it');
      if (lastMark === '+' && !quote) { /* the next line starts at its first nonblank character */ }
    }
    open = lastMark;
    if (comment) { if (cur.length && !lastMark) { /* a comment may span lines without a continuation character */ } continue; }
    if (open) { if (i === lines.length - 1) diags.error('CL-CONTINUE', { file, line, col: raw.length }, 'Continuation character on the last line'); continue; }
    if (quote) {
      diags.error('CL-QUOTE', quote, 'Quoted string is not closed on its line and the line has no continuation character');
      quote = null;
    }
    if (cur.some((c) => c.ch.trim())) yield cur;
    cur = [];
  }
  if (comment) diags.error('CL-COMMENT', comment, 'Comment is not closed');
  if (cur.some((c) => c.ch.trim())) yield cur;
}

class CommandReader {
  constructor(chars, file) { this.c = chars; this.i = 0; this.file = file; }

  get ch() { return this.c[this.i]?.ch; }
  pos(i = this.i) { return this.c[Math.min(i, this.c.length - 1)]?.pos ?? { file: this.file, line: 1, col: 1 }; }
  skip() { let n = 0; while (this.i < this.c.length && this.ch === ' ' ) { this.i++; n++; } return n; }
  fail(m, pos = this.pos(), rule) { throw new ClProblem(pos, m, rule); }
  text(from, to = this.i) { return this.c.slice(from, to).map((x) => x.ch).join(''); }

  statement() {
    this.skip();
    const start = this.i;
    const word = this.word();
    let label = null;
    if (this.ch === ':') {
      if (!/^[A-Z$#@][A-Z0-9_$#@]{0,9}$/i.test(word)) this.fail(`Label ${word} is not a valid name of at most 10 characters`, this.pos(start), 'CL-LABEL');
      label = word.toUpperCase();
      this.i++;
      this.skip();
      if (this.i >= this.c.length) return { name: '', label, parms: [], pos: this.pos(start) };
    } else this.i = start;
    const cmd = this.command(false);
    cmd.label = label;
    cmd.labelPos = this.pos(start);
    this.skip();
    if (this.i < this.c.length) this.fail(`Unexpected ${JSON.stringify(this.text(this.i, this.c.length).slice(0, 20))} after ${cmd.name}`);
    return cmd;
  }

  word() {
    const s = this.i;
    while (this.i < this.c.length && !/[\s():']/.test(this.ch)) this.i++;
    return this.text(s);
  }

  command(nested) {
    this.skip();
    const at = this.pos();
    const raw = this.word();
    const name = raw.toUpperCase();
    if (!/^([A-Z$#@][A-Z0-9_$#@]{0,9}\/)?[A-Z$#@][A-Z0-9_$#@]{0,9}$/.test(name)) this.fail(`Expected a command name, found ${JSON.stringify(raw || (this.ch ?? 'the end'))}`, at);
    const cmd = { name: name.split('/').pop(), label: null, parms: [], pos: at };
    if (this.ch && this.ch !== ' ' && !(nested && this.ch === ')')) this.fail(`Expected a blank after ${raw}`);
    for (;;) {
      const gap = this.skip();
      if (this.i >= this.c.length) break;
      if (nested && this.ch === ')') break;
      if (!gap && cmd.parms.length) this.fail('Parameters must be separated by a blank');
      const s = this.i;
      const p = this.pos();
      const m = /^[A-Z][A-Z0-9]*(?=\()/i.exec(this.text(s, Math.min(s + 12, this.c.length)));
      const kw = m ? m[0].toUpperCase() : null;
      if (kw) {
        this.i += m[0].length + 1;
        cmd.parms.push(this.parameter(cmd, kw, p));
      } else {
        if (this.ch === ')') this.fail('Closing parenthesis without an opening one');
        if (this.ch === '(' ) {
          this.i++;
          const items = this.values();
          if (this.ch !== ')') this.fail('Parenthesis is not closed', p);
          this.i++;
          cmd.parms.push({ kw: null, values: [{ k: 'group', v: '', items, pos: p }], pos: p });
        } else cmd.parms.push({ kw: null, values: [this.one()], pos: p });
      }
    }
    return cmd;
  }

  parameter(cmd, kw, p) {
    if (COMMAND_VALUES[cmd.name]?.includes(kw)) {
      const command = this.command(true);
      this.skip();
      if (this.ch !== ')') this.fail(`${kw} has no closing parenthesis`, p);
      this.i++;
      return { kw, values: [], command, pos: p };
    }
    const values = this.values();
    if (this.ch !== ')') this.fail(`${kw} has no closing parenthesis`, p);
    this.i++;
    if (this.ch && !/[\s)]/.test(this.ch)) this.fail(`Expected a blank after ${kw}(...)`);
    return { kw, values, pos: p };
  }

  values() {
    const out = [];
    for (;;) {
      const sp = this.skip() > 0;
      if (this.i >= this.c.length || this.ch === ')') return out;
      const v = this.one();
      v.sp = sp || !out.length;
      out.push(v);
    }
  }

  one() {
    const pos = this.pos();
    const s = this.i;
    if (this.ch === '(') {
      this.i++;
      const items = this.values();
      if (this.ch !== ')') this.fail('Parenthesis is not closed', pos);
      this.i++;
      return { k: 'group', v: '', items, pos };
    }
    if (this.ch === "'" || (/^X'/i.test(this.text(s, s + 2)))) {
      const hex = this.ch !== "'";
      if (hex) this.i++;
      this.i++;
      let v = '';
      for (;;) {
        if (this.i >= this.c.length) this.fail('Quoted string is not closed', pos, 'CL-QUOTE');
        if (this.ch === "'") { if (this.c[this.i + 1]?.ch === "'") { v += "'"; this.i += 2; continue; } this.i++; break; }
        v += this.ch;
        this.i++;
      }
      return { k: 'str', v, hex, pos };
    }
    if (this.ch === '%') {
      this.i++;
      const n = this.word().toUpperCase();
      this.skip();
      if (this.ch !== '(') this.fail(`%${n} needs parentheses`, pos);
      this.i++;
      const items = this.values();
      if (this.ch !== ')') this.fail(`%${n} has no closing parenthesis`, pos);
      this.i++;
      return { k: 'bif', v: `%${n}`, items, pos };
    }
    const op = /^(\|\||\|>|\|<|>=|<=|<>|!=|==|[=<>])/.exec(this.text(s, s + 2));
    if (op) { this.i += op[0].length; return { k: 'op', v: op[0], pos }; }
    while (this.i < this.c.length && !/[\s()'=<>|]/.test(this.ch)) this.i++;
    let v = this.text(s);
    if (!v) this.fail(`Unexpected ${JSON.stringify(this.ch)}`, pos);
    // Qualified name with a quoted or variable part, for example &LIB/&OBJ.
    v = v.toUpperCase() === v ? v : v;
    if (v.startsWith('&')) return { k: 'var', v: v.toUpperCase(), pos };
    return { k: 'word', v: v.toUpperCase(), raw: v, pos };
  }
}

export { COMMAND_VALUES };
