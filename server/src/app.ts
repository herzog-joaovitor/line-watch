import { existsSync } from 'node:fs'
import fastifyRateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import fastifyWebsocket from '@fastify/websocket'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  FAULTS,
  LINES,
  MACHINE_IDS,
  NORMAL_SPEED,
  RATED_SPEED,
  TECHNICIANS,
  type ClientMessage,
  type ServerMessage,
} from '../../shared/protocol.ts'
import type { Hub, Viewer } from './hub.ts'
import type { Store } from './store.ts'

const machine = z.enum(MACHINE_IDS)
const incident = z.int().positive()
const Message: z.ZodType<ClientMessage> = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('join'), token: z.string().min(20).max(64) }),
  z.strictObject({ type: z.literal('fault'), machine, fault: z.enum(FAULTS) }),
  z.strictObject({ type: z.literal('cut_signal'), machine }),
  z.strictObject({ type: z.literal('acknowledge'), incident }),
  z.strictObject({ type: z.literal('repair'), incident }),
  z.strictObject({ type: z.literal('assign'), incident, to: z.enum(TECHNICIANS) }),
  z.strictObject({ type: z.literal('sign_off'), incident }),
  z.strictObject({
    type: z.literal('limit'),
    machine,
    metric: z.enum(['temperature', 'vibration']),
    value: z.number(),
  }),
  z.strictObject({ type: z.literal('maintenance'), line: z.literal(LINES) }),
  z.strictObject({
    type: z.literal('policy'),
    autopilot: z.boolean(),
    maxSpeed: z.int().min(NORMAL_SPEED).max(RATED_SPEED),
    catchUp: z.boolean(),
  }),
])

const MESSAGES_PER_SECOND = 10
const JOIN_WITHIN_MS = 5000
const PING_EVERY_MS = 25_000
const MAX_BACKLOG = 1_000_000 // bytes waiting for a client too slow to keep up

export interface AppOptions {
  store: Store
  hub: Hub
  webDir?: string
  /** Header with the visitor's address. Set it only when every request comes through a proxy that
   *  writes it, because anyone else could make one up. */
  addressHeader?: string
  plantsPerMinute?: number
  connectionsPerAddress?: number
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const { store, hub, webDir, addressHeader, plantsPerMinute = 10 } = options
  const { connectionsPerAddress = 40 } = options
  const app = Fastify({ bodyLimit: 4096 })
  const addressOf = (request: FastifyRequest) =>
    String((addressHeader && request.headers[addressHeader]) || request.ip)
  const connections = new Map<string, number>()
  await app.register(fastifyRateLimit, { global: false, keyGenerator: addressOf })
  await app.register(fastifyWebsocket, { options: { maxPayload: 2048 } })

  app.addHook('onSend', async (_request, reply) => {
    reply.headers({
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'x-frame-options': 'DENY',
      'content-security-policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'",
    })
  })

  app.get('/api/health', async (_request, reply) => {
    const database = await store.ping()
    return reply.code(database ? 200 : 503).send({ database, plants: hub.size })
  })

  app.post(
    '/api/plants',
    { config: { rateLimit: { max: plantsPerMinute, timeWindow: '1 minute' } } },
    async (_request, reply) => reply.code(201).send(await hub.create()),
  )

  app.get<{ Querystring: Record<string, string> }>(
    '/api/readings',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const token = request.headers.authorization?.replace(/^Bearer /, '')
      const plant = token ? await store.find(token) : null
      if (!plant) return reply.code(401).send({ error: 'bad_token' })
      const query = z
        .object({ machine, from: z.coerce.number().positive(), to: z.coerce.number().positive() })
        .safeParse(request.query)
      if (!query.success) return reply.code(400).send({ error: 'bad_request' })
      const { from, to } = query.data
      return store.readingsBetween(plant.id, query.data.machine, from, to)
    },
  )

  app.get('/api/live', { websocket: true }, (socket, request) => {
    const address = addressOf(request)
    const count = (connections.get(address) ?? 0) + 1
    if (count > connectionsPerAddress) return socket.close(4001, 'busy')
    connections.set(address, count)

    let plantId: string | null = null
    let viewer: Viewer | null = null
    let joining = false
    let budget = MESSAGES_PER_SECOND
    let alive = true

    const send = (message: ServerMessage) => {
      if (socket.readyState !== socket.OPEN) return
      // Dropping a stuck client is safe: it reconnects and gets a fresh snapshot.
      if (socket.bufferedAmount > MAX_BACKLOG) return socket.terminate()
      socket.send(JSON.stringify(message))
    }
    const refuse = (error: 'bad_token' | 'busy') => {
      send({ type: 'error', error })
      socket.close(4000 + (error === 'busy' ? 1 : 0), error)
    }

    const refill = setInterval(() => (budget = MESSAGES_PER_SECOND), 1000)
    const deadline = setTimeout(() => viewer ?? socket.close(4002, 'no_join'), JOIN_WITHIN_MS)
    const ping = setInterval(() => {
      if (!alive) return socket.terminate()
      alive = false
      socket.ping()
    }, PING_EVERY_MS)
    socket.on('pong', () => (alive = true))
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      const left = connections.get(address)! - 1
      if (left > 0) connections.set(address, left)
      else connections.delete(address)
      clearInterval(refill)
      clearInterval(ping)
      clearTimeout(deadline)
      if (plantId && viewer) hub.leave(plantId, viewer)
    })

    const join = async (token: string) => {
      const plant = await store.find(token)
      if (!plant) return refuse('bad_token')
      const candidate: Viewer = { role: plant.role, send, close: () => socket.close(1012) }
      const result = await hub.join(plant.id, candidate)
      if (result !== 'ok') return refuse(result === 'busy' ? 'busy' : 'bad_token')
      plantId = plant.id
      viewer = candidate
      // The connection may have closed while the factory was loading.
      if (socket.readyState !== socket.OPEN) hub.leave(plantId, viewer)
    }

    socket.on('message', (raw: Buffer) => {
      if (budget-- <= 0) return socket.close(1008, 'too_many_messages')
      let message: ClientMessage
      try {
        message = Message.parse(JSON.parse(raw.toString()))
      } catch {
        return send({ type: 'error', error: 'bad_message' })
      }
      if (message.type === 'join') {
        if (joining) return
        joining = true
        join(message.token).catch((error: Error) => {
          console.error('Could not join:', error.message)
          refuse('busy')
        })
      } else if (plantId && viewer) {
        hub.command(plantId, viewer, message)
      }
    })
  })

  if (webDir && existsSync(webDir)) {
    await app.register(fastifyStatic, {
      root: webDir,
      setHeaders: (reply, path) => {
        // Vite puts a content hash in the names of the files under assets/.
        const forever = path.includes('/assets/')
        // no-transform keeps proxies from adding their own scripts to the page.
        reply.header(
          'cache-control',
          forever ? 'public, max-age=31536000, immutable' : 'no-cache, no-transform',
        )
      },
    })
  }
  return app
}
