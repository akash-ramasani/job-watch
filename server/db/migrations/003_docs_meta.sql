-- Filtering and sorting a collection read every document whole (4,971 applications: 0.8 s, measured 2026-12-27),
-- because a document's fields are stored compressed, out of line. `meta` is the document's top-level fields with
-- anything over 256 bytes replaced by a marker; it stays in the row, so a query looks only at what it filters on.
-- fs_top() gives a top-level field from `meta`, going to the whole document only where the marker says so.
create function fs_meta(d jsonb) returns jsonb language sql immutable parallel safe as $$
  select coalesce(jsonb_object_agg(e.key, case when pg_column_size(e.value) <= 256 then e.value else '{"$big":true}'::jsonb end), '{}'::jsonb)
    from jsonb_each(d) e $$;
create function fs_top(meta jsonb, data jsonb, f text) returns jsonb language sql immutable parallel safe as $$
  select case when meta -> f = '{"$big":true}'::jsonb then data -> f else meta -> f end $$;
alter table docs add column meta jsonb generated always as (fs_meta(data)) stored;
