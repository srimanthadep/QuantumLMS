#!/usr/bin/env bash
# Deploys the latest main on the EC2 host: pull, rebuild what changed, restart, check health.
#   deploy.sh               always deploy
#   deploy.sh --if-changed  deploy only when origin/main has new commits (for a cron job)
# Run it from the repository's deploy/ folder or anywhere: it finds the repo itself.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO"

# One deploy at a time (a second push waits for the first instead of racing it).
exec 9>/tmp/quantum-lms-deploy.lock
flock -w 1800 9

git fetch --quiet origin main 2>/dev/null || git fetch --quiet
BRANCH=main
if [ "${1:-}" = "--if-changed" ] && [ "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$BRANCH" 2>/dev/null || git rev-parse "@{u}")" ]; then
  exit 0
fi

echo "==> $(date -Is) deploying"
git checkout --quiet "$BRANCH"
git pull --ff-only --quiet
echo "==> at $(git log -1 --oneline)"

cd deploy
# Keep the running images as :previous so a bad release can be rolled back (see DEPLOY_EC2.md).
for img in api media-worker web; do
  docker image inspect "quantum-lms/$img:latest" >/dev/null 2>&1 && docker tag "quantum-lms/$img:latest" "quantum-lms/$img:previous"
done

docker compose build
docker compose up -d --remove-orphans api web worker livekit

echo "==> waiting for the API to become healthy"
for i in $(seq 1 40); do
  state="$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q api)" 2>/dev/null || echo starting)"
  [ "$state" = "healthy" ] && { echo "==> healthy"; docker image prune -f >/dev/null; exit 0; }
  sleep 5
done
echo "==> API did not become healthy; last log lines:" >&2
docker compose logs --tail=40 api >&2
exit 1
