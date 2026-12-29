/**
 * Banks that answer a scenario completely: every envelope of a command and every query of the REST contract.
 *
 * bank: { name, reset(seedOverrides), send(command), read(userId, resource, params), close() }
 * read gives the body of the answer or { refused: SYMBOL }. A resource is a path of the contract after /api/v1/, with its
 * parameters in braces. A bank without read answers commands only.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readJson, Refusal, ROOT } from '../evidence/record.mjs';
import { Engine } from '../rpgrun/src/engine.mjs';
import { PgServer } from '../rpgrun/src/pg/server.mjs';
import { openDay } from '../rpgrun/src/scenario.mjs';

const ADMIN = 'ADMIN01';

/** The engine of the browser behind the client that the pages use, without a browser. */
export async function simulation() {
  const { createServer } = await import(pathToFileURL(createRequire(path.join(ROOT, 'web/package.json')).resolve('vite')).href);
  const vite = await createServer({ root: path.join(ROOT, 'web'), appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  const { SimulationEngine } = await vite.ssrLoadModule('/src/engine/index.ts');
  const { createSimClient } = await vite.ssrLoadModule('/src/data/sim-client.ts');
  let engine;
  let client;
  return {
    name: 'simulation',
    async reset(seedOverrides) {
      engine = SimulationEngine.fromCoreSeed({ seedOverrides });
      client = createSimClient(engine, { keep: false });
    },
    async send({ fault, ...command }) {
      engine.setFault(fault ?? null);
      const result = engine.execute(command);
      engine.setFault(null);
      return result;
    },
    async read(userId, resource, params) {
      client.demo.actAs(userId);
      try { return await client.read(resource, params); } catch (e) {
        if (e.name !== 'ClientFailure') throw e;
        return { refused: e.symbol ?? e.kind };
      }
    },
    close: () => vite.close(),
  };
}

/** The RPG sources on the stand-in of tools/rpgrun. What it answers is not native evidence. */
export async function interpreted() {
  const standIn = new PgServer();
  const engine = new Engine({ root: path.join(ROOT, 'native/ibmi'), server: standIn });
  let session;
  return {
    name: 'interpreted RPG',
    async reset(seedOverrides) {
      session?.close();
      session = engine.session();
      if (seedOverrides?.businessDate) openDay(session, seedOverrides.businessDate);
    },
    send: async (command) => session.execute(command).envelope,
    close: async () => standIn.stop(),
  };
}

function urlOf(resource, params) {
  const rest = new URLSearchParams();
  let where = resource;
  for (const [name, value] of Object.entries(params)) {
    if (where.includes(`{${name}}`)) where = where.replace(`{${name}}`, encodeURIComponent(value));
    else rest.set(name, value);
  }
  return rest.size ? `${where}?${rest}` : where;
}

/** A running server with the sandbox on. Its data is replaced for every scenario. */
export async function server(origin, password = process.env.NEXUS_DEMO_PASSWORD ?? 'nexus400-sandbox') {
  const paths = new Map(readJson('contracts/catalog/operations.json').operations.map(({ code, path: name }) => [code, name]));
  const tokens = new Map();
  async function call(userId, where, { body, headers } = {}) {
    if (userId && !tokens.has(userId)) tokens.set(userId, (await call(null, 'auth/login', { body: { userId, password } })).answer.token);
    const response = await fetch(`${origin}/api/v1/${where}`, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...(userId && { Authorization: `Bearer ${tokens.get(userId)}` }), ...headers },
    });
    const answer = await response.json();
    if (!response.ok && !headers?.['X-Nexus-Channel'] && !answer.error?.symbol) throw new Refusal(`${where} answered ${response.status}`);
    return { ok: response.ok, answer };
  }
  const control = async (where, body) => {
    const { ok, answer } = await call(ADMIN, where, { body });
    if (!ok) throw new Refusal(`${where} answered ${answer.error.symbol}`);
  };
  return {
    name: 'server',
    reset: (seedOverrides) => control('sandbox/reset', { seed: 'core', ...(seedOverrides && { seedOverrides }) }),
    async send({ operation, channel, userId, requestKey, payload, fault }) {
      if (fault) await control('sandbox/faults', { point: fault, remaining: 1 });
      const { answer } = await call(userId, `commands/${paths.get(operation)}`, { body: payload, headers: { 'X-Nexus-Channel': channel, ...(requestKey !== null && { 'Idempotency-Key': requestKey }) } });
      if (fault) await control('sandbox/faults', { point: fault, remaining: 0 });
      return answer;
    },
    async read(userId, resource, params) {
      const { ok, answer } = await call(userId, urlOf(resource, params));
      return ok ? answer : { refused: answer.error.symbol };
    },
    close: async () => {},
  };
}
