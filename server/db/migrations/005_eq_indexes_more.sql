-- outside a transaction
-- As 004, for the company's name and the status of an application, and for a score's signature: the scorer asks,
-- before every AI call, whether the same posting was scored under another id, and that read every one of the
-- person's score rows (about 50,000). The signature is now also a top-level field of a score (`sig`).
drop index concurrently if exists docs_eq_company_name;
create index concurrently docs_eq_company_name on docs (parent, (meta ->> 'companyName')) where meta ? 'companyName';
drop index concurrently if exists docs_eq_status;
create index concurrently docs_eq_status on docs (parent, (meta ->> 'status')) where meta ? 'status';
drop index concurrently if exists docs_eq_sig;
create index concurrently docs_eq_sig on docs (parent, (meta ->> 'sig')) where meta ? 'sig';
