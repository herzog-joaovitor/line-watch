#!/usr/bin/env bash
# Sets up and starts everything. Safe to run again: it keeps the settings it already has.
set -euo pipefail
cd "$(dirname "$0")"
umask 077 # .env holds secrets
touch .env

has() { grep -q "^$1=." .env; }
save() { # name, value
  local rest
  rest=$(grep -v "^$1=" .env || true)
  printf '%s\n%s=%s\n' "$rest" "$1" "$2" | sed '/^$/d' > .env.new
  mv .env.new .env
}

has DB_PASSWORD || save DB_PASSWORD "$(openssl rand -hex 24)"
while ! has TUNNEL_TOKEN; do
  read -rsp "Tunnel token (it won't show as you paste): " token < /dev/tty
  echo
  save TUNNEL_TOKEN "${token##* }" # the whole install command also works: the token is its last word
done

docker compose up -d --build --wait
docker compose ps
