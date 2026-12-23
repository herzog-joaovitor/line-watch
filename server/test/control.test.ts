import { describe, expect, it } from 'vitest'
import { DEFAULT_POLICY, divide, optionsFor } from '../../shared/plan.ts'
import {
  LINES,
  RATED_SPEED,
  type Command,
  type Condition,
  type MachineId,
} from '../../shared/protocol.ts'
import { Plant } from '../src/plant.ts'

const START = 1_800_000_000_000

function setup() {
  let now = START
  const plant = new Plant(now, undefined, () => 0.5)
  let fastest = 0
  const run = (ticks: number) => {
    for (let i = 0; i < ticks; i++) {
      plant.tick((now += 1000))
      fastest = Math.max(fastest, ...plant.stats.rates)
    }
  }
  const until = (done: () => boolean, max = 150) => {
    for (let i = 0; i < max; i++) {
      if (done()) return
      run(1)
    }
    throw new Error(`Still waiting after ${max} ticks`)
  }
  const as = (role: 'operator' | 'manager', command: Command) => plant.command(role, command, now)
  const fix = () => {
    const incident = plant.monitor.incidents.findLast((i) => i.status === 'open')!
    expect(as('operator', { type: 'acknowledge', incident: incident.id })).toBeNull()
    expect(as('operator', { type: 'repair', incident: incident.id })).toBeNull()
  }
  run(5)
  return { plant, run, until, as, fix, fastest: () => fastest }
}
const all = (over: Partial<Record<1 | 2 | 3, Condition>> = {}) => LINES.map((l) => over[l] ?? 'ok')

describe('dividing the work', () => {
  it('gives a slow line what it can take and the rest to the others', () => {
    expect(divide(all({ 1: 'hot' }), DEFAULT_POLICY, false)).toEqual([24, 48, 48])
    expect(divide(all({ 2: 'stopped' }), DEFAULT_POLICY, false)).toEqual([48, 0, 48])
    expect(divide(all({ 2: 'stopped', 3: 'stopped' }), DEFAULT_POLICY, false)).toEqual([48, 0, 0])
  })

  it('runs no line faster than the plan needs', () => {
    expect(divide(all(), DEFAULT_POLICY, false)).toEqual([40, 40, 40])
    expect(divide(all(), DEFAULT_POLICY, true)).toEqual([48, 48, 48])
  })

  it("doesn't speed up a line it can't see or one close to its limit", () => {
    expect(divide(all({ 1: 'stopped', 2: 'blind' }), DEFAULT_POLICY, true)).toEqual([0, 40, 48])
    expect(divide(all({ 1: 'stopped', 2: 'warm' }), DEFAULT_POLICY, true)).toEqual([0, 40, 48])
  })

  it('stays inside the speed the owner allows', () => {
    const careful = { ...DEFAULT_POLICY, maxSpeed: 43 }
    expect(divide(all({ 1: 'stopped' }), careful, true)).toEqual([0, 43, 43])
  })
})

describe('a hot machine', () => {
  it('is slowed down before it shuts itself off, while the twin factory loses it', () => {
    const { plant, run, as } = setup()
    as('operator', { type: 'fault', machine: '1-pasteurizer', fault: 'overheat' })
    run(60)
    expect(plant.simulator.state.machines['1-pasteurizer'].tripped).toBe(false)
    expect(plant.twin.state.machines['1-pasteurizer'].tripped).toBe(true)
    expect(plant.stats.rates).toEqual([24, 48, 48])
    expect(plant.monitor.incidents).toMatchObject([{ status: 'open' }])
    expect(plant.stats.cost).toBeLessThan(200)
    expect(plant.stats.costWithout).toBeGreaterThan(3000)
  })

  it('is emptied before the repair, so nothing inside it is spoiled', () => {
    const { plant, until, as, fix } = setup()
    as('operator', { type: 'fault', machine: '1-pasteurizer', fault: 'overheat' })
    until(() => plant.monitor.incidents.length > 0)
    fix()
    until(() => plant.stats.rates[0] === 0)
    expect(plant.stats.scrapped).toBeLessThan(10)
    expect(plant.twin.state.scrapped).toBe(30)
    until(() => plant.control.decision.reason === 'catch_up')
    expect(plant.stats.rates).toEqual([48, 48, 48])
    until(() => plant.control.decision.reason === 'normal')
    expect(plant.behind).toBeLessThanOrEqual(0)
  })
})

it('sends no more bottles to a line that stopped, before the alarm is even sure', () => {
  const { plant, run, as } = setup()
  as('operator', { type: 'fault', machine: '2-labeler', fault: 'jam' })
  run(2)
  expect(plant.monitor.incidents).toEqual([])
  expect(plant.stats.rates).toEqual([48, 0, 48])
})

it('notices a stopped machine through its neighbours when it lost its signal', () => {
  const { plant, run, as } = setup()
  as('operator', { type: 'cut_signal', machine: '3-capper' })
  run(5)
  expect(plant.control.conditions[2]).toBe('blind')
  as('operator', { type: 'fault', machine: '3-capper', fault: 'jam' })
  run(4)
  expect(plant.control.decision).toMatchObject({ reason: 'stopped', line: 3, speeds: [48, 48, 0] })
})

describe('planned maintenance', () => {
  it('builds a reserve first, so the stop loses no production', () => {
    const { plant, until, run, as } = setup()
    expect(as('operator', { type: 'maintenance', line: 2 })).toBeNull()
    expect(as('operator', { type: 'maintenance', line: 3 })).toBe('not_now')
    run(5)
    expect(plant.control.decision).toMatchObject({ reason: 'reserve', speeds: [48, 48, 48] })
    until(() => plant.stats.rates[1] === 0)
    let worst = -Infinity
    until(() => {
      worst = Math.max(worst, plant.behind)
      return plant.events.some((e) => e.type === 'maintenance' && e.step === 'done')
    })
    expect(worst).toBeLessThanOrEqual(5)
    expect(plant.monitor.incidents).toEqual([])
    run(5)
    expect(plant.stats.cost).toBeLessThan(150)
    expect(plant.stats.costWithout).toBeGreaterThan(1900)
  })

  it('waits while another line is broken', () => {
    const { plant, run, as } = setup()
    as('operator', { type: 'maintenance', line: 2 })
    as('operator', { type: 'fault', machine: '1-filler', fault: 'jam' })
    run(45)
    expect(plant.stats.rates[1]).toBeGreaterThan(0)
    const steps = plant.events.flatMap((e) => (e.type === 'maintenance' ? [e.step] : []))
    expect(steps).toEqual(['planned', 'postponed'])
  })
})

describe("the owner's rules", () => {
  const off = { type: 'policy', ...DEFAULT_POLICY, autopilot: false } as const

  it('only a manager can change them', () => {
    const { as } = setup()
    expect(as('operator', off)).toBe('forbidden')
    expect(as('manager', off)).toBeNull()
  })

  it('without the autopilot, the factory loses exactly what its twin does', () => {
    const { plant, run, as, fix } = setup()
    as('manager', off)
    as('operator', { type: 'fault', machine: '1-pasteurizer', fault: 'overheat' })
    run(40)
    fix()
    run(60)
    expect(plant.stats.cost).toBeGreaterThan(3000)
    expect(Math.abs(plant.stats.cost - plant.stats.costWithout)).toBeLessThan(300)
  })
})

it('never exceeds the rated speed, whatever breaks and whenever', () => {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const { plant, run, as, fastest } = setup()
  const machines = Object.keys(plant.monitor.history) as MachineId[]
  for (let i = 0; i < 400; i++) {
    const machine = machines[Math.floor(random() * 15)]!
    const fault = (['overheat', 'bearing', 'jam'] as const)[Math.floor(random() * 3)]!
    if (random() < 0.15) as('operator', { type: 'fault', machine, fault })
    if (random() < 0.05) as('operator', { type: 'cut_signal', machine })
    if (random() < 0.05) as('operator', { type: 'maintenance', line: 1 })
    for (const { id, status } of plant.monitor.incidents) {
      if (status === 'open') as('operator', { type: 'acknowledge', incident: id })
      if (status === 'acknowledged') as('operator', { type: 'repair', incident: id })
    }
    run(5)
  }
  expect(fastest()).toBe(RATED_SPEED)
  // With nothing new breaking, it finds its way back to normal by itself.
  for (let i = 0; i < 40; i++) {
    for (const { id, status } of plant.monitor.incidents) {
      if (status === 'open') as('operator', { type: 'acknowledge', incident: id })
      if (status === 'acknowledged') as('operator', { type: 'repair', incident: id })
    }
    run(100)
  }
  expect(plant.stats.rates).toEqual([40, 40, 40])
  expect(plant.stats.cost).toBeLessThan(plant.stats.costWithout / 2)
})

describe('the options shown to the owner', () => {
  it('match what then happens', () => {
    const { plant, until, as, fix } = setup()
    as('operator', { type: 'fault', machine: '2-labeler', fault: 'jam' })
    until(() => plant.monitor.incidents.length > 0)
    const before = plant.stats
    const { options, best } = optionsFor(2, plant.control.conditions, plant.control.policy)
    expect(best).toBe('catch_up')
    const cost = (id: string) => options.find((o) => o.id === id)!.cost
    expect(cost('nothing')).toBeGreaterThan(cost('share'))
    expect(cost('share')).toBeGreaterThan(cost('catch_up'))
    fix()
    until(() => plant.control.decision.reason === 'normal')
    // The estimate starts now, the bottles lost before it are extra.
    expect(plant.stats.cost).toBeLessThan(cost('catch_up') * 1.6)
    const twin = plant.stats.costWithout - before.costWithout
    expect(Math.abs(twin - cost('nothing'))).toBeLessThan(cost('nothing') * 0.1)
  })

  it('recommend repairing a hot machine now over waiting', () => {
    const { options, best } = optionsFor(1, all({ 1: 'hot' }), DEFAULT_POLICY)
    expect(options.map((o) => o.id)).toEqual(['nothing', 'share', 'catch_up', 'wait'])
    expect(best).toBe('catch_up')
  })

  it("don't recommend what the rules forbid", () => {
    const strict = { ...DEFAULT_POLICY, catchUp: false }
    expect(optionsFor(1, all({ 1: 'stopped' }), strict).best).toBe('share')
    const off = { ...DEFAULT_POLICY, autopilot: false }
    expect(optionsFor(1, all({ 1: 'stopped' }), off).best).toBe('nothing')
  })
})
