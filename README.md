# Line Watch

[![CI](https://github.com/herzog-joaovitor/line-watch/actions/workflows/ci.yml/badge.svg)](https://github.com/herzog-joaovitor/line-watch/actions/workflows/ci.yml)

**[Try the live demo](https://linewatch.joaovitor-herzog.com)** · [Leia em português](README.pt-BR.md)

When one machine on a production line fails, the whole line stops, and it loses money until somebody finds
out which machine to fix. **Line Watch names that machine within seconds, so nobody has to search for it.**

It is a live control room for a small simulated bottling line that you are invited to break. Overheat a
machine, jam it or cut its signal. An alarm goes up, you repair it, and a report shows what it cost.

![The pasteurizer overheating: its machine and readings are red while the rest of the screen stays grey](docs/images/alarm-en.jpg)

The factory, its machines and its readings are simulated. Every visitor gets their own.

## What it saves

![The search Line Watch avoids: three machines to check, with the money lost growing at each one](docs/images/savings-en.jpg)

This line makes 40 bottles a minute worth R$2.40 each, so every stopped minute costs **R$96**. Without
monitoring, somebody sees that no bottles come out and walks back from the end of the line, checking each
machine. If the pasteurizer failed, that is three machines:

> 3 machines × 2 minutes × R$96 = **R$576 saved on one stop**, or about R$27,600 a year at four stops a month

The two minutes and the four stops are assumptions, not measurements, and the app lets you change both. The
repair itself takes just as long either way, so it isn't counted as a saving.

## What to try

1. **Overheat the pasteurizer.** React fast and it is fixed before any production is lost. The alarm goes up after three readings over the limit. Machines before
   it fill up with bottles and machines after it run out, but only the one that failed raises an alarm.
2. **Cut the capper's signal.** The screen says what it no longer knows. Reconnect it, and the readings
   it saved meanwhile fill the gap in the chart.
3. **Open it on your phone too.** Both screens show the same factory. Switch one to manager to send a
   technician, change limits and sign off reports, which an operator can't do.
4. **Reload the page.** The factory carries on where it was.

## How it works

```mermaid
flowchart LR
    subgraph Server
        S[Simulated machines] --> G[Gateways<br>keep readings while offline]
        G --> M[Monitoring<br>fixed alarm rules]
        M --> H[Live factories]
    end
    H <-->|WebSocket| B[Browsers]
    H -->|batches| P[(PostgreSQL)]
```

- **The monitoring only knows what the machines send.** The simulator and the monitoring are separate, so
  a lost signal really does leave the monitoring blind until the readings arrive.
- **Late readings are judged by when they were measured.** A problem that happened while the signal was
  down gets its real start time. Repeated readings are recognised by their number and dropped.
- **One failure, one alarm.** Machines waiting for a broken neighbour are shown as waiting, not as broken.
- **People come before the database.** Changes reach every screen first and are saved right after. If the
  database goes away, the factory keeps running and saves everything once it is back.
- **The server decides who may do what.** The two roles have different keys, and every action is logged.
- **Colour means trouble.** As in real control rooms, the screen stays grey while all is well. Alarms are
  red with a triangle, and lost signals are blue with a broken circle, so colour is never the only clue.
- **The report is written by code, not AI**, so it can only state what was recorded.
  The saving is an estimate, and is labelled as one.

[Architecture](docs/architecture.md) explains these in more detail.

## Measured results

200 factories open at once with two screens each, all of them breaking and repairing machines, for 30
seconds. Server, database and test ran together on one development computer, so there is no internet
delay in these numbers:

| Measure                                            | Result                 |
| -------------------------------------------------- | ---------------------- |
| From one person's action to the other's connection | 4 ms median, 17 ms p99 |
| Live connections                                   | 400, none dropped      |
| Readings stored                                    | 211,450, none missing  |
| Server use                                         | 7% of one core, 228 MB |

Run it yourself with `npm run build && npm run load`.

## Running it

With Docker, on http://localhost:8080:

```bash
docker compose up --build
```

For development you only need Node.js 24 or later. A temporary PostgreSQL starts by itself:

```bash
npm install
npm run dev     # http://localhost:5173
```

## Tests

```bash
npm test                                            # rules, server and database
npx playwright install chromium                     # once
npm run build && npm run e2e                        # the whole app in a browser
```

- The alarm rules run on a fake clock, so hours of factory time take milliseconds.
- The server tests use a real PostgreSQL and real WebSockets. One of them keeps cutting the database
  connections in the middle of saving and checks that no reading is lost.
- The browser tests cover the full repair, two people sharing a factory, dropped connections, a phone in
  Portuguese, and accessibility.

## Built with

TypeScript, Node.js, Fastify, PostgreSQL, React, Three.js, Vitest, Playwright and Docker.
[How it is deployed](deploy/README.md).

## License

[MIT](LICENSE)
