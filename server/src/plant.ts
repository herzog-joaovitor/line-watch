import {
  REPAIR_MS,
  limitRange,
  type Actor,
  type Command,
  type CommandError,
  type EventBody,
  type Incident,
  type PlantEvent,
  type Reading,
  type Role,
  type ServerMessage,
  type Stats,
} from '../../shared/protocol.ts'
import { Monitor, initialMonitor, type MonitorState } from './monitor.ts'
import { Simulator, type SimulatorState } from './simulator.ts'

// One visitor's factory: the simulated machines, the monitor watching them and the rules about who
// may do what. No sockets, timers or database here, so all of it can be tested with a fake clock.

const MANAGER_ONLY: Command['type'][] = ['assign', 'sign_off', 'limit']
const OPERATOR_ONLY: Command['type'][] = ['acknowledge', 'repair']
const EVENTS_KEPT = 100
const INCIDENTS_KEPT = 50

export interface PlantState {
  simulator: SimulatorState
  monitor: MonitorState
  nextEvent: number
  lostAtOpen: Record<number, number>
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
  limitsChanged: boolean
}

export class Plant {
  readonly simulator: Simulator
  readonly monitor: Monitor
  events: PlantEvent[]
  private nextEvent: number
  private lostAtOpen: Record<number, number>
  private pending: Pending = { readings: [], incidents: [], events: [], limitsChanged: false }

  constructor(now: number, saved?: Saved, random?: () => number) {
    this.simulator = new Simulator(saved?.state.simulator, random)
    this.monitor = new Monitor(
      saved?.state.monitor ?? initialMonitor(now),
      saved?.readings,
      saved?.incidents,
    )
    this.events = saved?.events ?? []
    this.nextEvent = saved?.state.nextEvent ?? 1
    this.lostAtOpen = saved?.state.lostAtOpen ?? {}
    if (saved) {
      // The factory was paused, not silent: don't raise alarms for the time nobody was watching.
      for (const watch of Object.values(this.monitor.state.watches)) watch.lastReceivedAt = now
    } else {
      this.log(now, 'system', { type: 'started' })
    }
  }

  tick(now: number): void {
    const arrived = this.simulator.step(now)
    const changes = this.monitor.receive(arrived, now)
    this.pending.readings.push(...changes.accepted)
    for (const incident of [...changes.opened, ...this.monitor.checkSignals(now)]) {
      this.lostAtOpen[incident.id] = this.simulator.state.lost
      this.log(now, 'system', {
        type: 'opened',
        machine: incident.machine,
        kind: incident.kind,
        incident: incident.id,
      })
      this.touch(incident)
    }
    for (const incident of this.monitor.incidents) {
      const before = this.lostAtOpen[incident.id]
      if (before === undefined) continue
      const lost = Math.round(this.simulator.state.lost - before)
      if (lost !== incident.lost) {
        incident.lost = lost
        this.touch(incident)
      }
    }
    changes.updated.forEach((i) => this.touch(i))
    for (const incident of changes.resolved) {
      delete this.lostAtOpen[incident.id]
      this.log(now, 'system', {
        type: 'resolved',
        machine: incident.machine,
        incident: incident.id,
        recovered: incident.recovered,
      })
      this.touch(incident)
    }
    if (this.monitor.incidents.length > INCIDENTS_KEPT) {
      this.monitor.incidents = this.monitor.incidents.slice(-INCIDENTS_KEPT)
    }
  }

  command(role: Role, command: Command, now: number): CommandError | null {
    if (role !== 'manager' && MANAGER_ONLY.includes(command.type)) return 'forbidden'
    if (role !== 'operator' && OPERATOR_ONLY.includes(command.type)) return 'forbidden'

    // Breaking things belongs to the demo, not to a role in the factory.
    if (command.type === 'fault') {
      if (!this.simulator.breakMachine(command.machine, command.fault)) return 'not_now'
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
        incident.status = 'repairing'
        incident.repairStartedAt = now
        if (incident.kind === 'signal') this.simulator.restoreSignal(incident.machine)
        else this.simulator.repair(incident.machine, now + REPAIR_MS)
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
    this.pending = { readings: [], incidents: [], events: [], limitsChanged: false }
    return out
  }

  get stats(): Stats {
    const { rate, produced, lost } = this.simulator.state
    return { rate, produced: Math.floor(produced), lost: Math.round(lost) }
  }

  get state(): PlantState {
    return {
      simulator: this.simulator.state,
      monitor: this.monitor.state,
      nextEvent: this.nextEvent,
      lostAtOpen: this.lostAtOpen,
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
      viewers,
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
