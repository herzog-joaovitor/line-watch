import {
  HISTORY,
  LINES,
  MACHINE_IDS,
  SPECS,
  kindOf,
  limitsOf,
  lineOf,
  type Control,
  type Incident,
  type Line,
  type MachineId,
  type Output,
  type PlantEvent,
  type Reading,
  type ServerMessage,
  type Stats,
} from '../../shared/protocol.ts'

// What this browser knows about the factory, and how each server message changes it.

export interface PlantView {
  /** Server clock minus this device's clock, so elapsed times are right on any device. */
  clockOffset: number
  readings: Record<MachineId, Reading[]>
  incidents: Incident[]
  events: PlantEvent[]
  stats: Stats
  control: Control
  output: Output[]
}

type Change = Extract<ServerMessage, { type: 'snapshot' | 'update' }>

const byMachine = (readings: Reading[]) =>
  Object.fromEntries(
    MACHINE_IDS.map((id) => [id, readings.filter((r) => r.machine === id)]),
  ) as Record<MachineId, Reading[]>

export function apply(view: PlantView | null, message: Change, localNow: number): PlantView | null {
  const clockOffset = message.now - localNow
  const { stats, control } = message
  if (message.type === 'snapshot') {
    const { incidents, events } = message
    const readings = byMachine(message.readings)
    const { output } = message
    return {
      clockOffset,
      readings,
      incidents,
      events,
      stats,
      control,
      output,
    }
  }
  if (!view) return null
  const readings = { ...view.readings }
  for (const [id, fresh] of Object.entries(byMachine(message.readings)) as [
    MachineId,
    Reading[],
  ][]) {
    if (fresh.length > 0) readings[id] = [...readings[id], ...fresh].slice(-HISTORY)
  }
  const changed = new Map(message.incidents.map((i) => [i.id, i]))
  const incidents = view.incidents.map((i) => {
    const next = changed.get(i.id)
    changed.delete(i.id)
    return next ?? i
  })
  return {
    ...view,
    clockOffset,
    readings,
    incidents: [...incidents, ...changed.values()].slice(-50),
    events: message.events.length ? [...view.events, ...message.events].slice(-100) : view.events,
    stats,
    control,
    output: [...view.output, ...message.output].slice(-HISTORY),
  }
}

export const activeIncidents = (view: PlantView, machine?: MachineId) =>
  view.incidents.filter((i) => i.status !== 'resolved' && (!machine || i.machine === machine))

/** The incident that most needs somebody: unanswered ones first, then the oldest. */
export function mostUrgent(view: PlantView): Incident | undefined {
  const rank = { open: 0, acknowledged: 1, repairing: 2, resolved: 3 }
  return activeIncidents(view).sort(
    (a, b) => rank[a.status] - rank[b.status] || a.openedAt - b.openedAt,
  )[0]
}

export type Look = 'ok' | 'waiting' | 'alarm' | 'handled' | 'silent'

/** How a machine is drawn everywhere: colour is only for problems. */
export function lookOf(view: PlantView, machine: MachineId): Look {
  const active = activeIncidents(view, machine)
  const alarm = active.find((i) => i.kind !== 'signal')
  if (active.some((i) => i.kind === 'signal')) return 'silent'
  if (alarm) return alarm.status === 'open' ? 'alarm' : 'handled'
  const state = view.readings[machine].at(-1)?.state
  return state === undefined || state === 'running' ? 'ok' : 'waiting'
}

/** How far a machine is from normal towards its alarm: 0 is its usual reading, 1 is the limit. */
export function closeness(view: PlantView, machine: MachineId): number {
  const last = view.readings[machine].at(-1)
  if (!last) return 0
  const usual = SPECS[kindOf(machine)]
  const limits = limitsOf(machine)
  const near = (['temperature', 'vibration'] as const).map(
    (metric) => (last[metric] - usual[metric]) / (limits[metric] - usual[metric]),
  )
  return Math.min(1, Math.max(0, ...near))
}

/** Something was broken here, but there aren't enough bad readings for an alarm yet. */
export function waitingForAlarm(view: PlantView, machine: MachineId): boolean {
  const last = view.events.findLast((e) => {
    if (e.type === 'maintenance') return e.step === 'done' && e.line === lineOf(machine)
    const about = e.type === 'fault' || e.type === 'signal_cut' || e.type === 'opened'
    return about && e.machine === machine
  })
  return last?.type === 'fault' || last?.type === 'signal_cut'
}

/** The line whose repair is the question right now, if any. */
export function lineInTrouble(view: PlantView): Line | null {
  const urgent = activeIncidents(view).find((i) => i.kind !== 'signal' && i.status !== 'repairing')
  if (urgent) return lineOf(urgent.machine)
  const i = view.control.conditions.indexOf('stopped')
  return i < 0 ? null : LINES[i]!
}
