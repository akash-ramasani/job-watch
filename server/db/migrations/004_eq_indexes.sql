-- outside a transaction
-- Built "concurrently": the table stays open for writing while each index is made (a plain "create index" inside
-- the file's transaction would hold every write to docs until the whole file was done). The runner
-- (server/migrate.mjs) runs a file that starts with the line above one statement at a time, and each index is
-- dropped first so that a file stopped half-way can be run again.
-- A lookup by a field's value read every document of its collection: the only index besides the primary key
-- was (parent, id). The lookups made for every application are by a job's board id, a form's key and a job's id
-- (functions/lib/apply, functions/index.js): 35,000 job rows read one to four times an application, and a
-- person's whole history three to five times. These indexes hold only the rows that have the field. The data
-- layer (server/compat/firestore.cjs, INDEXED_EQ) adds a condition in these words to such a query.
drop index concurrently if exists docs_eq_external_id;
create index concurrently docs_eq_external_id on docs (parent, (meta ->> 'externalId')) where meta ? 'externalId';
drop index concurrently if exists docs_eq_form_key;
create index concurrently docs_eq_form_key on docs (parent, (meta ->> 'formKey')) where meta ? 'formKey';
drop index concurrently if exists docs_eq_job_id;
create index concurrently docs_eq_job_id on docs (parent, (meta ->> 'jobId')) where meta ? 'jobId';
