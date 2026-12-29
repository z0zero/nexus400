#!/usr/bin/env node
/** Runs test suites and writes what their own reports say to evidence/tests/SUITE.json. README.md lists them. */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { heading, now, output, Refusal, ROOT, run, save } from './record.mjs';

const counts = (tests, failed, skipped) => ({ tests, passed: tests - failed - skipped, failed, skipped });

/** The last lines of a TAP report, as node --test writes it. */
export function fromTap(text) {
  const total = (name) => Number(new RegExp(`^# ${name} (\\d+)$`, 'm').exec(text)?.[1]);
  return counts(total('tests'), total('fail') + total('cancelled'), total('skipped') + total('todo'));
}

/** The last lines of python3 -m unittest: "Ran 34 tests in 20 s" and "OK" or "FAILED (failures=1, errors=2, skipped=1)". */
export function fromUnittest(text) {
  const [, tests] = /^Ran (\d+) tests? in /m.exec(text) ?? [];
  const last = text.trim().split('\n').at(-1);
  const total = (name) => Number(new RegExp(`\\b${name}=(\\d+)`).exec(last)?.[1] ?? 0);
  if (!tests || !/^(OK|FAILED)\b/.test(last)) return undefined;
  return counts(Number(tests), total('failures') + total('errors') + total('unexpected successes'), total('skipped'));
}

export const fromVitest = (report) => counts(report.numTotalTests, report.numFailedTests, report.numPendingTests + report.numTodoTests);
/** A flaky test needed a second try. It is no pass. */
export const fromPlaywright = ({ stats }) => counts(stats.expected + stats.unexpected + stats.flaky + stats.skipped, stats.unexpected + stats.flaky, stats.skipped);

/** Surefire and Failsafe write one XML file per class. */
export function fromMaven(files) {
  const total = (name) => files.reduce((sum, text) => sum + Number(new RegExp(`<testsuite [^>]*\\b${name}="(\\d+)"`).exec(text)?.[1] ?? 0), 0);
  return counts(total('tests'), total('failures') + total('errors'), total('skipped'));
}

const mavenReports = (directory) => (existsSync(directory) ? readdirSync(directory).filter((name) => /^TEST-.*\.xml$/.test(name)).map((name) => readFileSync(path.join(directory, name), 'utf8')) : []);
const nodeTest = ['node', '--test', '--test-reporter=tap'];
const report = (parse) => ({ file }) => parse(JSON.parse(readFileSync(file, 'utf8')));

/** The suites in a browser write their report to a fixed place, which their configuration names. */
const inBrowser = (config, file, sources) => {
  const written = `web/test-results/${file}`;
  return { directory: 'web', command: ['npx', 'playwright', 'test', '--config', config, '--trace', 'off'], sources, stale: [written], read: () => fromPlaywright(JSON.parse(readFileSync(path.join(ROOT, written), 'utf8'))) };
};

/** The suite uses a sandbox that it finds, whatever that was built from. A result needs the one that the suite builds from this commit. */
const ownSandbox = () => {
  if (process.env.E2E_COMPOSE_PROJECT) throw new Refusal('Unset E2E_COMPOSE_PROJECT first: only the suite itself knows what its sandbox was built from.');
  const project = 'nexus400-e2e';
  if (output('docker', ['compose', '--project-name', project, 'ps', '--all', '--quiet'])) throw new Refusal(`Project ${project} exists already. Remove it, or wait until its run has finished.`);
};

/** The application shows sources of the other parts, and its suites read what serves it. */
const APPLICATION = ['web', 'server/src/main/java/io/nexus400/reference/engine', 'server/src/test/java/io/nexus400/reference/DeadlockIT.java', 'native/ibmi', 'deploy/web', 'tools/site', 'vercel.json', 'contracts'];
const CHECKER = ['tools/rpgcheck', 'tools/rules/vectors.json', 'native/ibmi', 'server/src/test/resources/db2-for-i-reserved-words.txt', 'contracts'];

/** `FILE` in a command stands for the report that the suite writes. `sources` is everything a suite reads: a change there makes its evidence old. */
export const SUITES = {
  web: { directory: 'web', command: ['npx', 'vitest', 'run', '--reporter=json', '--outputFile=FILE'], sources: APPLICATION, read: report(fromVitest) },
  browser: inBrowser('playwright.config.ts', 'e2e-report.json', APPLICATION),
  'web-server': { ...inBrowser('playwright.server.config.ts', 'e2e-server-report.json', [...APPLICATION, 'server', 'deploy', 'compose.yaml']), before: ownSandbox },
  site: inBrowser('playwright.site.config.ts', 'site-report.json', APPLICATION),
  server: { directory: 'server', command: ['mvn', '-B', 'verify'], sources: ['server', 'native/ibmi/qsqlsrc', 'deploy', 'contracts'], stale: ['server/target/surefire-reports', 'server/target/failsafe-reports'], read: () => fromMaven(['surefire', 'failsafe'].flatMap((name) => mavenReports(path.join(ROOT, `server/target/${name}-reports`)))) },
  oracle: { directory: 'tools/oracle', command: ['python3', '-B', '-m', 'unittest'], sources: ['tools/oracle', 'contracts'], read: ({ text }) => fromUnittest(text) },
  data: { directory: 'tools/datagen', command: ['python3', '-B', '-m', 'unittest'], sources: ['tools/datagen', 'tools/oracle', 'native/ibmi/qsqlsrc', 'contracts'], read: ({ text }) => fromUnittest(text) },
  'rpg-checker': { directory: 'tools/rpgcheck', command: nodeTest, sources: CHECKER, read: ({ text }) => fromTap(text) },
  'rpg-stand-in': { directory: 'tools/rpgrun', command: nodeTest, sources: ['tools/rpgrun', ...CHECKER], read: ({ text }) => fromTap(text) },
  parity: { directory: 'tools/parity', command: [...nodeTest, 'test/*.test.mjs', '../evidence/test/*.test.mjs'], sources: ['parity', 'evidence', 'datagen', 'oracle', 'rpgcheck', 'rpgrun', 'rules/vectors.json', 'site'].map((tool) => `tools/${tool}`).concat('web', 'server', 'native/ibmi', 'deploy', 'compose.yaml', 'vercel.json', 'contracts'), read: ({ text }) => fromTap(text) },
};

/** The web application shows the evidence, and its suites compare every file with the index. So the index is written before and after a suite. */
const writeIndex = () => run('node', ['tools/evidence/index.mjs']);

function record(name) {
  const { directory, command, sources, read, stale = [], before } = SUITES[name];
  before?.();
  const start = heading(sources);
  const temporary = mkdtempSync(path.join(os.tmpdir(), 'nexus400-tests-'));
  const file = path.join(temporary, 'report.json');
  try {
    for (const old of stale) rmSync(path.join(ROOT, old), { recursive: true, force: true });
    const [program, ...args] = command.map((part) => part.replace('FILE', file));
    const { status, stdout, stderr, error } = spawnSync(program, args, { cwd: path.join(ROOT, directory), encoding: 'utf8', maxBuffer: 2 ** 28 });
    if (error) throw error;
    const text = `${stdout}\n${stderr}`;
    const result = read({ file, text });
    if (!(result?.tests > 0)) throw new Refusal(`${name} reported no tests:\n${text.slice(-2000)}`);
    const passed = status === 0 && result.failed === 0;
    if (!passed) console.log(text.slice(-6000));
    save(path.join(ROOT, 'evidence/tests', `${name}.json`), { evidence: 'tests', suite: name, evidenceClass: 'TESTS', passed, ...start, finishedAt: now(), command: `node tools/evidence/tests.mjs ${name}`, suiteCommand: `cd ${directory} && ${command.join(' ')}`, counts: result });
    console.log(`${name}: ${result.passed} of ${result.tests} passed, ${result.failed} failed, ${result.skipped} skipped`);
    return passed;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function main(names) {
  if (!names.length || names.some((name) => !Object.hasOwn(SUITES, name))) { console.error(`Usage: node tools/evidence/tests.mjs SUITE...\n  SUITE  ${Object.keys(SUITES).join(', ')}`); return 2; }
  try {
    writeIndex();
    return names.map((name) => {
      const passed = record(name);
      writeIndex();
      return passed;
    }).every(Boolean) ? 0 : 1;
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    console.error(e.message);
    return 2;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
