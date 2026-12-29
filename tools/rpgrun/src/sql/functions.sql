-- Functions of the stand-in for behaviour of Db2 for i that PostgreSQL does not have. Used only by rpgrun.
--
-- Character data of the schema is of type bpchar without a length: its comparisons, unique keys and groups ignore
-- trailing blanks, as Db2 for i pads the shorter operand, and it keeps the blanks that were stored.
-- SQLSTATE XRUN1 means "outside the interpreted subset" and stops the run. It is never an answer to the program.
create schema db2;

-- The characters as stored. A cast to text would drop trailing blanks.
create function db2.raw(x bpchar) returns text language sql immutable strict
as $$ select convert_from(bpcharsend(x), 'UTF8') $$;
create function db2.raw(x text) returns text language sql immutable strict
as $$ select x $$;

-- Storage assignment to CHAR(n) and VARCHAR(n), where n counts bytes. Only blanks may be cut off. Characters that
-- the job CCSID cannot hold become the substitution character.
create function db2.fit(x bpchar, n integer, ccsid integer) returns bpchar language plpgsql immutable strict
as $$
declare
  v text := db2.raw(x);
begin
  if ccsid <> 1208 then
    v := regexp_replace(v, '[^\x01-\xff]', chr(26), 'g');
    if char_length(v) <= n then return v::bpchar; end if;
    if char_length(rtrim(v, ' ')) <= n then return left(v, n)::bpchar; end if;
  else
    if octet_length(v) <= n then return v::bpchar; end if;
    if octet_length(rtrim(v, ' ')) <= n then return rpad(rtrim(v, ' '), char_length(v) - (octet_length(v) - n))::bpchar; end if;
  end if;
  raise exception 'Value is longer than % bytes', n using errcode = '22001';
end $$;
create function db2.fit(x text, n integer, ccsid integer) returns text language plpgsql immutable strict
as $$
begin
  if octet_length(x) <= n then return x; end if;
  raise exception 'Value is longer than % bytes', n using errcode = '22001';
end $$;

-- A key whose byte order is the order of CCSID 37. The two marks are the characters in that order and their ranks.
create function db2.ebcdic(x bpchar) returns text language sql immutable strict
as $$ select translate(rtrim(db2.raw(x), ' '), @EBCDIC@, @RANKS@) collate "C" $$;

-- Items an SQL/JSON path selects, in the text of the document. The type json keeps that text.
create function db2.json_items(doc text, path text) returns setof json language plpgsql immutable strict
as $$
declare
  items json[] := array[doc::json];
  found json[];
  item json;
  rest text;
  step text[];
begin
  if path !~ '^(lax )?\$' then raise exception 'JSON path % is outside the interpreted subset', path using errcode = 'XRUN1'; end if;
  rest := regexp_replace(path, '^(lax )?\$', '');
  while rest <> '' loop
    found := array[]::json[];
    step := regexp_match(rest, '^\.(?:([A-Za-z_][A-Za-z0-9_]*)|"([^"\\]+)")');
    if step is not null then
      foreach item in array items loop
        if json_typeof(item) = 'object' then
          item := item -> coalesce(step[1], step[2]);
          if item is not null then found := found || item; end if;
        elsif json_typeof(item) = 'array' then
          -- The lax mode opens an array in front of a member name.
          found := found || array(select e -> coalesce(step[1], step[2]) from json_array_elements(item) as e
                                   where json_typeof(e) = 'object' and e -> coalesce(step[1], step[2]) is not null);
        end if;
      end loop;
      rest := regexp_replace(rest, '^\.(?:[A-Za-z_][A-Za-z0-9_]*|"[^"\\]+")', '');
    elsif rest like '[*]%' then
      foreach item in array items loop
        if json_typeof(item) = 'array' then found := found || array(select e from json_array_elements(item) as e); else found := found || item; end if;
      end loop;
      rest := substr(rest, 4);
    elsif rest ~ '^\[\d+\]' then
      -- The lax mode takes a value that is no array as an array of one element.
      step := regexp_match(rest, '^\[(\d+)\]');
      foreach item in array items loop
        if json_typeof(item) = 'array' then item := item -> step[1]::integer; elsif step[1]::integer > 0 then item := null; end if;
        if item is not null then found := found || item; end if;
      end loop;
      rest := regexp_replace(rest, '^\[\d+\]', '');
    else
      raise exception 'JSON path % is outside the interpreted subset', path using errcode = 'XRUN1';
    end if;
    items := found;
  end loop;
  return query select unnest(items);
end $$;

-- Exactly one item, or null after the ON EMPTY clause.
create function db2.json_item(doc text, path text, on_empty text) returns json language plpgsql immutable
as $$
declare
  items json[];
begin
  if doc is null or path is null then return null; end if;
  items := array(select db2.json_items(doc, path));
  if cardinality(items) > 1 then raise exception 'JSON path % selects more than one item', path using errcode = '22034'; end if;
  if cardinality(items) = 0 and on_empty = 'ERROR' then raise exception 'JSON path % selects nothing', path using errcode = '22035'; end if;
  return items[1];
end $$;

create function db2.json_query(doc text, path text, bytes integer, on_empty text, on_error text) returns bpchar language plpgsql immutable
as $$
declare
  v text;
begin
  v := btrim(db2.json_item(doc, path, on_empty)::text, E' \t\r\n');
  if octet_length(v) > bytes then raise exception 'JSON value is longer than % bytes', bytes using errcode = '22001'; end if;
  return v::bpchar;
exception
  when sqlstate 'XRUN1' then raise;
  when data_exception then
    if on_error = 'ERROR' then raise; end if;
    return case on_error when 'EMPTY ARRAY' then '[]' when 'EMPTY OBJECT' then '{}' end;
end $$;

create function db2.json_value(doc text, path text, bytes integer, on_empty text, on_error text) returns bpchar language plpgsql immutable
as $$
declare
  item json;
  v text;
begin
  item := db2.json_item(doc, path, on_empty);
  if json_typeof(item) in ('object', 'array') then raise exception 'JSON value is not a scalar' using errcode = '2203F'; end if;
  v := item #>> '{}';
  if octet_length(v) > bytes then raise exception 'JSON value is longer than % bytes', bytes using errcode = '22001'; end if;
  return v::bpchar;
exception
  when sqlstate 'XRUN1' then raise;
  when data_exception then
    if on_error = 'ERROR' then raise; end if;
    return null;
end $$;

create function db2.json_integer(doc text, path text, on_empty text, on_error text) returns integer language plpgsql immutable
as $$
begin
  return trunc(db2.raw(db2.json_value(doc, path, 100, on_empty, 'ERROR'))::numeric)::integer;
exception
  when sqlstate 'XRUN1' then raise;
  when data_exception then
    if on_error = 'ERROR' then raise; end if;
    return null;
end $$;

-- Rows of JSON_TABLE. An error in the document or the path gives no rows unless ERROR ON ERROR says otherwise.
create function db2.json_rows(doc text, path text, on_error text) returns table (n bigint, item json) language plpgsql immutable
as $$
begin
  if doc is null then return; end if;
  return query select t.o, t.j from db2.json_items(doc, path) with ordinality as t(j, o);
exception
  when sqlstate 'XRUN1' then raise;
  when data_exception then
    if on_error = 'ERROR' then raise; end if;
    return;
end $$;
