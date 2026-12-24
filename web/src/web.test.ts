import { describe, expect, it } from 'vitest'
import {
  type Control,
  type Incident,
  type PlantEvent,
  type Reading,
  type ServerMessage,
} from '../../shared/protocol.ts'
import { DEFAULT_POLICY } from '../../shared/plan.ts'
import { stretches } from './Chart.tsx'
import { WORDS, describe as describeEvent, explain, makeText } from './i18n.tsx'
import { backoff } from './live.ts'
import { apply, closeness, lookOf, mostUrgent, waitingForAlarm } from './plant.ts'
import { writeReport } from './report.ts'

const reading = (seq: number, over: Partial<Reading> = {}): Reading => ({
  machine: '1-filler',
  seq,
  at: seq * 1000,
  temperature: 38,
  vibration: 1.8,
  rate: 40,
  state: 'running',
  ...over,
})

const incident = (over: Partial<Incident> = {}): Incident => ({
  id: 1,
  machine: '1-filler',
  kind: 'temperature',
  status: 'open',
  startedAt: 10_000,
  openedAt: 12_000,
  acknowledgedAt: null,
  repairStartedAt: null,
  resolvedAt: null,
  peak: 69,
  limit: 55,
  cost: 0,
  costWithout: 0,
  recovered: 0,
  ...over,
})

const stats = {
  rates: [40, 40, 40],
  behind: 0,
  scrapped: 0,
  cost: 0,
  behindWithout: 0,
  scrappedWithout: 0,
  costWithout: 0,
}
const control: Control = {
  policy: DEFAULT_POLICY,
  conditions: ['ok', 'ok', 'ok'],
  decision: { reason: 'normal', line: null, speeds: [40, 40, 40] },
  maintenance: null,
}
const snapshot = (over: object = {}): ServerMessage & { type: 'snapshot' } => ({
  type: 'snapshot',
  now: 5000,
  readings: [reading(1), reading(2)],
  incidents: [],
  events: [],
  stats,
  control,
  output: [],
  viewers: 1,
  ...over,
})
const update = (over: object = {}): ServerMessage & { type: 'update' } => ({
  type: 'update',
  now: 6000,
  readings: [],
  incidents: [],
  events: [],
  stats,
  control,
  output: [],
  viewers: 1,
  ...over,
})

describe('the view of the factory', () => {
  it('adds new readings and replaces changed incidents', () => {
    let view = apply(null, snapshot({ incidents: [incident()] }), 4000)!
    expect(view.clockOffset).toBe(1000)
    view = apply(
      view,
      update({
        readings: [reading(3)],
        incidents: [incident({ status: 'acknowledged' }), incident({ id: 2, machine: '1-packer' })],
      }),
      5000,
    )!
    expect(view.readings['1-filler'].map((r) => r.seq)).toEqual([1, 2, 3])
    expect(view.incidents.map((i) => [i.id, i.status])).toEqual([
      [1, 'acknowledged'],
      [2, 'open'],
    ])
  })

  it('ignores updates that arrive before the first snapshot', () => {
    expect(apply(null, update(), 0)).toBeNull()
  })

  it('puts unanswered problems first, then the oldest', () => {
    const view = apply(
      null,
      snapshot({
        incidents: [
          incident({ id: 1, status: 'repairing', openedAt: 1 }),
          incident({ id: 2, openedAt: 3 }),
          incident({ id: 3, openedAt: 2 }),
          incident({ id: 4, status: 'resolved', openedAt: 0 }),
        ],
      }),
      0,
    )!
    expect(mostUrgent(view)?.id).toBe(3)
  })

  it('only colours machines that have a problem of their own', () => {
    const waiting = reading(3, { machine: '1-packer', state: 'starved' })
    const view = apply(null, snapshot({ readings: [waiting], incidents: [incident()] }), 0)!
    expect([lookOf(view, '1-filler'), lookOf(view, '1-packer'), lookOf(view, '1-capper')]).toEqual([
      'alarm',
      'waiting',
      'ok',
    ])
  })
})

it('measures how close a machine is to its alarm, from its usual reading', () => {
  const at = (over: Partial<Reading>) =>
    closeness(apply(null, snapshot({ readings: [reading(3, over)] }), 0)!, '1-filler')
  expect(at({})).toBe(0)
  expect(at({ temperature: 46.5 })).toBe(0.5)
  expect(at({ vibration: 6 })).toBe(1)
})

it('knows when a broken machine has no alarm yet', () => {
  const fault = { id: 1, at: 0, actor: 'visitor', type: 'fault', machine: '1-filler', fault: 'jam' }
  const opened = {
    id: 2,
    at: 0,
    actor: 'system',
    type: 'opened',
    machine: '1-filler',
    kind: 'stopped',
  }
  const after = (events: object[]) =>
    waitingForAlarm(apply(null, snapshot({ events }), 0)!, '1-filler')
  expect([after([]), after([fault]), after([fault, opened])]).toEqual([false, true, false])
})

it('breaks a chart line where readings are missing', () => {
  const parts = stretches([1, 2, 3, 9, 10].map((s) => reading(s)))
  expect(parts.map((p) => p.map((r) => r.seq))).toEqual([
    [1, 2, 3],
    [9, 10],
  ])
})

it('waits longer after each failed connection, up to ten seconds', () => {
  expect([0, 1, 2, 10].map((n) => backoff(n, 1))).toEqual([500, 1000, 2000, 10_000])
  expect(backoff(0, 0)).toBe(250)
})

describe('the incident report', () => {
  const done = incident({
    status: 'resolved',
    acknowledgedAt: 15_000,
    resolvedAt: 31_000,
    cost: 12,
    costWithout: 1920,
  })
  const events: PlantEvent[] = [
    { id: 1, at: 1000, actor: 'visitor', type: 'fault', machine: '1-packer', fault: 'jam' },
    { id: 2, at: 8000, actor: 'visitor', type: 'fault', machine: '1-filler', fault: 'overheat' },
    {
      id: 3,
      at: 12_000,
      actor: 'system',
      type: 'opened',
      machine: '1-filler',
      kind: 'temperature',
      incident: 1,
    },
    { id: 4, at: 40_000, actor: 'visitor', type: 'fault', machine: '1-filler', fault: 'jam' },
  ]

  it('states what was measured and what caused it', () => {
    const report = writeReport(done, events, makeText('en'))
    expect(report.summary).toBe(
      'The line 1 filler overheated. It reached 69 °C, over its limit of 55 °C. ' +
        'It took 21 min from the first sign to normal. ' +
        'It cost R$12.00. Without moving the work to the other lines, it would have cost R$1,920.00.',
    )
    expect(report).toMatchObject({ detectedIn: 2000, answeredIn: 3000, total: 21_000 })
    expect(report.events.map((e) => e.id)).toEqual([2, 3])
  })

  it('counts recovered readings after a lost signal, in Portuguese too', () => {
    const lost = { ...done, kind: 'signal' as const, peak: null, limit: null }
    const { summary } = writeReport({ ...lost, recovered: 18 }, [], makeText('pt'))
    expect(summary).toContain('A enchedora da linha 1 ficou sem sinal.')
    expect(summary).toContain('e 18 leituras que faltavam foram recuperadas')
    expect(summary).not.toContain('Custou')
  })

  it("doesn't claim every reading came back after an outage longer than a machine can keep", () => {
    const outage = (resolvedAt: number) =>
      writeReport(incident({ kind: 'signal', resolvedAt, recovered: 600 }), [], makeText('en'))
    expect(outage(300_000).summary).not.toContain('may be missing')
    expect(outage(900_000).summary).toContain('earlier ones may be missing')
  })
})

it('explains a decision and says whether it is enough', () => {
  const en = makeText('en')
  expect(explain({ reason: 'hot', line: 1, speeds: [24, 48, 48] }, en)).toBe(
    'Line 1 runs hot, so it was slowed before it shuts itself off. The lines now run at 24, 48 and 48, enough for the whole plan.',
  )
  expect(explain({ reason: 'stopped', line: 2, speeds: [48, 0, 48] }, makeText('pt'))).toContain(
    '48, 0 e 48, 96 das 120 garrafas planejadas por minuto.',
  )
})

it('says everything in both languages', () => {
  const keys = (value: object): string[] =>
    Object.entries(value).flatMap(([k, v]) =>
      typeof v === 'object' ? keys(v as object).map((x) => `${k}.${x}`) : [k],
    )
  expect(keys(WORDS.pt)).toEqual(keys(WORDS.en))
  const event: PlantEvent = {
    id: 1,
    at: 0,
    actor: 'operator',
    type: 'policy',
    autopilot: true,
    maxSpeed: 43,
    catchUp: true,
  }
  expect(describeEvent(event, makeText('pt'))).toBe(
    'Regras: velocidade até 43, recuperando depois de uma parada.',
  )
})
