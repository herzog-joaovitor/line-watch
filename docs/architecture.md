# Architecture

One Node.js process runs every open factory in memory and writes to PostgreSQL. Browsers hold one
WebSocket each.

| File                                                    | Job                                                     |
| ------------------------------------------------------- | ------------------------------------------------------- |
| [`shared/protocol.ts`](../shared/protocol.ts)           | Types and constants that the server and web app share   |
| [`server/src/simulator.ts`](../server/src/simulator.ts) | The physical machines and the gateway on each one       |
| [`server/src/monitor.ts`](../server/src/monitor.ts)     | Turns readings into incidents                           |
| [`server/src/plant.ts`](../server/src/plant.ts)         | One factory: the two above, permissions and the log     |
| [`server/src/hub.ts`](../server/src/hub.ts)             | All open factories, their viewers, the clock and saving |
| [`server/src/store.ts`](../server/src/store.ts)         | All the SQL                                             |
| [`server/src/app.ts`](../server/src/app.ts)             | HTTP, WebSocket, input checks and limits                |
| [`web/src/`](../web/src)                                | The interface                                           |

`simulator`, `monitor` and `plant` have no timers, sockets or database. Tests pass in the time, so an hour
of factory life runs in milliseconds and always gives the same result.

## From a machine to an alarm

Once a second, each machine measures its temperature, vibration, speed and state. Its gateway numbers the
reading and sends it. The monitoring applies fixed rules:

- **Three bad readings in a row open an incident.** One odd reading is noise.
- **Three good readings close it**, and good means below 95% of the limit. Without that margin, a value
  resting on the limit would open and close alarms all day.
- **A machine that waits is not broken.** When one stops, those before it are blocked and those after it
  run out of bottles. They say so on screen, but raise no alarm that would hide the real cause.
- **Three seconds of silence is an incident too.**
- **Managers can move limits, but not too close to normal.** Otherwise a healthy machine would hold its own
  alarm open.

## Losing and recovering the signal

A gateway without a connection keeps up to ten minutes of readings. On reconnecting, it can't be sure its
last messages arrived, so it sends the last three again along with everything it kept. The monitoring drops
any number it has already seen, which makes repeating harmless.

Recovered readings go through the same rules, using the time they were measured. If a machine jammed while
it was silent, the incident starts when it jammed, not when the news arrived.

## Live updates and saving

When something changes, the hub sends it to every viewer and only then saves it. A slow database can
therefore never delay an alarm. Each save is one transaction with the factory's state, its new readings
and its changed incidents, so they can't disagree. If it fails, the batch joins the next one. Every write
can be repeated safely, because each row has a natural key (factory, machine, reading number).

The price is that a crash of the server itself can lose the last second or so. For this demo that is a
better trade than alarms that wait for a disk. A normal restart saves everything first.

A browser that reconnects gets a full snapshot instead of the changes it missed. That is simpler than
replaying them, and always right.

## Factories, keys and limits

- Creating a factory gives two random keys, one per role. Only their hashes are stored. An invitation link
  carries the operator's key after the `#`, which browsers don't send to the server.
- A factory nobody watches for 20 seconds is saved and leaves memory. It resumes on the next visit, and
  the pause doesn't count as a lost signal. A day after the last visit it is deleted.
- New factories start with three simulated minutes behind them, so the charts are never empty.
- There are limits on open factories, viewers per factory, connections and new factories per address,
  message size and messages per second. A viewer too slow to keep up is disconnected and starts again from
  a snapshot.

## The interface

- The 3D view uses a camera without perspective, exactly as wide as the five columns below it. Each machine
  therefore stands above its own readings at any screen size. It draws only what the monitoring knows, and
  everything it shows is also in text, so the page works without it.
- Charts leave a gap where readings are missing instead of drawing a line through it.
- The report is a function of the recorded data: the same incident always gives the same text.

## If it had to grow

Factories don't depend on each other, so they can be spread over several processes by sending each key to a
fixed one. Readings would be the first table to partition by time. Neither is needed at this size.
