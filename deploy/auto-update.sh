#!/usr/bin/env bash
# Puts new commits from main on this server once their tests have passed on GitHub.
#   ./auto-update.sh --install   checks every two minutes from now on
#   ./auto-update.sh             checks once
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

if [ "${1:-}" = --install ]; then
  line="*/2 * * * * $PWD/auto-update.sh >> $PWD/auto-update.log 2>&1"
  { crontab -l 2> /dev/null | grep -vF "$PWD/auto-update.sh" || true; echo "$line"; } | crontab -
  echo "Installed. This server now follows main. Its log is $PWD/auto-update.log"
fi

exec 9> .auto-update.lock
flock -n 9 || exit 0 # the last update is still building

git fetch --quiet origin main
new=$(git rev-parse origin/main)
[ "$new" = "$(cat .deployed 2> /dev/null || true)" ] && exit 0

repo=$(git remote get-url origin | sed -E 's#^.*github\.com[:/]##; s#\.git$##')
runs="https://api.github.com/repos/$repo/actions/workflows/ci.yml/runs?status=success&head_sha=$new"
curl --fail --silent --max-time 20 "$runs" | grep -qE '"total_count": *[1-9]' || exit 0 # not yet

echo "$(date -Is) updating to $new"
git merge --ff-only --quiet "$new"
docker compose up -d --build --wait
echo "$new" > .deployed
echo "$(date -Is) done"
