#!/usr/bin/env bash
# Puts new commits from main on this server once their tests have passed on GitHub.
#   ./auto-update.sh --install   checks every two minutes from now on
#   ./auto-update.sh             checks once
# It can look after other projects too, if they also keep a compose.yaml in deploy/:
#   ./auto-update.sh --install ~/another-project ~/one-more
#   ./auto-update.sh ~/another-project
set -euo pipefail
self=$(readlink -f "$0")
here=$(dirname "$(dirname "$self")")

if [ "${1:-}" = --install ]; then
  shift
  # The "-" lets the next project update when this one can't.
  runs=$(for project in "$here" "$@"; do echo "ExecStart=-\"$self\" \"$(readlink -f "$project")\""; done)
  sudo tee /etc/systemd/system/line-watch-update.service > /dev/null << UNIT
[Unit]
Description=Update Line Watch and its neighbours from GitHub
Wants=network-online.target
After=network-online.target docker.service

[Service]
Type=oneshot
User=$(id -un)
$runs
UNIT
  sudo tee /etc/systemd/system/line-watch-update.timer > /dev/null << UNIT
[Unit]
Description=Check GitHub for new versions

[Timer]
OnBootSec=2min
OnUnitInactiveSec=2min

[Install]
WantedBy=timers.target
UNIT
  sudo systemctl daemon-reload
  sudo systemctl enable --now line-watch-update.timer
  sudo systemctl start --no-block line-watch-update.service
  printf '%s\n' "$here" "$@"
  echo "Installed. These projects now follow main. See the log with: journalctl -u line-watch-update"
  exit 0
fi

cd "${1:-$here}"
name=$(basename "$PWD")
state=$(git rev-parse --absolute-git-dir)/auto-update
mkdir -p "$state"

exec 9> "$state/lock"
flock -n 9 || exit 0 # the last update is still building

git fetch --quiet origin main
new=$(git rev-parse origin/main)
[ "$new" = "$(cat "$state/deployed" 2> /dev/null || true)" ] && exit 0

# A version that failed here is tried again after an hour, so it can't keep the server busy.
if [ "$new" = "$(cat "$state/failed" 2> /dev/null || true)" ]; then
  [ -n "$(find "$state/failed" -mmin +60)" ] || exit 0
fi

# A project without tests on GitHub has nothing to wait for.
if git cat-file -e "$new:.github/workflows" 2> /dev/null; then
  repo=$(git remote get-url origin | sed -E 's#^.*github\.com[:/]##; s#\.git$##')
  url="https://api.github.com/repos/$repo/actions/runs?status=success&event=push&head_sha=$new"
  passed=$(curl --fail --silent --show-error --max-time 20 "$url")
  grep -qE '"total_count": *[1-9]' <<< "$passed" || exit 0 # not yet
fi

echo "$name: updating to $new"
echo "$new" > "$state/failed" # until it succeeds
git merge --ff-only --quiet "$new"
cd deploy
docker compose build --quiet # if this fails, the running version stays up
docker compose up -d
echo "$new" > "$state/deployed"
rm "$state/failed"
echo "$name: done"
