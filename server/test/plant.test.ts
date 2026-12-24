import { describe, expect, it } from 'vitest'
import {
  MACHINE_IDS,
  SPECS,
  kindOf,
  type Incident,
  type IncidentKind,
  type MachineId,
} from '../../shared/protocol.ts'
import { Plant } from '../src/plant.ts'

const START = 1_800_000_000_000

/** A plant with a clock that only moves when told to, and no sensor noise. */
function setup() {
  let now = START
  const plant = new Plant(now, undefined, () => 0.5)
  const run = (seconds: number) => {
    for (let i = 0; i < seconds; i++) plant.tick((now += 1000))
  }
  const until = (done: () => boolean, max = 60) => {
    for (let i = 0; i < max; i++) {
      if (done()) return i
      run(1)
    }
    throw new Error(`Still waiting after ${max} seconds`)
  }
  const only = (): Incident => {
    expect(plant.monitor.incidents).toHaveLength(1)
    return plant.monitor.incidents[0]!
  }
  return { plant, run, until, only, now: () => now }
}

const lastState = (plant: Plant, machine: MachineId) => plant.monitor.history[machine].at(-1)!.state

describe('a healthy line', () => {
  it('runs for ten minutes at full speed without raising an alarm', () => {
    const { plant, run } = setup()
    run(600)
    expect(plant.monitor.incidents).toEqual([])
    expect(plant.stats).toMatchObject({ rates: [40, 40, 40], behind: 0, cost: 0, costWithout: 0 })
  })

  it('stays quiet with real sensor noise', () => {
    const plant = new Plant(START)
    for (let i = 1; i <= 3600; i++) plant.tick(START + i * 1000)
    expect(plant.monitor.incidents).toEqual([])
  })
})

describe('from fault to repair', () => {
  it.each([
    ['overheat', 'temperature'],
    ['bearing', 'vibration'],
    ['jam', 'stopped'],
  ] as const)('%s opens one %s incident and closes after the repair', (fault, kind) => {
    const { plant, run, until, only, now } = setup()
    run(5)
    expect(plant.command({ type: 'fault', machine: '1-pasteurizer', fault }, now())).toBeNull()
    const detected = until(() => plant.monitor.incidents.length > 0)
    expect(detected).toBeLessThanOrEqual(15)
    run(20)
    // The machine also stops by now, but it is still one problem.
    expect(only()).toMatchObject({ kind: kind satisfies IncidentKind, status: 'open' })
    expect(only().costWithout).toBeGreaterThan(0)

    const { id } = only()
    expect(plant.command({ type: 'repair', incident: id }, now())).toBe('not_now')
    expect(plant.command({ type: 'acknowledge', incident: id }, now())).toBeNull()
    expect(plant.command({ type: 'repair', incident: id }, now())).toBeNull()
    until(() => only().status === 'resolved', 40)
    until(() => plant.control.decision.reason === 'normal', 90)

    const { cost, costWithout } = only()
    expect(cost).toBeLessThan(costWithout / 5)
    run(30)
    expect(only()).toMatchObject({ status: 'resolved', cost, costWithout })
    expect(plant.stats).toMatchObject({ rates: [40, 40, 40] })
    expect(plant.behind).toBeLessThanOrEqual(0)
  })

  it('needs three bad readings in a row', () => {
    const { plant, run, now } = setup()
    run(5)
    plant.command({ type: 'fault', machine: '1-labeler', fault: 'jam' }, now())
    run(2)
    expect(plant.monitor.incidents).toEqual([])
    run(1)
    expect(plant.monitor.incidents).toHaveLength(1)
  })

  it('blames the machine that failed, not the ones waiting for it', () => {
    const { plant, run, only, now } = setup()
    run(5)
    plant.command({ type: 'fault', machine: '1-pasteurizer', fault: 'jam' }, now())
    run(15)
    expect(lastState(plant, '1-filler')).toBe('blocked')
    expect(lastState(plant, '1-capper')).toBe('blocked')
    expect(lastState(plant, '1-pasteurizer')).toBe('stopped')
    expect(lastState(plant, '1-packer')).toBe('starved')
    expect(only().machine).toBe('1-pasteurizer')
  })

  it("won't break a machine twice", () => {
    const { plant, now } = setup()
    const jam = { type: 'fault', machine: '1-filler', fault: 'jam' } as const
    expect(plant.command(jam, now())).toBeNull()
    expect(plant.command(jam, now())).toBe('not_now')
  })
})

describe('a lost signal', () => {
  it('raises an alarm, then recovers every missing reading exactly once', () => {
    const { plant, run, only, now } = setup()
    run(10)
    plant.command({ type: 'cut_signal', machine: '1-capper' }, now())
    run(20)
    expect(only()).toMatchObject({ kind: 'signal', machine: '1-capper' })
    expect(plant.monitor.history['1-capper']).toHaveLength(10)

    const { id } = only()
    plant.command({ type: 'acknowledge', incident: id }, now())
    plant.command({ type: 'repair', incident: id }, now())
    run(1)
    expect(only()).toMatchObject({ status: 'resolved', recovered: 20 })
    const seqs = plant.monitor.history['1-capper'].map((r) => r.seq)
    expect(seqs).toEqual(Array.from({ length: 31 }, (_, i) => i + 1))
    // The gateway repeated its last three readings to be safe.
    expect(plant.state.monitor.duplicates).toBe(3)
  })

  it('finds a problem that happened while the signal was down', () => {
    const { plant, run, now } = setup()
    run(10)
    plant.command({ type: 'cut_signal', machine: '1-filler' }, now())
    plant.command({ type: 'fault', machine: '1-filler', fault: 'jam' }, now())
    const failedAt = now() + 1000
    run(20)
    const signal = plant.monitor.incidents[0]!
    plant.command({ type: 'acknowledge', incident: signal.id }, now())
    plant.command({ type: 'repair', incident: signal.id }, now())
    run(1)
    // It started when the machine measured it, not when the news arrived.
    expect(plant.monitor.incidents.at(-1)).toMatchObject({ kind: 'stopped', startedAt: failedAt })
  })
})

it('only answers a problem once', () => {
  const { plant, run, only, now } = setup()
  run(5)
  plant.command({ type: 'fault', machine: '1-packer', fault: 'jam' }, now())
  run(5)
  const incident = only().id
  expect(plant.command({ type: 'repair', incident }, now())).toBe('not_now')
  expect(plant.command({ type: 'acknowledge', incident }, now())).toBeNull()
  expect(plant.events.at(-1)).toMatchObject({ actor: 'operator', type: 'acknowledged' })
  expect(plant.command({ type: 'acknowledge', incident }, now())).toBe('not_now')
  expect(plant.command({ type: 'repair', incident: 99 }, now())).toBe('not_found')
})

it('keeps healthy readings low enough to close an incident', () => {
  for (const machine of MACHINE_IDS) {
    const { temperature, vibration, limits } = SPECS[kindOf(machine)]
    expect(temperature + 0.4).toBeLessThan(limits.temperature * 0.95)
    expect(vibration + 0.12).toBeLessThan(limits.vibration * 0.95)
  }
})
