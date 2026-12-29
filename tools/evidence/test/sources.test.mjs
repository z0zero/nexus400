/** An evidence file calls itself old when one of its `sources` changes. That works only when the list names every file that the run reads. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { ENGINES } from '../../parity/engines.mjs';
import { COMPARISON } from '../../parity/run.mjs';
import { SOURCES } from '../data.mjs';
import { builtServer, output, ROOT, tracked } from '../record.mjs';
import { SUITES } from '../tests.mjs';

const files = new Set(tracked(['.']));
const directories = new Set([...files].flatMap((file) => file.split('/').slice(0, -1).map((_, index, parts) => parts.slice(0, index + 1).join('/'))));
const CODE = /\.(mjs|ts|tsx|py|java|sh|yaml)$/;
const QUOTED = /(?<!^import type .*)['"`]([^'"`\s]*[/.][^'"`\s]*)['"`]/gm;
const ENDINGS = ['', '.ts', '.tsx', '/index.ts'];
const below = (parents) => (file) => parents.some((parent) => file === parent || file.startsWith(`${parent}/`));

/** Every part has a README.md, and a plain name does not say which one is meant. */
const UNCLEAR = 'README.md';

/** The file or directory of this repository that a quoted text names: an alias of the web application, or a path from the file, its part or the root. */
function named(text, from) {
  const candidates = text.startsWith('@/') ? [`web/src/${text.slice(2)}`] : text.startsWith('@contracts/') ? [text.slice(1)] : [path.dirname(from), from.split('/')[0], '.'].map((base) => path.join(base, text));
  const paths = candidates.map((candidate) => candidate.replace(/\/$/, ''));
  return paths.flatMap((candidate) => ENDINGS.map((ending) => candidate + ending)).find((candidate) => files.has(candidate)) ?? paths.find((candidate) => directories.has(candidate));
}

/** What the code below the sources names and the list leaves out. A run writes evidence with record.mjs and tests.mjs, so none of them is its source. */
function leftOut(sources, isRead = () => true) {
  const isListed = below(sources);
  const isKnown = (name) => isListed(name) || sources.some((source) => source.startsWith(`${name}/`)) || below(['evidence', 'tools/evidence/record.mjs', 'tools/evidence/tests.mjs'])(name);
  return [...files].filter((file) => isListed(file) && CODE.test(file) && isRead(file)).flatMap((file) =>
    [...readFileSync(path.join(ROOT, file), 'utf8').matchAll(QUOTED)].map(([, text]) => named(text, file)).filter((name) => name && name !== UNCLEAR && !isKnown(name)).map((name) => `${name}, named by ${file}`));
}

/** Tests of a tool and the preparation of a bank for IBM i lie beside what an engine or a data profile runs. */
const isRun = (file) => (!/\/tests?\//.test(file) && !file.endsWith('/prepare_db2i.py')) || file.startsWith('web/test/parity/');

describe('the sources of an evidence file', () => {
  for (const [suite, { sources }] of Object.entries(SUITES)) it(`name everything that the suite ${suite} reads`, () => assert.deepEqual(leftOut(sources), []));
  for (const [engine, { sources }] of Object.entries(ENGINES)) it(`name everything that a parity run of ${engine} reads`, () => assert.deepEqual(leftOut([...sources, ...COMPARISON.filter((file) => !file.startsWith('tools/'))], isRun), []));
  it('name everything that a data profile reads', () => assert.deepEqual(leftOut(SOURCES, isRun), []));
  it('would miss the words of Db2 for i without this test', () => assert.match(leftOut(['tools/rpgcheck'])[0] ?? '', /named by tools\/rpgcheck/));
  it('exist', () => assert.deepEqual([...Object.values(SUITES), ...Object.values(ENGINES), { sources: SOURCES }].flatMap(({ sources }) => sources).filter((name) => !files.has(name) && !directories.has(name)), []));
});

describe('the built server', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'nexus400-jar-'));
  const put = (file, time) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), ''); utimesSync(path.join(root, file), time, time); };
  after(() => rmSync(root, { recursive: true, force: true }));

  it('is refused when it is missing or older than its sources', () => {
    put('server/pom.xml', 100);
    put('server/src/main/resources/V1.sql', 100);
    put('server/src/main/resources/V2.sql', 100);
    put('contracts/SPEC.md', 100);
    for (const directory of ['server/src/main', 'server/src/main/resources', 'contracts']) utimesSync(path.join(root, directory), 100, 100);
    output('git', ['init', '--quiet'], { cwd: root });
    output('git', ['add', '.'], { cwd: root });
    assert.throws(() => builtServer(root), /does not exist/);
    put('server/target/nexus400-server.jar', 200);
    assert.equal(builtServer(root), 'server/target/nexus400-server.jar');
    put('contracts/SPEC.md', 300);
    assert.throws(() => builtServer(root), /is older than contracts\/SPEC\.md/);
    put('contracts/SPEC.md', 100);
    assert.equal(builtServer(root), 'server/target/nexus400-server.jar');
    // The jar still holds the migration that is gone.
    output('git', ['rm', '--quiet', '--cached', 'server/src/main/resources/V2.sql'], { cwd: root });
    rmSync(path.join(root, 'server/src/main/resources/V2.sql'));
    assert.throws(() => builtServer(root), /is older than server\/src\/main\/resources\./);
  });
});

describe('the suite on the server', () => {
  it('records nothing from a sandbox that it did not build', () => {
    const { before } = SUITES['web-server'];
    const bin = mkdtempSync(path.join(os.tmpdir(), 'nexus400-bin-'));
    const { PATH, E2E_COMPOSE_PROJECT } = process.env;
    const docker = (answer) => writeFileSync(path.join(bin, 'docker'), `#!/bin/sh\necho '${answer}'\n`, { mode: 0o755 });
    try {
      delete process.env.E2E_COMPOSE_PROJECT;
      process.env.PATH = `${bin}${path.delimiter}${PATH}`;
      docker('');
      before();
      docker('0123456789ab');
      assert.throws(before, /nexus400-e2e exists already/);
      process.env.E2E_COMPOSE_PROJECT = 'other';
      assert.throws(before, /Unset E2E_COMPOSE_PROJECT/);
    } finally {
      process.env.PATH = PATH;
      if (E2E_COMPOSE_PROJECT === undefined) delete process.env.E2E_COMPOSE_PROJECT;
      else process.env.E2E_COMPOSE_PROJECT = E2E_COMPOSE_PROJECT;
      rmSync(bin, { recursive: true, force: true });
    }
  });
});
