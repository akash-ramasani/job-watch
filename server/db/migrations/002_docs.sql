-- Documents: Firestore's data as it is, one row per document (server/compat/firestore.cjs). The move brings the
-- functions over unchanged on these; collections become proper tables later, one at a time.
create table docs (
  path       text primary key,           -- users/<uid>/jobs/<jobId>
  parent     text not null,              -- users/<uid>/jobs   (the collection)
  id         text not null,              -- <jobId>
  data       jsonb not null,             -- a time is {"$ts": microseconds}, bytes are {"$bytes": base64}
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index docs_parent on docs (parent, id collate "C");

-- Firestore orders and compares values by type first (null, boolean, number, time, text, bytes, list, map), then by
-- value. These three give a stored value's type rank, its number and its text; queries sort and filter on them.
create function fs_rank(v jsonb) returns int language sql immutable parallel safe as $$
  select case
    when v is null then null
    when jsonb_typeof(v) = 'null' then 0
    when jsonb_typeof(v) = 'boolean' then 1
    when jsonb_typeof(v) = 'number' then 2
    when jsonb_typeof(v) = 'string' then 4
    when jsonb_typeof(v) = 'array' then 9
    when v ? '$ts' then 3
    when v ? '$num' then 2
    when v ? '$bytes' then 5
    else 10 end $$;
create function fs_num(v jsonb) returns numeric language sql immutable parallel safe as $$
  select case jsonb_typeof(v)
    when 'number' then (v #>> '{}')::numeric
    when 'boolean' then case when v = 'true'::jsonb then 1 else 0 end
    when 'object' then (v ->> '$ts')::numeric
    else null end $$;
create function fs_str(v jsonb) returns text language sql immutable parallel safe as $$
  select case jsonb_typeof(v) when 'string' then v #>> '{}' when 'object' then v ->> '$bytes' else null end $$;
