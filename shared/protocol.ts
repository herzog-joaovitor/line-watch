// What the server and the web app agree on. Types and plain data only.

export const LINES = [1, 2, 3] as const
export type Line = (typeof LINES)[number]
export const KINDS = ['filler', 'capper', 'pasteurizer', 'labeler', 'packer'] as const
export type Kind = (typeof KINDS)[number]

/** A machine is its line and its kind: `2-capper` is the capper on line 2. */
export type MachineId = `${Line}-${Kind}`
export const machinesOf = (line: Line): MachineId[] =>
  KINDS.map((kind) => `${line}-${kind}` as const)
export const MACHINE_IDS: readonly MachineId[] = LINES.flatMap(machinesOf)
export const lineOf = (id: MachineId) => Number(id[0]) as Line
export const kindOf = (id: MachineId) => id.slice(2) as Kind

export const FAULTS = ['overheat', 'bearing', 'jam'] as const
export type Fault = (typeof FAULTS)[number]

export const TECHNICIANS = ['Ana', 'Bruno', 'Carla'] as const
export type Technician = (typeof TECHNICIANS)[number]

export type Role = 'operator' | 'manager'
export type Metric = 'temperature' | 'vibration'

/**
 * running: producing. stopped: its own problem. blocked / starved: waiting for a neighbour.
 * idle: healthy, but its line gets no bottles. service: stopped on purpose, for a repair.
 */
export type MachineState = 'running' | 'stopped' | 'blocked' | 'starved' | 'idle' | 'service'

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
export const SPECS: Record<Kind, MachineSpec> = {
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
  const normal = SPECS[kindOf(machine)][metric]
  return metric === 'temperature'
    ? { min: Math.ceil(normal * 1.1), max: 110 }
    : { min: Math.max(2.5, Math.ceil(normal * 12.5) / 10), max: 9 }
}

// Time runs sixty times faster than in a real factory: one tick, a second here, is one minute there.
// Speeds are in bottles a minute, so a line at 40 makes 40 bottles in each tick.
export const TICK_MS = 1000
export const NORMAL_SPEED = 40 // the best speed for each line: faster ones reject more bottles
export const RATED_SPEED = 48 // the fastest the machines are built for. Never exceeded.
export const SLOW_SPEED = 24 // slow enough for a hot or worn machine to keep going
export const PLAN = NORMAL_SPEED * LINES.length // bottles the factory should make each minute
export const FAST_REJECTS = 0.01 // extra share of bottles rejected above the normal speed
export const PASTEURIZER_HOLDS = 30 // bottles inside it, spoiled when it stops without emptying
export const BOTTLE_VALUE = 2.4 // R$ lost for each planned bottle that isn't made
export const MATERIAL_COST = 0.9 // R$ of material in each bottle thrown away
export const REPAIR_TICKS = 20
export const DRAIN_TICKS = 3 // to let a line empty before stopping it
export const MAINTENANCE_NOTICE = 30 // ticks between planning maintenance and starting it
export const SIGNAL_TIMEOUT_MS = 3000
export const GATEWAY_KEEPS = 600 // readings a machine's gateway keeps while offline
export const HISTORY = 120 // readings kept per machine for the live view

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
  /**
   * R$ lost from this incident until production caught up, and what the same incident cost the twin
   * factory where no work is moved.
   */
  cost: number
  costWithout: number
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
  | ({ type: 'decision' } & Decision)
  | ({ type: 'policy' } & Policy)
  | { type: 'maintenance'; line: Line; step: 'planned' | 'postponed' | 'started' | 'done' }

export type PlantEvent = { id: number; at: number; actor: Actor } & EventBody

/** What the monitoring believes about a line, from best to worst. */
export type Condition =
  | 'ok'
  | 'warm' // close to a limit
  | 'blind' // a machine is not reporting
  | 'restarting' // just repaired
  | 'hot'
  | 'worn'
  | 'draining' // emptying before a stop
  | 'service'
  | 'stopped'

export type Reason =
  'normal' | 'catch_up' | 'reserve' | Exclude<Condition, 'ok' | 'warm' | 'blind' | 'draining'>

/** The speed given to each line, and why. */
export interface Decision {
  reason: Reason
  line: Line | null
  speeds: number[]
}

/** What the owner allows Line Watch to do without asking. */
export interface Policy {
  autopilot: boolean
  maxSpeed: number
  catchUp: boolean
}

export interface Control {
  policy: Policy
  conditions: Condition[]
  decision: Decision
  maintenance: { line: Line; startsAt: number } | null
}

export interface Stats {
  /** Bottles a minute leaving each line right now. */
  rates: number[]
  /** Bottles behind the plan. Negative when there is a reserve. */
  behind: number
  scrapped: number
  cost: number
  costWithout: number
}

/** Bottles made in one tick, here and in the twin factory where no work is moved. */
export interface Output {
  at: number
  here: number
  twin: number
}

export type Command =
  | { type: 'fault'; machine: MachineId; fault: Fault }
  | { type: 'cut_signal'; machine: MachineId }
  | { type: 'acknowledge'; incident: number }
  | { type: 'repair'; incident: number }
  | { type: 'assign'; incident: number; to: Technician }
  | { type: 'sign_off'; incident: number }
  | { type: 'limit'; machine: MachineId; metric: Metric; value: number }
  | { type: 'maintenance'; line: Line }
  | ({ type: 'policy' } & Policy)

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
      control: Control
      output: Output[]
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
      control: Control
      output: Output[]
      viewers: number
    }
  | { type: 'error'; error: CommandError | 'bad_message' | 'bad_token' | 'busy' }

export interface PlantTokens {
  operator: string
  manager: string
}
