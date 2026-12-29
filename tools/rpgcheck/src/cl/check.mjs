import { readFileSync } from 'node:fs';
import { SqlParser } from '../sql/parser.mjs';
import { Resolver } from '../sql/resolve.mjs';

const TABLE = JSON.parse(readFileSync(new URL('../../data/cl-commands.json', import.meta.url), 'utf8')).commands;

const DECLARES = new Set(['DCL', 'DCLF', 'DCLPRCOPT', 'COPYRIGHT', 'INCLUDE']);
/** Commands whose failure needs no monitor of its own. */
const SAFE = new Set(['PGM', 'ENDPGM', 'DCL', 'DCLF', 'DCLPRCOPT', 'COPYRIGHT', 'INCLUDE', 'MONMSG', 'GOTO', 'IF', 'ELSE', 'DO', 'ENDDO', 'SELECT', 'WHEN', 'OTHERWISE', 'ENDSELECT', 'DOWHILE', 'DOUNTIL', 'DOFOR', 'LEAVE', 'ITERATE', 'SUBR', 'ENDSUBR', 'RTNSUBR', 'CALLSUBR', 'RETURN', 'SNDPGMMSG', '']);
/** MONMSG after these is not valid; CL reference, MONMSG, "Restrictions". */
const NOT_MONITORED = new Set(['PGM', 'ENDPGM', 'IF', 'ELSE', 'DO', 'ENDDO', 'DOFOR', 'DOWHILE', 'DOUNTIL', 'SELECT', 'WHEN', 'OTHERWISE', 'ENDSELECT', 'GOTO', 'ITERATE', 'LEAVE', 'RETURN', 'SUBR', 'ENDSUBR', 'RTNSUBR', 'CALLSUBR']);
const OPERATORS = new Set(['*EQ', '*NE', '*GT', '*LT', '*GE', '*LE', '*NG', '*NL', '*AND', '*OR', '*NOT', '*CAT', '*BCAT', '*TCAT', '+', '-', '*', '/', '||', '|>', '|<', '=', '<', '>', '>=', '<=']);
const BIFS = { '%ADDR': 1, '%ADDRESS': 1, '%BIN': 3, '%BINARY': 3, '%CHAR': 1, '%CHECK': 3, '%CHECKR': 3, '%DEC': 3, '%INT': 1, '%LEN': 1, '%LOWER': 2, '%OFS': 1, '%OFFSET': 1, '%PARMS': 0, '%SCAN': 3, '%SIZE': 1, '%SST': 3, '%SUBSTRING': 3, '%SWITCH': 1, '%TRIM': 2, '%TRIML': 2, '%TRIMR': 2, '%UINT': 1, '%UNS': 1, '%UPPER': 2 };
const MESSAGE_ID = /^[A-Z][A-Z0-9]{2}[0-9A-F]{4}$/;

/**
 * @param {{file: string, commands: any[]}} src
 * @param {{diags: any, model?: any, messages: Map<string, any>}} cx messages collects ADDMSGD definitions of all sources
 */
export function checkCl(src, cx) {
  return new ClChecker(src, cx).run();
}

class ClChecker {
  constructor(src, cx) {
    Object.assign(this, { src, cx, diags: cx.diags, vars: new Map(), labels: new Map(), gotos: [], calls: [], parms: [], paths: [], builds: [], subrs: new Map(), subrCalls: [] });
  }

  err(rule, pos, m) { this.diags.error(rule, pos, m); }

  run() {
    const { commands } = this.src;
    const top = { file: this.src.file, line: 1, col: 1 };
    const real = commands.filter((c) => c.name && c.name !== 'INCLUDE');
    if (!real.length) { this.err('CL-PGM', top, 'Source has no commands'); return this; }
    if (real[0].name !== 'PGM') this.err('CL-PGM', real[0].pos, 'The first command must be PGM');
    if (real[real.length - 1].name !== 'ENDPGM') this.err('CL-PGM', real[real.length - 1].pos, 'The last command must be ENDPGM');
    real.slice(1).forEach((c) => { if (c.name === 'PGM') this.err('CL-PGM', c.pos, 'PGM is coded twice'); });
    real.slice(0, -1).forEach((c) => { if (c.name === 'ENDPGM') this.err('CL-PGM', c.pos, 'Commands follow ENDPGM'); });

    this.declarations(commands);
    for (const c of commands) if (c.label) { if (this.labels.has(c.label)) this.err('CL-DUP', c.labelPos, `Label ${c.label} is already defined on line ${this.labels.get(c.label).line}`); this.labels.set(c.label, c.labelPos); }
    this.structure(commands);
    for (const c of commands) this.command(c);
    for (const g of this.gotos) { if (!this.labels.has(g.v)) this.err('CL-LABEL', g.pos, `Label ${g.v} is not defined`); else this.labels.get(g.v).used = true; }
    for (const s of this.subrCalls) { if (!this.subrs.has(s.v)) this.err('CL-LABEL', s.pos, `Subroutine ${s.v} is not defined`); else this.subrs.get(s.v).used = true; }
    for (const [n, s] of this.subrs) if (!s.used) this.diags.warning('CL-UNUSED', s.pos, `Subroutine ${n} is never called`);
    for (const [n, p] of this.labels) if (!p.used) this.diags.warning('CL-UNUSED', p, `Label ${n} is never used`);
    for (const v of this.vars.values()) if (!v.used) this.diags.warning('CL-UNUSED', v.pos, `Variable ${v.name} is never used`);
    this.names(commands);
    this.monitoring(commands);
    return this;
  }

  arg(c, kw) {
    const named = c.parms.find((p) => p.kw === kw);
    if (named) return named;
    const def = TABLE[c.name]?.find((p) => p.keyword === kw);
    if (!def?.positional) return null;
    return c.parms.filter((p) => !p.kw)[def.positional - 1] ?? null;
  }

  /** Names that look like a forgotten "&", and authorization lists that nothing creates. */
  names(commands) {
    const lists = new Set(commands.filter((c) => c.name === 'CRTAUTL').map((c) => this.arg(c, 'AUTL')?.values[0]?.v));
    for (const c of commands) {
      if (c.broken || !c.name || c.name === 'DCL') continue;
      for (const p of c.parms) {
        for (const v of this.flat(p.values)) {
          if (v.k !== 'word' || ['CMDLBL', 'SUBR'].includes(p.kw)) continue;
          if (v.v.length > 1 && /^\/|\/$|\/\//.test(v.v)) this.err('CL-NAME', v.pos, `Qualified name ${v.v} has an empty part`);
          for (const part of v.v.split('/')) if (this.vars.has(`&${part}`)) this.diags.warning('CL-NAME', v.pos, `${part} is a name here; the variable is &${part}`);
          if (p.kw === 'AUTL' && lists.size && !v.v.startsWith('*') && !lists.has(v.v)) this.err('CL-NAME', v.pos, `Authorization list ${v.v} is not created by this program (${[...lists].join(', ')})`);
        }
      }
    }
  }

  // ---------------------------------------------------------- declarations

  declarations(commands) {
    let over = null;
    for (const c of commands) {
      if (c.broken) continue;
      if (c.name === 'PGM') { const p = this.arg(c, 'PARM'); this.parms = p ? this.flat(p.values) : []; continue; }
      if (DECLARES.has(c.name)) { if (over) this.err('CL-ORDER', c.pos, `${c.name} must come before ${over.name} on line ${over.pos.line}`); } else if (c.name) over ??= c;
      if (c.name !== 'DCL') continue;
      const v = this.arg(c, 'VAR')?.values[0];
      const t = this.arg(c, 'TYPE')?.values[0]?.v;
      if (v?.k !== 'var') { this.err('CL-DCL', c.pos, 'DCL needs a variable name starting with &'); continue; }
      if (!/^&[A-Z$#@][A-Z0-9_$#@]{0,9}$/.test(v.v)) this.err('CL-DCL', v.pos, `Variable ${v.v} must have 1 to 10 characters after "&"`);
      const len = this.flat(this.arg(c, 'LEN')?.values ?? []).map((x) => Number(x.v));
      if (!['*CHAR', '*DEC', '*LGL', '*INT', '*UINT', '*PTR'].includes(t)) this.err('CL-DCL', c.pos, `Type ${t ?? '(none)'} of ${v.v} must be *CHAR, *DEC, *LGL, *INT, *UINT or *PTR`);
      const d = { name: v.v, type: t, len: len[0] ?? { '*CHAR': 32, '*DEC': 15, '*LGL': 1, '*INT': 4, '*UINT': 4, '*PTR': 16 }[t], dec: len[1] ?? (t === '*DEC' && !len.length ? 5 : 0), pos: v.pos, used: false };
      if (t === '*CHAR' && (d.len < 1 || d.len > 32767)) this.err('CL-DCL', c.pos, `Length ${d.len} of ${v.v} is outside 1 to 32767`);
      if (t === '*DEC' && (d.len < 1 || d.len > 15 || d.dec > 9 || d.dec > d.len)) this.err('CL-DCL', c.pos, `LEN(${len.join(' ')}) of ${v.v}: *DEC has at most 15 digits and 9 decimals`);
      if (t === '*LGL' && d.len !== 1) this.err('CL-DCL', c.pos, `*LGL variable ${v.v} has length 1`);
      if ((t === '*INT' || t === '*UINT') && ![2, 4, 8].includes(d.len)) this.err('CL-DCL', c.pos, `LEN(${d.len}) of ${v.v} must be 2, 4 or 8`);
      if (this.vars.has(v.v)) this.err('CL-DUP', v.pos, `Variable ${v.v} is already declared`);
      this.vars.set(v.v, d);
      const val = this.arg(c, 'VALUE')?.values[0];
      if (val) this.assignable(d, val);
    }
    for (const p of this.parms) {
      if (p.k !== 'var') { this.err('CL-PGM', p.pos, 'PGM PARM accepts only variables'); continue; }
      const d = this.vars.get(p.v);
      if (!d) this.err('CL-UNDEF', p.pos, `Parameter ${p.v} is not declared`); else { d.used = true; d.parm = true; }
    }
  }

  flat(values) { return values.flatMap((v) => (v.k === 'group' ? this.flat(v.items) : [v])); }

  assignable(d, v) {
    if (v.k === 'str') {
      if (d.type === '*CHAR' && v.v.length > d.len) this.err('CL-TRUNC', v.pos, `'${v.v.slice(0, 30)}' is longer than ${d.name} (${d.len})`);
      if (d.type === '*LGL' && !['0', '1'].includes(v.v)) this.err('CL-TYPE', v.pos, `*LGL variable ${d.name} accepts only '0' and '1'`);
      if (['*DEC', '*INT', '*UINT'].includes(d.type) && !/^[+-]?\d*([.,]\d+)?$/.test(v.v)) this.err('CL-TYPE', v.pos, `'${v.v}' is not a number for ${d.name}`);
    } else if (v.k === 'word') {
      const n = /^[+-]?(\d+)(?:[.,](\d+))?$/.exec(v.v);
      if (n && d.type === '*LGL') this.err('CL-TYPE', v.pos, `*LGL variable ${d.name} needs '0' or '1' in quotes`);
      if (n && d.type === '*DEC' && (n[1].replace(/^0+(?=\d)/, '').length > d.len - d.dec || (n[2] ?? '').length > d.dec)) this.err('CL-TRUNC', v.pos, `${v.v} does not fit ${d.name} LEN(${d.len} ${d.dec})`);
      if (n && (d.type === '*INT' || d.type === '*UINT')) { const max = 2 ** (8 * d.len - (d.type === '*INT' ? 1 : 0)); if (Math.abs(Number(v.v)) >= max) this.err('CL-TRUNC', v.pos, `${v.v} does not fit ${d.name}`); }
      if (!n && !v.v.startsWith('*') && d.type !== '*CHAR') this.err('CL-TYPE', v.pos, `${v.v} is not a value for ${d.type} variable ${d.name}`);
    }
  }

  // ---------------------------------------------------------- groups

  structure(commands) {
    const stack = [];
    let inSubr = false;
    let prev = null;
    let sawSubr = false;
    const opener = (c) => {
      // IF, ELSE, WHEN, OTHERWISE and MONMSG open a group when their command is DO.
      const inner = c.parms.find((p) => p.command)?.command ?? this.positionalCommand(c);
      if (inner?.name === 'DO') return 'DO';
      if (inner?.name === 'IF') return opener(inner);
      return null;
    };
    for (const c of commands) {
      if (!c.name) { prev = c; continue; }
      if (c.broken) { prev = null; continue; }
      const top = stack[stack.length - 1];
      if (sawSubr && !inSubr && !['SUBR', 'ENDPGM'].includes(c.name)) { this.err('CL-SUBR', c.pos, `${c.name} after the subroutines cannot be reached; code it before the first SUBR`); sawSubr = false; }
      if (top?.kind === 'SELECT' && !['WHEN', 'OTHERWISE', 'ENDSELECT'].includes(c.name)) this.err('CL-BLOCK', c.pos, `${c.name} is not allowed directly inside SELECT`);
      switch (c.name) {
        case 'DO': case 'DOWHILE': case 'DOUNTIL': case 'DOFOR': stack.push({ kind: 'DO', c, loop: c.name !== 'DO' }); break;
        case 'SELECT': stack.push({ kind: 'SELECT', c, whens: 0 }); break;
        case 'SUBR': {
          if (stack.length) this.err('CL-SUBR', c.pos, 'SUBR inside a group');
          const n = this.arg(c, 'SUBR')?.values[0];
          if (!n) this.err('CL-SUBR', c.pos, 'SUBR needs a name'); else { if (this.subrs.has(n.v)) this.err('CL-DUP', n.pos, `Subroutine ${n.v} is already defined`); this.subrs.set(n.v, { pos: n.pos }); }
          stack.push({ kind: 'SUBR', c });
          inSubr = true;
          sawSubr = true;
          break;
        }
        case 'IF': case 'ELSE': case 'WHEN': case 'OTHERWISE': case 'MONMSG': {
          if (c.name === 'ELSE' && !(prev?.closesIf || prev?.name === 'IF' || (prev?.name === 'MONMSG' && prev.afterIf))) this.err('CL-BLOCK', c.pos, 'ELSE does not follow an IF or its ENDDO');
          if ((c.name === 'WHEN' || c.name === 'OTHERWISE') && top?.kind !== 'SELECT') this.err('CL-BLOCK', c.pos, `${c.name} outside SELECT`);
          if (c.name === 'WHEN' && top) { if (top.otherwise) this.err('CL-BLOCK', c.pos, 'WHEN after OTHERWISE'); top.whens = (top.whens ?? 0) + 1; }
          if (c.name === 'OTHERWISE' && top) top.otherwise = true;
          if (opener(c) === 'DO') stack.push({ kind: 'DO', c, from: c.name });
          break;
        }
        case 'ENDDO': {
          if (top?.kind !== 'DO') { this.err('CL-BLOCK', c.pos, 'ENDDO without DO'); break; }
          stack.pop();
          c.closesIf = top.from === 'IF';
          break;
        }
        case 'ENDSELECT': if (top?.kind !== 'SELECT') this.err('CL-BLOCK', c.pos, 'ENDSELECT without SELECT'); else { if (!top.whens) this.err('CL-BLOCK', top.c.pos, 'SELECT has no WHEN'); stack.pop(); } break;
        case 'ENDSUBR': if (top?.kind !== 'SUBR') this.err('CL-BLOCK', c.pos, 'ENDSUBR without SUBR'); else stack.pop(); inSubr = false; break;
        case 'LEAVE': case 'ITERATE': if (!stack.some((s) => s.loop)) this.err('CL-BLOCK', c.pos, `${c.name} outside a loop`); break;
        case 'RTNSUBR': if (!inSubr) this.err('CL-SUBR', c.pos, 'RTNSUBR outside a subroutine'); break;
        default:
      }
      prev = c;
    }
    for (const s of stack) this.err('CL-BLOCK', s.c.pos, `${s.c.name} has no ${{ DO: 'ENDDO', SELECT: 'ENDSELECT', SUBR: 'ENDSUBR' }[s.kind]}`);
  }

  positionalCommand() { return null; }

  // ---------------------------------------------------------- one command

  command(c, nested = false) {
    if (c.broken || !c.name) return;
    const def = TABLE[c.name];
    if (!def) { this.err('CL-COMMAND', c.pos, `Command ${c.name} is not in the checked command set`); return; }
    const seen = new Set();
    let positional = 0;
    let afterKeyword = false;
    for (const p of c.parms) {
      let d;
      if (p.kw) {
        afterKeyword = true;
        d = def.find((x) => x.keyword === p.kw);
        if (!d) { this.err('CL-PARM', p.pos, `${c.name} has no parameter ${p.kw}`); continue; }
        if (seen.has(p.kw)) this.err('CL-PARM', p.pos, `${p.kw} is coded twice`);
      } else {
        if (afterKeyword) { this.err('CL-PARM', p.pos, `Positional value after a keyword in ${c.name}`); continue; }
        positional++;
        d = def.find((x) => x.positional === positional);
        if (!d) { this.err('CL-PARM', p.pos, `${c.name} accepts ${def.filter((x) => x.positional).length} positional values`); continue; }
        if (['THEN', 'EXEC', 'CMD'].includes(d.keyword) && c.name !== 'RUNSQL') { this.err('CL-PARM', p.pos, `Code ${d.keyword}(...) as a keyword in ${c.name}`); seen.add(d.keyword); continue; }
      }
      seen.add(d.keyword);
      if (p.command) { this.command(p.command, true); continue; }
      if (!p.values.length) { this.err('CL-PARM', p.pos, `${d.keyword} of ${c.name} is empty`); continue; }
      this.values(c, d, p);
    }
    for (const d of def) if (d.required && !seen.has(d.keyword)) this.err('CL-PARM', c.pos, `${c.name} needs ${d.keyword}`);
    this.special(c, nested);
  }

  values(c, d, p) {
    const expression = ['COND', 'VALUE', 'RTNVAL'].includes(d.keyword) || p.values.some((v) => v.k === 'op' || v.k === 'bif' || (v.k === 'word' && OPERATORS.has(v.v)));
    if (c.name === 'DCL' && d.keyword === 'VAR') return;
    this.variables(p.values);
    if (expression) { this.expression(p.values, `${d.keyword} of ${c.name}`); return; }
    const vs = p.values;
    if (vs.length > 1 && !d.list && d.closed) this.err('CL-PARM', p.pos, `${d.keyword} of ${c.name} takes one value`);
    for (const v of d.list || !d.closed ? vs : vs.slice(0, 1)) {
      if (v.k !== 'word') continue;
      if (d.closed && !d.special.includes(v.v)) this.err('CL-VALUE', v.pos, `${v.v} is not valid for ${d.keyword} of ${c.name}; use ${d.special.slice(0, 8).join(', ')}`);
      else if (!d.closed && vs.length === 1 && /^\*[A-Z]/.test(v.v) && d.special.length && !d.special.includes(v.v) && !v.v.includes('/')) this.err('CL-VALUE', v.pos, `${v.v} is not a special value for ${d.keyword} of ${c.name}`);
      else if (/\//.test(v.v)) this.qualified(v);
    }
  }

  qualified(v) {
    for (const part of v.v.split('/')) if (part && !/^[&*]?[A-Z$#@][A-Z0-9_$#@]{0,9}$/.test(part) && !/^\d+$/.test(part)) this.err('CL-NAME', v.pos, `${part} in ${v.v} is not a valid name of at most 10 characters`);
  }

  variables(values) {
    for (const v of values) {
      if (v.k === 'group' || v.k === 'bif') { this.variables(v.items); continue; }
      const names = v.k === 'var' || v.k === 'word' ? v.v.match(/&[A-Z0-9_$#@]*/g) ?? [] : [];
      for (const n of names) { const d = this.vars.get(n); if (!d) this.err('CL-UNDEF', v.pos, `Variable ${n} is not declared`); else d.used = true; }
    }
  }

  expression(values, what) {
    let expect = 'operand';
    let i = 0;
    const isOp = (v) => v.k === 'op' || (v.k === 'word' && (OPERATORS.has(v.v)));
    for (const v of values) {
      i++;
      if (v.k === 'op' && ['<>', '!=', '=='].includes(v.v)) { this.err('CL-OPERATOR', v.pos, `${v.v} is not a CL operator; use ${v.v === '==' ? '*EQ' : '*NE'}`); expect = 'operand'; continue; }
      if (v.k === 'word' && v.v === '*NOT') { expect = 'operand'; continue; }
      if (isOp(v)) {
        if (expect === 'operand' && !(['+', '-'].includes(v.v))) this.err('CL-EXPR', v.pos, `Operator ${v.v} in ${what} has no left operand`);
        expect = 'operand';
        continue;
      }
      if (expect === 'operator' && values.length > 1) { this.err('CL-EXPR', v.pos, `Operator missing before ${v.k === 'str' ? `'${v.v}'` : v.v || '('} in ${what}`); }
      if (v.k === 'word' && /^\*[A-Z]+$/.test(v.v) && values.length > 1 && /^\*(E|N|G|L|A|O|C|B|T)/.test(v.v)) this.err('CL-OPERATOR', v.pos, `${v.v} is not a CL operator`);
      if (v.k === 'word' && /[&A-Z0-9)]\*(EQ|NE|GT|LT|GE|LE|AND|OR|CAT|BCAT|TCAT)$/.test(v.v)) this.err('CL-EXPR', v.pos, `Operator in ${v.v} needs blanks around it`);
      if (v.k === 'group') this.expression(v.items, what);
      if (v.k === 'bif') this.bif(v);
      expect = 'operator';
    }
    values.forEach((v, k) => {
      if (!['+', '-', '*', '/'].includes(v.v) || !['op', 'word'].includes(v.k)) return;
      for (const x of [values[k - 1], values[k + 1]]) if (x?.k === 'str' || (x?.k === 'var' && this.vars.get(x.v)?.type === '*CHAR')) this.err('CL-TYPE', v.pos, `Operator ${v.v} in ${what} needs numbers, ${x.k === 'str' ? `'${x.v}'` : x.v} is text; use *CAT to join text`);
    });
    if (i && expect === 'operand') this.err('CL-EXPR', values[values.length - 1].pos, `Expression in ${what} ends with an operator`);
  }

  bif(v) {
    if (!Object.hasOwn(BIFS, v.v)) { this.err('CL-BIF', v.pos, `${v.v} is not a CL built-in function of 7.5`); return; }
    if (v.items.length > BIFS[v.v]) this.err('CL-BIF', v.pos, `${v.v} takes at most ${BIFS[v.v]} values`);
    if ((v.v === '%SST' || v.v === '%SUBSTRING') && v.items.length !== 3) this.err('CL-BIF', v.pos, `${v.v} needs variable, start and length`);
    if (v.v === '%SST' || v.v === '%SUBSTRING') {
      const d = this.vars.get(v.items[0]?.v);
      const [s, n] = [Number(v.items[1]?.v), Number(v.items[2]?.v)];
      if (d && d.type !== '*CHAR') this.err('CL-TYPE', v.pos, `${v.v} needs a *CHAR variable, ${d.name} is ${d.type}`);
      else if (d && Number.isInteger(s) && Number.isInteger(n) && (s < 1 || s + n - 1 > d.len)) this.err('CL-BIF', v.pos, `${v.v} (${d.name} ${s} ${n}) is outside 1 to ${d.len}`);
    }
    for (const x of v.items) if (x.k === 'bif') this.bif(x);
  }

  // ---------------------------------------------------------- command rules

  special(c, nested) {
    const val = (kw) => this.arg(c, kw)?.values ?? [];
    switch (c.name) {
      case 'CHGVAR': {
        const v = val('VAR')[0];
        const d = v?.k === 'var' ? this.vars.get(v.v) : null;
        const x = val('VALUE');
        if (v && v.k !== 'var' && v.k !== 'bif') this.err('CL-TYPE', v.pos, 'VAR of CHGVAR needs a variable');
        if (d && x.length === 1) {
          this.assignable(d, x[0]);
          const s = x[0].k === 'var' ? this.vars.get(x[0].v) : null;
          if (s && s.type === '*CHAR' && d.type === '*CHAR' && s.len > d.len) this.diags.warning('CL-TRUNC', x[0].pos, `${s.name} (${s.len}) is longer than ${d.name} (${d.len})`);
        }
        break;
      }
      case 'GOTO': for (const v of val('CMDLBL')) if (v.k === 'word') this.gotos.push(v); break;
      case 'CALLSUBR': for (const v of val('SUBR')) if (v.k === 'word') this.subrCalls.push(v); break;
      case 'MONMSG': for (const v of this.flat(val('MSGID'))) if (v.k === 'word' && !MESSAGE_ID.test(v.v)) this.err('CL-MSGID', v.pos, `${v.v} is not a message identifier of 3 characters and 4 hexadecimal digits`); break;
      case 'IF': case 'WHEN': case 'DOWHILE': case 'DOUNTIL': this.logical(val('COND'), c.name); break;
      case 'CALL': {
        const pgm = val('PGM')[0];
        if (pgm?.k === 'word') this.calls.push({ name: pgm.v.split('/').pop(), library: /^(.+)\//.exec(pgm.v)?.[1] ?? null, pos: pgm.pos, args: this.callArgs(val('PARM')), nested, submitted: this.submitted });
        break;
      }
      case 'SBMJOB': {
        const inner = c.parms.find((p) => p.kw === 'CMD')?.command;
        if (inner?.name === 'CALL') for (const v of this.arg(inner, 'PARM')?.values ?? []) { const d = v.k === 'var' ? this.vars.get(v.v) : null; if (d && d.type === '*CHAR' && d.len > 32) this.diags.warning('CL-SBMPARM', v.pos, `${d.name} is ${d.len} characters; trailing blanks are lost when SBMJOB rebuilds the command, so the called program reads past the value`); }
        break;
      }
      case 'SNDPGMMSG': {
        const type = val('MSGTYPE')[0]?.v;
        if (['*ESCAPE', '*NOTIFY', '*STATUS'].includes(type) && !this.arg(c, 'MSGID')) this.err('CL-MESSAGE', c.pos, `MSGTYPE(${type}) needs a predefined message, MSGID and MSGF`);
        if (this.arg(c, 'MSGID') && !this.arg(c, 'MSGF')) this.err('CL-MESSAGE', c.pos, 'MSGID needs MSGF');
        if (this.arg(c, 'MSGID') && c.parms.some((p) => p.kw === 'MSG' || !p.kw)) this.err('CL-MESSAGE', c.pos, 'MSG and MSGID exclude each other');
        const id = val('MSGID')[0];
        const f = val('MSGF')[0]?.v.split('/').pop();
        if (id?.k === 'word') (this.cx.messageUses ??= []).push({ id: id.v, file: f, pos: id.pos });
        break;
      }
      case 'ADDMSGD': {
        const id = val('MSGID')[0];
        if (!id || id.k !== 'word') break;
        if (!MESSAGE_ID.test(id.v)) this.err('CL-MSGID', id.pos, `${id.v} is not a message identifier of 3 characters and 4 hexadecimal digits`);
        const f = val('MSGF')[0]?.v.split('/').pop() ?? '';
        const made = this.src.commands.filter((x) => x.name === 'CRTMSGF').map((x) => this.arg(x, 'MSGF')?.values[0]?.v);
        const into = val('MSGF')[0]?.v;
        if (made.length && !made.includes(into)) this.err('CL-MESSAGE', val('MSGF')[0]?.pos ?? c.pos, `Message ${id.v} goes to ${into}, which this program does not create (${made.join(', ')})`);
        const key = `${f}/${id.v}`;
        if (this.cx.messages.has(key)) this.err('CL-DUP', id.pos, `Message ${id.v} is already added to ${f}`);
        const text = val('MSG')[0];
        const second = val('SECLVL')[0];
        if (text?.k === 'str' && text.v.length > 132) this.err('CL-MESSAGE', text.pos, `Message text of ${id.v} has ${text.v.length} characters, the maximum is 132`);
        if (second?.k === 'str' && second.v.length > 3000) this.err('CL-MESSAGE', second.pos, `Second-level text of ${id.v} is longer than 3000 characters`);
        const used = [...`${text?.v ?? ''} ${second?.v ?? ''}`.matchAll(/&(\d+)/g)].map((m) => Number(m[1]));
        const fields = (this.arg(c, 'FMT')?.values ?? []).filter((v) => v.k === 'group').length || (this.arg(c, 'FMT') ? 1 : 0);
        if (used.some((n) => n > fields)) this.err('CL-MESSAGE', c.pos, `Message ${id.v} uses &${Math.max(...used)} but FMT describes ${fields} field${fields === 1 ? '' : 's'}`);
        this.cx.messages.set(key, { id: id.v, file: f, pos: id.pos, text: text?.v, second: second?.v });
        break;
      }
      case 'RUNSQL': this.runSql(val('SQL'), c); break;
      case 'DLYJOB': if (!this.arg(c, 'DLY') && !this.arg(c, 'RSMTIME')) this.err('CL-PARM', c.pos, 'DLYJOB needs DLY or RSMTIME'); break;
      case 'CHKOBJ': { const t = val('OBJTYPE')[0]; if (t?.k === 'word' && !/^\*[A-Z0-9]{2,7}$/.test(t.v)) this.err('CL-VALUE', t.pos, `${t.v} is not an object type`); break; }
      default:
    }
    for (const p of c.parms) if (['SRCSTMF', 'FROMSTMF', 'INCDIR'].includes(p.kw)) for (const v of p.values) this.paths.push({ command: c.name, kw: p.kw, value: v, pos: v.pos });
    if (/^(CRT|RUNSQLSTM)/.test(c.name)) this.builds.push(c);
  }

  callArgs(values) {
    return this.flat(values).map((v) => {
      if (v.k === 'var') { const d = this.vars.get(v.v); return d ? { kind: 'var', name: v.v, type: d.type, len: d.len, dec: d.dec, pos: v.pos } : { kind: 'unknown', pos: v.pos }; }
      if (v.k === 'str') return { kind: 'str', len: Math.max(32, v.v.length), pos: v.pos };
      if (/^[+-]?\d+([.,]\d+)?$/.test(v.v)) return { kind: 'num', type: '*DEC', len: 15, dec: 5, pos: v.pos };
      return { kind: 'str', len: Math.max(32, v.v.length), pos: v.pos };
    });
  }

  /** COND must have a logical result. */
  logical(values, what) {
    if (values.length === 1 && values[0].k === 'group') return this.logical(values[0].items, what);
    if (values.length === 1) {
      const v = values[0];
      const d = v.k === 'var' ? this.vars.get(v.v) : null;
      if (d && d.type !== '*LGL') this.err('CL-TYPE', v.pos, `COND of ${what} is ${d.name}, a ${d.type} variable; compare it with a value`);
      if (v.k === 'str' && !['0', '1'].includes(v.v)) this.err('CL-TYPE', v.pos, `COND of ${what} is not a logical value`);
      return undefined;
    }
    const compare = (l, op, r) => {
      const type = (v) => (v.k === 'var' ? this.vars.get(v.v)?.type : v.k === 'str' ? 'str' : v.k === 'word' && /^[+-]?\d+([.,]\d+)?$/.test(v.v) ? 'num' : null);
      const a = type(l);
      const b = type(r);
      const numeric = (t) => ['*DEC', '*INT', '*UINT', 'num'].includes(t);
      const text = (t) => ['*CHAR', 'str', '*LGL'].includes(t);
      if (a && b && ((numeric(a) && text(b)) || (text(a) && numeric(b)))) this.err('CL-TYPE', r.pos, `COND of ${what} compares ${l.v} (${a}) with ${r.k === 'str' ? `'${r.v}'` : r.v} (${b})`);
    };
    const ops = new Set(['*EQ', '*NE', '*GT', '*LT', '*GE', '*LE', '*NG', '*NL', '=', '<', '>', '<=', '>=']);
    let found = values.some((v) => ['*NOT', '*AND', '*OR'].includes(v.v));
    values.forEach((v, i) => { if (ops.has(v.v) && v.k !== 'str' && values[i - 1] && values[i + 1]) { found = true; const simple = (j) => j < 0 || j >= values.length || ['*AND', '*OR', '*NOT'].includes(values[j].v); if (simple(i - 2) && simple(i + 2)) compare(values[i - 1], v, values[i + 1]); } });
    values.filter((v) => v.k === 'group').forEach((g) => { if (g.items.some((x) => ops.has(x.v) || ['*AND', '*OR', '*NOT'].includes(x.v))) this.logical(g.items, what); });
    if (!found) this.err('CL-EXPR', values[0].pos, `COND of ${what} has no comparison`);
    return undefined;
  }

  runSql(values, c) {
    if (values.length !== 1 || values[0].k !== 'str' || !this.cx.model) return;
    const v = values[0];
    const st = new SqlParser(v.v, { file: v.pos.file, line: v.pos.line, col: v.pos.col + 1 }, this.diags).single();
    if (st && ['insert', 'update', 'delete', 'merge'].includes(st.t)) new Resolver(this.cx.model, this.diags).statement(st);
    if (st?.t === 'query') this.err('CL-SQL', v.pos, 'RUNSQL cannot run a SELECT');
    if (!this.arg(c, 'COMMIT')) this.diags.warning('CL-COMMIT', c.pos, 'RUNSQL uses COMMIT(*CHG) by default; state COMMIT explicitly');
  }

  // ---------------------------------------------------------- MONMSG

  monitoring(commands) {
    const list = commands.filter((c) => c.name && !c.broken);
    let i = 0;
    while (i < list.length && (list[i].name === 'PGM' || DECLARES.has(list[i].name))) i++;
    const global = [];
    while (list[i]?.name === 'MONMSG') global.push(list[i++]);
    let handler = null;
    for (const g of global) {
      const exec = g.parms.find((p) => p.kw === 'EXEC')?.command;
      if (exec && exec.name !== 'GOTO') this.err('CL-MONMSG', exec.pos, `A program-level MONMSG can run only GOTO, not ${exec.name}`);
      if (exec?.name === 'GOTO') handler ??= exec.parms[0]?.values[0]?.v;
    }
    const programLevel = new Set(global);
    list.forEach((c, n) => {
      if (c.name !== 'MONMSG' || programLevel.has(c)) return;
      let p = n - 1;
      while (list[p]?.name === 'MONMSG') p--;
      const before = list[p];
      if (!before) return;
      const inner = before.parms.find((x) => x.command)?.command;
      if (NOT_MONITORED.has(before.name) && !(inner && !NOT_MONITORED.has(inner.name))) this.err('CL-MONMSG', c.pos, `MONMSG cannot follow ${before.name}`);
      if (DECLARES.has(before.name)) this.err('CL-MONMSG', c.pos, 'A program-level MONMSG must come directly after the last declaration');
    });
    const monitored = (n) => list[n + 1]?.name === 'MONMSG';
    if (!global.length) {
      const first = list.find((c, n) => !SAFE.has(c.name) && c.name !== 'CHGVAR' && !monitored(n));
      if (first) this.diags.warning('CL-MONMSG', first.pos, `${first.name} is not monitored and the program has no program-level MONMSG; an unexpected escape stops the job with an inquiry message`);
    }
    if (handler) {
      const start = commands.find((c) => c.label === handler);
      if (start) {
        const after = commands.slice(commands.indexOf(start)).filter((c) => c.name && !c.broken);
        const end = after.findIndex((c) => c.name === 'SUBR');
        const rest = end < 0 ? after : after.slice(0, end);
        rest.forEach((c, n) => {
          if (SAFE.has(c.name) || c.name === 'CHGVAR' || c.name === 'SUBR') return;
          if (rest[n + 1]?.name !== 'MONMSG') this.diags.warning('CL-LOOP', c.pos, `${c.name} in the error handler ${handler} is not monitored; if it fails, the program-level MONMSG jumps back to ${handler}`);
        });
      }
    }
  }
}
