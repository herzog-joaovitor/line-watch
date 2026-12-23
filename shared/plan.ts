import {
  BOTTLE_VALUE,
  DRAIN_TICKS,
  FAST_REJECTS,
  LINES,
  MATERIAL_COST,
  NORMAL_SPEED,
  PASTEURIZER_HOLDS,
  PLAN,
  RATED_SPEED,
  REPAIR_TICKS,
  SLOW_SPEED,
  type Condition,
  type Line,
  type Policy,
} from './protocol.ts'

// How bottles are divided between the lines, and what each way to handle a repair would cost. The
// server uses it to decide and the web app to explain, so the two can't disagree.

export const DEFAULT_POLICY: Policy = { autopilot: true, maxSpeed: RATED_SPEED, catchUp: true }

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

/** The fastest a line may run in each condition. */
export function capOf(condition: Condition, maxSpeed: number): number {
  switch (condition) {
    case 'ok':
      return maxSpeed
    case 'warm':
    case 'blind': // it may be fine, but nobody can see it, so don't push it
      return NORMAL_SPEED
    case 'restarting':
    case 'hot':
    case 'worn':
    case 'draining':
      return SLOW_SPEED
    case 'service':
    case 'stopped':
      return 0
  }
}

/** Gives each line its normal share, then spreads what is missing over the lines with room to spare. */
export function divide(conditions: Condition[], policy: Policy, flatOut: boolean): number[] {
  if (!policy.autopilot) return conditions.map(() => NORMAL_SPEED)
  const caps = conditions.map((c) => capOf(c, policy.maxSpeed))
  if (flatOut) return caps
  const speeds = caps.map((cap) => Math.min(cap, NORMAL_SPEED))
  for (;;) {
    const missing = PLAN - sum(speeds)
    const free = speeds.flatMap((speed, i) => (speed < caps[i]! ? [i] : []))
    if (missing < 0.01 || free.length === 0) return speeds
    for (const i of free) speeds[i] = Math.min(caps[i]!, speeds[i]! + missing / free.length)
  }
}

const rejectsAt = (speed: number) => (speed > NORMAL_SPEED ? speed * FAST_REJECTS : 0)

/** Bottles worth making before a planned stop, so the stop itself loses nothing. */
export function reserveFor(line: Line, conditions: Condition[], maxSpeed: number): number {
  const during = conditions.map((c, i) => (LINES[i] === line ? 0 : capOf(c, maxSpeed)))
  const good = sum(during.map((speed) => speed - rejectsAt(speed)))
  return Math.ceil(Math.max(0, PLAN - good) * (REPAIR_TICKS + 1))
}

export type OptionId = 'nothing' | 'share' | 'catch_up' | 'wait'
export interface Option {
  id: OptionId
  /** Estimated R$ lost. */
  cost: number
  /** Minutes after the repair until production is back on plan. Null when it never is. */
  backIn: number | null
  allowed: boolean
}

/** What repairing this line would cost in each case, and which one the owner's rules lead to. */
export function optionsFor(line: Line, conditions: Condition[], policy: Policy) {
  const state = conditions[line - 1]!
  const running = capOf(state, RATED_SPEED) > 0
  const faster = policy.maxSpeed > NORMAL_SPEED ? policy.maxSpeed : RATED_SPEED
  const others = conditions.filter((_, i) => LINES[i] !== line)
  const fast = others.map((c) => capOf(c, faster))
  const normal = others.map((c) => Math.min(capOf(c, faster), NORMAL_SPEED))
  const minutes = REPAIR_TICKS + (running ? DRAIN_TICKS : 0)
  const fastRejects = sum(fast.map(rejectsAt))
  const price = (short: number, scrapped: number) => short * BOTTLE_VALUE + scrapped * MATERIAL_COST

  const spoiled = running ? PASTEURIZER_HOLDS : 0
  const nothing = price((PLAN - sum(normal)) * REPAIR_TICKS + spoiled, spoiled)

  const scrapped = fastRejects * minutes
  const drained = running ? SLOW_SPEED * DRAIN_TICKS : 0
  const short = Math.max(0, (PLAN - sum(fast)) * minutes - drained) + scrapped

  const all = [...fast, faster]
  const gain = sum(all.map((speed) => speed - rejectsAt(speed))) - PLAN
  const recover = (behind: number, already: number) => {
    if (gain <= 0) return { cost: price(behind, already), backIn: null }
    const backIn = behind / gain
    return { cost: price(0, already + sum(all.map(rejectsAt)) * backIn), backIn }
  }

  const options: Option[] = [
    { id: 'nothing', cost: nothing, backIn: null, allowed: true },
    {
      id: 'share',
      cost: price(short, scrapped),
      backIn: null,
      allowed: policy.autopilot && policy.maxSpeed > NORMAL_SPEED,
    },
    {
      id: 'catch_up',
      ...recover(short, scrapped),
      allowed: policy.autopilot && policy.maxSpeed > NORMAL_SPEED && policy.catchUp,
    },
  ]
  if (state === 'hot' || state === 'worn') {
    const rejects = fastRejects * 60
    const behind = Math.max(0, PLAN - SLOW_SPEED - sum(fast)) * 60 + rejects
    options.push({
      id: 'wait',
      ...recover(short + behind, scrapped + rejects),
      allowed: policy.autopilot && policy.maxSpeed > NORMAL_SPEED && policy.catchUp,
    })
  }
  const best = options.filter((o) => o.allowed).reduce((a, b) => (b.cost < a.cost ? b : a))
  return { options, best: best.id }
}
