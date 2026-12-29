/**
 * The engines of the parity process. Each one runs the scenarios of the contract with the tool that belongs to it and hands
 * over what came out. None of them decides here whether it is right: the comparison in run.mjs does, the same for all.
 *
 * outcomes: Map of scenario to { document, findings } or { pending: reason } or { failed: reason }
 */
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { builtServer, output, readJson, Refusal, ROOT, run, versionOf } from '../evidence/record.mjs';
import { findBin } from '../rpgrun/src/pg/server.mjs';

/** The directory that a server fills in a parity run: one document per scenario and a summary with its own verdicts. */
export function serverOutcomes(directory, provenance) {
  const file = path.join(directory, 'summary.json');
  if (!existsSync(file)) throw new Refusal(`The server ended without a summary in ${directory}`);
  const summary = JSON.parse(readFileSync(file, 'utf8'));
  if (summary.provenance !== provenance) throw new Refusal(`The run was made by ${summary.provenance}, not by ${provenance}`);
  const outcomes = new Map(summary.scenarios.map(({ scenario, verdict, details }) => {
    if (verdict === 'PENDING') return [scenario, { pending: details.join('. ') }];
    return [scenario, { document: JSON.parse(readFileSync(path.join(directory, `${scenario}.json`), 'utf8')), findings: verdict === 'MATCH' ? [] : details }];
  }));
  return { product: { name: summary.engine, version: summary.version }, finishedAt: `${summary.finishedAt.slice(0, 19)}+00:00`, outcomes };
}

function oracle() {
  const lines = output('python3', ['-B', 'tools/parity/oracle.py']).split('\n').map((line) => JSON.parse(line));
  return {
    command: 'python3 tools/parity/oracle.py',
    product: { name: lines[0].document.engine.name, version: null },
    environment: { python: versionOf('python3', '--version') },
    outcomes: new Map(lines.map(({ scenario, ...outcome }) => [scenario, outcome])),
  };
}

function simulation() {
  const directory = path.join(ROOT, 'web/test-results/parity/simulation');
  rmSync(directory, { recursive: true, force: true });
  run('npx', ['vitest', 'run', '--config', 'vitest.parity.config.ts'], { cwd: path.join(ROOT, 'web') });
  const { name } = readJson('web/package.json');
  const outcomes = new Map(scenarioNames().map((scenario) => {
    const file = path.join(directory, `${scenario}.json`);
    return [scenario, existsSync(file) ? { document: JSON.parse(readFileSync(file, 'utf8')), findings: [] } : { failed: 'The run stopped before its last step' }];
  }));
  if ([...outcomes.values()].every(({ document }) => !document)) throw new Refusal('The simulation wrote no document');
  return { command: 'npm --prefix web run parity', product: { name, version: null }, environment: { node: process.versions.node, v8: process.versions.v8 }, outcomes };
}

function reference({ commit }) {
  const project = 'nexus400-parity';
  const directory = mkdtempSync(path.join(os.tmpdir(), 'nexus400-parity-'));
  chmodSync(directory, 0o777); // The server runs as a user of the image that has no account on this machine.
  // Port 0 lets the system choose, so a run does not collide with a sandbox that somebody works with.
  const env = { ...process.env, NEXUS_COMMIT: commit, NEXUS_SERVER_HOST_PORT: '0', NEXUS_MANAGEMENT_HOST_PORT: '0', NEXUS_DB_HOST_PORT: '0' };
  const compose = (...args) => ['compose', '--progress', 'quiet', '--project-name', project, ...args];
  if (output('docker', compose('ps', '--all', '--quiet'), { env })) throw new Refusal(`Project ${project} exists already. Remove it, or wait until its run has finished.`);
  try {
    output('docker', compose('build', 'server'), { env });
    const args = ['run', '--rm', '--volume', `${directory}:/parity`, 'server', '--nexus.parity.output-dir=/parity'];
    run('docker', compose(...args), { env, stdio: ['ignore', 'ignore', 'inherit'] });
    return {
      command: 'docker compose run --rm --volume DIRECTORY:/parity server --nexus.parity.output-dir=/parity',
      environment: {
        java: output('docker', compose('run', '--rm', '--no-deps', '--entrypoint', 'java', 'server', '--version'), { env }).split('\n')[0],
        database: output('docker', compose('exec', '--no-TTY', 'database', 'postgres', '--version'), { env }),
        docker: versionOf('docker', 'version', '--format', '{{.Server.Version}}'),
      },
      ...serverOutcomes(directory, 'REFERENCE'),
    };
  } finally {
    output('docker', compose('down', '--volumes', '--remove-orphans'), { env });
    rmSync(directory, { recursive: true, force: true });
  }
}

const NATIVE_SETTINGS = ['NEXUS_NATIVE_HOST', 'NEXUS_NATIVE_USER'];

/** Needs the settings of server/docs/native-mode.md. The documents and the log of the run stay in evidence/native, unedited. */
function native({ commit, evidence, beside }) {
  const jar = builtServer();
  const directory = path.join(beside ?? path.join(evidence, 'native', new Date().toISOString().replace(/[-:]|\.\d+/g, '')), 'parity');
  if (existsSync(directory)) throw new Refusal(`${directory} exists already. The documents of a run are never replaced.`);
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'commit.txt'), `${commit}\n`);
  const args = ['-jar', jar, '--spring.profiles.active=sandbox', '--nexus.engine=native', '--server.port=0', '--management.server.port=0', '--nexus.native.maximum-pool-size=32'];
  const log = openSync(path.join(directory, 'server.log'), 'w');
  try { run('java', [...args, `--nexus.parity.output-dir=${directory}`], { stdio: ['ignore', log, log] }); } finally { closeSync(log); }
  return { command: `java ${args.join(' ')} --nexus.parity.output-dir=DIRECTORY`, environment: { java: versionOf('java', '--version') }, ...nativeDocuments(directory) };
}

/** A run that somebody made with the server alone, as server/docs/native-mode.md describes it. */
export function nativeDocuments(directory) {
  return { documents: path.relative(ROOT, directory), ...serverOutcomes(directory, 'NATIVE') };
}

function standIn() {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'nexus400-parity-'));
  const file = path.join(directory, 'scenarios.json');
  try {
    run('node', ['tools/rpgrun/cli.mjs', 'run-scenarios', '--out', file]);
    const report = JSON.parse(readFileSync(file, 'utf8'));
    if (report.evidenceClass !== 'INTERPRETED_STAND_IN') throw new Refusal(`The run has the class ${report.evidenceClass}`);
    const outcome = ({ outcome: verdict, detail, document }) => {
      if (verdict === 'not implemented' || verdict === 'stopped') return { pending: detail.join('. ') };
      return document ? { document, findings: verdict === 'match' ? [] : detail } : { failed: detail.join('. ') };
    };
    return {
      command: 'node tools/rpgrun/cli.mjs run-scenarios',
      product: { name: 'nexus400-rpgrun', version: readJson('tools/rpgrun/package.json').version },
      environment: { node: process.versions.node, database: output(path.join(findBin(), 'postgres'), ['--version']), notice: report.notice },
      outcomes: new Map(report.scenarios.map((result) => [result.id, outcome(result)])),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export const scenarioNames = () => output('git', ['ls-files', '--', 'contracts/fixtures/scenarios/SC-*.json']).split('\n').map((file) => path.basename(file, '.json')).sort();

/**
 * provenance: what the documents of the engine have to say about themselves. The stand-in has none, so that nothing can take
 * its documents for those of an engine of the contract.
 * sources: everything that the run reads besides the comparison. It has to be committed, and a change makes the evidence old.
 */
export const ENGINES = {
  oracle: { evidenceClass: 'ORACLE', provenance: 'ORACLE', sources: ['tools/oracle', 'tools/parity/oracle.py'], run: oracle },
  simulation: { evidenceClass: 'SIMULATION', provenance: 'SIMULATION', sources: ['web/src/engine', 'web/src/pages/parity/mutations.ts', 'web/test/parity', 'web/test/support', 'web/vite.config.ts', 'web/vite.notices.ts', 'web/public/licenses', 'web/vitest.parity.config.ts', 'web/package.json', 'web/package-lock.json'], run: simulation },
  reference: { evidenceClass: 'REFERENCE', provenance: 'REFERENCE', sources: ['server', 'deploy', 'compose.yaml'], run: reference },
  'stand-in': { evidenceClass: 'INTERPRETED_STAND_IN', provenance: undefined, sources: ['native/ibmi', 'tools/rpgrun', 'tools/rpgcheck', 'tools/rules/vectors.json', 'server/src/test/resources/db2-for-i-reserved-words.txt'], run: standIn },
  native: { evidenceClass: 'NATIVE', provenance: 'NATIVE', sources: ['native/ibmi', 'server'], run: native, missing: () => NATIVE_SETTINGS.filter((name) => !process.env[name]) },
};
