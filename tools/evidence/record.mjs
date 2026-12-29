/** What every evidence file says about its run. All of it is read from the system, nothing is typed by hand. */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const readJson = (file) => JSON.parse(readFileSync(path.resolve(ROOT, file), 'utf8'));
export const now = () => `${new Date().toISOString().slice(0, 19)}+00:00`;

/** What a command prints. It ends the run when the command fails. */
export function output(command, args, options = {}) {
  return execFileSync(command, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 2 ** 28, stdio: ['ignore', 'pipe', 'inherit'], ...options }).trim();
}

/** Files below the given paths that git tracks, in the order of their names. */
export const tracked = (paths, root = ROOT) => output('git', ['ls-files', '-z', '--', ...paths], { cwd: root }).split('\0').filter(Boolean).sort();

/** One digest over names and contents. It stays the same when a file is committed again under another commit. */
export function digestOf(paths, root = ROOT) {
  const files = tracked(paths, root).filter((file) => statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile());
  return sha256(files.map((file) => `${sha256(readFileSync(path.join(root, file)))}  ${file}\n`).join(''));
}

export const contractDigest = (root = ROOT) => digestOf(['contracts'], root);

/** Evidence names the commit that was tested, so the tested files must be those of the commit. */
export function commitOf(paths) {
  const changes = output('git', ['status', '--porcelain', '--', ...paths]);
  if (changes) throw new Refusal(`Commit your changes first: the evidence names the commit that was tested.\n${changes}`);
  return output('git', ['rev-parse', 'HEAD']);
}

/** A run that must not start or must not be recorded. */
export class Refusal extends Error {}

const JAR = 'server/target/nexus400-server.jar';

/**
 * The built server. One that is older than its sources is none: the evidence would name files that did not run. A file that was removed
 * has no time of its own, but the directory it was in has.
 */
export function builtServer(root = ROOT) {
  const time = (file) => statSync(path.join(root, file), { throwIfNoEntry: false })?.mtimeMs;
  const built = time(JAR);
  const parts = ['server/src/main', 'contracts'];
  const files = tracked(['server/pom.xml', ...parts], root);
  const directories = new Set(files.flatMap((file) => file.split('/').map((_, index, names) => names.slice(0, index).join('/'))).filter((directory) => parts.some((part) => `${directory}/`.startsWith(`${part}/`))));
  const newer = [...files, ...directories].find((file) => time(file) > built);
  if (built && !newer) return JAR;
  throw new Refusal(`${built ? `${JAR} is older than ${newer}` : `${JAR} does not exist`}. Build it with: mvn -f server/pom.xml -B package -DskipTests`);
}

export function hardware() {
  const [processor] = os.cpus();
  return { processors: os.cpus().length, model: processor?.model ?? os.machine(), memoryMiB: Math.floor(os.totalmem() / 2 ** 20), system: `${os.type()} ${os.release()}` };
}

/** Runs a tool whose exit code says something about the result, so it is no error here. Its own output goes to the terminal. */
export function run(command, args, options = {}) {
  const { status, error } = spawnSync(command, args, { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'], ...options });
  if (error) throw error;
  return status;
}

const VERSION = /\d[\w.+-]*/;
export const versionOf = (command, ...args) => VERSION.exec(output(command, args))?.[0] ?? null;

/** The start of a file: what was tested, when and where. The caller adds the end of the run and what came out. */
export function heading(sources, { commit = commitOf(sources), startedAt = now() } = {}) {
  return { startedAt, commit, digests: { contracts: contractDigest(), sources: digestOf(sources) }, sources, environment: hardware() };
}

export function save(file, document) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(document, null, 1)}\n`);
}
