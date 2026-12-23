import {
  BOTTLE_VALUE,
  DRAIN_TICKS,
  HISTORY,
  LINES,
  MAINTENANCE_NOTICE,
  MATERIAL_COST,
  REPAIR_TICKS,
  TICK_MS,
  limitRange,
  lineOf,
  machinesOf,
  type Actor,
  type Command,
  type CommandError,
  type Control,
  type EventBody,
  type Incident,
  type Line,
  type MachineId,
  type Output,
  type PlantEvent,
  type Reading,
  type Role,
  type ServerMessage,
  type Stats,
} from '../../shared/protocol.ts'
import { decide, initialController, type ControllerState } from './controller.ts'
import { Monitor, initialMonitor, type MonitorState } from './monitor.ts'
import { Simulator, type SimulatorState } from './simulator.ts'

// One visitor's factory: the simulated machines, the monitoring that watches them, the controller that
// sets their speeds and the rules about who may do what. No sockets, timers or database here, so all of
// it can be tested with a fake clock.
//
// It also runs a twin: the same factory with the same faults and repairs at the same moments, where
// every line keeps its normal speed. What Line Watch saves is the difference between the two.

export const STATE_VERSION = 2
const MANAGER_ONLY: Command['type'][] = ['assign', 'sign_off', 'limit', 'policy']
const OPERATOR_ONLY: Command['type'][] = ['acknowledge', 'repair']
const EVENTS_KEPT = 100
const INCIDENTS_KEPT = 50
const POSTPONE_TICKS = 10

interface Costs {
  at: number
  here: number
  twin: number
}

export interface PlantState {
  version: number
  simulator: SimulatorState
  twin: SimulatorState
  monitor: MonitorState
  controller: ControllerState
  nextEvent: number
  output: Output[]
  /** Costs over the last few ticks, because an incident starts a little before its alarm. */
  costs: Costs[]
  /** Costs when each unfinished incident started. */
  startedWith: Record<number, Costs>
}

export interface Saved {
  state: PlantState
  readings: Reading[]
  incidents: Incident[]
  events: PlantEvent[]
}

export interface Pending {
  readings: Reading[]
  incidents: Incident[]
  events: PlantEvent[]
  output: Output[]
  limitsChanged: boolean
}

const nothingPending = (): Pending => ({
  readings: [],
  incidents: [],
  events: [],
  output: [],
  limitsChanged: false,
})
const total = (values: number[]) => values.reduce((a, b) => a + b, 0)
const cents = (value: number) => Math.round(value * 100) / 100
const costOf = ({ planned, good, scrapped }: SimulatorState) =>
  Math.max(0, planned - good) * BOTTLE_VALUE + scrapped * MATERIAL_COST

export class Plant {
  readonly simulator: Simulator
  readonly twin: Simulator
  readonly monitor: Monitor
  readonly controller: ControllerState
  events: PlantEvent[]
  private nextEvent: number
  private output: Output[]
  private costs: Costs[]
  private startedWith: Record<number, Costs>
  private pending = nothingPending()

  constructor(now: number, saved?: Saved, random?: () => number) {
    const state = saved?.state
    this.simulator = new Simulator(state?.simulator, random)
    this.twin = new Simulator(state?.twin, () => 0.5)
    this.monitor = new Monitor(
      state?.monitor ?? initialMonitor(now),
      saved?.readings,
      saved?.incidents,
    )
    this.controller = state?.controller ?? initialController()
    this.events = saved?.events ?? []
    this.nextEvent = state?.nextEvent ?? 1
    this.output = state?.output ?? []
    this.costs = state?.costs ?? []
    this.startedWith = state?.startedWith ?? {}
    if (saved) {
      // The factory was paused, not silent: don't raise alarms for the time nobody was watching.
      for (const watch of Object.values(this.monitor.state.watches)) watch.lastReceivedAt = now
    } else {
      this.log(now, 'system', { type: 'started' })
    }
  }

  tick(now: number): void {
    this.startMaintenance(now)
    this.startRepairs(now)
    const decision = decide(this.controller, this.monitor, this.behind)
    if (decision && this.controller.policy.autopilot) {
      this.log(now, 'system', { type: 'decision', ...decision })
    }
    this.simulator.state.speeds = this.controller.decision.speeds

    const arrived = this.simulator.step(now)
    this.twin.step(now)
    const changes = this.monitor.receive(arrived, now)
    this.pending.readings.push(...changes.accepted)
    this.finishRepairs(now)
    this.record(now)

    for (const incident of [...changes.opened, ...this.monitor.checkSignals(now)]) {
      this.startedWith[incident.id] =
        this.costs.findLast((c) => c.at < incident.startedAt) ?? this.costs[0]!
      this.log(now, 'system', {
        type: 'opened',
        machine: incident.machine,
        kind: incident.kind,
        incident: incident.id,
      })
      this.touch(incident)
    }
    changes.updated.forEach((i) => this.touch(i))
    for (const incident of changes.resolved) {
      this.log(now, 'system', {
        type: 'resolved',
        machine: incident.machine,
        incident: incident.id,
        recovered: incident.recovered,
      })
      this.touch(incident)
    }
    this.price()
    if (this.monitor.incidents.length > INCIDENTS_KEPT) {
      this.monitor.incidents = this.monitor.incidents.slice(-INCIDENTS_KEPT)
    }
  }

  command(role: Role, command: Command, now: number): CommandError | null {
    if (role !== 'manager' && MANAGER_ONLY.includes(command.type)) return 'forbidden'
    if (role !== 'operator' && OPERATOR_ONLY.includes(command.type)) return 'forbidden'

    // Breaking things belongs to the demo, not to a role in the factory.
    if (command.type === 'fault') {
      if (this.controller.services[lineOf(command.machine)]) return 'not_now'
      if (!this.simulator.breakMachine(command.machine, command.fault)) return 'not_now'
      this.twin.breakMachine(command.machine, command.fault)
      this.log(now, 'visitor', { type: 'fault', machine: command.machine, fault: command.fault })
      return null
    }
    if (command.type === 'cut_signal') {
      if (!this.simulator.cutSignal(command.machine)) return 'not_now'
      this.log(now, 'visitor', { type: 'signal_cut', machine: command.machine })
      return null
    }
    if (command.type === 'limit') {
      const { machine, metric, value } = command
      const range = limitRange(machine, metric)
      if (!(value >= range.min && value <= range.max)) return 'out_of_range'
      const limits = this.monitor.state.limits[machine]
      const from = limits[metric]
      if (from === value) return null
      limits[metric] = value
      this.pending.limitsChanged = true
      this.log(now, role, { type: 'limit', machine, metric, from, to: value })
      return null
    }
    if (command.type === 'policy') {
      const { autopilot, maxSpeed, catchUp } = command
      this.controller.policy = { autopilot, maxSpeed, catchUp }
      this.log(now, role, command)
      return null
    }
    if (command.type === 'maintenance') {
      const { line } = command
      if (this.controller.maintenance || this.controller.services[line]) return 'not_now'
      this.controller.maintenance = { line, startsAt: now + MAINTENANCE_NOTICE * TICK_MS }
      this.controller.postponed = false
      this.log(now, role, { type: 'maintenance', line, step: 'planned' })
      return null
    }

    const incident = this.monitor.incidents.find((i) => i.id === command.incident)
    if (!incident) return 'not_found'
    const about = { machine: incident.machine, incident: incident.id }
    switch (command.type) {
      case 'acknowledge':
        if (incident.status !== 'open') return 'not_now'
        incident.status = 'acknowledged'
        incident.acknowledgedAt = now
        this.log(now, role, { type: 'acknowledged', ...about })
        break
      case 'repair':
        if (incident.status !== 'acknowledged') return 'not_now'
        if (incident.kind === 'signal') this.simulator.restoreSignal(incident.machine)
        else if (this.controller.services[lineOf(incident.machine)]) return 'not_now'
        else this.stop(lineOf(incident.machine), [incident.machine], incident.id, now)
        incident.status = 'repairing'
        incident.repairStartedAt = now
        this.log(now, role, { type: 'repair_started', ...about })
        break
      case 'assign':
        if (incident.status === 'resolved' || incident.assignee === command.to) return 'not_now'
        incident.assignee = command.to
        this.log(now, role, { type: 'assigned', ...about, to: command.to })
        break
      case 'sign_off':
        if (incident.status !== 'resolved' || incident.signedOffAt !== null) return 'not_now'
        incident.signedOffAt = now
        this.log(now, role, { type: 'signed_off', ...about })
        break
    }
    this.touch(incident)
    return null
  }

  /** Everything that changed since the last call. */
  drain(): Pending {
    const out = this.pending
    this.pending = nothingPending()
    return out
  }

  /** Bottles behind the plan. Negative when there is a reserve. */
  get behind(): number {
    return this.simulator.state.planned - this.simulator.state.good
  }

  get stats(): Stats {
    const { rates, scrapped } = this.simulator.state
    return {
      rates: [...rates],
      behind: Math.round(this.behind),
      scrapped: Math.round(scrapped),
      cost: cents(costOf(this.simulator.state)),
      costWithout: cents(costOf(this.twin.state)),
    }
  }

  get control(): Control {
    const { policy, conditions, decision, maintenance } = this.controller
    return { policy, conditions, decision, maintenance }
  }

  get state(): PlantState {
    return {
      version: STATE_VERSION,
      simulator: this.simulator.state,
      twin: this.twin.state,
      monitor: this.monitor.state,
      controller: this.controller,
      nextEvent: this.nextEvent,
      output: this.output,
      costs: this.costs,
      startedWith: this.startedWith,
    }
  }

  snapshot(role: Role, now: number, viewers: number): ServerMessage {
    return {
      type: 'snapshot',
      now,
      role,
      readings: Object.values(this.monitor.history).flat(),
      incidents: this.monitor.incidents,
      events: this.events,
      limits: this.monitor.state.limits,
      stats: this.stats,
      control: this.control,
      output: this.output,
      viewers,
    }
  }

  /** Stops a line for work. With the autopilot on it empties first, so no bottles are spoiled. */
  private stop(line: Line, machines: MachineId[], incident: number | null, now: number): void {
    const { controller } = this
    const moving = this.simulator.state.rates[line - 1]! > 0
    const drain = controller.policy.autopilot && moving ? DRAIN_TICKS * TICK_MS : 0
    controller.services[line] = { drainedAt: now + drain, doneAt: null, incident }
    this.twin.repair(machines, now + REPAIR_TICKS * TICK_MS)
  }

  private startRepairs(now: number): void {
    for (const line of LINES) {
      const service = this.controller.services[line]
      if (!service || service.doneAt !== null || now < service.drainedAt) continue
      service.doneAt = now + REPAIR_TICKS * TICK_MS
      const incident = this.monitor.incidents.find((i) => i.id === service.incident)
      if (this.controller.policy.autopilot) this.simulator.emptied(line)
      this.simulator.repair(incident ? [incident.machine] : machinesOf(line), service.doneAt)
    }
  }

  private finishRepairs(now: number): void {
    for (const line of LINES) {
      const service = this.controller.services[line]
      if (!service || service.doneAt === null || now < service.doneAt) continue
      this.controller.services[line] = null
      if (service.incident === null) {
        this.log(now, 'system', { type: 'maintenance', line, step: 'done' })
      }
    }
  }

  private startMaintenance(now: number): void {
    const { controller } = this
    const planned = controller.maintenance
    if (!planned || now < planned.startsAt) return
    const trouble =
      LINES.some((line) => controller.services[line]) ||
      this.monitor.incidents.some((i) => i.status !== 'resolved' && i.kind !== 'signal')
    // Two lines down at once is what costs most, so planned work waits for repairs.
    if (trouble && (controller.policy.autopilot || controller.services[planned.line])) {
      planned.startsAt = now + POSTPONE_TICKS * TICK_MS
      if (!controller.postponed) {
        this.log(now, 'system', { type: 'maintenance', line: planned.line, step: 'postponed' })
      }
      controller.postponed = true
      return
    }
    controller.maintenance = null
    this.stop(planned.line, machinesOf(planned.line), null, now)
    this.log(now, 'system', { type: 'maintenance', line: planned.line, step: 'started' })
  }

  private record(now: number): void {
    const point = {
      at: now,
      here: Math.round(total(this.simulator.state.rates)),
      twin: Math.round(total(this.twin.state.rates)),
    }
    this.output = [...this.output, point].slice(-HISTORY)
    this.pending.output.push(point)
    const costs = {
      at: now,
      here: costOf(this.simulator.state),
      twin: costOf(this.twin.state),
    }
    this.costs = [...this.costs, costs].slice(-10)
  }

  /** Keeps each incident's cost up to date until production has caught up or another one starts. */
  private price(): void {
    const newest = this.monitor.incidents.at(-1)?.id
    const { catchingUp, policy } = this.controller
    const recovering = catchingUp && policy.autopilot && policy.catchUp && this.behind > 0
    const now = this.costs.at(-1)!
    for (const incident of this.monitor.incidents) {
      const start = this.startedWith[incident.id]
      if (!start) continue
      const cost = cents(Math.max(0, now.here - start.here))
      const costWithout = cents(Math.max(0, now.twin - start.twin))
      if (cost !== incident.cost || costWithout !== incident.costWithout) {
        incident.cost = cost
        incident.costWithout = costWithout
        this.touch(incident)
      }
      if (incident.status === 'resolved' && (!recovering || incident.id !== newest)) {
        delete this.startedWith[incident.id]
      }
    }
  }

  private touch(incident: Incident): void {
    if (!this.pending.incidents.includes(incident)) this.pending.incidents.push(incident)
  }

  private log(now: number, actor: Actor, body: EventBody): void {
    const event: PlantEvent = { id: this.nextEvent++, at: now, actor, ...body }
    this.events = [...this.events, event].slice(-EVENTS_KEPT)
    this.pending.events.push(event)
  }
}
