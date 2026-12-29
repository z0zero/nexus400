import { rpgType } from './check.mjs';
import { byteSize, showType } from '../rpg/types.mjs';

/**
 * Connects one RPG module with the display files it declares: record formats and fields become names,
 * and the use of indicators, subfiles and fields is compared with the DDS.
 */
export function displayEnv({ displays, diags, usedDisplays }) {
  const files = [];
  const env = {};

  env.declareFile = (decls, scope, d) => {
    const kw = (n) => d.kws.find((k) => k.name === n);
    const sym = { kind: 'file', name: d.name, pos: d.pos, decl: d, where: 'global' };
    decls.declare(scope, sym);
    if (kw('PRINTER')) {
      const a = kw('PRINTER').args?.[0];
      if (a?.t === 'num') { sym.recordLen = Number(a.v); sym.device = 'printer'; if (kw('USAGE')) diags.error('RPG-FILE', kw('USAGE').pos, 'A PRINTER file is always output'); return; }
      diags.error('RPG-UNSUPPORTED', d.pos, 'Externally described printer files are outside the subset');
      return;
    }
    if (!kw('WORKSTN')) { diags.error('RPG-FILE', d.pos, `${d.name}: database files are read through SQL; only WORKSTN and program-described PRINTER files are used`); return; }
    sym.device = 'workstn';
    const ext = kw('EXTDESC')?.args?.[0];
    const name = (ext?.t === 'str' ? ext.v.split('/').pop() : d.name).toUpperCase();
    const dds = displays.get(name);
    if (!dds) { diags.error('RPG-FILE', d.pos, `Display file ${name} has no DDS source`); return; }
    usedDisplays.add(name);
    sym.dds = dds;
    files.push(sym);
    if (kw('QUALIFIED')) diags.error('RPG-UNSUPPORTED', kw('QUALIFIED').pos, 'Qualified display files are outside the subset');
    for (const r of dds.records) {
      decls.declare(scope, { kind: 'format', name: r.name, pos: r.pos, file: sym, record: r, where: 'global', implicit: true });
      for (const f of r.fields) {
        if (!f.name || f.usage === 'P' || f.usage === 'M') continue;
        const fs = { kind: 'field', name: f.name, pos: f.pos, file: sym, format: r.name, type: rpgType(f), field: f, where: 'global', implicit: true, refs: 0, writes: 0 };
        decls.declare(scope, fs);
      }
    }
    sym.sfiles = new Map();
    for (const k of d.kws.filter((x) => x.name === 'SFILE')) {
      const [fmt, rrn] = k.args ?? [];
      const r = dds.records.find((x) => x.name === fmt?.u);
      if (!r) { diags.error('RPG-FILE', k.pos, `SFILE names ${fmt?.name ?? 'nothing'}, which is not a record format of ${name}`); continue; }
      if (!r.isSfl) diags.error('RPG-FILE', k.pos, `SFILE names ${r.name}, which is not a subfile record`);
      if (!rrn || rrn.t !== 'name') { diags.error('RPG-FILE', k.pos, `SFILE(${r.name}) needs a relative record number field`); continue; }
      sym.sfiles.set(r.name, rrn);
    }
    if (kw('INDDS') && !dds.indara) diags.error('RPG-FILE', kw('INDDS').pos, `INDDS needs INDARA in display file ${name}`);
    if (!kw('INDDS') && dds.indara) diags.info('RPG-FILE', d.pos, `Display file ${name} has INDARA; the program uses *INnn`);
  };

  env.fieldUse = (sym) => { sym.refs = (sym.refs ?? 0) + 1; };

  env.formatOperation = (an, s, sym, target) => {
    const bad = (m) => diags.error('RPG-FILE', target.pos, m);
    if (sym.kind === 'file' && sym.device === 'printer') {
      if (s.op === 'WRITE') {
        const ds = s.args[1];
        if (!ds) { bad(`WRITE to program-described file ${sym.name} needs a data structure`); return; }
      }
      return;
    }
    if (sym.kind !== 'format') return;
    const r = sym.record;
    sym.ops ??= new Set();
    sym.ops.add(s.op);
    const f = sym.file;
    if (r.isSfl) {
      if (!f.sfiles?.has(r.name)) bad(`Subfile ${r.name} needs SFILE(${r.name}: rrn) on the file declaration`);
      if (['EXFMT', 'READ'].includes(s.op)) bad(`${s.op} cannot use subfile record ${r.name}; use its control record`);
    } else if (['READC', 'CHAIN', 'UPDATE'].includes(s.op)) bad(`${s.op} needs a subfile record, ${r.name} is not one`);
  };

  env.finish = (analysis) => {
    const { global } = analysis;
    for (const f of files) {
      for (const [name, rrn] of f.sfiles) {
        const sym = global.map.get(rrn.u);
        if (!sym) { diags.error('RPG-UNDEF', rrn.pos, `Relative record number ${rrn.name} of ${name} is not defined`); continue; }
        const t = sym.type;
        if (t && !(['packed', 'zoned', 'int', 'uns', 'bindec'].includes(t.b) && (t.s ?? 0) === 0)) diags.error('RPG-FILE', rrn.pos, `Relative record number ${rrn.name} must be numeric with zero decimals, it is ${showType(t)}`);
        sym.used = true;
      }
      indicators(f, analysis, diags);
      const used = new Set();
      for (const sym of global.map.values()) if (sym.kind === 'format' && sym.file === f && sym.ops?.size) used.add(sym.name);
      // The system fills a message subfile from the program message queue.
      for (const r of f.dds.records) if (!used.has(r.name) && !r.keywords.some((k) => k.name === 'SFLMSGRCD')) diags.warning('RPG-FILE', r.pos, `Record format ${r.name} is not used by ${analysis.file}`);
      for (const sym of global.map.values()) {
        if (sym.kind !== 'field' || sym.file !== f || !used.has(sym.format)) continue;
        const u = sym.field.usage;
        const hiddenByKeyword = sym.field.keywords.some((k) => ['SFLMSGKEY', 'SFLPGMQ', 'SFLRCDNBR'].includes(k.name));
        if (u === 'O' && !sym.written) diags.warning('DDS-UNSET', sym.pos, `Output field ${sym.name} is never set by ${analysis.file}`);
        if (u === 'I' && (sym.refs ?? 0) - (sym.writes ?? 0) <= 0 && !hiddenByKeyword) diags.warning('DDS-UNREAD', sym.pos, `Input field ${sym.name} is never read by ${analysis.file}`);
      }
    }
  };
  return env;
}

/** Every indicator of the DDS must be reachable in the program, and the other way round. */
function indicators(f, analysis, diags) {
  const { dds } = f;
  const indds = f.decl.kws.find((k) => k.name === 'INDDS');
  if (!indds) {
    const known = new Set(analysis.indicators.map((i) => i.n));
    for (const [n, use] of dds.indicators) if (!known.has(n)) diags.error('DDS-INDICATOR', use.option ?? use.response, `Indicator ${String(n).padStart(2, '0')} is not used by ${analysis.file}`);
    for (const i of analysis.indicators) if (!dds.indicators.has(i.n)) diags.warning('DDS-INDICATOR', i.pos, `*IN${String(i.n).padStart(2, '0')} is not used by display file ${f.name}`);
    return;
  }
  const a = indds.args?.[0];
  const sym = a?.t === 'name' ? analysis.global.map.get(a.u) : null;
  if (!sym) { diags.error('RPG-UNDEF', indds.pos, `Indicator structure ${a?.name ?? ''} is not defined`); return; }
  sym.used = true;
  const ds = sym.type?.ds;
  if (!ds) { diags.error('RPG-FILE', indds.pos, `INDDS needs a data structure, ${sym.name} is ${showType(sym.type)}`); return; }
  if (ds.size > 99) diags.error('RPG-FILE', sym.pos, `Indicator structure ${sym.name} has ${ds.size} bytes, the indicator area has 99`);
  const byPos = new Map();
  for (const s of ds.subs.values()) {
    const len = byteSize(s.type);
    if (s.type?.b !== 'ind' && s.type?.b !== 'char') diags.error('RPG-FILE', s.pos, `Subfield ${s.name} of the indicator structure must be an indicator, it is ${showType(s.type)}`);
    for (let p = s.offset + 1; p <= s.offset + len; p++) if (len === 1) byPos.set(p, s);
  }
  for (const [n, use] of dds.indicators) if (!byPos.has(n)) diags.error('DDS-INDICATOR', use.option ?? use.response, `Indicator ${String(n).padStart(2, '0')} has no subfield in ${sym.name} of ${analysis.file}`);
  for (const [n, s] of byPos) if (!dds.indicators.has(n) && s.type?.b === 'ind') diags.warning('DDS-INDICATOR', s.pos, `Subfield ${s.name} is indicator ${String(n).padStart(2, '0')}, which display file ${f.name} does not use`);
  for (const i of analysis.indicators) diags.error('DDS-INDICATOR', i.pos, `*IN${String(i.n).padStart(2, '0')} is not connected to display file ${f.name}, which uses the structure ${sym.name}`);
}
