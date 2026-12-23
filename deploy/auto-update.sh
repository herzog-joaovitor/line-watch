#!/usr/bin/env bash
# Puts new commits from main on this server once their tests have passed on GitHub.
#   ./auto-update.sh --install   checks every two minutes from now on
#   ./auto-update.sh             checks once
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

if [ "${1:-}" = --install ]; then
  sudo tee /etc/systemd/system/line-watch-update.service > /dev/null << UNIT
[Unit]
Description=Update Line Watch from GitHub
Wants=network-online.target
After=network-online.target docker.service

[Service]
Type=oneshot
User=$(id -un)
ExecStart="$PWD/auto-update.sh"
UNIT
  sudo tee /etc/systemd/system/line-watch-update.timer > /dev/null << UNIT
[Unit]
Description=Check for a new version of Line Watch

[Timer]
OnBootSec=2min
OnUnitInactiveSec=2min

[Install]
WantedBy=timers.target
UNIT
  sudo systemctl daemon-reload
  sudo systemctl enable --now line-watch-update.timer
  sudo systemctl start --no-block line-watch-update.service
  echo "Installed. This server now follows main. See its log with: journalctl -u line-watch-update"
  exit 0
fi

exec 9> .auto-update.lock
flock -n 9 || exit 0 # the last update is still building

git fetch --quiet origin main
new=$(git rev-parse origin/main)
[ "$new" = "$(cat .deployed 2> /dev/null || true)" ] && exit 0

repo=$(git remote get-url origin | sed -E 's#^.*github\.com[:/]##; s#\.git$##')
url="https://api.github.com/repos/$repo/actions/workflows/ci.yml/runs?status=success&head_sha=$new"
passed=$(curl --fail --silent --show-error --max-time 20 "$url")
grep -qE '"total_count": *[1-9]' <<< "$passed" || exit 0 # not yet

echo "Updating to $new"
git merge --ff-only --quiet "$new"
docker compose up -d --build --wait
echo "$new" > .deployed
echo "Done"
