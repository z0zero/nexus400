#!/usr/bin/env node
/** Runs tools/datagen/trial.py for a data profile and writes its measurements to evidence/data/PROFILE.json. */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { heading, now, output, Refusal, ROOT, run, save, versionOf } from './record.mjs';

const PROFILES = ['demo', 'small', 'medium', 'large', 'stress'];
const SOURCES = ['tools/datagen', 'server', 'deploy', 'contracts'];
/** The sizes that the profile is defined with, or those given for stress. The tests of the generator prove that its files have them. */
const SIZE = 'import json, sys; from nxdatagen.profiles import profile; p = profile(sys.argv[1], sizes=[int(size) for size in sys.argv[2:]] or None); print(json.dumps({"customers": p.customers, "accounts": p.accounts, "transactions": p.transactions}))';
const SIZED = /^--(customers|accounts|transactions)=\d+$/;
const JAR = 'server/target/nexus400-server.jar';

/** The three sizes of a stress run in the order of the generator. Every other profile has fixed ones. */
const sizesIn = (options) => (options.some((option) => SIZED.test(option)) ? ['customers', 'accounts', 'transactions'].map((name) => options.find((option) => option.startsWith(`--${name}=`))?.split('=')[1]) : []);

/** Which options belong to the profile: --batches to all of them, and all three sizes to stress alone. */
export function accepts(profile, options) {
  const names = options.map((option) => (SIZED.test(option) ? option.split('=')[0] : option));
  const wanted = profile === 'stress' ? ['--customers', '--accounts', '--transactions'] : [];
  return PROFILES.includes(profile) && new Set(names).size === names.length && wanted.every((name) => names.includes(name)) && names.every((name) => name === '--batches' || wanted.includes(name));
}

/** Other work on the machine makes every time longer, so the file says how much there was. */
const load = () => os.loadavg().map((value) => Math.round(value * 100) / 100);

function record(profile, options) {
  const start = heading(SOURCES);
  const before = load();
  if (!existsSync(path.join(ROOT, JAR))) throw new Refusal(`${JAR} does not exist. Build it with: mvn -f server/pom.xml -B package -DskipTests`);
  const directory = mkdtempSync(path.join(os.tmpdir(), 'nexus400-data-'));
  const report = path.join(directory, 'report.json');
  try {
    const args = ['tools/datagen/trial.py', profile, ...options];
    const passed = run('python3', [...args, '--report', report]) === 0;
    if (!passed) throw new Refusal(`The trial of ${profile} failed. Nothing was recorded.`);
    const size = JSON.parse(output('python3', ['-B', '-c', SIZE, profile, ...sizesIn(options)], { cwd: path.join(ROOT, 'tools/datagen') }));
    const environment = { ...start.environment, python: versionOf('python3', '--version'), java: versionOf('java', '--version'), database: output('docker', ['run', '--rm', 'postgres:17-alpine', 'postgres', '--version']) };
    const { profile: _, startedAt: __, ...measured } = JSON.parse(readFileSync(report, 'utf8'));
    save(path.join(ROOT, 'evidence/data', `${profile}.json`), { evidence: 'data-profile', profile, evidenceClass: 'REFERENCE', passed, ...start, finishedAt: now(), environment, loadAverage: { before, after: load() }, command: `node tools/evidence/data.mjs ${[profile, ...options].join(' ')}`, trialCommand: `python3 ${args.join(' ')}`, size, measured });
    console.log(`${profile}: recorded`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function main([profile, ...options]) {
  if (!accepts(profile, options)) {
    console.error(`Usage: node tools/evidence/data.mjs demo|small|medium|large [--batches]\n       node tools/evidence/data.mjs stress --customers=N --accounts=N --transactions=N [--batches]`);
    return 2;
  }
  try {
    record(profile, options);
    return 0;
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    console.error(e.message);
    return 2;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
