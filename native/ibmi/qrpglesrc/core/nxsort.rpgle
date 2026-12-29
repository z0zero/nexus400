**free
ctl-opt nomain
        datfmt(*iso)
        decedit('0.')
        reqprexp(*require)
        option(*srcstmt: *nodebugio)
        text('Nexus400 sorted JSON text');

/include 'qrpgleref/nxcore.rpgleinc'

// The walk compares bytes, because UTF-8 bytes sort like the characters they encode and because a
// literal of this source would first have to be converted from the job CCSID.
dcl-c TAB           9;
dcl-c LINE_FEED     10;
dcl-c RETURN_CODE   13;
dcl-c BLANK         32;
dcl-c QUOTE         34;
dcl-c COMMA         44;
dcl-c DIGIT_ZERO    48;
dcl-c DIGIT_NINE    57;
dcl-c COLON         58;
dcl-c LETTER_A      65;
dcl-c OPEN_BRACKET  91;
dcl-c BACKSLASH     92;
dcl-c CLOSE_BRACKET 93;
dcl-c SMALL_A       97;
dcl-c SMALL_B       98;
dcl-c SMALL_F       102;
dcl-c SMALL_N       110;
dcl-c SMALL_R       114;
dcl-c SMALL_T       116;
dcl-c SMALL_U       117;
dcl-c OPEN_BRACE    123;
dcl-c CLOSE_BRACE   125;

dcl-c MAX_MEMBERS   64;
dcl-c MAX_DEPTH     8;

dcl-ds member_t qualified template inz;
  start    int(10);
  length   int(10);
  nameSize int(10);
end-ds;

// The recursion works on one document, so its state is kept here.
dcl-ds input  likeds(byteDoc_t) inz(*likeds);
dcl-ds output likeds(byteDoc_t) inz(*likeds);
dcl-ds before likeds(byteDoc_t) inz(*likeds);
dcl-s position int(10);
dcl-s depth    int(10);
dcl-s failed   ind;

dcl-proc nxSortJson export;
  dcl-pi *n ind;
    source likeds(byteDoc_t) const;
    sorted likeds(byteDoc_t);
  end-pi;

  // The caller may pass one variable twice, so source is read before sorted changes.
  input = source;
  clear sorted;
  if input.length = 0 or input.length > NX_JSON_MAX;
    return *off;
  endif;
  output.length = 0;
  position = 1;
  depth = 0;
  failed = *off;
  copyValue();
  if failed;
    return *off;
  endif;
  sorted = output;
  return *on;
end-proc;

dcl-proc copyValue;
  dcl-s code int(10);

  skipBlanks();
  code = peek();
  select;
    when code = OPEN_BRACE;
      copyObject();
    when code = OPEN_BRACKET;
      copyArray();
    when code = QUOTE;
      copyString();
    other;
      copyToken();
  endsl;
end-proc;

// Members keep their place in the output until the object ends. Then they are written again in the
// order of their names. A member with a null value is dropped.
dcl-proc copyObject;
  dcl-ds members likeds(member_t) dim(MAX_MEMBERS) inz(*likeds);
  dcl-s count int(10);
  dcl-s start int(10);
  dcl-s nameSize int(10);
  dcl-s valueStart int(10);
  dcl-s base int(10);

  depth += 1;
  if depth > MAX_DEPTH;
    failed = *on;
  endif;
  base = output.length;
  position += 1;
  skipBlanks();
  dow not failed and peek() = QUOTE;
    start = output.length + 1;
    copyString();
    nameSize = output.length - start + 1;
    skipBlanks();
    if peek() <> COLON;
      failed = *on;
      leave;
    endif;
    position += 1;
    put(COLON);
    valueStart = output.length + 1;
    copyValue();
    if isNull(valueStart);
      output.length = start - 1;
    elseif count = MAX_MEMBERS;
      failed = *on;
    else;
      count += 1;
      members(count).start = start;
      members(count).length = output.length - start + 1;
      members(count).nameSize = nameSize;
    endif;
    skipBlanks();
    if peek() = COMMA;
      position += 1;
      skipBlanks();
    endif;
  enddo;
  if failed or peek() <> CLOSE_BRACE;
    failed = *on;
    return;
  endif;
  position += 1;
  depth -= 1;
  writeMembers(members: count: base);
end-proc;

dcl-proc writeMembers;
  dcl-pi *n;
    members likeds(member_t) dim(MAX_MEMBERS);
    count   int(10) const;
    base    int(10) const;
  end-pi;

  dcl-ds moved likeds(member_t) inz(*likeds);
  dcl-s index int(10);
  dcl-s place int(10);
  dcl-s offset int(10);

  for index = base + 1 to output.length;
    before.code(index) = output.code(index);
  endfor;
  for index = 2 to count;
    moved = members(index);
    place = index - 1;
    dow place >= 1;
      if not isNameLess(moved: members(place));
        leave;
      endif;
      members(place + 1) = members(place);
      place -= 1;
    enddo;
    members(place + 1) = moved;
  endfor;

  output.length = base;
  put(OPEN_BRACE);
  for index = 1 to count;
    if index > 1;
      put(COMMA);
    endif;
    for offset = 0 to members(index).length - 1;
      put(before.code(members(index).start + offset));
    endfor;
  endfor;
  put(CLOSE_BRACE);
end-proc;

// Compares two names without their quotes. A name sorts before every longer name it begins.
dcl-proc isNameLess;
  dcl-pi *n ind;
    left  likeds(member_t) const;
    right likeds(member_t) const;
  end-pi;

  dcl-s offset int(10);
  dcl-s leftCode int(10);
  dcl-s rightCode int(10);

  for offset = 1 to %min(left.nameSize: right.nameSize) - 2;
    leftCode = before.code(left.start + offset);
    rightCode = before.code(right.start + offset);
    if leftCode <> rightCode;
      return (leftCode < rightCode);
    endif;
  endfor;
  return (left.nameSize < right.nameSize);
end-proc;

dcl-proc isNull;
  dcl-pi *n ind;
    start int(10) const;
  end-pi;

  // Among the values of JSON only the literal null begins with an n.
  if failed or start > output.length;
    return *off;
  endif;
  return (output.code(start) = SMALL_N);
end-proc;

dcl-proc copyArray;
  dcl-s first ind inz(*on);

  depth += 1;
  if depth > MAX_DEPTH;
    failed = *on;
  endif;
  put(OPEN_BRACKET);
  position += 1;
  skipBlanks();
  dow not failed and peek() <> CLOSE_BRACKET;
    if not first;
      put(COMMA);
    endif;
    first = *off;
    copyValue();
    skipBlanks();
    if peek() = COMMA;
      position += 1;
      skipBlanks();
    elseif peek() <> CLOSE_BRACKET;
      failed = *on;
    endif;
  enddo;
  position += 1;
  depth -= 1;
  put(CLOSE_BRACKET);
end-proc;

// A number, true, false or null, as it was sent.
dcl-proc copyToken;
  dcl-s start int(10);
  dcl-s code int(10);

  start = position;
  code = peek();
  dow code > BLANK and code <> COMMA and code <> CLOSE_BRACE and code <> CLOSE_BRACKET;
    put(code);
    position += 1;
    code = peek();
  enddo;
  if position = start;
    failed = *on;
  endif;
end-proc;

// Every character has one spelling in the output: an escape only where JSON requires one.
dcl-proc copyString;
  dcl-s code int(10);

  put(QUOTE);
  position += 1;
  code = peek();
  dow not failed and code <> QUOTE;
    if code < BLANK;
      failed = *on;
    elseif code = BACKSLASH;
      copyEscape();
    else;
      put(code);
      position += 1;
    endif;
    code = peek();
  enddo;
  put(QUOTE);
  position += 1;
end-proc;

dcl-proc copyEscape;
  dcl-s code int(10);
  dcl-s low int(10);

  position += 1;
  code = peek();
  position += 1;
  select;
    when code = SMALL_U;
      code = readHex();
      if code >= 56320 and code <= 57343;
        // The second half of a character without the first.
        failed = *on;
        return;
      endif;
      if code >= 55296 and code <= 56319;
        // A character beyond the basic plane is sent as two escapes.
        if peek() <> BACKSLASH;
          failed = *on;
          return;
        endif;
        position += 2;
        low = readHex();
        if low < 56320 or low > 57343;
          failed = *on;
          return;
        endif;
        code = 65536 + (code - 55296) * 1024 + low - 56320;
      endif;
      putCharacter(code);
    when code = SMALL_B or code = SMALL_F or code = SMALL_N or code = SMALL_R or code = SMALL_T
         or code = QUOTE or code = BACKSLASH;
      put(BACKSLASH);
      put(code);
    other;
      put(code);
  endsl;
end-proc;

// Reads four hexadecimal digits.
dcl-proc readHex;
  dcl-pi *n int(10) end-pi;

  dcl-s index int(10);
  dcl-s code int(10);
  dcl-s value int(10);

  for index = 1 to 4;
    code = peek();
    position += 1;
    select;
      when code >= DIGIT_ZERO and code <= DIGIT_NINE;
        value = value * 16 + code - DIGIT_ZERO;
      when code >= LETTER_A and code < LETTER_A + 6;
        value = value * 16 + code - LETTER_A + 10;
      when code >= SMALL_A and code < SMALL_A + 6;
        value = value * 16 + code - SMALL_A + 10;
      other;
        failed = *on;
    endsl;
  endfor;
  return value;
end-proc;

dcl-proc putCharacter;
  dcl-pi *n;
    code int(10) const;
  end-pi;

  select;
    when code = 8;
      putEscape(SMALL_B);
    when code = TAB;
      putEscape(SMALL_T);
    when code = LINE_FEED;
      putEscape(SMALL_N);
    when code = 12;
      putEscape(SMALL_F);
    when code = RETURN_CODE;
      putEscape(SMALL_R);
    when code = QUOTE or code = BACKSLASH;
      putEscape(code);
    when code < BLANK;
      putEscape(SMALL_U);
      put(DIGIT_ZERO);
      put(DIGIT_ZERO);
      put(DIGIT_ZERO + %div(code: 16));
      putHexDigit(%rem(code: 16));
    when code < 128;
      put(code);
    when code < 2048;
      put(192 + %div(code: 64));
      put(128 + %rem(code: 64));
    when code < 65536;
      put(224 + %div(code: 4096));
      put(128 + %rem(%div(code: 64): 64));
      put(128 + %rem(code: 64));
    other;
      put(240 + %div(code: 262144));
      put(128 + %rem(%div(code: 4096): 64));
      put(128 + %rem(%div(code: 64): 64));
      put(128 + %rem(code: 64));
  endsl;
end-proc;

dcl-proc putEscape;
  dcl-pi *n;
    letter int(10) const;
  end-pi;

  put(BACKSLASH);
  put(letter);
end-proc;

dcl-proc putHexDigit;
  dcl-pi *n;
    value int(10) const;
  end-pi;

  if value < 10;
    put(DIGIT_ZERO + value);
  else;
    put(SMALL_A + value - 10);
  endif;
end-proc;

dcl-proc put;
  dcl-pi *n;
    code int(10) const;
  end-pi;

  if output.length >= NX_JSON_MAX;
    failed = *on;
    return;
  endif;
  output.length += 1;
  output.code(output.length) = code;
end-proc;

// The byte at the current position. Zero, which no JSON text holds, stands for the end.
dcl-proc peek;
  dcl-pi *n int(10) end-pi;

  if position > input.length;
    return 0;
  endif;
  return input.code(position);
end-proc;

dcl-proc skipBlanks;
  dcl-s code int(10);

  code = peek();
  dow code = BLANK or code = TAB or code = LINE_FEED or code = RETURN_CODE;
    position += 1;
    code = peek();
  enddo;
end-proc;
