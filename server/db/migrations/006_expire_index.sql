-- outside a transaction
-- The expiry job looked for expired documents by reading the whole table, three times every five minutes (once
-- for each collection name). This index holds the rows that have an expiry time, in the order of that time, so a
-- pass reads only what has expired (server/lib/ttl.mjs).
drop index concurrently if exists docs_expire;
create index concurrently docs_expire on docs ((fs_num(meta -> 'expireAt'))) where meta ? 'expireAt';
