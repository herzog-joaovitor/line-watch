import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  inject,
  it,
  onTestFinished,
} from 'vitest'
import { WebSocket } from 'ws'
import { freePort } from '../../scripts/postgres.ts'
import type { ClientMessage, PlantTokens, Reading, ServerMessage } from '../../shared/protocol.ts'
import { buildApp, type AppOptions } from '../src/app.ts'
import { Hub } from '../src/hub.ts'
import { Store } from '../src/store.ts'

type Snapshot = Extract<ServerMessage, { type: 'snapshot' }>
type Update = Extract<ServerMessage, { type: 'update' }>

let store: Store
let hub: Hub
let app: FastifyInstance
let port: number
let now: number
const sockets: WebSocket[] = []

async function boot(options: { maxPlants?: number; warmUp?: number } & Partial<AppOptions> = {}) {
  hub = new Hub(store, options.maxPlants ?? 50, options.warmUp ?? 0)
  app = await buildApp({ plantsPerMinute: 100, ...options, store, hub })
  await app.listen({ port: 0, host: '127.0.0.1' })
  port = (app.server.address() as { port: number }).port
}

async function shutDown() {
  sockets.splice(0).forEach((s) => s.terminate())
  await hub.stop()
  await app.close()
}

/** Moves every open factory forward without waiting for real seconds. */
function run(seconds: number) {
  for (let i = 0; i < seconds; i++) hub.tick((now += 1000))
}

const createPlant = async () =>
  (await (
    await fetch(`http://127.0.0.1:${port}/api/plants`, { method: 'POST' })
  ).json()) as PlantTokens

async function connect(token?: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/live`)
  sockets.push(socket)
  const messages: ServerMessage[] = []
  let closed: number | null = null
  socket.on('message', (raw: Buffer) => messages.push(JSON.parse(raw.toString()) as ServerMessage))
  socket.on('close', (code) => (closed = code))
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject))
  const send = (message: ClientMessage) => socket.send(JSON.stringify(message))
  if (token) send({ type: 'join', token })
  const wait = async <T>(find: () => T | undefined | null | false): Promise<T> => {
    for (let i = 0; i < 200; i++) {
      const found = find()
      if (found) return found
      await sleep(10)
    }
    throw new Error(`Nothing after 2 s. Got: ${messages.map((m) => m.type).join(', ')}`)
  }
  const snapshot = () => wait(() => messages.find((m): m is Snapshot => m.type === 'snapshot'))
  const update = (match: (m: Update) => unknown) =>
    wait(() => messages.find((m): m is Update => m.type === 'update' && Boolean(match(m))))
  return { socket, messages, send, wait, snapshot, update, closed: () => wait(() => closed) }
}

beforeAll(async () => {
  store = new Store(inject('databaseUrl'))
  await store.migrate()
})
afterAll(() => store.close())
afterEach(shutDown)

describe('live connection', () => {
  it('opens a new factory with two quiet hours already on its charts', async () => {
    await boot({ warmUp: 120 })
    const { operator } = await createPlant()
    const snapshot = await (await connect(operator)).snapshot()
    expect(snapshot.readings).toHaveLength(15 * 120)
    expect(snapshot.incidents).toEqual([])
    expect(snapshot.stats).toMatchObject({ rates: [40, 40, 40], cost: 0 })
  })

  it('shows an action by one person to everyone watching', async () => {
    await boot()
    now = Date.now()
    const tokens = await createPlant()
    const operator = await connect(tokens.operator)
    const manager = await connect(tokens.manager)
    expect((await operator.snapshot()).role).toBe('operator')
    expect((await manager.snapshot()).role).toBe('manager')

    operator.send({ type: 'fault', machine: '1-labeler', fault: 'jam' })
    await manager.update((m) => m.events.some((e) => e.type === 'fault'))
    run(4)
    const opened = await manager.update((m) => m.incidents.length > 0)
    manager.send({ type: 'assign', incident: opened.incidents[0]!.id, to: 'Carla' })
    await operator.update((m) => m.incidents.some((i) => i.assignee === 'Carla'))
  })

  it('checks permissions on the server', async () => {
    await boot()
    const { operator } = await createPlant()
    const client = await connect(operator)
    await client.snapshot()
    client.send({ type: 'limit', machine: '1-filler', metric: 'temperature', value: 60 })
    await client.wait(() =>
      client.messages.some((m) => m.type === 'error' && m.error === 'forbidden'),
    )
  })

  it('keeps factories apart', async () => {
    await boot()
    now = Date.now()
    const [mine, other] = await Promise.all([createPlant(), createPlant()])
    const a = await connect(mine.operator)
    const b = await connect(other.operator)
    await Promise.all([a.snapshot(), b.snapshot()])
    a.send({ type: 'fault', machine: '1-filler', fault: 'jam' })
    await a.update((m) => m.events.some((e) => e.type === 'fault'))
    run(5)
    await a.update((m) => m.incidents.length > 0)
    await b.update((m) => m.readings.length > 0)
    expect(b.messages.some((m) => m.type === 'update' && m.incidents.length > 0)).toBe(false)
  })

  it('turns away unknown tokens, nonsense and floods', async () => {
    await boot()
    const stranger = await connect('x'.repeat(32))
    expect(await stranger.closed()).toBe(4000)

    const { operator } = await createPlant()
    const client = await connect(operator)
    await client.snapshot()
    client.socket.send('not json')
    client.socket.send(JSON.stringify({ type: 'fault', machine: 'reactor', fault: 'jam' }))
    await client.wait(
      () =>
        client.messages.filter((m) => m.type === 'error' && m.error === 'bad_message').length === 2,
    )
    for (let i = 0; i < 20; i++) client.send({ type: 'cut_signal', machine: '1-filler' })
    expect(await client.closed()).toBe(1008)
  })

  it('says it is busy instead of slowing down for everyone', async () => {
    await boot({ maxPlants: 1 })
    const [first, second] = [await createPlant(), await createPlant()]
    await (await connect(first.operator)).snapshot()
    expect(await (await connect(second.operator)).closed()).toBe(4001)
  })
})

describe('storage', () => {
  it('picks up where it left off after a restart', async () => {
    await boot()
    now = Date.now()
    const { operator } = await createPlant()
    let client = await connect(operator)
    await client.snapshot()
    client.send({ type: 'fault', machine: '1-capper', fault: 'jam' })
    await client.update((m) => m.events.some((e) => e.type === 'fault'))
    run(8)
    await shutDown()

    await boot()
    client = await connect(operator)
    const restored = await client.snapshot()
    expect(restored.readings).toHaveLength(15 * 8)
    expect(restored.incidents).toMatchObject([{ machine: '1-capper', status: 'open' }])
    client.send({ type: 'acknowledge', incident: restored.incidents[0]!.id })
    await client.update((m) => m.incidents.some((i) => i.status === 'acknowledged'))
    now += 60_000
    run(2)
    // The pause doesn't count as a lost signal.
    const kinds = client.messages.flatMap((m) => (m.type === 'update' ? m.incidents : []))
    expect(kinds.some((i) => i.kind === 'signal')).toBe(false)
  })

  it('gives a new factory to somebody whose saved one is from an older version', async () => {
    await boot()
    const { operator } = await createPlant()
    const admin = new pg.Client(inject('databaseUrl'))
    await admin.connect()
    const { id } = (await store.find(operator))!
    await admin.query("UPDATE plants SET state = state - 'version' WHERE id = $1", [id])
    await admin.end()
    expect(await (await connect(operator)).closed()).toBe(4000)
  })

  it('keeps going without the database and saves everything once it is back', async () => {
    await boot()
    now = Date.now()
    const { operator } = await createPlant()
    const client = await connect(operator)
    await client.snapshot()
    const save = store.save.bind(store)
    store.save = () => Promise.reject(new Error('database is down'))
    const quiet = console.error
    console.error = () => {}
    for (let i = 0; i < 5; i++) {
      run(1)
      await sleep(5)
    }
    await client.wait(() => client.messages.filter((m) => m.type === 'update').length >= 5)
    store.save = save
    console.error = quiet
    await sleep(20)
    run(1)
    await hub.stop()
    const found = await store.find(operator)
    const rows = await store.readingsBetween(found!.id, '1-filler', now - 60_000, now + 1)
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('survives database connections being cut in the middle of saving', async () => {
    await boot()
    now = Date.now()
    const { operator } = await createPlant()
    const client = await connect(operator)
    await client.snapshot()
    const quiet = console.error
    console.error = () => {}
    const admin = new pg.Client(inject('databaseUrl'))
    await admin.connect()
    let cut = 0
    for (let i = 0; i < 100; i++) {
      run(1)
      const { rowCount } = await admin.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
         WHERE datname = current_database() AND pid <> pg_backend_pid()`,
      )
      cut += rowCount ?? 0
      await sleep(3)
    }
    await admin.end()
    expect(cut).toBeGreaterThan(20)
    await sleep(50)
    run(1)
    await sleep(50)
    console.error = quiet
    await hub.stop()
    const { id } = (await store.find(operator))!
    const rows = await store.readingsBetween(id, '1-filler', now - 200_000, now + 1)
    expect(rows.map((r) => r.seq)).toEqual(Array.from({ length: 101 }, (_, i) => i + 1))
  })

  it('gives back the readings around an incident, only to that factory', async () => {
    await boot()
    now = Date.now()
    const { manager } = await createPlant()
    await (await connect(manager)).snapshot()
    run(10)
    await sleep(100)
    run(1)
    await sleep(100)
    const url = `http://127.0.0.1:${port}/api/readings?machine=1-packer&from=${now - 5000}&to=${now}`
    const rows = (await (
      await fetch(url, { headers: { authorization: `Bearer ${manager}` } })
    ).json()) as Reading[]
    expect(rows).toHaveLength(6)
    expect(rows[0]).toMatchObject({ machine: '1-packer', state: 'running' })
    expect((await fetch(url)).status).toBe(401)
  })
})

it('limits how many live connections one address can hold', async () => {
  await boot({ connectionsPerAddress: 2 })
  const { operator } = await createPlant()
  const first = await connect(operator)
  const second = await connect(operator)
  await Promise.all([first.snapshot(), second.snapshot()])
  expect(await (await connect(operator)).closed()).toBe(4001)
  first.socket.close()
  await first.closed()
  await sleep(20)
  await (await connect(operator)).snapshot()
})

it('limits how many factories one address can create', async () => {
  await boot({ plantsPerMinute: 2, addressHeader: 'cf-connecting-ip' })
  const create = (address = '203.0.113.1') =>
    fetch(`http://127.0.0.1:${port}/api/plants`, {
      method: 'POST',
      headers: { 'cf-connecting-ip': address },
    })
  expect([(await create()).status, (await create()).status, (await create()).status]).toEqual([
    201, 201, 429,
  ])
  expect((await create('203.0.113.2')).status).toBe(201)
})

describe('limits', () => {
  it('counts new factories and connections for each visitor, as the proxy names them', async () => {
    await boot({ plantsPerMinute: 1, connectionsPerAddress: 1, addressHeader: 'x-visitor' })
    const create = (visitor: string) =>
      fetch(`http://127.0.0.1:${port}/api/plants`, {
        method: 'POST',
        headers: { 'x-visitor': visitor },
      }).then((r) => r.status)
    expect([await create('a'), await create('a'), await create('b')]).toEqual([201, 429, 201])

    const first = await connect()
    expect(await (await connect()).closed()).toBe(4001)
    first.socket.close()
    await first.closed()
    const { operator } = JSON.parse(
      (await app.inject({ method: 'POST', url: '/api/plants', headers: { 'x-visitor': 'c' } }))
        .body,
    ) as PlantTokens
    await (await connect(operator)).snapshot()
  })

  it('lets ten people watch one factory', async () => {
    await boot()
    const { operator } = await createPlant()
    for (let i = 0; i < 10; i++) await (await connect(operator)).snapshot()
    expect(await (await connect(operator)).closed()).toBe(4001)
  })
})

describe('housekeeping', () => {
  const sql = async (query: string, values: unknown[] = []) => {
    const client = new pg.Client(inject('databaseUrl'))
    await client.connect()
    try {
      return (await client.query(query, values)).rows as Record<string, unknown>[]
    } finally {
      await client.end()
    }
  }

  it('puts away a factory nobody watches, and the pause is no lost signal', async () => {
    await boot()
    now = Date.now()
    const { operator } = await createPlant()
    const viewer = await connect(operator)
    await viewer.snapshot()
    run(5)
    viewer.socket.close()
    await viewer.closed()
    await sleep(50)
    hub.tick(Date.now() + 10_000)
    await sleep(50)
    expect(hub.size).toBe(1) // a reload shouldn't close it
    hub.tick(Date.now() + 21_000)
    await viewer.wait(() => hub.size === 0)

    const back = await connect(operator)
    expect((await back.snapshot()).readings).toHaveLength(15 * 5)
    now = Date.now() + 3_600_000
    run(5)
    const { incidents } = await back.update((m) => m.now === now)
    expect(incidents).toEqual([])
  })

  it('deletes factories nobody opened for a day, and readings older than an hour', async () => {
    await boot({ warmUp: 2 })
    const [forgotten, recent] = [await createPlant(), await createPlant()]
    const id = async (tokens: PlantTokens) => (await store.find(tokens.operator))?.id
    const [forgottenId, recentId] = [await id(forgotten), await id(recent)]
    await sql("UPDATE plants SET seen_at = now() - interval '25 hours' WHERE id = $1", [
      forgottenId,
    ])
    await sql(
      "UPDATE readings SET received_at = now() - interval '61 minutes' WHERE plant_id = $1 AND seq = 1",
      [recentId],
    )
    await store.clean()
    expect(await id(forgotten)).toBeUndefined()
    const left = await sql('SELECT DISTINCT plant_id, seq FROM readings WHERE plant_id = ANY($1)', [
      [forgottenId, recentId],
    ])
    expect(left).toEqual([{ plant_id: recentId, seq: 2 }])
  })

  it('tells whoever watches the server when the database is gone', async () => {
    await boot()
    const healthy = await app.inject('/api/health')
    expect([healthy.statusCode, healthy.json()]).toEqual([200, { database: true, plants: 0 }])
    const lost = new Store('postgres://nobody@127.0.0.1:1/none')
    const other = await buildApp({ store: lost, hub })
    const response = await other.inject('/api/health')
    expect([response.statusCode, response.json()]).toEqual([503, { database: false, plants: 0 }])
    await other.close()
    await lost.close()
  })
})

describe('the program', () => {
  const start = (env: Record<string, string>) => {
    const program = spawn(process.execPath, ['server/src/main.ts'], {
      env: { PATH: process.env.PATH, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    onTestFinished(() => void program.kill('SIGKILL'))
    return program
  }

  it('saves every factory before it stops', async () => {
    await boot()
    port = await freePort()
    const program = start({ DATABASE_URL: inject('databaseUrl'), PORT: String(port) })
    const exit = once(program, 'exit')
    await once(program.stdout, 'data')
    const tokens = await createPlant()
    const operator = await connect(tokens.operator)
    await operator.snapshot()
    operator.send({ type: 'fault', machine: '1-filler', fault: 'jam' })
    await operator.update((m) => m.events.length > 0)
    program.kill('SIGTERM')
    expect(await exit).toEqual([0, null])
    expect(await operator.closed()).toBe(1012)

    const saved = await store.load((await store.find(tokens.operator))!.id)
    expect(saved!.events.length).toBeGreaterThan(0)
  })

  it('says what is missing instead of starting without a database', async () => {
    const program = start({})
    const [[message], [code]] = await Promise.all([
      once(program.stderr, 'data') as Promise<[Buffer]>,
      once(program, 'exit'),
    ])
    expect(String(message)).toContain('Set DATABASE_URL')
    expect(code).toBe(1)
  })
})
