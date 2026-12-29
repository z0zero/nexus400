/** Dependencies between the objects of a checked project, taken from the linker and the SQL statements. */

const WRITES = { insert: 'table', update: 'table', delete: 'table', merge: 'table' };

/** Tables and views a statement reads or changes. */
export function tableUse(statement) {
  const reads = new Set();
  const writes = new Set();
  const seen = new Set();
  const visit = (n) => {
    if (!n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { n.forEach(visit); return; }
    if (WRITES[n.t] && n.table?.u) writes.add(n.table.u);
    if (n.t === 'table' && n.name?.u && !n.cols && !n.name.schema) reads.add(n.name.u);
    for (const [k, v] of Object.entries(n)) if (k !== 'pos' && k !== 'resolved' && k !== 'exec') visit(v);
  };
  visit(statement);
  return { reads: [...reads], writes: [...writes] };
}

export function buildGraph(project) {
  const { modules, cls, binders, model, linker } = project;
  const nodes = [];
  const edges = [];
  const keys = new Set();
  const add = (from, to, kind) => { const k = `${from}|${to}|${kind}`; if (from !== to && !keys.has(k)) { keys.add(k); edges.push({ from, to, kind }); } };

  for (const b of binders) {
    nodes.push({ id: `${b.name}.SRVPGM`, kind: 'serviceProgram', file: b.file, exports: b.current?.symbols.length ?? 0 });
    for (const m of b.modules ?? []) add(`${b.name}.SRVPGM`, m.name, 'contains');
  }
  for (const m of modules) nodes.push({ id: m.name, kind: m.program ? 'program' : 'module', file: m.file, sql: m.sql, statements: m.sql ? m.env.embedded.statements.length : 0 });
  for (const c of cls) nodes.push({ id: c.name, kind: 'clProgram', file: c.file });
  for (const [name, d] of project.displays) nodes.push({ id: name, kind: 'displayFile', file: d.file });

  const known = new Set(nodes.map((n) => n.id));
  for (const e of linker.edges) if (e.to) add(e.from.name, e.to.name, 'calls'); else if (known.has(e.program)) add(e.from.name, e.program, 'runs');
  for (const p of model.procedures) if (p.program && known.has(p.program)) { nodes.push({ id: p.name.u, kind: 'sqlProcedure', file: p.name.pos?.file }); add(p.name.u, p.program, 'runs'); }

  const base = (u) => model.tables.get(u)?.name?.toUpperCase?.() ?? u;
  const tables = new Set();
  for (const m of modules) {
    if (!m.sql) continue;
    for (const i of m.env.embedded.statements) {
      const { reads, writes } = tableUse(i.sql);
      for (const [list, kind] of [[writes, 'writes'], [reads, 'reads']]) for (const t of list) if (model.tables.has(t)) { tables.add(base(t)); add(m.name, base(t), kind); }
    }
    for (const f of m.global.map.values()) if (f.kind === 'file' && f.dds) add(m.name, [...project.displays].find(([, d]) => d === f.dds)?.[0], 'shows');
  }
  for (const t of [...tables].sort()) nodes.push({ id: t, kind: 'table' });
  return { nodes, edges };
}

export function renderText(g) {
  const out = [];
  const by = (id, kind) => g.edges.filter((e) => e.from === id && e.kind === kind).map((e) => e.to);
  const line = (n, pad) => {
    out.push(`${pad}${n.id}${n.file ? `  ${n.file}` : ''}`);
    for (const [kind, label] of [['runs', 'runs'], ['calls', 'calls'], ['shows', 'shows'], ['writes', 'changes'], ['reads', 'reads']]) { const l = by(n.id, kind); if (l.length) out.push(`${pad}  ${label} ${l.join(', ')}`); }
  };
  const owned = new Set(g.edges.filter((e) => e.kind === 'contains').map((e) => e.to));
  for (const [kind, title] of [['sqlProcedure', 'SQL procedures'], ['program', 'Programs'], ['clProgram', 'CL programs'], ['serviceProgram', 'Service programs'], ['module', 'Modules outside a service program']]) {
    const list = g.nodes.filter((n) => n.kind === kind && !(kind === 'module' && owned.has(n.id)));
    if (!list.length) continue;
    out.push(title);
    for (const n of list) {
      line(n, '  ');
      for (const m of by(n.id, 'contains')) line(g.nodes.find((x) => x.id === m), '    ');
    }
  }
  return out.join('\n');
}

export function renderMermaid(g) {
  const out = ['flowchart LR'];
  const owned = new Set();
  for (const s of g.nodes.filter((n) => n.kind === 'serviceProgram')) {
    out.push(`  subgraph ${s.id.replace('.', '_')}[${s.id}]`);
    for (const e of g.edges) if (e.kind === 'contains' && e.from === s.id) { owned.add(e.to); out.push(`    ${e.to}`); }
    out.push('  end');
  }
  for (const n of g.nodes) if (!owned.has(n.id) && !['serviceProgram', 'table'].includes(n.kind)) out.push(`  ${n.id}[${n.id}]`);
  for (const e of g.edges) if (['calls', 'runs', 'shows'].includes(e.kind)) out.push(`  ${e.from} -->${e.kind === 'calls' ? '' : `|${e.kind}|`} ${e.to}`);
  return out.join('\n');
}
