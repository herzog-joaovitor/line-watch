# Deployment

The [demo](https://linewatch.joaovitor-herzog.com) runs on one server with Docker, behind Cloudflare.

```mermaid
flowchart LR
    B[Browser] -->|HTTPS and WebSocket| C[Cloudflare]
    C -->|tunnel| A[App]
    subgraph Any server with Docker
        A --- D[(PostgreSQL)]
    end
```

The server opens no ports for this project and needs no certificate: a `cloudflared` container
connects out to Cloudflare, and visitors come in through that connection.

## Setting it up

It needs Docker with Compose, about 1 GB of memory to spare, and permission to send UDP to port 7844,
which the tunnel uses.

1. In the Cloudflare dashboard, create a tunnel under Networking > Tunnels. Give it a public hostname
   that points to `http://app:8080`.
2. On the server:

   ```bash
   git clone https://github.com/herzog-joaovitor/line-watch.git
   ./line-watch/deploy/setup.sh
   ```

The script makes up a database password, asks for the tunnel token, saves both in `deploy/.env` (which only
your user can read), starts everything and turns on [automatic updates](#updating-by-itself), which asks for
`sudo`. Running it again is safe: it only asks for what is missing.

It can also run without questions, for example from another script: put the token in `TUNNEL_TOKEN`. Its tests
are in `setup.test.ts`, and CI starts this Compose file, without the tunnel, on every push.

## Updating by itself

Every commit on `main` goes live by itself a few minutes after its tests pass on GitHub. The setup script turns
this on, and so does:

```bash
./line-watch/deploy/auto-update.sh --install
```

It adds a systemd timer that checks every two minutes, so it needs `sudo`. A commit whose tests fail is
never put online. `journalctl -u line-watch-update` shows what it did, and
`sudo systemctl disable --now line-watch-update.timer` stops it.

A check takes a fraction of a second, and only a new version is built. If it can't be built, the one that is
running stays up, and the server tries again an hour later.

The same task can update other projects on the server that keep their `compose.yaml` in `deploy/`. Name them
all each time: `./line-watch/deploy/auto-update.sh --install ~/another-project`.

## Operating it

Run these in `deploy/`:

| Task                           | Command                                    |
| ------------------------------ | ------------------------------------------ |
| See what is running            | `docker compose ps`                        |
| Follow the logs                | `docker compose logs -f app tunnel`        |
| Update by hand                 | `git pull && docker compose up -d --build` |
| Stop it                        | `docker compose stop`                      |
| Remove it and **all its data** | `docker compose down --volumes`            |

- After a crash or a server restart, everything starts again by itself. Browsers reconnect, and each
  factory carries on where it stopped.
- An update to a version that stores factories differently gives visitors a new factory.
- There is nothing to back up. Factories are deleted a day after their last visit.

## Settings

| Variable                  | Default           | Meaning                                                                              |
| ------------------------- | ----------------- | ------------------------------------------------------------------------------------ |
| `DATABASE_URL`            |                   | PostgreSQL address. Required.                                                        |
| `PORT`, `HOST`            | `8080`, `0.0.0.0` | Where the server listens.                                                            |
| `MAX_PLANTS`              | `200`             | Factories open at once. Past that, new visitors are asked to wait.                   |
| `PLANTS_PER_MINUTE`       | `10`              | New factories per visitor address.                                                   |
| `CONNECTIONS_PER_ADDRESS` | `40`              | Live connections per visitor address.                                                |
| `ADDRESS_HEADER`          |                   | Header with the visitor's address. Set it only behind a proxy that always writes it. |
