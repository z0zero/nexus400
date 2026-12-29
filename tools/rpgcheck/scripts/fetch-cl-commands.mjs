#!/usr/bin/env node
/**
 * Rebuilds data/cl-commands.json from the parameter tables of the IBM i 7.5 CL command reference.
 * Only facts are kept: keyword, choices, required, positional order. No prose is stored.
 * Usage: node scripts/fetch-cl-commands.mjs [COMMAND...]
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const OUT = new URL('../data/cl-commands.json', import.meta.url);
const BASE = 'https://www.ibm.com/docs/api/v1/content/ssw_ibm_i_75/cl/';
const COMMANDS = `ADDBNDDIRE ADDENVVAR ADDLIBLE ADDMSGD ADDPFCST CALL CALLPRC CALLSUBR CHGAUT CHGCURLIB CHGDTAARA CHGENVVAR CHGJOB CHGLIBL CHGOBJOWN CHGPGM CHGSRVPGM CHGUSRPRF CHGVAR
CHKOBJ CLRSAVF COMMIT CPYF CPYFRMSTMF CPYSPLF CPYTOSTMF CRTBNDCL CRTBNDDIR CRTBNDRPG CRTCLMOD CRTDSPF CRTDTAARA CRTJRN CRTJRNRCV CRTLIB CRTMSGF CRTPF CRTPGM CRTRPGMOD CRTSAVF CRTSQLRPGI
CRTSRCPF CRTSRVPGM CRTUSRPRF CVTDAT DCL DCLF DCLPRCOPT DLTBNDDIR DLTDTAARA DLTF DLTJRN DLTJRNRCV DLTLIB DLTMOD DLTMSGF DLTOBJ DLTOVR DLTPGM DLTSPLF DLTSRVPGM DLYJOB DMPCLPGM DO DOFOR DOUNTIL DOWHILE
DSPBNDDIR DSPDTAARA DSPJOB DSPJOBLOG DSPJRN DSPLIBL DSPMOD DSPOBJD DSPPGM DSPSRVPGM ELSE ENDCMTCTL ENDDO ENDJOB ENDPGM ENDSELECT ENDSUBR GOTO GRTOBJAUT IF INCLUDE ITERATE LEAVE MKDIR MONMSG
OTHERWISE OVRDBF OVRDSPF OVRPRTF PGM PRTSQLINF QSH RCLACTGRP RCVMSG RETURN RMVDIR RMVENVVAR RMVLIBLE RMVM RMVMSG ROLLBACK RSTLIB RTNSUBR RTVDTAARA RTVJOBA RTVMSG RTVOBJD RTVSYSVAL
RTVUSRPRF RUNSQL RUNSQLSTM RVKOBJAUT SAVLIB SAVOBJ SBMJOB SELECT SIGNOFF SNDF SNDPGMMSG SNDRCVF RCVF SNDUSRMSG STRCMTCTL STRDBG STRJRNPF STRQMQRY SUBR UPDPGM UPDSRVPGM WHEN WRKACTJOB WRKJOB WRKSPLF WRKOBJLCK CHGMSGD
ADDAUTLE CHGAUTLE CHGCURDIR CHGOWN CHGPFTRG CRTAUTL DLTAUTL ENDJRNPF RMVAUTLE WRKCMTDFN CHGJRN CPY DSPUSRPRF
ADDJOBQE ADDRTGE ALCOBJ CHGJOBQE CHGRTGE CLRJOBQ CLRPFM CRTJOBD CRTJOBQ CRTMSGQ CRTSBSD DLCOBJ DLTMSGQ ENDSBS RTVMBRD RUNQRY STRSBS`.split(/\s+/);

const strip = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

function parse(html) {
  const table = [...html.matchAll(/<table[\s\S]*?<\/table>/g)].map((m) => m[0]).find((t) => /Keyword/.test(t) && /Choices/.test(t));
  if (!table) return null;
  const parms = [];
  for (const row of table.matchAll(/<tr[\s\S]*?<\/tr>/g)) {
    const cells = [...row[0].matchAll(/<t([dh])([^>]*)>([\s\S]*?)<\/t\1>/g)].map((m) => ({ text: strip(m[3]), html: m[3] }));
    if (!cells.length || /^Keyword$/.test(cells[0].text)) continue;
    const kw = cells[0].text;
    if (!/^[A-Z][A-Z0-9]*$/.test(kw)) continue;
    const notes = cells[cells.length - 1].text;
    const choices = cells.length > 3 ? cells[2].text : '';
    const special = [...new Set(choices.match(/\*[A-Z0-9]+/g) ?? [])];
    const free = /name|number|value|character|integer|decimal|variable|date|time|expression|command|path|text|label|X'|\d/i.test(choices.replace(/\*[A-Z0-9]+/g, ''));
    const pos = /Positional (\d+)/.exec(notes);
    parms.push({ keyword: kw, required: /Required/.test(notes), positional: pos ? Number(pos[1]) : null, key: /Key/.test(notes), special, closed: special.length > 0 && !free && !/Element|Qualifier|Values \(up to/.test(choices + cells[1].text), list: /up to \d+ repetitions|Values \(up to/.test(choices) });
  }
  return parms;
}

const wanted = process.argv.length > 2 ? process.argv.slice(2).map((c) => c.toUpperCase()) : COMMANDS;
const data = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : { source: 'https://www.ibm.com/docs/en/ssw_ibm_i_75/cl/', release: '7.5', commands: {} };
const failed = [];

function save() {
  const sorted = Object.entries(data.commands).sort(([a], [b]) => (a < b ? -1 : 1));
  mkdirSync(new URL('../data/', import.meta.url), { recursive: true });
  const body = sorted.map(([k, v]) => `  ${JSON.stringify(k)}: [${v.map((p) => `\n   ${JSON.stringify(p)}`).join(',')}]`).join(',\n');
  writeFileSync(OUT, `{\n "source": ${JSON.stringify(data.source)},\n "release": "7.5",\n "commands": {\n${body}\n }\n}\n`);
}
// A stored command is kept unless it is named on the command line, so an interrupted run can go on.
const queue = process.argv.length > 2 ? [...wanted] : wanted.filter((c) => !data.commands[c]);
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let c = queue.shift(); c; c = queue.shift()) {
    try {
      const { stdout } = await run('curl', ['-sSL', '--fail', '-m', '40', `${BASE}${c.toLowerCase()}.html`], { maxBuffer: 64 * 1024 * 1024 });
      const parms = parse(stdout);
      if (!parms && !/There are no parameters for this command/i.test(stdout)) { failed.push(`${c}: no parameter table`); continue; }
      data.commands[c] = parms ?? [];
      save();
    } catch (e) { failed.push(`${c}: ${String(e.message).split('\n')[0]}`); }
  }
}));
save();
console.log(`${Object.keys(data.commands).length} commands stored`);
for (const f of failed) console.log(`failed ${f}`);
process.exitCode = failed.length ? 1 : 0;
