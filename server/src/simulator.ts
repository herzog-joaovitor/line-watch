import {
  FAST_REJECTS,
  GATEWAY_KEEPS,
  KINDS,
  LINES,
  MACHINE_IDS,
  NORMAL_SPEED,
  PASTEURIZER_HOLDS,
  PLAN,
  RATED_SPEED,
  SLOW_SPEED,
  SPECS,
  kindOf,
  lineOf,
  machinesOf,
  type Fault,
  type Line,
  type MachineId,
  type MachineState,
  type Reading,
} from '../../shared/protocol.ts'

// The physical side: three lines of five machines, and the small gateway on each machine that sends
// its readings. It knows nothing about alarms or plans. It is told how fast to run each line, and the
// monitoring only learns what the gateways send.

const TRIP_ABOVE_LIMIT = 14 // °C over the default limit: the machine shuts itself down
const HOT_AT_SLOW_SPEED = 3 // °C over the limit where a machine without cooling settles when slowed
const WORN_VIBRATION = 6.5
const RESEND = 3 // on reconnecting, a gateway repeats its last few readings to be safe

export interface MachineSim {
  temperature: number
  vibration: number
  fault: Fault | null
  tripped: boolean
  stoppedFor: number
  /** When its repair ends. Null when nobody is working on it. */
  repairedAt: number | null
  online: boolean
  seq: number
  buffer: Reading[]
  sent: Reading[]
}

export interface SimulatorState {
  machines: Record<MachineId, MachineSim>
  speeds: number[]
  rates: number[]
  /** Lines with bottles inside the pasteurizer. */
  full: boolean[]
  planned: number
  good: number
  scrapped: number
}

export function initialState(): SimulatorState {
  const machines = Object.fromEntries(
    MACHINE_IDS.map((id) => [
      id,
      {
        temperature: SPECS[kindOf(id)].temperature,
        vibration: SPECS[kindOf(id)].vibration,
        fault: null,
        tripped: false,
        stoppedFor: 0,
        repairedAt: null,
        online: true,
        seq: 0,
        buffer: [],
        sent: [],
      } satisfies MachineSim,
    ]),
  ) as unknown as Record<MachineId, MachineSim>
  return {
    machines,
    speeds: LINES.map(() => NORMAL_SPEED),
    rates: LINES.map(() => NORMAL_SPEED),
    full: LINES.map(() => true),
    planned: 0,
    good: 0,
    scrapped: 0,
  }
}

const towards = (value: number, target: number, share: number) => value + (target - value) * share

export class Simulator {
  state: SimulatorState
  private random: () => number

  constructor(state: SimulatorState = initialState(), random: () => number = Math.random) {
    this.state = state
    this.random = random
  }

  /** Advances one tick and returns the readings that reach the server. */
  step(now: number): Reading[] {
    for (const id of MACHINE_IDS) this.advance(id, now)
    this.state.planned += PLAN
    return LINES.flatMap((line) => this.produce(line, now))
  }

  /** False when the machine is already broken or being worked on. */
  breakMachine(id: MachineId, fault: Fault): boolean {
    const m = this.state.machines[id]
    if (m.fault || m.repairedAt !== null) return false
    m.fault = fault
    return true
  }

  cutSignal(id: MachineId): boolean {
    const m = this.state.machines[id]
    if (!m.online) return false
    m.online = false
    return true
  }

  restoreSignal(id: MachineId): void {
    const m = this.state.machines[id]
    if (m.online) return
    m.online = true
    m.buffer = [...m.sent, ...m.buffer]
  }

  /** Stops these machines and works on them until `doneAt`. */
  repair(ids: MachineId[], doneAt: number): void {
    for (const id of ids) this.state.machines[id].repairedAt = doneAt
  }

  /** The line has been emptied, so stopping it spoils nothing. */
  emptied(line: Line): void {
    this.state.full[line - 1] = false
  }

  private produce(line: Line, now: number): Reading[] {
    const { state } = this
    const i = line - 1
    const ids = machinesOf(line)
    const capacity = ids.map((id) => this.capacity(id))
    const speed = Math.min(state.speeds[i]!, ...capacity.filter((c) => c > 0))
    const states = ids.map((_, index) => this.flow(ids, index))

    const pasteurizer = KINDS.indexOf('pasteurizer')
    if (capacity[pasteurizer] === 0 && state.full[i]) {
      state.full[i] = false
      state.scrapped += PASTEURIZER_HOLDS
      state.good -= PASTEURIZER_HOLDS
    } else if (states[pasteurizer] === 'running') state.full[i] = true

    const rate = states.at(-1) === 'running' ? speed : 0
    const rejected = rate > NORMAL_SPEED ? rate * FAST_REJECTS : 0
    state.rates[i] = rate
    state.good += rate - rejected
    state.scrapped += rejected

    return ids.flatMap((id, index) => {
      const m = state.machines[id]
      const reading: Reading = {
        machine: id,
        seq: ++m.seq,
        at: now,
        temperature: round(m.temperature + this.noise(0.4), 1),
        vibration: round(Math.max(0, m.vibration + this.noise(0.12)), 2),
        rate: states[index] === 'running' ? round(speed, 1) : 0,
        state: states[index]!,
      }
      m.buffer.push(reading)
      if (m.buffer.length > GATEWAY_KEEPS) m.buffer.shift()
      if (!m.online) return []
      const arrived = m.buffer
      m.sent = [...m.sent, ...arrived].slice(-RESEND)
      m.buffer = []
      return arrived
    })
  }

  private advance(id: MachineId, now: number): void {
    const m = this.state.machines[id]
    const { temperature, vibration, limits } = SPECS[kindOf(id)]
    if (m.repairedAt !== null && now >= m.repairedAt) {
      m.fault = null
      m.tripped = false
      m.repairedAt = null
    }
    const speed = this.state.speeds[lineOf(id) - 1]!
    const working = m.repairedAt === null
    const strain = speed > NORMAL_SPEED ? 1.03 : 1 // faster machines run a little warmer
    if (m.fault === 'overheat' && working) {
      // Without cooling, the heat depends on the speed: slow enough, it stays below the shutdown.
      const settles = limits.temperature + (speed > SLOW_SPEED ? 40 : HOT_AT_SLOW_SPEED)
      if (!m.tripped) m.temperature += Math.max(-1.5, Math.min(2.4, settles - m.temperature))
      if (m.temperature >= limits.temperature + TRIP_ABOVE_LIMIT) m.tripped = true
    } else {
      m.temperature = towards(m.temperature, temperature * strain, 0.35)
    }
    if (m.fault === 'bearing' && working) {
      m.vibration = Math.min(WORN_VIBRATION, m.vibration * 1.14)
    } else {
      m.vibration = towards(m.vibration, vibration * strain, 0.5)
    }
    m.stoppedFor = this.capacity(id) === 0 ? m.stoppedFor + 1 : 0
  }

  private capacity(id: MachineId): number {
    const m = this.state.machines[id]
    if (m.repairedAt !== null || m.fault === 'jam' || m.tripped) return 0
    // A worn bearing makes the machine slow itself down as it shakes harder.
    if (m.fault === 'bearing' && m.vibration > 4) return SLOW_SPEED
    return RATED_SPEED
  }

  private flow(ids: MachineId[], index: number): MachineState {
    const id = ids[index]!
    if (this.state.machines[id].repairedAt !== null) return 'service'
    if (this.capacity(id) === 0) return 'stopped'
    let state: MachineState = 'running'
    ids.forEach((other, i) => {
      // The belt between two machines hides a neighbour's stop for a tick.
      const { stoppedFor } = this.state.machines[other]
      if (stoppedFor === 0 || stoppedFor <= Math.abs(i - index)) return
      if (i > index) state = 'blocked'
      else if (state !== 'blocked') state = 'starved'
    })
    return state === 'running' && this.state.speeds[lineOf(id) - 1] === 0 ? 'idle' : state
  }

  private noise(size: number): number {
    return (this.random() - 0.5) * 2 * size
  }
}

function round(value: number, digits: number): number {
  const f = 10 ** digits
  return Math.round(value * f) / f
}
