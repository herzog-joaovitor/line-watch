# Line Watch

[![CI](https://github.com/herzog-joaovitor/line-watch/actions/workflows/ci.yml/badge.svg)](https://github.com/herzog-joaovitor/line-watch/actions/workflows/ci.yml)

**When a machine fails, Line Watch keeps production moving.** It gives the work to the healthy lines, speeds
them up within safe limits, catches up after the repair, and shows how much money that saved.

**[Try the live demo](https://linewatch.joaovitor-herzog.com)** · [Leia em português](README.pt-BR.md)

![Line 1 overheats. It was slowed down and lines 2 and 3 sped up, so the plan is still met](docs/images/alarm-en.jpg)

The factory is simulated, and every visitor gets their own to break.

## The problem

A stopped production line loses money every minute until it runs again. Most monitoring only sends an alarm,
so the loss goes on until somebody arrives and fixes the machine. Line Watch acts in the meantime.

Here is one overheated machine, from the guided demo:

|                                | Without Line Watch                 | With Line Watch                                   |
| ------------------------------ | ---------------------------------- | ------------------------------------------------- |
| The machine                    | gets hotter until it shuts down    | is slowed down in time and keeps going            |
| The other two lines            | carry on as usual                  | speed up from 40 to 48 bottles a minute           |
| Bottles inside the pasteurizer | 30 are spoiled                     | the line is emptied first, so none are            |
| After the repair               | the missing bottles are never made | all three lines run faster until nothing is short |
| **What the failure costs**     | **about R$3,075**                  | **about R$69**                                    |

## Where the numbers come from

The saving is calculated, not guessed. Next to your factory, the server runs a **twin** that gets the same
failures and the same repairs at the same moments, but where every line keeps its normal speed. The saving is
the difference between the two.

It is still a simulation, so it depends on what the simulated factory looks like:

| Assumption           | Value                                                             |
| -------------------- | ----------------------------------------------------------------- |
| Speed                | 40 bottles a minute on each line, and machines built for up to 48 |
| A bottle not made    | loses R$2.40                                                      |
| A bottle thrown away | loses R$0.90 of material                                          |
| Running above 40     | 1% more bottles are rejected                                      |
| A repair             | takes 20 minutes, the same in both factories                      |
| The twin             | nobody there moves work by hand or works late to catch up         |

The extra speed is deliberately small. Lines are usually run at the speed that makes the most good bottles,
which can be [a little below what the machines are rated for](https://www.fabrico.io/blog/line-speed-trial/).
Line Watch only uses that gap, and only while something is wrong. If every line already ran at its limit,
there would be nothing to gain from moving work, only from emptying a line before stopping it.

## How to use it

1. **Press "Show me a failure".** A machine overheats, and the demo answers and repairs it by itself. It
   takes about a minute. One second is one minute in the factory.
2. **Break something yourself.** Each one gets a different answer:

   | You do this        | Line Watch does this                                                              |
   | ------------------ | --------------------------------------------------------------------------------- |
   | Overheat a machine | Slows its line before it shuts down, and gives the rest of the work to the others |
   | Wear out a bearing | Notices the line can only run slowly, and sends it only what it can take          |
   | Jam a machine      | Sends its bottles to the other lines before the alarm is even confirmed           |
   | Cut a signal       | Keeps the line going, but won't speed up a machine it can't see                   |
   | Plan maintenance   | Makes a reserve first, so the stop loses no production                            |

3. **Compare the choices.** "Ways to handle line 1" prices each option, and marks the one Line Watch follows.
4. **Be the owner.** Switch to manager to turn the autopilot off, lower the fastest speed allowed, or forbid
   catching up. Then break something again and compare.
5. **Read the report** of each failure: every decision, its reason and what it cost.
6. **Open it on your phone too.** Both screens show the same factory.

## How it works

```mermaid
flowchart LR
    subgraph Server
        S[Three simulated lines] --> G[Gateways<br>keep readings while offline]
        G --> M[Monitoring<br>finds problems]
        M --> C[Controller<br>divides the work]
        C -->|speed of each line| S
        T[Twin factory<br>same faults, no control] -.->|compares cost| H
        M --> H[Live factories]
        C --> H
    end
    H <-->|WebSocket| B[Browsers]
    H -->|batches| P[(PostgreSQL)]
```

- **It decides with rules, not AI.** The same situation always gets the same decision, with a reason anybody
  can read. An owner has to be able to trust it with the speed of a line.
- **It stays inside limits.** It never runs a line above its rated speed, never speeds up a machine it can't
  see or one close to a limit, and never restarts a machine under repair. A test breaks machines at random
  for 2,000 factory minutes to check the speed.
- **It only knows what the machines send.** The simulator is separate, so a lost signal really leaves it
  blind. It can still notice a silent machine that stopped, because its neighbours start waiting.
- **Late readings are judged by when they were measured.** Repeated ones are recognised and dropped.
- **One failure, one alarm.** Machines waiting for a broken neighbour are shown as waiting, not as broken.
- **People come before the database.** Changes reach every screen first and are saved right after. If the
  database goes away, the factory keeps running and saves everything once it is back.
- **The server decides who may do what.** The two roles have different keys, and every action is logged.
- **Colour means trouble.** As in real control rooms, the screen stays grey while all is well.
- **The report is written by code, not AI**, so it can only state what was recorded.

[Architecture](docs/architecture.md) explains these in more detail.

## Measured results

200 factories open at once with two screens each, all of them breaking and repairing machines, for 40
seconds. Server, database and test ran together on one development computer, so there is no internet
delay in these numbers:

| Measure                                            | Result                  |
| -------------------------------------------------- | ----------------------- |
| From one person's action to the other's connection | 4 ms median, 22 ms p99  |
| Live connections                                   | 400, none dropped       |
| Readings stored                                    | 483,255, none missing   |
| Server use                                         | 15% of one core, 304 MB |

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
npm test                                            # rules, server, database and deployment
npx playwright install chromium                     # once
npm run build && npm run e2e                        # the whole app in a browser
```

- The factory runs on a fake clock in tests, so hours of production take milliseconds.
- One test checks the prices shown to the owner against what then happens in the factory.
- The server tests use a real PostgreSQL and real WebSockets. One of them keeps cutting the database
  connections in the middle of saving and checks that no reading is lost.
- The script that updates the live site runs against real git repositories, with Docker and GitHub faked: it
  must wait for the tests, and keep the old version up when a build fails.
- The browser tests cover the guided demo, a full repair, planned maintenance, the owner's rules, two people
  sharing a factory, dropped connections, a full server, a phone in Portuguese, and accessibility.

## Built with

TypeScript, Node.js, Fastify, PostgreSQL, React, Three.js, Vitest, Playwright and Docker.
[How it is deployed](deploy/README.md).

## License

[MIT](LICENSE)
