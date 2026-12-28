# JobWatch on AWS: one image, two commands (api and worker). arm64.
#   docker build --build-arg GIT_SHA=$(git rev-parse HEAD) -t jobwatch .
# Built and pushed by .github/workflows/deploy.yml. The server's own files (infra/box) travel inside it, so
# what runs on the server is versioned with the code.
FROM public.ecr.aws/docker/library/node:22-bookworm-slim

# pg_dump 18 for the weekly dump (Debian's own client is older than the database), and Amazon's RDS certificates.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-18 \
 && curl -fsSL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o /etc/ssl/certs/rds-global-bundle.pem \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Tectonic (LaTeX) with its cache warmed by the resume template's warm-up document: resume PDFs compile with
# no download at run time. The same installer the Cloud Functions build uses.
COPY functions/lib/tectonicInstall.cjs functions/lib/tectonicInstall.cjs
COPY functions/scripts/tectonic-warmup.tex functions/scripts/tectonic-warmup.tex
RUN node -e "require('./functions/lib/tectonicInstall.cjs').installTectonic('/opt/tectonic').then(() => process.exit(0), (e) => { console.error(e); process.exit(1); })" \
 && chown -R node:node /opt/tectonic

COPY server/package.json server/package-lock.json server/
RUN cd server && npm ci --omit=dev --no-audit --no-fund

COPY server server
# The status page (/health in a browser) uses the website's own fonts and icon.
COPY src/app/fonts/InstrumentSans-Latin.woff2 server/assets/instrument-sans.woff2
COPY src/app/fonts/JetBrainsMono-Latin.woff2 server/assets/jetbrains-mono.woff2
COPY public/favicon.svg server/assets/favicon.svg
COPY infra/box box

ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA NODE_ENV=production TECTONIC_DIR=/opt/tectonic PORT=8080
USER node
EXPOSE 8080
CMD ["node", "server/api.mjs"]
