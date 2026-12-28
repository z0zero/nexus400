import { RpgError } from '../../rpgcheck/src/rpg/decimal.mjs';
import { load, NotInterpreted, save } from './memory.mjs';
import { openDay } from './scenario.mjs';
import { decode, encode } from './text.mjs';

const PROGRAMS = { next: 'nxtnext.pgm.sqlrpgle', scenario: 'nxtst01.pgm.sqlrpgle', worker: 'nxtstw.pgm.rpgle' };

/**
 * The scenario tests of native/ibmi, which NXTEST runs on an IBM i. The RPG test programs are interpreted and call the
 * interpreted NXCMD. The CL around them is not: a copy of the database replaces NXRESET, and the workers of NXTFAN are
 * jobs that run one after the other.
 */
export class NativeTests {
  /** @param {import('./engine.mjs').Engine} engine created with tests */
  constructor(engine) { this.engine = engine; }

  /** Scenario numbers and their business dates, as NXTNEXT finds them. */
  scenarios(wanted = '*ALL') {
    const session = this.engine.session();
    try {
      const found = [];
      for (let scenario = ''; ;) {
        let businessDate;
        [, scenario, businessDate] = session.callProgram(PROGRAMS.next, [wanted, scenario, '']);
        if (!scenario) return found;
        found.push({ scenario, businessDate });
      }
    } finally { session.close(); }
  }

  /**
   * One call of NXTST01 on fresh data.
   * @param {{prepare?: (session: any) => void}} [options] prepare changes the data before the test
   * @returns {{outcome: 'passed'|'failed'|'stopped', lines: string[]}} lines are those of the TAP report
   */
  run({ scenario, businessDate }, jobs = 1, { prepare } = {}) {
    const session = this.engine.session();
    try {
      this.connect(session);
      if (businessDate) openDay(session, businessDate);
      prepare?.(session);
      session.callProgram(PROGRAMS.scenario, [scenario, String(jobs).padStart(3, '0')]);
      const report = session.query('select passed, line_text from test_report order by line_no');
      const lines = report.map((r) => `${{ Y: 'ok - ', N: 'not ok - ' }[r.passed] ?? '# '}${r.line_text}`);
      return { outcome: report.some((r) => r.passed === 'Y') && report.every((r) => r.passed !== 'N') ? 'passed' : 'failed', lines };
    } catch (e) {
      if (e instanceof NotInterpreted) return { outcome: 'stopped', lines: [`# ${e.message}`] };
      if (e instanceof RpgError) return { outcome: 'failed', lines: [`# The test program ended with ${e.message}`] };
      throw e;
    } finally { session.close(); }
  }

  /** NXCMD in the same job, and NXTFAN. */
  connect(session) {
    const { programs } = session.machine.host;
    programs.NXCMD = (args, machine) => machine.invoke(session.gate.module, session.gate.proc, args, null);
    programs.NXTFAN = ([scenario, step, jobs, ended]) => {
      const values = [scenario, step, jobs].map((r) => decode(load(r)).trimEnd());
      for (let n = 1; n <= Number(values[2]); n++) this.work(session, [values[0], values[1], String(n).padStart(3, '0'), values[2], 'NXT123456']);
      save(ended, encode('Y'));
    };
  }

  work(owner, parameters) {
    const job = this.engine.session({ database: owner.database });
    try {
      this.connect(job);
      job.callProgram(PROGRAMS.worker, parameters);
      // NXTFAN gives the start signal only when every worker has sent this message.
      if (job.system.sent.length !== 1) throw new RpgError(202, 'A test worker did not report to NXTFAN');
    } finally { job.close(); }
  }
}
