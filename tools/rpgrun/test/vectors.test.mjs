import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Diagnostics } from '../../rpgcheck/src/diag.mjs';
import { isoText, literal, parseIso, RpgError, text } from '../../rpgcheck/src/rpg/decimal.mjs';
import { loadModules, RULES } from '../../rpgcheck/src/rpg/vectors.mjs';
import { Machine } from '../src/machine.mjs';
import { allocate, clear, load, save, date } from '../src/memory.mjs';
import { SystemStandIn } from '../src/system.mjs';
import { decode, encode, Text } from '../src/text.mjs';
import { REPO } from './helpers.mjs';

/** Notation of the vector file: money and rates as text, counts as numbers. */
const plain = (v) => (v instanceof Text ? decode(v) : v?.k === 'n' ? (v.int ? Number(v.v) : text(v)) : v?.k === 'd' ? isoText(v.v) : v);

/** Storage in the shape in which RULES of rpgcheck reads results. */
const view = (ref) => ({ ref, get v() { return load(ref); }, get items() { return Array.from({ length: ref.t.dim }, (_, i) => view(ref.element(i + 1))); }, subs: { get: (u) => view(ref.sub(u)) } });

test('the rule modules give the results of the vector file on byte storage too', () => {
  const root = path.join(REPO, 'native/ibmi');
  const files = readdirSync(path.join(root, 'qrpglesrc/rules')).filter((f) => f.endsWith('.rpgle')).map((f) => path.join(root, 'qrpglesrc/rules', f));
  const modules = loadModules(root, files, new Diagnostics());
  const doc = JSON.parse(readFileSync(path.join(REPO, 'tools/rules/vectors.json'), 'utf8'));
  const wrong = [];
  for (const vector of doc.vectors) {
    const machine = new Machine(modules, new SystemStandIn({ library: 'X' }).host());
    const cell = (name, i) => { const r = allocate(machine.exports.get(name.toUpperCase()).proc.sig.parms[i].type); clear(r); return view(r); };
    const tiers = cell('nxSelectRate', 1);
    doc.rateTiers.forEach((t, i) => { const x = tiers.ref.element(i + 1); save(x.sub('MINBALANCE'), literal(t.minBalance)); save(x.sub('RATE'), literal(t.rate)); });
    const holidays = cell('nxIsBusinessDay', 1);
    doc.holidays.forEach((h, i) => save(holidays.ref.element(i + 1), date(parseIso(h))));
    const call = (name, ...args) => plain(machine.callExport(name, args.map((a) => a?.ref ?? (typeof a === 'string' ? encode(a) : a))));
    let got;
    try {
      got = RULES[vector.rule](call, vector.input, { machine, cell, tiers, tierCount: doc.rateTiers.length, holidays, holidayCount: doc.holidays.length });
    } catch (x) {
      if (!(x instanceof RpgError)) throw x;
      got = { status: x.status };
    }
    for (const [k, x] of Object.entries(vector.expected)) if (got[k] !== x) wrong.push(`${vector.id}: ${k} expected ${x}, got ${got[k]}`);
  }
  assert.ok(doc.vectors.length > 100);
  assert.deepEqual(wrong, []);
});
