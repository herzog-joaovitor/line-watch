// What the server and the web app agree on. Types and plain data only.

export const MACHINE_IDS = ['filler', 'capper', 'pasteurizer', 'labeler', 'packer'] as const
export type MachineId = (typeof MACHINE_IDS)[number]

export const FAULTS = ['overheat', 'bearing', 'jam'] as const
export type Fault = (typeof FAULTS)[number]

export const TECHNICIANS = ['Ana', 'Bruno', 'Carla'] as const
export type Technician = (typeof TECHNICIANS)[number]

export type Role = 'operator' | 'manager'
export type Metric = 'temperature' | 'vibration'

/** running: producing. stopped: its own problem. blocked / starved: waiting for a neighbour. */
export type MachineState = 'running' | 'stopped' | 'blocked' | 'starved'

export interface Limits {
  temperature: number
  vibration: number
}

export interface MachineSpec {
  temperature: number
  vibration: number
  limits: Limits
}

/** Normal values and default alarm limits. Temperature in °C, vibration in mm/s. */
export const SPECS: Record<MachineId, MachineSpec> = {
  filler: { temperature: 38, vibration: 1.8, limits: { temperature: 55, vibration: 4.5 } },
  capper: { temperature: 41, vibration: 2.2, limits: { temperature: 58, vibration: 4.5 } },
  pasteurizer: { temperature: 72, vibration: 1.4, limits: { temperature: 85, vibration: 4.5 } },
  labeler: { temperature: 36, vibration: 1.6, limits: { temperature: 53, vibration: 4.5 } },
  packer: { temperature: 40, vibration: 2.4, limits: { temperature: 57, vibration: 4.5 } },
}

/**
 * How far a manager may move a limit. Never so close to the normal value that a healthy machine
 * would keep its own alarm open.
 */
export function limitRange(machine: MachineId, metric: Metric): { min: number; max: number } {
  const normal = SPECS[machine][metric]
  return metric === 'temperature'
    ? { min: Math.ceil(normal * 1.1), max: 110 }
    : { min: Math.max(2.5, Math.ceil(normal * 12.5) / 10), max: 9 }
}

export const TICK_MS = 1000
export const TARGET_RATE = 40 // bottles a minute
export const BOTTLE_VALUE = 2.4 // R$
export const REPAIR_MS = 5000
export const SIGNAL_TIMEOUT_MS = 3000
export const GATEWAY_KEEPS = 600 // readings a machine's gateway keeps while offline (10 minutes)
export const HISTORY = 180 // readings kept per machine for the live view

export interface Reading {
  machine: MachineId
  /** Counts up per machine. Together with the machine it identifies a reading. */
  seq: number
  /** When the machine measured it, not when the server received it. */
  at: number
  temperature: number
  vibration: number
  rate: number
  state: MachineState
}

export type IncidentKind = 'temperature' | 'vibration' | 'stopped' | 'signal'
export type IncidentStatus = 'open' | 'acknowledged' | 'repairing' | 'resolved'

export interface Incident {
  id: number
  machine: MachineId
  kind: IncidentKind
  status: IncidentStatus
  /** Time of the first bad reading. */
  startedAt: number
  /** Time the alarm was raised. */
  openedAt: number
  acknowledgedAt: number | null
  repairStartedAt: number | null
  resolvedAt: number | null
  signedOffAt: number | null
  assignee: Technician | null
  /** Highest value seen and the limit it broke. Null when the incident has no measured value. */
  peak: number | null
  limit: number | null
  /** Bottles the line lost while this incident was open. */
  lost: number
  /** Readings that arrived late, once the signal came back. */
  recovered: number
}

export type Actor = Role | 'visitor' | 'system'

export type EventBody =
  | { type: 'started' }
  | { type: 'fault'; machine: MachineId; fault: Fault }
  | { type: 'signal_cut'; machine: MachineId }
  | { type: 'opened'; machine: MachineId; kind: IncidentKind; incident: number }
  | { type: 'acknowledged'; machine: MachineId; incident: number }
  | { type: 'assigned'; machine: MachineId; incident: number; to: Technician }
  | { type: 'repair_started'; machine: MachineId; incident: number }
  | { type: 'resolved'; machine: MachineId; incident: number; recovered: number }
  | { type: 'signed_off'; machine: MachineId; incident: number }
  | { type: 'limit'; machine: MachineId; metric: Metric; from: number; to: number }

export type PlantEvent = { id: number; at: number; actor: Actor } & EventBody

export interface Stats {
  rate: number
  produced: number
  lost: number
}

export type Command =
  | { type: 'fault'; machine: MachineId; fault: Fault }
  | { type: 'cut_signal'; machine: MachineId }
  | { type: 'acknowledge'; incident: number }
  | { type: 'repair'; incident: number }
  | { type: 'assign'; incident: number; to: Technician }
  | { type: 'sign_off'; incident: number }
  | { type: 'limit'; machine: MachineId; metric: Metric; value: number }

export type CommandError = 'forbidden' | 'not_found' | 'not_now' | 'out_of_range'

export type ClientMessage = { type: 'join'; token: string } | Command

export type ServerMessage =
  | {
      type: 'snapshot'
      now: number
      role: Role
      readings: Reading[]
      incidents: Incident[]
      events: PlantEvent[]
      limits: Record<MachineId, Limits>
      stats: Stats
      viewers: number
    }
  | {
      type: 'update'
      now: number
      readings: Reading[]
      incidents: Incident[]
      events: PlantEvent[]
      limits?: Record<MachineId, Limits>
      stats: Stats
      viewers: number
    }
  | { type: 'error'; error: CommandError | 'bad_message' | 'bad_token' | 'busy' }

export interface PlantTokens {
  operator: string
  manager: string
}
