import {
  HISTORY,
  MACHINE_IDS,
  SIGNAL_TIMEOUT_MS,
  SPECS,
  kindOf,
  type Incident,
  type IncidentKind,
  type Limits,
  type MachineId,
  type Reading,
} from '../../shared/protocol.ts'

// Turns readings into incidents with fixed rules. Everything here is decided from the time the
// machine measured a value, so readings that arrive late are judged as if they had been on time.

const READINGS_TO_OPEN = 3 // one odd reading is noise
const READINGS_TO_CLOSE = 3
const CLOSE_BELOW = 0.95 // of the limit, so a value resting on the limit doesn't flap

type Measured = Exclude<IncidentKind, 'signal'>
const MEASURED: Measured[] = ['temperature', 'vibration', 'stopped']

interface Watch {
  lastSeq: number
  lastReceivedAt: number
  bad: Record<Measured, { count: number; since: number }>
  good: number
}

export interface MonitorState {
  watches: Record<MachineId, Watch>
  limits: Record<MachineId, Limits>
  nextIncident: number
  duplicates: number
}

export function initialMonitor(now: number): MonitorState {
  const per = <T>(make: (id: MachineId) => T) =>
    Object.fromEntries(MACHINE_IDS.map((id) => [id, make(id)])) as Record<MachineId, T>
  return {
    watches: per(() => ({
      lastSeq: 0,
      lastReceivedAt: now,
      bad: {
        temperature: { count: 0, since: 0 },
        vibration: { count: 0, since: 0 },
        stopped: { count: 0, since: 0 },
      },
      good: 0,
    })),
    limits: per((id) => ({ ...SPECS[kindOf(id)].limits })),
    nextIncident: 1,
    duplicates: 0,
  }
}

export interface Changes {
  accepted: Reading[]
  opened: Incident[]
  resolved: Incident[]
  updated: Incident[]
}

export class Monitor {
  state: MonitorState
  history: Record<MachineId, Reading[]>
  incidents: Incident[]

  constructor(state: MonitorState, history: Reading[] = [], incidents: Incident[] = []) {
    this.state = state
    this.incidents = incidents
    this.history = Object.fromEntries(
      MACHINE_IDS.map((id) => [id, history.filter((r) => r.machine === id).slice(-HISTORY)]),
    ) as Record<MachineId, Reading[]>
  }

  active(machine: MachineId): Incident[] {
    return this.incidents.filter((i) => i.machine === machine && i.status !== 'resolved')
  }

  receive(readings: Reading[], now: number): Changes {
    const changes: Changes = { accepted: [], opened: [], resolved: [], updated: [] }
    for (const id of MACHINE_IDS) {
      const watch = this.state.watches[id]
      const fresh = readings
        .filter((r) => r.machine === id)
        .sort((a, b) => a.seq - b.seq)
        .filter((r) => {
          // Gateways repeat readings when unsure they arrived.
          if (r.seq <= watch.lastSeq) {
            this.state.duplicates++
            return false
          }
          watch.lastSeq = r.seq
          return true
        })
      if (fresh.length === 0) continue
      watch.lastReceivedAt = now
      changes.accepted.push(...fresh)
      this.history[id] = [...this.history[id], ...fresh].slice(-HISTORY)

      const silent = this.active(id).find((i) => i.kind === 'signal')
      if (silent) {
        silent.recovered = fresh.length - 1
        this.resolve(silent, now, changes)
      }
      for (const reading of fresh) this.judge(reading, now, changes)
    }
    return changes
  }

  /** Silence is a problem too: raises an incident for machines that stopped reporting. */
  checkSignals(now: number): Incident[] {
    return MACHINE_IDS.flatMap((id) => {
      const { lastReceivedAt } = this.state.watches[id]
      if (now - lastReceivedAt < SIGNAL_TIMEOUT_MS) return []
      if (this.active(id).some((i) => i.kind === 'signal')) return []
      return [this.open(id, 'signal', lastReceivedAt, now, null, null)]
    })
  }

  private judge(reading: Reading, now: number, changes: Changes): void {
    const { machine } = reading
    const watch = this.state.watches[machine]
    const limits = this.state.limits[machine]
    const isBad: Record<Measured, boolean> = {
      temperature: reading.temperature >= limits.temperature,
      vibration: reading.vibration >= limits.vibration,
      // Blocked and starved machines are fine: raising alarms for them would bury the real cause.
      stopped: reading.state === 'stopped',
    }
    for (const kind of MEASURED) {
      const bad = watch.bad[kind]
      if (!isBad[kind]) bad.count = 0
      else if (bad.count++ === 0) bad.since = reading.at
    }

    const current = this.active(machine).find((i) => i.kind !== 'signal')
    if (!current) {
      const kind = MEASURED.find((k) => watch.bad[k].count >= READINGS_TO_OPEN)
      if (!kind) return
      const limit = kind === 'stopped' ? null : limits[kind]
      const peak = kind === 'stopped' ? null : reading[kind]
      watch.good = 0
      changes.opened.push(this.open(machine, kind, watch.bad[kind].since, now, peak, limit))
      return
    }

    if (current.kind === 'temperature' || current.kind === 'vibration') {
      const value = reading[current.kind]
      if (current.peak === null || value > current.peak) {
        current.peak = value
        changes.updated.push(current)
      }
    }
    const settled =
      reading.state !== 'stopped' &&
      reading.state !== 'service' &&
      reading.temperature < limits.temperature * CLOSE_BELOW &&
      reading.vibration < limits.vibration * CLOSE_BELOW
    watch.good = settled ? watch.good + 1 : 0
    if (watch.good >= READINGS_TO_CLOSE) this.resolve(current, now, changes)
  }

  private open(
    machine: MachineId,
    kind: IncidentKind,
    startedAt: number,
    now: number,
    peak: number | null,
    limit: number | null,
  ): Incident {
    const incident: Incident = {
      id: this.state.nextIncident++,
      machine,
      kind,
      status: 'open',
      startedAt,
      openedAt: now,
      acknowledgedAt: null,
      repairStartedAt: null,
      resolvedAt: null,
      signedOffAt: null,
      assignee: null,
      peak,
      limit,
      cost: 0,
      costWithout: 0,
      recovered: 0,
    }
    this.incidents.push(incident)
    return incident
  }

  private resolve(incident: Incident, now: number, changes: Changes): void {
    incident.status = 'resolved'
    incident.resolvedAt = now
    changes.resolved.push(incident)
  }
}
