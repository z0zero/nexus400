**free
// expropts(*maxdigits) is stated because every width was sized with the default precision table.
ctl-opt nomain
        datfmt(*iso)
        expropts(*maxdigits)
        reqprexp(*require)
        option(*srcstmt: *nodebugio);

/include 'qrpgleref/nxrules.rpgleinc'

dcl-c GENERIC_MESSAGE 'CPF9898';
dcl-c SYSTEM_MESSAGES 'QCPFMSG   *LIBL     ';

dcl-pr sendProgramMessage extpgm('QSYS/QMHSNDPM');
  messageId        char(7) const;
  messageFile      char(20) const;
  messageData      char(128) const options(*varsize);
  dataLength       int(10) const;
  messageType      char(10) const;
  callStackEntry   char(10) const;
  callStackCounter int(10) const;
  messageKey       char(4);
  errorCode        char(8) options(*varsize);
end-pr;

// The rules use no SQL, so the scales are constants here and rows of table CURRENCY for the views and
// the account data. Both follow contracts/catalog/currencies.json: the seed is generated from it, and
// the rule vectors compare this list with it. A new currency goes into the catalogue and in here.
dcl-proc nxPostingScale export;
  dcl-pi *n int(10);
    currency varchar(64) const;
  end-pi;

  select;
    when currency = NXR_BASE_CURRENCY;
      return NXR_SCALE_WHOLE;
    when currency = 'USD' or currency = 'SGD' or currency = 'EUR';
      return NXR_SCALE_CENT;
    other;
      return NXR_SCALE_UNKNOWN;
  endsl;
end-proc;

dcl-proc nxRound export;
  dcl-pi *n like(nxrMoney_t);
    amount like(nxrWide_t) const;
    scale  int(10) const;
  end-pi;

  dcl-s whole packed(17: 0);
  dcl-s cents like(nxrMoney_t);

  select;
    when scale = NXR_SCALE_WHOLE;
      eval(h) whole = amount;
      cents = whole;
    when scale = NXR_SCALE_CENT;
      eval(h) cents = amount;
    other;
      rejectScale(scale);
  endsl;
  return cents;
end-proc;

dcl-proc nxRound6 export;
  dcl-pi *n like(nxrRound6_t);
    amount like(nxrWide_t) const;
  end-pi;

  return(h) amount;
end-proc;

dcl-proc nxRound12 export;
  dcl-pi *n like(nxrRound12_t);
    amount like(nxrWide_t) const;
  end-pi;

  return(h) amount;
end-proc;

dcl-proc nxIsAtScale export;
  dcl-pi *n ind;
    amount like(nxrWide_t) const;
    scale  int(10) const;
  end-pi;

  return (nxRound(amount: scale) = amount);
end-proc;

// An unknown scale must stop the posting instead of rounding to some default.
dcl-proc rejectScale;
  dcl-pi *n;
    scale int(10) const;
  end-pi;

  dcl-s text varchar(128);
  dcl-s messageKey char(4);
  dcl-ds errorCode qualified;
    bytesProvided  int(10) inz(0);
    bytesAvailable int(10) inz(0);
  end-ds;

  text = 'NXRULES: posting scale ' + %char(scale) + ' is not supported';
  // Two entries above this procedure is the caller of nxRound.
  sendProgramMessage(GENERIC_MESSAGE: SYSTEM_MESSAGES: text: %len(text): '*ESCAPE': '*': 2
                     : messageKey: errorCode);
end-proc;
