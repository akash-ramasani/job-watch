// Docker's health check for an api container: is it up and not draining?
try {
  const res = await fetch(`http://127.0.0.1:${process.env.PORT || 8080}/health/live`, { signal: AbortSignal.timeout(2000) });
  process.exit(res.ok ? 0 : 1);
} catch {
  process.exit(1);
}
