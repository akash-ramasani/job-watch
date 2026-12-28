#!/bin/bash
# Put an image into service: /opt/jobwatch/box/deploy.sh <image>
# Called by /opt/jobwatch/run-deploy.sh (which pulled the image and copied this folder out of it).
#   1. settings from the parameter store, compose.yml and Caddyfile from the image
#   2. database migrations
#   3. the new api beside the old one; when it is healthy the old one drains and stops
#   4. the worker (the new one takes the lock when the old one has let go)
set -euo pipefail
IMAGE="$1"
REGION=us-west-2
cd /opt/jobwatch

aws ssm get-parameter --region "$REGION" --name /jobwatch/prod/config/env --query Parameter.Value --output text > app.env.new
mv app.env.new app.env
# A Caddyfile that does not parse stops the deploy here, before anything on the server has changed.
docker run --rm -v /opt/jobwatch/box/Caddyfile:/etc/caddy/Caddyfile:ro public.ecr.aws/docker/library/caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>caddy-validate.log \
  || { echo "the new Caddyfile is not valid; nothing was changed"; tail -5 caddy-validate.log; exit 1; }
cp box/compose.yml compose.yml
caddy_changed=1; cmp -s box/Caddyfile Caddyfile && caddy_changed=0
# Written in place: the running caddy container has this very file mounted.
[ "$caddy_changed" = 1 ] && cat box/Caddyfile > Caddyfile

ACTIVE=""; IMAGE_A=""; IMAGE_B=""
[ -f images.env ] && . ./images.env
if [ "$ACTIVE" = a ]; then new=b; old=a; else new=a; old=b; fi
[ -z "$ACTIVE" ] && old=""
if [ "$new" = a ]; then IMAGE_A="$IMAGE"; IMAGE_B="${IMAGE_B:-$IMAGE}"; else IMAGE_B="$IMAGE"; IMAGE_A="${IMAGE_A:-$IMAGE}"; fi
write_images() { printf 'IMAGE_A=%s\nIMAGE_B=%s\nIMAGE_WORKER=%s\nACTIVE=%s\n' "$IMAGE_A" "$IMAGE_B" "$1" "$2" > images.env; }
write_images "${IMAGE_WORKER:-$IMAGE}" "$ACTIVE"
dc() { docker compose --env-file images.env "$@"; }

echo "== migrations"
docker run --rm --env-file app.env "$IMAGE" node server/migrate.mjs

echo "== caddy"
dc up -d --no-deps caddy
[ "$caddy_changed" = 1 ] && { sleep 1; dc exec -T caddy caddy reload --config /etc/caddy/Caddyfile || dc restart caddy; }

echo "== api-$new"
dc up -d --no-deps --force-recreate "api-$new"
for i in $(seq 1 60); do
  state=$(docker inspect -f '{{.State.Health.Status}}' "jobwatch-api-$new" 2>/dev/null || echo none)
  [ "$state" = healthy ] && break
  [ "$i" = 60 ] && { echo "api-$new did not become healthy; the old one keeps serving"; docker logs --tail 30 "jobwatch-api-$new" 2>&1 || true; dc rm -sf "api-$new"; exit 1; }
  sleep 1
done
write_images "${IMAGE_WORKER:-$IMAGE}" "$new"
if [ -n "$old" ]; then
  echo "== draining api-$old"
  dc stop "api-$old"
  dc rm -f "api-$old" >/dev/null
fi

echo "== worker"
write_images "$IMAGE" "$new"
dc up -d --no-deps --force-recreate worker

docker image prune -af --filter "until=72h" >/dev/null 2>&1 || true
echo "== done: $IMAGE is serving as api-$new"
docker ps --format '{{.Names}}\t{{.Status}}'
