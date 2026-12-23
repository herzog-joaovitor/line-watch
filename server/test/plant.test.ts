import { describe, expect, it } from 'vitest'
import {
  MACHINE_IDS,
  SPECS,
  kindOf,
  limitRange,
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
    expect(
      plant.command('operator', { type: 'fault', machine: '1-pasteurizer', fault }, now()),
    ).toBeNull()
    const detected = until(() => plant.monitor.incidents.length > 0)
    expect(detected).toBeLessThanOrEqual(15)
    run(20)
    // The machine also stops by now, but it is still one problem.
    expect(only()).toMatchObject({ kind: kind satisfies IncidentKind, status: 'open' })
    expect(only().costWithout).toBeGreaterThan(0)

    const { id } = only()
    expect(plant.command('operator', { type: 'repair', incident: id }, now())).toBe('not_now')
    expect(plant.command('operator', { type: 'acknowledge', incident: id }, now())).toBeNull()
    expect(plant.command('operator', { type: 'repair', incident: id }, now())).toBeNull()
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
    plant.command('operator', { type: 'fault', machine: '1-labeler', fault: 'jam' }, now())
    run(2)
    expect(plant.monitor.incidents).toEqual([])
    run(1)
    expect(plant.monitor.incidents).toHaveLength(1)
  })

  it('blames the machine that failed, not the ones waiting for it', () => {
    const { plant, run, only, now } = setup()
    run(5)
    plant.command('operator', { type: 'fault', machine: '1-pasteurizer', fault: 'jam' }, now())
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
    expect(plant.command('operator', jam, now())).toBeNull()
    expect(plant.command('operator', jam, now())).toBe('not_now')
  })
})

describe('a lost signal', () => {
  it('raises an alarm, then recovers every missing reading exactly once', () => {
    const { plant, run, only, now } = setup()
    run(10)
    plant.command('operator', { type: 'cut_signal', machine: '1-capper' }, now())
    run(20)
    expect(only()).toMatchObject({ kind: 'signal', machine: '1-capper' })
    expect(plant.monitor.history['1-capper']).toHaveLength(10)

    const { id } = only()
    plant.command('operator', { type: 'acknowledge', incident: id }, now())
    plant.command('operator', { type: 'repair', incident: id }, now())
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
    plant.command('operator', { type: 'cut_signal', machine: '1-filler' }, now())
    plant.command('operator', { type: 'fault', machine: '1-filler', fault: 'jam' }, now())
    const failedAt = now() + 1000
    run(20)
    const signal = plant.monitor.incidents[0]!
    plant.command('operator', { type: 'acknowledge', incident: signal.id }, now())
    plant.command('operator', { type: 'repair', incident: signal.id }, now())
    run(1)
    // It started when the machine measured it, not when the news arrived.
    expect(plant.monitor.incidents.at(-1)).toMatchObject({ kind: 'stopped', startedAt: failedAt })
  })
})

describe('who may do what', () => {
  function withIncident() {
    const ctx = setup()
    ctx.run(5)
    ctx.plant.command('operator', { type: 'fault', machine: '1-packer', fault: 'jam' }, ctx.now())
    ctx.run(5)
    return { ...ctx, id: ctx.only().id }
  }

  it('keeps manager actions from operators and the other way round', () => {
    const { plant, id, now } = withIncident()
    const as = (role: 'operator' | 'manager') => ({
      assign: plant.command(role, { type: 'assign', incident: id, to: 'Ana' }, now()),
      limit: plant.command(
        role,
        { type: 'limit', machine: '1-filler', metric: 'temperature', value: 60 },
        now(),
      ),
      acknowledge: plant.command(role, { type: 'acknowledge', incident: id }, now()),
    })
    expect(as('operator')).toEqual({ assign: 'forbidden', limit: 'forbidden', acknowledge: null })
    expect(as('manager')).toEqual({ assign: null, limit: null, acknowledge: 'forbidden' })
  })

  it('records who did it', () => {
    const { plant, id, now } = withIncident()
    plant.command('manager', { type: 'assign', incident: id, to: 'Bruno' }, now())
    expect(plant.events.at(-1)).toMatchObject({ actor: 'manager', type: 'assigned', to: 'Bruno' })
  })

  it('only signs off finished incidents, once', () => {
    const { plant, id, until, only, now } = withIncident()
    const sign = () => plant.command('manager', { type: 'sign_off', incident: id }, now())
    expect(sign()).toBe('not_now')
    plant.command('operator', { type: 'acknowledge', incident: id }, now())
    plant.command('operator', { type: 'repair', incident: id }, now())
    until(() => only().status === 'resolved')
    expect(sign()).toBeNull()
    expect(sign()).toBe('not_now')
  })

  it('stays quiet at the lowest limits a manager can set', () => {
    const plant = new Plant(START)
    for (const machine of MACHINE_IDS) {
      for (const metric of ['temperature', 'vibration'] as const) {
        const value = limitRange(machine, metric).min
        expect(
          plant.command('manager', { type: 'limit', machine, metric, value }, START),
        ).toBeNull()
      }
    }
    for (let i = 1; i <= 3600; i++) plant.tick(START + i * 1000)
    expect(plant.monitor.incidents).toEqual([])
    // Healthy readings also sit low enough to close an incident.
    for (const machine of MACHINE_IDS) {
      const { min } = limitRange(machine, 'temperature')
      expect(SPECS[kindOf(machine)].temperature + 0.4).toBeLessThan(min * 0.95)
    }
  })

  it('refuses limits outside the safe range', () => {
    const { plant, now } = setup()
    const set = (value: number) =>
      plant.command(
        'manager',
        { type: 'limit', machine: '1-filler', metric: 'temperature', value },
        now(),
      )
    expect(set(500)).toBe('out_of_range')
    expect(set(Number.NaN)).toBe('out_of_range')
    expect(set(45)).toBeNull()
  })
})
