import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'
import { WebSocket } from 'ws'
import {
  MACHINE_IDS,
  type Command,
  type PlantEvent,
  type PlantTokens,
  type ServerMessage,
} from '../shared/protocol.ts'
import { startPostgres } from './postgres.ts'

// `npm run load -- [factories] [seconds]`. Fills the server with factories, two people watching each
// one. In every factory the operator keeps breaking and repairing machines, and we measure how long
// each action takes to reach the manager's screen. Then it checks that no reading was lost.

const FACTORIES = Number(process.argv[2] ?? 200)
const SECONDS = Number(process.argv[3] ?? 40)
const PORT = 8092
const base = `http://127.0.0.1:${PORT}`

const database = await startPostgres()
const server = spawn(process.execPath, ['server/src/main.ts'], {
  stdio: ['ignore', 'ignore', 'inherit'],
  env: {
    ...process.env,
    DATABASE_URL: database.url,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    MAX_PLANTS: String(FACTORIES),
    PLANTS_PER_MINUTE: '100000',
    CONNECTIONS_PER_ADDRESS: '100000',
  },
})
while (!(await fetch(`${base}/api/health`).catch(() => null))?.ok) await sleep(200)

const reaction: number[] = [] // from the operator's click to the manager's screen
const delivery: number[] = [] // from the server's tick to the screen
let messages = 0
let dropped = 0
let running = true

function connect(token: string, onMessage: (message: ServerMessage) => void) {
  const socket = new WebSocket(`${base.replace('http', 'ws')}/api/live`)
  const joined = new Promise<void>((resolve, reject) => {
    socket.on('error', reject)
    socket.on('open', () => socket.send(JSON.stringify({ type: 'join', token })))
    socket.on('close', () => running && dropped++)
    socket.on('message', (raw: Buffer) => {
      const message = JSON.parse(raw.toString()) as ServerMessage
      messages++
      if (message.type === 'snapshot') resolve()
      onMessage(message)
    })
  })
  return { socket, joined }
}

async function factory(index: number): Promise<WebSocket[]> {
  const response = await fetch(`${base}/api/plants`, { method: 'POST' })
  const tokens = (await response.json()) as PlantTokens
  const waiting = new Map<PlantEvent['type'], () => void>()
  const operator = connect(tokens.operator, (message) => {
    if (message.type === 'update' && running) delivery.push(Date.now() - message.now)
  })
  const seen: PlantEvent[] = []
  const manager = connect(tokens.manager, (message) => {
    if (message.type !== 'update') return
    for (const event of message.events) {
      seen.push(event)
      waiting.get(event.type)?.()
    }
  })
  await Promise.all([operator.joined, manager.joined])

  const reaches = (type: PlantEvent['type']) =>
    new Promise<void>((resolve) => waiting.set(type, resolve))
  const act = async (command: Command, type: PlantEvent['type']) => {
    const arrived = reaches(type)
    const sent = performance.now()
    operator.socket.send(JSON.stringify(command))
    await arrived
    reaction.push(performance.now() - sent)
  }
  void (async () => {
    await sleep(Math.random() * 3000)
    for (let n = index; running; n++) {
      const opened = reaches('opened')
      await act(
        { type: 'fault', machine: MACHINE_IDS[n % MACHINE_IDS.length]!, fault: 'jam' },
        'fault',
      )
      await opened
      const event = seen.findLast((e) => e.type === 'opened')!
      const resolved = reaches('resolved')
      await act({ type: 'acknowledge', incident: event.incident }, 'acknowledged')
      await act({ type: 'repair', incident: event.incident }, 'repair_started')
      await resolved
    }
  })()
  return [operator.socket, manager.socket]
}

const usage = () => {
  const out = execFileSync('ps', ['-o', 'rss=,cputimes=', '-p', String(server.pid)]).toString()
  const [memory, cpu] = out.trim().split(/\s+/).map(Number)
  return { memory: memory! / 1024, cpu: cpu! }
}
const percentile = (values: number[], p: number) =>
  values.toSorted((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))] ?? 0

const sockets: WebSocket[] = []
for (let i = 0; i < FACTORIES; i += 10) {
  const batch = Array.from({ length: Math.min(10, FACTORIES - i) }, (_, j) => factory(i + j))
  sockets.push(...(await Promise.all(batch)).flat())
}
reaction.length = delivery.length = messages = 0
const before = usage()
const began = Date.now()
await sleep(SECONDS * 1000)
const after = usage()
const took = (Date.now() - began) / 1000
const received = messages
running = false

server.kill('SIGTERM') // saves what is left before it exits
await new Promise((resolve) => server.once('exit', resolve))
sockets.forEach((s) => s.terminate())

const client = new pg.Client(database.url)
await client.connect()
const { rows } = await client.query<{ stored: string; missing: string }>(
  `SELECT sum(stored)::text AS stored, sum(last - stored)::text AS missing
   FROM (SELECT count(*) AS stored, max(seq) AS last FROM readings GROUP BY plant_id, machine) s`,
)
await client.end()
await database.stop()

const ms = (values: number[]) =>
  `${percentile(values, 0.5).toFixed(0)} ms median, ${percentile(values, 0.99).toFixed(0)} ms p99`
console.log(`
${FACTORIES} factories, ${sockets.length} live connections, ${took.toFixed(0)} seconds
Action to the other screen  ${ms(reaction)} (${reaction.length} actions)
Tick to the screen          ${ms(delivery)}
Messages delivered          ${(received / took).toFixed(0)} a second
Dropped connections         ${dropped}
Server                      ${(((after.cpu - before.cpu) / took) * 100).toFixed(0)}% of one core, ${after.memory.toFixed(0)} MB
Readings stored             ${rows[0]!.stored}, ${rows[0]!.missing} missing`)
process.exit(0)
