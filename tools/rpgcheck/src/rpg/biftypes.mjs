import { nameText, rootName } from './symbols.mjs';
import { classOf, compatible, isChar, isDateLike, isNum, precisionOf, showType } from './types.mjs';

const IND = { b: 'ind' };
const UNS10 = { b: 'uns', d: 10 };
const INT20 = { b: 'int', d: 20 };
const varchar = (len) => ({ b: 'varchar', len: Math.max(1, Math.min(len ?? 1, 16773102)) });

const needChar = (c, i) => {
  const t = c.type(i);
  if (t && classOf(t) !== 'char' && classOf(t) !== 'ind' && classOf(t) !== 'ds') c.error(`Argument ${i + 1} of ${c.e.name} must be character data, it is ${showType(t)}`, c.args[i].pos);
  return t;
};
const needNum = (c, i, zeroDec = true) => {
  if (!c.args[i]) return null;
  const t = c.type(i);
  if (t && !isNum(t)) c.error(`Argument ${i + 1} of ${c.e.name} must be numeric, it is ${showType(t)}`, c.args[i].pos);
  else if (t && zeroDec && (precisionOf(t)?.s ?? 0) > 0) c.error(`Argument ${i + 1} of ${c.e.name} must have zero decimals, it is ${showType(t)}`, c.args[i].pos);
  return t;
};
const duration = (c) => { needNum(c, 0); return { b: 'duration' }; };
const trim = (c) => { const t = needChar(c, 0); if (c.args[1]) needChar(c, 1); return varchar(t?.len); };
const status = () => IND;

const DATE_FORMATS = new Set(['*MDY', '*DMY', '*YMD', '*JUL', '*ISO', '*USA', '*EUR', '*JIS', '*LONGJUL', '*CYMD', '*CDMY', '*CMDY', '*ISO0', '*USA0', '*EUR0', '*JIS0', '*MDY0', '*DMY0', '*YMD0', '*JUL0', '*JOBRUN', '*LONGJOBRUN', '*HMS', '*HMS0', '*CYMD0']);

function formatArg(c, i) {
  const a = c.args[i];
  if (!a) return;
  if (a.t !== 'special' || !DATE_FORMATS.has(a.name)) c.error(`Argument ${i + 1} of ${c.e.name} must be a date or time format such as *ISO`, a.pos);
}

function decimal(c, half) {
  const digits = c.args[1] && c.args[1].t !== 'special' ? c.constInt(1, `Digits of ${c.e.name}`) : null;
  const dec = c.args[2] ? c.constInt(2, `Decimals of ${c.e.name}`) : null;
  const t = c.type(0, { minDec: c.a.resDecPos && dec !== null ? dec + (half ? 1 : 0) : c.cx.minDec });
  if (digits !== null && (digits < 1 || digits > 63)) c.d.error('RPG-SIZE', c.args[1].pos, `${c.e.name} digits ${digits} are outside 1 to 63`);
  if (digits !== null && dec !== null && (dec < 0 || dec > digits)) c.d.error('RPG-SIZE', c.args[2].pos, `${c.e.name} decimals ${dec} are outside 0 to ${digits}`);
  if (c.args.length === 2 && c.args[1].t !== 'special') c.error(`${c.e.name} needs both digits and decimal positions`);
  if (!t) return digits !== null ? { b: 'packed', d: digits, s: dec ?? 0 } : null;
  if (isDateLike(t)) { if (c.args[1]) formatArg(c, 1); return { b: 'packed', d: t.b === 'timestamp' ? 14 + (t.tz ?? 6) : t.b === 'time' ? 6 : 8, s: 0 }; }
  if (isChar(t) && c.args.length < 3) return c.error(`${c.e.name} of a character value needs digits and decimal positions`);
  if (!isChar(t) && !isNum(t)) return c.error(`${c.e.name} cannot convert ${showType(t)}`);
  if (digits !== null) return { b: 'packed', d: digits, s: dec ?? 0 };
  const p = precisionOf(t);
  return p ? { b: 'packed', d: p.d, s: p.s } : null;
}

const toInt = (type) => (c) => {
  const t = c.type(0);
  if (t && !isNum(t) && !isChar(t)) return c.error(`${c.e.name} cannot convert ${showType(t)}`);
  return type;
};

const lookup = (c) => {
  const x = c.type(0);
  const arr = c.type(1);
  if (arr && !arr.dim) return c.error(`Argument 2 of ${c.e.name} must be an array, ${nameText(c.args[1])} is ${showType(arr)}`, c.args[1].pos);
  if (x && arr && !compatible({ ...arr, dim: undefined }, x)) c.error(`${c.e.name} searches ${showType(arr)} for ${showType(x)}`);
  needNum(c, 2); needNum(c, 3);
  return UNS10;
};

const scan = (c) => { needChar(c, 0); needChar(c, 1); needNum(c, 2); needNum(c, 3); return UNS10; };

const minmax = (c) => {
  const ts = c.args.map((_, i) => c.type(i)).filter(Boolean);
  if (!ts.length) return null;
  if (ts.some((t) => !compatible(ts[0], t))) return c.error(`Arguments of ${c.e.name} have different types`);
  if (!isNum(ts[0])) return ts.reduce((a, b) => ((b.len ?? 0) > (a.len ?? 0) ? b : a));
  const ps = ts.map(precisionOf).filter(Boolean);
  const s = Math.max(...ps.map((p) => p.s));
  const int = Math.max(...ps.map((p) => p.d - p.s));
  if (ts.every((t) => t.b === 'int' || t.b === 'uns' || (t.b === 'numlit' && !t.s))) return INT20;
  return { b: 'packed', d: Math.min(63, int + s), s };
};

const parmOnly = (c) => {
  const a = c.args[0];
  const sym = a?.t === 'name' ? c.cx.scope.lookup(a.u) : null;
  if (!sym?.parm) c.error(`${c.e.name} needs a parameter of the procedure interface`);
  else sym.used = true;
  return IND;
};

const anyFile = (c) => { for (let i = 0; i < c.args.length; i++) c.type(i); return IND; };
const opaque = (c) => { c.args.forEach((_, i) => { if (c.args[i].t !== 'special') c.type(i); }); return { b: 'opaque' }; };

/** Result type and argument rules of each built-in function in the subset. */
export const BUILTIN_TYPES = {
  '%ABS': (c) => { const t = needNum(c, 0, false); return t?.b === 'numlit' ? { ...t } : t; },
  '%ADDR': (c) => {
    c.type(0);
    const sym = ['name', 'sub'].includes(c.args[0]?.t) ? c.cx.scope.lookup(rootName(c.args[0])) : null;
    if ((sym?.parm?.pass === 'const' || sym?.isConst) && !c.cx.comparing) c.d.error('RPG-TARGET', c.e.pos, `%ADDR of ${sym.name}, which is CONST, may only be compared`);
    return { b: 'ptr' };
  },
  '%CHAR': (c) => {
    const t = c.type(0);
    if (!t) return varchar(1);
    if (isDateLike(t)) { formatArg(c, 1); return { b: 'char', len: t.b === 'date' ? 10 : t.b === 'time' ? 8 : t.tz === 0 ? 19 : 20 + (t.tz ?? 6) }; }
    if (c.args[1]) c.type(1);
    if (isNum(t)) { const p = precisionOf(t); return varchar((p?.d ?? 20) + 2); }
    if (isChar(t)) return { ...t, lit: undefined };
    return c.error(`%CHAR cannot convert ${showType(t)}`);
  },
  '%CHECK': (c) => { needChar(c, 0); needChar(c, 1); needNum(c, 2); return UNS10; },
  '%CHECKR': (c) => { needChar(c, 0); needChar(c, 1); needNum(c, 2); return UNS10; },
  '%CONCAT': (c) => { let n = 0; for (let i = 0; i < c.args.length; i++) if (c.args[i].t !== 'special') n += needChar(c, i)?.len ?? 0; return varchar(n); },
  '%CONCATARR': (c) => { if (c.args[0].t !== 'special') needChar(c, 0); const t = c.type(1); return varchar((t?.len ?? 1) * (t?.dim ?? 1)); },
  '%DATA': opaque,
  '%PARSER': opaque,
  '%MSG': (c) => { needChar(c, 0); needChar(c, 1); if (c.args[2]) c.type(2); return { b: 'opaque' }; },
  '%TARGET': opaque,
  '%DATE': (c) => {
    if (!c.args.length) { c.d.warning('RPG-CLOCK', c.e.pos, '%DATE() reads the system clock; business dates come from the business day table'); return { b: 'date' }; }
    const t = c.type(0);
    if (t && !isChar(t) && !isNum(t) && !isDateLike(t)) return c.error(`%DATE cannot convert ${showType(t)}`);
    formatArg(c, 1);
    return { b: 'date' };
  },
  '%TIME': (c) => { if (c.args.length) c.type(0); return { b: 'time' }; },
  '%TIMESTAMP': (c) => { if (c.args.length && c.args[0].t !== 'special') c.type(0); return { b: 'timestamp', tz: 6 }; },
  '%DAYS': duration, '%MONTHS': duration, '%YEARS': duration, '%HOURS': duration, '%MINUTES': duration, '%SECONDS': (c) => { needNum(c, 0, false); return { b: 'duration' }; }, '%MSECONDS': duration,
  '%DEC': (c) => decimal(c, false),
  '%DECH': (c) => decimal(c, true),
  '%DECPOS': (c) => { needNum(c, 0, false); return UNS10; },
  '%DIFF': (c) => {
    const a = c.type(0);
    const b = c.type(1);
    for (const [t, i] of [[a, 0], [b, 1]]) if (t && !isDateLike(t)) c.error(`Argument ${i + 1} of %DIFF must be a date, time or timestamp, it is ${showType(t)}`, c.args[i].pos);
    const units = { '*DAYS': 'd', '*D': 'd', '*MONTHS': 'd', '*M': 'd', '*YEARS': 'd', '*Y': 'd', '*HOURS': 't', '*H': 't', '*MINUTES': 't', '*MN': 't', '*SECONDS': 't', '*S': 't', '*MSECONDS': 't', '*MS': 't' };
    const u = c.args[2];
    if (u?.t !== 'special' || !(u.name in units)) c.error('Argument 3 of %DIFF must be a duration unit such as *DAYS', u?.pos);
    else if (a?.b === 'date' && b?.b === 'date' && units[u.name] !== 'd') c.error(`%DIFF of two dates cannot use ${u.name}`, u.pos);
    return { b: 'duration' };
  },
  '%DIV': (c) => { const a = needNum(c, 0); const b = needNum(c, 1); return isPacked(a) || isPacked(b) ? { b: 'packed', d: precisionOf(a)?.d ?? 63, s: 0 } : INT20; },
  '%REM': (c) => { const a = needNum(c, 0); const b = needNum(c, 1); return isPacked(a) || isPacked(b) ? { b: 'packed', d: precisionOf(b)?.d ?? 63, s: 0 } : INT20; },
  '%EDITC': (c) => {
    const t = needNum(c, 0, false);
    const code = c.args[1];
    if (code?.t === 'str' && !/^[1-4A-DJ-QXYZ5-9]$/i.test(code.v)) c.error(`'${code.v}' is not an edit code`, code.pos);
    else if (code && code.t !== 'str') needChar(c, 1);
    if (c.args[2] && c.args[2].t !== 'special') needChar(c, 2);
    return { b: 'char', len: ((precisionOf(t)?.d ?? 15) * 4) / 3 + 3 | 0 };
  },
  '%EDITW': (c) => { needNum(c, 0, false); const t = needChar(c, 1); return { b: 'char', len: t?.len ?? 1 }; },
  '%ELEM': (c) => { const t = c.a.decls.argType(c.args[0], c.cx.scope); if (t && !t.dim && c.args[0].t === 'name') c.error(`%ELEM needs an array, ${nameText(c.args[0])} is ${showType(t)}`); return UNS10; },
  '%EOF': anyFile, '%EQUAL': anyFile, '%FOUND': anyFile, '%OPEN': anyFile, '%ERROR': status, '%SHTDN': status,
  '%STATUS': (c) => { anyFile(c); return { b: 'uns', d: 5 }; },
  '%FIELDS': opaque,
  '%HIVAL': (c) => c.type(0), '%LOVAL': (c) => c.type(0),
  '%INT': toInt(INT20), '%INTH': toInt(INT20), '%UNS': toInt({ b: 'uns', d: 20 }), '%UNSH': toInt({ b: 'uns', d: 20 }),
  '%KDS': opaque,
  '%LEFT': (c) => { const t = needChar(c, 0); needNum(c, 1); return varchar(t?.len); },
  '%RIGHT': (c) => { const t = needChar(c, 0); needNum(c, 1); return varchar(t?.len); },
  '%LEN': (c) => { const a = c.args[0]; if (a.t === 'name' || a.t === 'sub') { const s = c.cx.scope.lookup(rootName(a)); if (s?.template) { s.used = true; return UNS10; } } c.type(0); if (c.args[1] && c.args[1].name !== '*MAX' && c.args[1].name !== '*NATURAL') c.error('Argument 2 of %LEN must be *MAX', c.args[1].pos); return UNS10; },
  '%SIZE': (c) => { c.a.decls.argType(c.args[0], c.cx.scope); if (c.args[1] && c.args[1].name !== '*ALL') c.error('Argument 2 of %SIZE must be *ALL', c.args[1].pos); return UNS10; },
  '%LIST': (c) => { const ts = c.args.map((_, i) => c.type(i)); const first = ts.find(Boolean); if (!first) return null; if (ts.some((t) => t && !compatible(first, t))) return c.error('Items of %LIST have different types'); const len = Math.max(...ts.map((t) => t?.len ?? 0)); return { ...first, ...(first.b === 'char' || first.b === 'varchar' ? { b: 'varchar', len: Math.max(len, 1) } : {}), lit: undefined, dim: ts.length }; },
  '%LOOKUP': lookup, '%LOOKUPLT': lookup, '%LOOKUPLE': lookup, '%LOOKUPGT': lookup, '%LOOKUPGE': lookup,
  '%LOWER': (c) => { const t = needChar(c, 0); needNum(c, 1); needNum(c, 2); return t ? { ...t, lit: undefined } : null; },
  '%UPPER': (c) => { const t = needChar(c, 0); needNum(c, 1); needNum(c, 2); return t ? { ...t, lit: undefined } : null; },
  '%MAX': minmax, '%MIN': minmax,
  '%MAXARR': (c) => { c.type(0); needNum(c, 1); needNum(c, 2); return UNS10; }, '%MINARR': (c) => { c.type(0); needNum(c, 1); needNum(c, 2); return UNS10; },
  '%NULLIND': (c) => { c.type(0); return IND; },
  '%OMITTED': parmOnly, '%PASSED': parmOnly,
  '%PADDR': (c) => { if (c.args[0].t === 'str') return { b: 'ptr' }; const s = c.args[0].t === 'name' ? c.cx.scope.lookup(c.args[0].u) : null; if (!s || (s.kind !== 'proc' && s.kind !== 'pr')) c.error('%PADDR needs a procedure'); else s.used = true; return { b: 'ptr', proc: true }; },
  '%PARMS': () => ({ b: 'int', d: 10 }),
  '%PARMNUM': (c) => { parmOnly(c); return { b: 'int', d: 10 }; },
  '%PROC': () => varchar(128),
  '%RANGE': (c) => { c.type(0); c.type(1); return { b: 'range' }; },
  '%REPLACE': (c) => { const a = needChar(c, 0); const b = needChar(c, 1); needNum(c, 2); needNum(c, 3); return varchar((a?.len ?? 0) + (b?.len ?? 0)); },
  '%SCAN': scan, '%SCANR': scan,
  '%SCANRPL': (c) => { needChar(c, 0); const r = needChar(c, 1); const t = needChar(c, 2); needNum(c, 3); needNum(c, 4); return varchar((t?.len ?? 1) * Math.max(1, r?.len ?? 1)); },
  '%SPLIT': (c) => { const t = needChar(c, 0); if (c.args[1] && c.args[1].t !== 'special') needChar(c, 1); return { ...varchar(t?.len), dim: 32767, varying: '*VAR' }; },
  '%SQRT': (c) => { needNum(c, 0, false); c.d.error('RPG-FLOAT', c.e.pos, '%SQRT gives a floating point result'); return { b: 'float', d: 8 }; },
  '%FLOAT': (c) => { c.type(0); c.d.error('RPG-FLOAT', c.e.pos, '%FLOAT is not used for money, rates or accruals'); return { b: 'float', d: 8 }; },
  '%STR': (c) => { c.type(0); needNum(c, 1); return varchar(65535); },
  '%SUBARR': (c) => { const t = c.type(0); if (t && !t.dim) return c.error(`%SUBARR needs an array, ${nameText(c.args[0])} is ${showType(t)}`); needNum(c, 1); needNum(c, 2); return t; },
  '%SUBDT': (c) => { const t = c.type(0); if (t && !isDateLike(t)) c.error(`%SUBDT needs a date, time or timestamp, it is ${showType(t)}`); const u = c.args[1]; if (u?.t !== 'special' || !/^\*(MSECONDS|SECONDS|MINUTES|HOURS|DAYS|MONTHS|YEARS|MS|S|MN|H|D|M|Y)$/.test(u.name)) c.error('Argument 2 of %SUBDT must be a unit such as *YEARS', u?.pos); return UNS10; },
  '%SUBST': (c) => {
    const t = needChar(c, 0);
    needNum(c, 1);
    needNum(c, 2);
    const start = c.a.decls.constValue(c.args[1], c.cx.scope)?.num;
    const len = c.args[2] ? c.a.decls.constValue(c.args[2], c.cx.scope)?.num : undefined;
    if (start !== undefined && Number(start) < 1) c.error('Start position of %SUBST is below 1', c.args[1].pos);
    if (t?.len && start !== undefined && Number(start) - 1 + Number(len ?? 1) > t.len) c.error(`%SUBST positions ${start} to ${Number(start) - 1 + Number(len ?? 1)} are outside ${showType(t)}`);
    return varchar(len !== undefined ? Number(len) : start !== undefined && t?.len ? t.len - Number(start) + 1 : t?.len);
  },
  '%TRIM': trim, '%TRIML': trim, '%TRIMR': trim,
  '%XFOOT': (c) => { const t = c.type(0); if (t && (!t.dim || !isNum({ ...t, dim: undefined }))) return c.error('%XFOOT needs a numeric array'); const p = precisionOf(t); return p ? { b: 'packed', d: 63, s: p.s } : null; },
  '%XLATE': (c) => { const a = needChar(c, 0); const b = needChar(c, 1); if (a?.lit !== undefined && b?.lit !== undefined && a.lit.length > b.lit.length) c.error('%XLATE from-characters are longer than the to-characters'); const t = needChar(c, 2); needNum(c, 3); return varchar(t?.len); },
};

function isPacked(t) { return !!t && ['packed', 'zoned', 'bindec'].includes(t.b); }
