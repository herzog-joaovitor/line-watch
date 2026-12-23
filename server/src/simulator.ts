import {
  MACHINE_IDS,
  SPECS,
  TARGET_RATE,
  type Fault,
  type MachineId,
  type MachineState,
  type Reading,
} from '../../shared/protocol.ts'

// The physical side: five machines and the small gateway on each one that sends its readings.
// It knows nothing about alarms. The monitor only learns what the gateways send.

const TRIP_ABOVE_LIMIT = 14 // °C over the default limit: the machine shuts itself down
const TRIP_VIBRATION = 11
const HOP_SECONDS = 2 // how long the belt between two machines hides a neighbour's stop
const BUFFER_LIMIT = 600 // readings a gateway keeps while offline (10 minutes)
const RESEND = 3 // on reconnecting, a gateway repeats its last few readings to be safe

export interface MachineSim {
  temperature: number
  vibration: number
  fault: Fault | null
  tripped: boolean
  stoppedFor: number
  repairedAt: number | null
  online: boolean
  seq: number
  buffer: Reading[]
  sent: Reading[]
}

export interface SimulatorState {
  machines: Record<MachineId, MachineSim>
  produced: number
  lost: number
  rate: number
}

export function initialState(): SimulatorState {
  const machines = Object.fromEntries(
    MACHINE_IDS.map((id) => [
      id,
      {
        temperature: SPECS[id].temperature,
        vibration: SPECS[id].vibration,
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
  return { machines, produced: 0, lost: 0, rate: TARGET_RATE }
}

const towards = (value: number, target: number, share: number) => value + (target - value) * share

export class Simulator {
  state: SimulatorState
  private random: () => number

  constructor(state: SimulatorState = initialState(), random: () => number = Math.random) {
    this.state = state
    this.random = random
  }

  /** Advances one second and returns the readings that reach the server. */
  step(now: number): Reading[] {
    const { machines } = this.state
    for (const id of MACHINE_IDS) this.advance(id, now)

    const capacity = MACHINE_IDS.map((id) => this.capacity(id))
    const slowest = Math.min(...capacity.filter((c) => c > 0), TARGET_RATE)
    const arrived: Reading[] = []

    MACHINE_IDS.forEach((id, i) => {
      const m = machines[id]
      const state = this.flow(i)
      const rate = state === 'running' ? slowest : 0
      const reading: Reading = {
        machine: id,
        seq: ++m.seq,
        at: now,
        temperature: round(m.temperature + this.noise(0.4), 1),
        vibration: round(Math.max(0, m.vibration + this.noise(0.12)), 2),
        rate: round(rate, 1),
        state,
      }
      if (i === MACHINE_IDS.length - 1) {
        this.state.rate = rate
        this.state.produced += rate / 60
        this.state.lost += (TARGET_RATE - rate) / 60
      }
      m.buffer.push(reading)
      if (m.buffer.length > BUFFER_LIMIT) m.buffer.shift()
      if (m.online) {
        arrived.push(...m.buffer)
        m.sent = [...m.sent, ...m.buffer].slice(-RESEND)
        m.buffer = []
      }
    })
    return arrived
  }

  /** False when the machine is already broken. */
  breakMachine(id: MachineId, fault: Fault): boolean {
    const m = this.state.machines[id]
    if (m.fault) return false
    m.fault = fault
    m.repairedAt = null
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

  /** The fault goes away at `doneAt`. The readings then take a few seconds to settle. */
  repair(id: MachineId, doneAt: number): void {
    this.state.machines[id].repairedAt = doneAt
  }

  private advance(id: MachineId, now: number): void {
    const m = this.state.machines[id]
    const spec = SPECS[id]
    if (m.repairedAt !== null && now >= m.repairedAt) {
      m.fault = null
      m.tripped = false
      m.repairedAt = null
    }
    if (m.fault === 'overheat') {
      if (!m.tripped) m.temperature += 2.4
      if (m.temperature >= spec.limits.temperature + TRIP_ABOVE_LIMIT) m.tripped = true
    } else {
      m.temperature = towards(m.temperature, spec.temperature, 0.35)
    }
    if (m.fault === 'bearing') {
      if (!m.tripped) m.vibration *= 1.14
      if (m.vibration >= TRIP_VIBRATION) m.tripped = true
    } else {
      m.vibration = towards(m.vibration, spec.vibration, 0.5)
    }
    m.stoppedFor = this.capacity(id) === 0 ? m.stoppedFor + 1 : 0
  }

  private capacity(id: MachineId): number {
    const m = this.state.machines[id]
    if (m.fault === 'jam' || m.tripped) return 0
    // A worn bearing makes the machine slow itself down as it shakes harder.
    if (m.fault === 'bearing' && m.vibration > 4) return TARGET_RATE * 0.6
    return TARGET_RATE
  }

  private flow(index: number): MachineState {
    if (this.capacity(MACHINE_IDS[index]!) === 0) return 'stopped'
    let state: MachineState = 'running'
    MACHINE_IDS.forEach((id, other) => {
      const stoppedFor = this.state.machines[id].stoppedFor
      if (stoppedFor === 0 || stoppedFor <= Math.abs(other - index) * HOP_SECONDS) return
      if (other > index) state = 'blocked'
      else if (state !== 'blocked') state = 'starved'
    })
    return state
  }

  private noise(size: number): number {
    return (this.random() - 0.5) * 2 * size
  }
}

function round(value: number, digits: number): number {
  const f = 10 ** digits
  return Math.round(value * f) / f
}
