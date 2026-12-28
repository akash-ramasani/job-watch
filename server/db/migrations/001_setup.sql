-- The setup's own tables (docs/aws-setup-plan.md). The application's schema arrives with Phase 2.

-- Proof that the application role can write and read.
create table setup_check (
  id         bigserial primary key,
  note       text not null,
  created_at timestamptz not null default now()
);

-- Work for the worker: in place of queues and database triggers (docs/aws-migration-plan.md, section 3.3).
create table tasks (
  id           bigserial primary key,
  kind         text not null,
  key          text not null,               -- one live task per (kind, key); a second enqueue is a no-op
  payload      jsonb not null default '{}',
  run_at       timestamptz not null default now(),
  attempts     smallint not null default 0, -- a task that has failed 5 times stays here with its error
  locked_until timestamptz,
  last_error   text,
  created_at   timestamptz not null default now(),
  unique (kind, key)
);
create index tasks_due on tasks (run_at, id);

-- The worker is woken in the same transaction that makes the task, whoever inserts it.
create function tasks_notify() returns trigger language plpgsql as $$
begin
  perform pg_notify('tasks', new.kind);
  return new;
end $$;
create trigger tasks_notify after insert on tasks for each row execute function tasks_notify();

-- Small facts a process keeps between runs (the last weekly dump, each process's last sign of life).
create table kv (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
