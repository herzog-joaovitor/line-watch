import {
  LINES,
  NORMAL_SPEED,
  limitsOf,
  lineOf,
  machinesOf,
  type Condition,
  type Control,
  type Decision,
  type Line,
  type Reason,
} from '../../shared/protocol.ts'
import { DEFAULT_POLICY, divide, reserveFor } from '../../shared/plan.ts'
import type { Monitor } from './monitor.ts'

// Decides how fast each line runs. It only knows what the monitoring knows, stays inside the rules the
// owner set, and always gives a reason. Plain rules, so the same situation gets the same decision.

const NEAR_LIMIT = 0.95
const WORTH_CATCHING_UP = 5 // bottles

/** Work going on in a line: it empties until `drainedAt`, then is repaired until `doneAt`. */
export interface Service {
  drainedAt: number
  doneAt: number | null
  incident: number | null
}

export interface ControllerState extends Control {
  services: Record<Line, Service | null>
  catchingUp: boolean
  postponed: boolean
}

export function initialController(): ControllerState {
  return {
    policy: DEFAULT_POLICY,
    conditions: LINES.map(() => 'ok'),
    decision: { reason: 'normal', line: null, speeds: LINES.map(() => NORMAL_SPEED) },
    maintenance: null,
    services: { 1: null, 2: null, 3: null },
    catchingUp: false,
    postponed: false,
  }
}

export function conditionOf(line: Line, service: Service | null, monitor: Monitor): Condition {
  if (service) return service.doneAt === null ? 'draining' : 'service'
  const ids = machinesOf(line)
  const last = ids.map((id) => monitor.history[id].at(-1))
  // Waiting neighbours give away a stopped machine even when it has lost its signal.
  if (last.some((r) => r && ['stopped', 'blocked', 'starved'].includes(r.state))) return 'stopped'
  const active = monitor.incidents.filter(
    (i) => i.status !== 'resolved' && lineOf(i.machine) === line,
  )
  if (active.some((i) => i.kind !== 'signal' && i.status === 'repairing')) return 'restarting'
  if (active.some((i) => i.kind === 'temperature')) return 'hot'
  if (active.some((i) => i.kind === 'vibration')) return 'worn'
  if (active.some((i) => i.kind === 'signal')) return 'blind'
  const near = ids.some((id, i) => {
    const limits = limitsOf(id)
    const r = last[i]
    return (
      r &&
      (r.temperature >= limits.temperature * NEAR_LIMIT ||
        r.vibration >= limits.vibration * NEAR_LIMIT)
    )
  })
  return near ? 'warm' : 'ok'
}

/** Updates the state and returns the decision when the speeds changed. */
export function decide(state: ControllerState, monitor: Monitor, behind: number): Decision | null {
  const { policy, maintenance } = state
  state.conditions = LINES.map((line) => conditionOf(line, state.services[line], monitor))
  if (behind > WORTH_CATCHING_UP) state.catchingUp = true
  if (behind <= 0) state.catchingUp = false

  const reserving =
    maintenance !== null &&
    -behind < reserveFor(maintenance.line, state.conditions, policy.maxSpeed)
  const catching = state.catchingUp && policy.catchUp
  const speeds = divide(state.conditions, policy, reserving || catching)
  const before = state.decision
  state.decision = { ...reasonFor(state, reserving, catching), speeds }
  return speeds.some((speed, i) => Math.abs(speed - before.speeds[i]!) > 0.01)
    ? state.decision
    : null
}

const WORST_FIRST = ['stopped', 'service', 'draining', 'hot', 'worn', 'restarting'] as const

function reasonFor(
  { conditions, maintenance, policy }: ControllerState,
  reserving: boolean,
  catching: boolean,
): { reason: Reason; line: Line | null } {
  if (!policy.autopilot) return { reason: 'normal', line: null }
  for (const condition of WORST_FIRST) {
    const i = conditions.indexOf(condition)
    if (i >= 0) return { reason: condition === 'draining' ? 'service' : condition, line: LINES[i]! }
  }
  if (reserving) return { reason: 'reserve', line: maintenance!.line }
  return { reason: catching ? 'catch_up' : 'normal', line: null }
}
