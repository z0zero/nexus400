import { commit, environment, finishedAt, results, summary, verdict } from '../../../../evidence/parity/reference.json'

/** The committed run of all shared scenarios on the server engine, as other pages quote it. Every figure comes from the file. */
export const referenceRun = {
  file: 'evidence/parity/reference.json',
  passed: verdict === 'MATCH',
  finishedAt,
  commit,
  scenarios: summary.scenarios,
  matching: summary.match,
  /** "postgres (PostgreSQL) 17.12" is what the program says about itself. */
  database: environment.database.replace(/^\S+ \((.+)\)/, '$1'),
  java: /\d+(\.\d+)*/.exec(environment.java)?.[0] ?? environment.java,
  processors: environment.processors,
  model: environment.model,
} as const

/** How one scenario ended, by the first part of its name, for example "SC-009". */
export const referenceVerdict = (scenario: string): string | undefined => results.find((result) => result.scenario.startsWith(`${scenario}-`))?.verdict
