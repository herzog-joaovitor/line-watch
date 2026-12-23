# Architecture

One Node.js process runs every open factory in memory and writes to PostgreSQL. Browsers hold one
WebSocket each.

| File                                                      | Job                                                     |
| --------------------------------------------------------- | ------------------------------------------------------- |
| [`shared/protocol.ts`](../shared/protocol.ts)             | Types and constants that the server and web app share   |
| [`shared/plan.ts`](../shared/plan.ts)                     | How work is divided, and what each option costs         |
| [`server/src/simulator.ts`](../server/src/simulator.ts)   | The physical machines and the gateway on each one       |
| [`server/src/monitor.ts`](../server/src/monitor.ts)       | Turns readings into incidents                           |
| [`server/src/controller.ts`](../server/src/controller.ts) | Decides how fast each line runs, and why                |
| [`server/src/plant.ts`](../server/src/plant.ts)           | One factory and its twin, permissions and the log       |
| [`server/src/hub.ts`](../server/src/hub.ts)               | All open factories, their viewers, the clock and saving |
| [`server/src/store.ts`](../server/src/store.ts)           | All the SQL                                             |
| [`server/src/app.ts`](../server/src/app.ts)               | HTTP, WebSocket, input checks and limits                |
| [`web/src/`](../web/src)                                  | The interface                                           |

`simulator`, `monitor`, `controller` and `plant` have no timers, sockets or database. Tests pass in the time, so hours
of factory life run in milliseconds and always gives the same result.

## Time and speed

One tick, a second here, is a minute in the factory. Speeds are in bottles a minute, so a line at 40 makes 40
bottles in a tick. Each line has a normal speed of 40, where it makes the most good bottles, a rated speed of
48 that is never exceeded, and a slow speed of 24 that a hot or worn machine can keep up.

## From a machine to an alarm

Every tick, each machine measures its temperature, vibration, speed and state. Its gateway numbers the
reading and sends it. The monitoring applies fixed rules:

- **Three bad readings in a row open an incident.** One odd reading is noise.
- **Three good readings close it**, and good means below 95% of the limit. Without that margin, a value
  resting on the limit would open and close alarms all day.
- **A machine that waits is not broken.** When one stops, those before it are blocked and those after it
  run out of bottles. They say so on screen, but raise no alarm that would hide the real cause.
- **Three ticks of silence is an incident too.**
- **Managers can move limits, but not too close to normal.** Otherwise a healthy machine would hold its own
  alarm open.

## From an alarm to a decision

Every tick, the controller gives each line a condition from what the monitoring knows, and each condition has a
highest speed:

| Condition                       | Fastest speed     | Why                                             |
| ------------------------------- | ----------------- | ----------------------------------------------- |
| Healthy                         | the owner's limit | At most the rated speed                         |
| Close to a limit, or not seen   | normal            | It may be fine, but it is not the one to push   |
| Hot, worn, emptying, restarting | slow              | Slow enough to keep going without shutting down |
| Stopped or under repair         | 0                 | Bottles sent there would only wait              |

`divide` in `shared/plan.ts` gives every line its normal share and spreads what is missing evenly over the
lines with room to spare. When production is behind, or a reserve is needed, every line runs at its fastest.

- **It acts before the alarm is sure.** A single "stopped" reading is enough to send bottles elsewhere, because
  that is harmless if it was wrong. Calling a person still takes three.
- **It empties a line before stopping it.** Otherwise the 30 bottles inside the pasteurizer are spoiled.
- **It gets ahead of planned maintenance.** It works out how many bottles the stop will cost and makes them
  first. If another line breaks meanwhile, the maintenance waits.
- **A decision is logged only when a speed changes**, with its reason, so the log reads as a story.
- **The owner sets the rules.** The autopilot, the fastest speed and catching up can each be limited. The
  options and their prices come from the same file the controller uses.

The repair itself is left to people. Line Watch recommends when, and never starts a machine under repair.

## The twin factory

Each factory runs a second simulator with the same faults and the same repairs at the same moments, but with
every line at its normal speed. It needs no monitoring, because nobody looks at it: only its costs count.

A cost is the bottles missing from the plan at R$2.40, plus the bottles thrown away at R$0.90 of material. An
incident's cost is how much that grew from just before its first bad reading until production caught up or
another incident began. When incidents overlap, their costs do too, so the total for the factory is counted
separately and not by adding them up.

The comparison favours the twin in one way: its repair starts at once, while the real line is emptied first.
It is unfair to it in another: nobody there moves work by hand or works late to catch up.

## Losing and recovering the signal

A gateway without a connection keeps up to 600 readings. On reconnecting, it can't be sure its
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
- The saved state has a version. A factory saved by an older one can't be continued, so its owner gets a new one.
- New factories start with two simulated hours behind them, so the charts are never empty.
- There are limits on open factories, viewers per factory, connections and new factories per address,
  message size and messages per second. A viewer too slow to keep up is disconnected and starts again from
  a snapshot.

## The interface

- The 3D view uses a camera without perspective, and the three lines stand exactly one row apart on screen, so
  each one sits beside its own status at any size. It draws only what the monitoring knows, and everything it
  shows is also in text, so the page works without it.
- The guided demo sends the same commands a visitor could. Nothing in it is staged.
- Charts leave a gap where readings are missing instead of drawing a line through it.
- The report is a function of the recorded data: the same incident always gives the same text.

## If it had to grow

Factories don't depend on each other, so they can be spread over several processes by sending each key to a
fixed one. Readings would be the first table to partition by time. Neither is needed at this size.
