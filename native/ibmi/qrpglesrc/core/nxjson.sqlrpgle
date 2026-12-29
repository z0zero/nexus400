**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 payload validation');

/include 'qrpgleref/nxcore.rpgleinc'

dcl-c DIGITS        '0123456789';
dcl-c LETTERS       'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
// Whitespace of a JSON text in the forms that need no byte of it.
dcl-c BLANK_ESCAPES '\t \n \r \u0020 \u0009 \u000A \u000a \u000D \u000d';
// Columns of both lists, sorted.
dcl-c COLUMN_NAMES  'accountNo amount branch currency drCr gl';
dcl-c MAX_REF       64;
dcl-c MAX_TEXT      140;
dcl-c MAX_INT       9;
dcl-c MAX_BLANK_VALUE 1000;
dcl-c MAX_WHOLE     12;
dcl-c MAX_CENTS     '99';
dcl-c ALL_NINES     '999999999999';
dcl-c MAX_RATE_WHOLE    9;
dcl-c MAX_RATE_DECIMALS 6;

// Raw text of one JSON value. 140 characters written as surrogate escapes need 1682 bytes.
dcl-s raw_t varchar(2000) ccsid(*utf8) template;

dcl-ds spec_t qualified template inz;
  name     varchar(40);
  kind     varchar(5);
  required ind;
  zero     ind;
  allowed  varchar(200);
end-ds;

dcl-ds specList_t qualified template inz;
  count int(10);
  item  likeds(spec_t) dim(NX_MAX_FIELDS);
end-ds;

// Work area for the one document that is being parsed. LOB host variables cannot be parameters.
dcl-s doc sqltype(clob: 131072) ccsid(*utf8);
// Shape errors of the whole payload come before amount errors, so the field of the first invalid
// amount waits here.
dcl-s invalidAmount varchar(40);
// The whitespace of the contract: space, tab, line feed and carriage return in UTF-8. Every other
// control character is refused, also at the edge of a text. They are set as bytes, because a
// literal would be converted from the job CCSID.
dcl-ds whitespace qualified;
  code uns(3) dim(4) pos(1);
  text char(4) ccsid(*utf8) pos(1);
end-ds;

exec sql set option commit = *cs, naming = *sql, datfmt = *iso, closqlcsr = *endactgrp;

dcl-proc nxParsePayload export;
  dcl-pi *n ind;
    operation varchar(24) const;
    document  likeds(jsonDoc_t) const;
    payload   likeds(payload_t);
    res       likeds(result_t);
  end-pi;

  dcl-ds specs likeds(specList_t) inz(*likeds);
  dcl-s isObject int(10);

  clear payload;
  invalidAmount = '';
  setWhitespace();
  if document.length = 0 or document.length > NX_JSON_MAX;
    nxFail(res: NXE_VALIDATION_FAILED: '': 'The payload must be a JSON object.');
    return *off;
  endif;
  doc_len = document.length;
  doc_data = document.data;

  exec sql
    select count(*)
      into :isObject
      from SYSIBM.SYSDUMMY1
     where :doc is json object with unique keys;
  if not isDataException(sqlstate)
     and not nxSqlOk(sqlstate: sqlcode: 'check payload document': res);
    return *off;
  endif;
  if isObject = 0;
    nxFail(res: NXE_VALIDATION_FAILED: '': 'The payload must be a JSON object.');
    return *off;
  endif;

  monitor;
    if not readSpecs(operation: '': specs: res)
       or not checkNames(document.data: document.length: specs: '': res)
       or not readFields(operation: specs: payload: res);
      return *off;
    endif;
    if invalidAmount <> '';
      nxFail(res: NXE_AMOUNT_INVALID: invalidAmount);
      return *off;
    endif;
  on-error *program;
    nxFail(res: NXE_INTERNAL_ERROR);
    nxLog('Unexpected status ' + %char(%status()) + ' while reading a payload');
    return *off;
  endmon;
  return *on;
end-proc;

// The JSON functions report text that they cannot take as a data exception, SQLSTATE class 22. Any
// other error says nothing about the payload.
dcl-proc isDataException;
  dcl-pi *n ind;
    state char(5) const;
  end-pi;

  return (%subst(state: 1: 2) = '22');
end-proc;

dcl-proc setWhitespace;
  whitespace.code(1) = 32;
  whitespace.code(2) = 9;
  whitespace.code(3) = 10;
  whitespace.code(4) = 13;
end-proc;

dcl-proc nxPayloadDigest export;
  dcl-pi *n char(64);
    document likeds(jsonDoc_t) const;
  end-pi;

  dcl-ds text likeds(jsonDoc_t);
  dcl-ds bytes likeds(byteDoc_t) based(textAt);
  dcl-s textAt pointer;
  dcl-s isObject int(10);
  dcl-s digest char(64);

  if document.length = 0 or document.length > NX_JSON_MAX;
    return '';
  endif;
  doc_len = document.length;
  doc_data = document.data;
  exec sql
    select count(*)
      into :isObject
      from SYSIBM.SYSDUMMY1
     where :doc is json object with unique keys;
  if sqlcode < 0 or isObject = 0;
    return '';
  endif;

  text = document;
  textAt = %addr(text);
  if not nxSortJson(bytes: bytes);
    return '';
  endif;
  doc_len = text.length;
  doc_data = text.data;
  exec sql set :digest = lower(hex(hash_sha256(:doc)));
  // The digest describes the audit record. A command does not fail for it.
  if sqlcode < 0;
    return '';
  endif;
  return digest;
end-proc;

// The fields of an operation, or the columns of its list, in the order of the catalogue.
dcl-proc readSpecs;
  dcl-pi *n ind;
    operation varchar(24) const;
    parent    varchar(40) const;
    specs     likeds(specList_t);
    res       likeds(result_t);
  end-pi;

  dcl-s name varchar(40);
  dcl-s kind varchar(5);
  dcl-s required char(1);
  dcl-s zero char(1);
  dcl-s allowed varchar(200);

  exec sql declare specCursor cursor for
    select field_name, field_kind, required, zero_allowed, allowed_values
      from OPERATION_FIELD
     where operation = :operation
       and parent_name = :parent
     order by field_no;
  exec sql open specCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open payload fields': res);
    return *off;
  endif;

  clear specs;
  dow *on;
    exec sql fetch next from specCursor into :name, :kind, :required, :zero, :allowed;
    if not nxRowRead(sqlcode) or specs.count = NX_MAX_FIELDS;
      leave;
    endif;
    specs.count += 1;
    specs.item(specs.count).name = name;
    specs.item(specs.count).kind = kind;
    specs.item(specs.count).required = (required = 'Y');
    specs.item(specs.count).zero = (zero = 'Y');
    specs.item(specs.count).allowed = allowed;
  enddo;
  if not nxSqlOk(sqlstate: sqlcode: 'fetch payload fields': res);
    return *off;
  endif;
  exec sql close specCursor;
  return *on;
end-proc;

dcl-proc readFields;
  dcl-pi *n ind;
    operation varchar(24) const;
    specs     likeds(specList_t) const;
    payload   likeds(payload_t);
    res       likeds(result_t);
  end-pi;

  dcl-s path varchar(80);
  dcl-s raw like(raw_t);
  dcl-s text like(raw_t);
  dcl-s index int(10);

  for index = 1 to specs.count;
    if specs.item(index).kind = 'LIST';
      if not readRows(operation: specs.item(index): payload: res);
        return *off;
      endif;
      iter;
    endif;
    path = 'lax $.' + specs.item(index).name;
    // The raw text keeps the quotes of a string, which tells "5" from 5. A value that does not fit
    // must not look like a missing one, so it becomes an empty object, which no field accepts.
    exec sql
      select coalesce(json_query(:doc, :path returning varchar(2000) ccsid 1208
                                 null on empty empty object on error), ''),
             coalesce(json_value(:doc, :path returning varchar(2000) ccsid 1208
                                 null on empty null on error), '')
        into :raw, :text
        from SYSIBM.SYSDUMMY1;
    if not nxSqlOk(sqlstate: sqlcode: 'read payload field': res);
      return *off;
    endif;
    if not addField(specs.item(index): raw: text: payload: res);
      return *off;
    endif;
  endfor;
  return *on;
end-proc;

// Refuses the first member that no spec names. SQL offers no way to list the members of an object,
// so its well-formed text is walked. Nested members are left out. A member whose value is null or
// blank counts as missing.
dcl-proc checkNames;
  dcl-pi *n ind;
    data   char(NX_JSON_MAX) ccsid(*utf8) const options(*varsize);
    length int(10) const;
    specs  likeds(specList_t) const;
    prefix varchar(12) const;
    res    likeds(result_t);
  end-pi;

  dcl-s quote char(1) ccsid(*utf8) inz('"');
  dcl-s escape char(1) ccsid(*utf8) inz('\');
  dcl-s comma char(1) ccsid(*utf8) inz(',');
  dcl-s colon char(1) ccsid(*utf8) inz(':');
  dcl-s openers varchar(2) ccsid(*utf8) inz('{[');
  dcl-s closers varchar(2) ccsid(*utf8) inz('}]');
  dcl-s this char(1) ccsid(*utf8);
  dcl-s name varchar(40);
  dcl-s position int(10);
  dcl-s start int(10);
  // Zero until the name of the current member has been read.
  dcl-s valueStart int(10);
  dcl-s depth int(10);
  dcl-s inString ind;

  for position = 1 to length;
    this = %subst(data: position: 1);
    select;
      when inString and this = escape;
        position += 1;
      when inString and this = quote;
        inString = *off;
        if depth = 1 and valueStart = 0;
          name = memberName(data: start: position - start);
        endif;
      when inString;
        iter;
      when this = quote;
        inString = *on;
        start = position + 1;
      when %scan(this: openers) > 0;
        depth += 1;
      when depth > 1 and %scan(this: closers) > 0;
        depth -= 1;
      when depth = 1 and this = colon;
        valueStart = position + 1;
      when depth = 1 and valueStart > 0 and (this = comma or %scan(this: closers) > 0);
        if findSpec(specs: name) = 0
           and not isMissing(data: valueStart: position - valueStart);
          refuseMember(prefix: name: res);
          return *off;
        endif;
        valueStart = 0;
    endsl;
  endfor;
  return *on;
end-proc;

// Empty text for a name that cannot be the one of a field: only 1 to 40 letters and digits can. A
// name that is written with escapes is not decoded, so it is refused too.
dcl-proc memberName;
  dcl-pi *n varchar(40);
    data   char(NX_JSON_MAX) ccsid(*utf8) const options(*varsize);
    start  int(10) const;
    length int(10) const;
  end-pi;

  dcl-s name varchar(40);

  if length < 1 or length > %len(name: *max);
    return '';
  endif;
  name = %subst(data: start: length);
  if %check(LETTERS + DIGITS: name) > 0;
    return '';
  endif;
  return name;
end-proc;

dcl-proc refuseMember;
  dcl-pi *n;
    prefix varchar(12) const;
    name   varchar(40) const;
    res    likeds(result_t);
  end-pi;

  if name = '';
    nxFail(res: NXE_VALIDATION_FAILED: '': 'Unknown field.');
  else;
    nxFail(res: NXE_VALIDATION_FAILED: prefix + name: 'Unknown field.');
  endif;
end-proc;

dcl-proc findSpec;
  dcl-pi *n int(10);
    specs likeds(specList_t) const;
    name  varchar(40) const;
  end-pi;

  dcl-s index int(10);

  for index = 1 to specs.count;
    if specs.item(index).name = name;
      return index;
    endif;
  endfor;
  return 0;
end-proc;

// *on for null and for a string of whitespace, which can be written with escapes.
dcl-proc isMissing;
  dcl-pi *n ind;
    data   char(NX_JSON_MAX) ccsid(*utf8) const options(*varsize);
    start  int(10) const;
    length int(10) const;
  end-pi;

  dcl-s raw like(raw_t);
  dcl-s escape varchar(6) ccsid(*utf8);

  if length < 1 or length > MAX_BLANK_VALUE;
    return *off;
  endif;
  raw = strip(%subst(data: start: length));
  if raw = 'null';
    return *on;
  endif;
  if not isString(raw);
    return *off;
  endif;
  raw = %subst(raw: 2: %len(raw) - 2);
  for-each escape in %split(BLANK_ESCAPES);
    raw = %scanrpl(escape: ' ': raw);
  endfor;
  return (strip(raw) = '');
end-proc;

dcl-proc strip;
  dcl-pi *n like(raw_t);
    text like(raw_t) const;
  end-pi;

  return %trim(text: whitespace.text);
end-proc;

// Adds a present field. Absent, null and blank values are left out.
dcl-proc addField;
  dcl-pi *n ind;
    spec    likeds(spec_t) const;
    raw     like(raw_t) const;
    text    like(raw_t) const;
    payload likeds(payload_t);
    res     likeds(result_t);
  end-pi;

  dcl-ds field likeds(field_t) inz(*likeds);

  if isAbsent(raw: text);
    if spec.required;
      nxFail(res: NXE_VALIDATION_FAILED: spec.name: 'Required.');
      return *off;
    endif;
    return *on;
  endif;

  field.name = spec.name;
  field.kind = spec.kind;
  if spec.kind = 'MONEY';
    field.value = takeAmount(spec.name: spec.zero: raw: text: field.amount: field.decimals);
  elseif checkValue(spec: raw: text);
    field.value = strip(text);
  else;
    nxFail(res: NXE_VALIDATION_FAILED: spec.name: 'The value is not valid for this field.');
    return *off;
  endif;
  insertField(payload: field);
  return *on;
end-proc;

// Keeps the fields sorted by name, so that equal requests give equal JSON text.
dcl-proc insertField;
  dcl-pi *n;
    payload likeds(payload_t);
    field   likeds(field_t) const;
  end-pi;

  dcl-s place int(10);

  payload.fieldCount += 1;
  for place = payload.fieldCount downto 2;
    if payload.fields(place - 1).name < field.name;
      leave;
    endif;
    payload.fields(place) = payload.fields(place - 1);
  endfor;
  payload.fields(place) = field;
end-proc;

dcl-proc isAbsent;
  dcl-pi *n ind;
    raw  like(raw_t) const;
    text like(raw_t) const;
  end-pi;

  return (raw = '' or raw = 'null' or (isString(raw) and strip(text) = ''));
end-proc;

dcl-proc isString;
  dcl-pi *n ind;
    raw like(raw_t) const;
  end-pi;

  return (%len(raw) >= 2 and %subst(raw: 1: 1) = '"');
end-proc;

dcl-proc checkValue;
  dcl-pi *n ind;
    spec likeds(spec_t) const;
    raw  like(raw_t) const;
    text like(raw_t) const;
  end-pi;

  dcl-s stripped like(raw_t);
  // Job CCSID copy for the built-in functions that compare with literals.
  dcl-s plain varchar(64);

  if spec.kind = 'INT';
    return isInteger(%trim(raw));
  endif;
  if not isString(raw);
    return *off;
  endif;
  // Blanks around a text or an identifier are cut. An enumeration or a date must match as sent.
  stripped = strip(text);
  if spec.kind = 'TEXT';
    return isPrintable(stripped: MAX_TEXT);
  endif;
  if not isPrintable(stripped: MAX_REF);
    return *off;
  endif;

  if %len(text) <= %len(plain: *max);
    plain = text;
  endif;
  select;
    when spec.kind = 'REF';
      return *on;
    when spec.kind = 'ENUM';
      return (%scan(',': plain) = 0
              and %scan(',' + plain + ',': ',' + spec.allowed + ',') > 0);
    when spec.kind = 'DATE';
      return isIsoDate(plain);
    other;
      return *off;
  endsl;
end-proc;

// Stores a valid amount and returns its canonical text, or remembers the field of the first invalid
// one. A JSON number is invalid, not missing.
dcl-proc takeAmount;
  dcl-pi *n varchar(140);
    field       varchar(40) const;
    zeroAllowed ind const;
    raw         like(raw_t) const;
    text        like(raw_t) const;
    amount      like(money_t);
    decimals    int(10);
  end-pi;

  dcl-s sent varchar(560);

  if isString(raw) and isPrintable(text: MAX_TEXT);
    sent = text;
    if nxReadAmount(sent: zeroAllowed: amount: decimals);
      return plainAmount(sent);
    endif;
  endif;
  amount = 0;
  decimals = 0;
  if invalidAmount = '';
    invalidAmount = field;
  endif;
  return '';
end-proc;

dcl-proc nxReadAmount export;
  dcl-pi *n ind;
    text        varchar(560) const;
    zeroAllowed ind const;
    amount      like(money_t);
    decimals    int(10);
  end-pi;

  dcl-s whole varchar(560);
  dcl-s fraction varchar(560);

  if not splitDecimal(text: whole: fraction);
    return *off;
  endif;
  fraction = %trimr(fraction: '0');
  if %len(whole) > MAX_WHOLE or (whole = ALL_NINES and fraction > MAX_CENTS);
    return *off;
  endif;
  if whole = '' and fraction = '' and not zeroAllowed;
    return *off;
  endif;
  decimals = %len(fraction);
  amount = %dec('0' + whole + '.' + %subst(fraction + '00': 1: 2): 19: 2);
  return *on;
end-proc;

dcl-proc nxReadRate export;
  dcl-pi *n ind;
    text varchar(560) const;
    rate like(fxRate_t);
  end-pi;

  dcl-s whole varchar(560);
  dcl-s fraction varchar(560);

  if not splitDecimal(text: whole: fraction)
     or %len(whole) > MAX_RATE_WHOLE or %len(fraction) > MAX_RATE_DECIMALS;
    return *off;
  endif;
  rate = %dec('0' + whole + '.' + fraction + '0': 15: 6);
  return *on;
end-proc;

// *off when text is not digits with an optional fraction. whole loses its leading zeros, fraction
// stays as written.
dcl-proc splitDecimal;
  dcl-pi *n ind;
    text     varchar(560) const;
    whole    varchar(560);
    fraction varchar(560);
  end-pi;

  dcl-s point int(10);

  whole = '';
  fraction = '';
  if text = '' or %check(DIGITS + '.': text) > 0;
    return *off;
  endif;
  point = %scan('.': text);
  if point = 0;
    whole = text;
  elseif point = 1 or point = %len(text);
    return *off;
  else;
    whole = %subst(text: 1: point - 1);
    fraction = %subst(text: point + 1);
    if %scan('.': fraction) > 0;
      return *off;
    endif;
  endif;
  whole = %triml(whole: '0');
  return *on;
end-proc;

// Counts code points, not bytes: in UTF-8 only the bytes 80 to BF continue a character. Control
// characters are refused, also those from U+0080 to U+009F (bytes C2 80 to C2 9F), because they
// would act on a 5250 screen.
dcl-proc isPrintable;
  dcl-pi *n ind;
    text  like(raw_t) const;
    limit int(10) const;
  end-pi;

  dcl-ds bytes qualified;
    text char(2000) ccsid(*utf8) pos(1);
    code uns(3) dim(2000) pos(1);
  end-ds;
  dcl-s index int(10);
  dcl-s characters int(10);

  bytes.text = text;
  for index = 1 to %len(text);
    if bytes.code(index) < 32 or bytes.code(index) = 127;
      return *off;
    endif;
    if bytes.code(index) = 194 and index < %len(text);
      if bytes.code(index + 1) < 160;
        return *off;
      endif;
    endif;
    if bytes.code(index) < 128 or bytes.code(index) > 191;
      characters += 1;
    endif;
  endfor;
  return (characters <= limit);
end-proc;

// An amount without superfluous zeros. The canonical text must not round, because a key that was
// used for 10.01 may not match 10.005.
dcl-proc plainAmount;
  dcl-pi *n varchar(140);
    text varchar(560) const;
  end-pi;

  dcl-s plain varchar(560);

  plain = %triml(text: '0');
  if %scan('.': plain) > 0;
    plain = %trimr(%trimr(plain: '0'): '.');
  endif;
  if plain = '' or %subst(plain + ' ': 1: 1) = '.';
    plain = '0' + plain;
  endif;
  if %len(plain) > 140;
    return '?';
  endif;
  return plain;
end-proc;

dcl-proc isInteger;
  dcl-pi *n ind;
    text varchar(560) const;
  end-pi;

  dcl-s digitText varchar(560);

  digitText = text;
  if %len(digitText) > 1 and %subst(digitText: 1: 1) = '-';
    digitText = %subst(digitText: 2);
  endif;
  return (%len(digitText) >= 1 and %len(digitText) <= MAX_INT and %check(DIGITS: digitText) = 0);
end-proc;

dcl-proc isIsoDate;
  dcl-pi *n ind;
    text varchar(64) const;
  end-pi;

  dcl-s candidate char(10);

  if %len(text) <> 10;
    return *off;
  endif;
  candidate = text;
  test(de) *iso candidate;
  return (not %error());
end-proc;

// Reads the only list that a payload can have. Both lists of the catalogue are named "lines".
dcl-proc readRows;
  dcl-pi *n ind;
    operation varchar(24) const;
    list      likeds(spec_t) const;
    payload   likeds(payload_t);
    res       likeds(result_t);
  end-pi;

  dcl-ds columns likeds(specList_t) inz(*likeds);
  dcl-ds field likeds(field_t) inz(*likeds);
  dcl-ds row likeds(row_t);
  dcl-s item varchar(8000) ccsid(*utf8);
  dcl-s rawAccount like(raw_t);
  dcl-s rawBranch like(raw_t);
  dcl-s rawGl like(raw_t);
  dcl-s rawCurrency like(raw_t);
  dcl-s rawSide like(raw_t);
  dcl-s rawAmount like(raw_t);
  dcl-s textAccount like(raw_t);
  dcl-s textBranch like(raw_t);
  dcl-s textGl like(raw_t);
  dcl-s textCurrency like(raw_t);
  dcl-s textSide like(raw_t);
  dcl-s textAmount like(raw_t);
  dcl-s rowNo int(10);

  if not checkList(operation: res) or not readSpecs(operation: list.name: columns: res);
    return *off;
  endif;

  // As in readFields, a value that does not fit becomes an empty object. A line becomes an empty
  // array, because a line has to be an object.
  exec sql declare rowCursor cursor for
    select coalesce(item, ''),
           coalesce(account_raw, ''), coalesce(branch_raw, ''), coalesce(gl_raw, ''),
           coalesce(currency_raw, ''), coalesce(side_raw, ''), coalesce(amount_raw, ''),
           coalesce(account_text, ''), coalesce(branch_text, ''), coalesce(gl_text, ''),
           coalesce(currency_text, ''), coalesce(side_text, ''), coalesce(amount_text, '')
      from json_table(:doc, 'lax $.lines[*]'
             columns (
               row_no for ordinality,
               item          varchar(8000) ccsid 1208 format json path 'lax $'
                             empty array on error,
               account_raw   varchar(2000) ccsid 1208 format json path 'lax $.accountNo'
                             empty object on error,
               branch_raw    varchar(2000) ccsid 1208 format json path 'lax $.branch'
                             empty object on error,
               gl_raw        varchar(2000) ccsid 1208 format json path 'lax $.gl'
                             empty object on error,
               currency_raw  varchar(2000) ccsid 1208 format json path 'lax $.currency'
                             empty object on error,
               side_raw      varchar(2000) ccsid 1208 format json path 'lax $.drCr'
                             empty object on error,
               amount_raw    varchar(2000) ccsid 1208 format json path 'lax $.amount'
                             empty object on error,
               account_text  varchar(2000) ccsid 1208 path 'lax $.accountNo' null on error,
               branch_text   varchar(2000) ccsid 1208 path 'lax $.branch' null on error,
               gl_text       varchar(2000) ccsid 1208 path 'lax $.gl' null on error,
               currency_text varchar(2000) ccsid 1208 path 'lax $.currency' null on error,
               side_text     varchar(2000) ccsid 1208 path 'lax $.drCr' null on error,
               amount_text   varchar(2000) ccsid 1208 path 'lax $.amount' null on error
             )
             error on error) as entry
     order by row_no;
  exec sql open rowCursor;
  if not nxSqlOk(sqlstate: sqlcode: 'open payload rows': res);
    return *off;
  endif;

  dow res.errorSymbol = '';
    exec sql
      fetch next from rowCursor
       into :item, :rawAccount, :rawBranch, :rawGl, :rawCurrency, :rawSide, :rawAmount,
            :textAccount, :textBranch, :textGl, :textCurrency, :textSide, :textAmount;
    if not nxRowRead(sqlcode);
      leave;
    endif;
    rowNo += 1;
    clear row;
    if %scan('{': item) <> 1;
      nxFail(res: NXE_VALIDATION_FAILED: lineElement(rowNo): 'Each line must be an object.');
    // In the order of the catalogue. A list has either the account or the GL columns.
    elseif checkNames(item: %len(item): columns: lineElement(rowNo) + '.': res)
       and setColumn(columns: 'accountNo': rowNo: rawAccount: textAccount: row: res)
       and setColumn(columns: 'branch': rowNo: rawBranch: textBranch: row: res)
       and setColumn(columns: 'gl': rowNo: rawGl: textGl: row: res)
       and setColumn(columns: 'currency': rowNo: rawCurrency: textCurrency: row: res)
       and setColumn(columns: 'drCr': rowNo: rawSide: textSide: row: res)
       and setColumn(columns: 'amount': rowNo: rawAmount: textAmount: row: res);
      payload.rows(rowNo) = row;
    endif;
  enddo;
  if res.errorSymbol = '' and not nxSqlOk(sqlstate: sqlcode: 'fetch payload rows': res);
    return *off;
  endif;
  exec sql close rowCursor;
  if res.errorSymbol <> '';
    return *off;
  endif;

  payload.rowCount = rowNo;
  field.name = list.name;
  field.kind = list.kind;
  insertField(payload: field);
  return *on;
end-proc;

// The list itself comes before its lines: an array of 1 to 500 elements, and a journal has two sides.
dcl-proc checkList;
  dcl-pi *n ind;
    operation varchar(24) const;
    res       likeds(result_t);
  end-pi;

  dcl-s isArray int(10);
  dcl-s elements int(10);
  dcl-s least int(10) inz(1);

  exec sql
    select count(*)
      into :isArray
      from SYSIBM.SYSDUMMY1
     where json_query(:doc, 'lax $.lines' returning clob(131072) ccsid 1208) is json array;
  if not isDataException(sqlstate)
     and not nxSqlOk(sqlstate: sqlcode: 'check payload list': res);
    return *off;
  endif;
  if isArray = 0;
    nxFail(res: NXE_VALIDATION_FAILED: 'lines': 'Expected a list.');
    return *off;
  endif;

  exec sql
    select count(*)
      into :elements
      from json_table(:doc, 'lax $.lines[*]' columns (row_no for ordinality)
             error on error) as entry;
  if not nxSqlOk(sqlstate: sqlcode: 'count payload rows': res);
    return *off;
  endif;
  if operation = 'GL_JOURNAL';
    least = 2;
  endif;
  if elements < least or elements > NX_MAX_ROWS;
    nxFail(res: NXE_VALIDATION_FAILED: 'lines': 'Expected ' + %char(least) + ' to 500 lines.');
    return *off;
  endif;
  return *on;
end-proc;

// Checks one column of a list element and stores it. Columns of the other list type are skipped.
dcl-proc setColumn;
  dcl-pi *n ind;
    columns likeds(specList_t) const;
    name    varchar(20) const;
    rowNo   int(10) const;
    raw     like(raw_t) const;
    text    like(raw_t) const;
    row     likeds(row_t);
    res     likeds(result_t);
  end-pi;

  dcl-s field varchar(40);
  dcl-s index int(10);

  index = findSpec(columns: name);
  if index = 0;
    return *on;
  endif;
  field = nxLineField(rowNo: name);
  if isAbsent(raw: text);
    if columns.item(index).required;
      nxFail(res: NXE_VALIDATION_FAILED: field: 'Required.');
      return *off;
    endif;
    return *on;
  endif;
  if columns.item(index).kind = 'MONEY';
    row.amountText = takeAmount(field: columns.item(index).zero: raw: text: row.amount
                                : row.decimals);
    return *on;
  endif;
  if not checkValue(columns.item(index): raw: text);
    nxFail(res: NXE_VALIDATION_FAILED: field: 'The value is not valid for this field.');
    return *off;
  endif;

  select;
    when name = 'accountNo';
      row.accountNo = strip(text);
    when name = 'branch';
      row.branch = strip(text);
    when name = 'gl';
      row.gl = strip(text);
    when name = 'currency';
      row.currency = strip(text);
    when name = 'drCr';
      row.side = text;
  endsl;
  return *on;
end-proc;

dcl-proc nxLineField export;
  dcl-pi *n varchar(40);
    rowNo  int(10) const;
    column varchar(20) const;
  end-pi;

  return lineElement(rowNo) + '.' + column;
end-proc;

dcl-proc lineElement;
  dcl-pi *n varchar(11);
    rowNo int(10) const;
  end-pi;

  return 'lines[' + %char(rowNo - 1) + ']';
end-proc;

dcl-proc nxPayloadJson export;
  dcl-pi *n ind;
    payload likeds(payload_t) const;
    asSent  ind const;
    json    likeds(jsonDoc_t);
    res     likeds(result_t);
  end-pi;

  dcl-s index int(10);
  dcl-s separator varchar(1);
  dcl-s fits ind;

  json.length = 0;
  fits = append(json: '{');
  for index = 1 to payload.fieldCount;
    fits = fits and append(json: separator + '"' + payload.fields(index).name + '":');
    if payload.fields(index).kind = 'LIST';
      fits = fits and appendRows(payload: asSent: json);
    else;
      fits = fits and append(json: fieldJson(payload.fields(index): asSent));
    endif;
    separator = ',';
  endfor;
  if not fits or not append(json: '}');
    nxFail(res: NXE_VALIDATION_FAILED: '': 'The payload is too long.');
    return *off;
  endif;
  return *on;
end-proc;

dcl-proc fieldJson;
  dcl-pi *n varchar(1200) ccsid(*utf8);
    field  likeds(field_t) const;
    asSent ind const;
  end-pi;

  select;
    when field.kind = 'INT';
      return field.value;
    when field.kind = 'MONEY' and not asSent;
      return nxJsonString(nxMoneyText(field.amount));
    other;
      return nxJsonString(field.value);
  endsl;
end-proc;

dcl-proc appendRows;
  dcl-pi *n ind;
    payload likeds(payload_t) const;
    asSent  ind const;
    json    likeds(jsonDoc_t);
  end-pi;

  dcl-ds row likeds(row_t);
  dcl-s rowNo int(10);
  dcl-s name varchar(9);
  dcl-s value like(text_t);
  dcl-s opening varchar(2) inz('[{');
  dcl-s separator varchar(1);

  for rowNo = 1 to payload.rowCount;
    row = payload.rows(rowNo);
    if not asSent;
      row.amountText = nxMoneyText(row.amount);
    endif;
    if not append(json: opening);
      return *off;
    endif;
    opening = ',{';
    separator = '';
    for-each name in %split(COLUMN_NAMES);
      value = columnValue(row: name);
      if value = '';
        iter;
      endif;
      if not append(json: separator + '"' + name + '":' + nxJsonString(value));
        return *off;
      endif;
      separator = ',';
    endfor;
    if not append(json: '}');
      return *off;
    endif;
  endfor;
  return append(json: ']');
end-proc;

dcl-proc columnValue;
  dcl-pi *n like(text_t);
    row  likeds(row_t) const;
    name varchar(40) const;
  end-pi;

  select;
    when name = 'accountNo';
      return row.accountNo;
    when name = 'branch';
      return row.branch;
    when name = 'gl';
      return row.gl;
    when name = 'currency';
      return row.currency;
    when name = 'drCr';
      return row.side;
    when name = 'amount';
      return row.amountText;
    other;
      return '';
  endsl;
end-proc;

dcl-proc append;
  dcl-pi *n ind;
    target likeds(jsonDoc_t);
    text   varchar(1200) ccsid(*utf8) const;
  end-pi;

  if target.length + %len(text) > NX_JSON_MAX;
    return *off;
  endif;
  if %len(text) > 0;
    %subst(target.data: target.length + 1: %len(text)) = text;
    target.length += %len(text);
  endif;
  return *on;
end-proc;

dcl-proc fieldIndex;
  dcl-pi *n int(10);
    payload likeds(payload_t) const;
    name    varchar(40) const;
  end-pi;

  dcl-s index int(10);

  for index = 1 to payload.fieldCount;
    if payload.fields(index).name = name;
      return index;
    endif;
  endfor;
  return 0;
end-proc;

dcl-proc nxHas export;
  dcl-pi *n ind;
    payload likeds(payload_t) const;
    name    varchar(40) const;
  end-pi;

  return (fieldIndex(payload: name) > 0);
end-proc;

dcl-proc nxRef export;
  dcl-pi *n like(ref_t);
    payload likeds(payload_t) const;
    name    varchar(40) const;
  end-pi;

  return nxText(payload: name);
end-proc;

dcl-proc nxText export;
  dcl-pi *n like(text_t);
    payload likeds(payload_t) const;
    name    varchar(40) const;
  end-pi;

  dcl-s index int(10);

  index = fieldIndex(payload: name);
  if index = 0;
    return '';
  endif;
  return payload.fields(index).value;
end-proc;

dcl-proc nxAmount export;
  dcl-pi *n like(money_t);
    payload likeds(payload_t) const;
    name    varchar(40) const;
  end-pi;

  dcl-s index int(10);

  index = fieldIndex(payload: name);
  if index = 0;
    return 0;
  endif;
  return payload.fields(index).amount;
end-proc;

dcl-proc nxNumber export;
  dcl-pi *n int(10);
    payload likeds(payload_t) const;
    name    varchar(40) const;
  end-pi;

  dcl-s index int(10);

  index = fieldIndex(payload: name);
  if index = 0;
    return 0;
  endif;
  // checkValue admitted at most nine digits, so the conversion cannot fail.
  return %int(payload.fields(index).value);
end-proc;

dcl-proc nxCheckScale export;
  dcl-pi *n ind;
    payload      likeds(payload_t) const;
    name         varchar(40) const;
    postingScale int(10) const;
    res          likeds(result_t);
  end-pi;

  dcl-s index int(10);

  index = fieldIndex(payload: name);
  if index > 0;
    if payload.fields(index).decimals > postingScale;
      nxFail(res: NXE_AMOUNT_SCALE: name);
      return *off;
    endif;
  endif;
  return *on;
end-proc;

dcl-proc nxJsonString export;
  dcl-pi *n varchar(1200) ccsid(*utf8);
    text like(text_t) const;
  end-pi;

  dcl-s quote varchar(1) ccsid(*utf8) inz('"');
  dcl-s backslash varchar(1) ccsid(*utf8) inz('\');
  dcl-s escaped varchar(1200) ccsid(*utf8);

  escaped = %scanrpl(backslash: backslash + backslash: text);
  escaped = %scanrpl(quote: backslash + quote: escaped);
  return quote + escaped + quote;
end-proc;

dcl-proc nxMoneyText export;
  dcl-pi *n varchar(24);
    amount like(money_t) const;
  end-pi;

  dcl-s digitText char(19);
  dcl-s whole varchar(17);
  dcl-s sign varchar(1);

  // Edit code X keeps all 19 digits, so the last two are always the decimals.
  digitText = %editc(%dec(%abs(amount) * 100: 19: 0): 'X');
  whole = %triml(%subst(digitText: 1: 17): '0');
  if whole = '';
    whole = '0';
  endif;
  if amount < 0;
    sign = '-';
  endif;
  return sign + whole + '.' + %subst(digitText: 18: 2);
end-proc;
