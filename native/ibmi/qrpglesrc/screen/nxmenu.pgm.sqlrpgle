**free
ctl-opt datfmt(*iso)
        decedit('0.')
        reqprexp(*no)
        option(*srcstmt: *nodebugio)
        text('Nexus400 menu, 5250');

dcl-f nxmenud workstn indds(keys);

/include 'qrpgleref/nxscreen.rpgleinc'

dcl-c PROGRAM 'NXMENU';

dcl-ds keys qualified len(99);
  exit        ind pos(3);
  cancel      ind pos(12);
  optionError ind pos(61);
  messageEnd  ind pos(90) inz(*on);
end-ds;

dcl-ds session likeds(session_t);
dcl-s allowed ind;
dcl-s done ind;

PGMQ = PROGRAM;
dow not done;
  // The business day can move while the menu is on the screen.
  allowed = nxOpenSession(session);
  if allowed;
    USERID = session.userId;
    USERNAME = %subst(session.userName + ' ': 1: %min(36: %len(session.userName) + 1));
    BRANCH = session.branchCode;
    BUSDATE = %char(session.businessDate: *iso);
    DAYSTATE = session.dayState;
  else;
    nxSay(PROGRAM: 'NXS0008');
  endif;
  write MSGCTL;
  exfmt MENU;
  nxClearMessages(PROGRAM);
  keys.optionError = *off;

  select;
    when keys.exit or keys.cancel or %trim(OPTION) = '90';
      done = *on;
    when not allowed;
      iter;
    when %trim(OPTION) = '1';
      nxStart('NXTRF01');
    when %trim(OPTION) = '2';
      nxStart('NXINQ01');
    when %trim(OPTION) = '3';
      nxStart('NXAPR01');
    when %trim(OPTION) = '4';
      nxStart('NXORD01');
    when %trim(OPTION) = '5';
      nxStart('NXBCH01');
    when OPTION <> '';
      keys.optionError = *on;
      nxSay(PROGRAM: 'NXS0007');
  endsl;
  if not keys.optionError;
    clear OPTION;
  endif;
enddo;
*inlr = *on;
return;
