import { randomBytes, randomUUID } from 'node:crypto'
import {
  HISTORY,
  TICK_MS,
  type Command,
  type PlantTokens,
  type Role,
  type ServerMessage,
} from '../../shared/protocol.ts'
import { Plant } from './plant.ts'
import type { Batch, Store } from './store.ts'

// Keeps the open factories in memory, moves them forward once a second, sends every change to the
// people watching and saves it. A factory nobody watches is saved, forgotten and resumed later.

const PAUSE_AFTER_MS = 20_000
const MAX_VIEWERS = 10
const MAX_UNSAVED_READINGS = 9000 // per factory: ten minutes without a database

export interface Viewer {
  role: Role
  send(message: ServerMessage): void
  close(): void
}

interface Room {
  id: string
  plant: Plant
  viewers: Set<Viewer>
  emptySince: number | null
  unsaved: Batch
  saving: Promise<void> | null
}

const emptyBatch = (): Batch => ({ readings: [], incidents: [], events: [] })

export class Hub {
  private store: Store
  private maxPlants: number
  private warmUp: number
  private rooms = new Map<string, Promise<Room | null>>()
  private open = new Map<string, Room>()
  private timer: NodeJS.Timeout | null = null

  /** New factories start with `warmUp` seconds behind them, so the charts are never empty. */
  constructor(store: Store, maxPlants: number, warmUp = HISTORY) {
    this.store = store
    this.maxPlants = maxPlants
    this.warmUp = warmUp
  }

  get size(): number {
    return this.open.size
  }

  start(): void {
    this.timer = setInterval(() => this.tick(Date.now()), TICK_MS)
  }

  async create(): Promise<PlantTokens> {
    const token = () => randomBytes(24).toString('base64url')
    const tokens = { operator: token(), manager: token() }
    const now = Date.now()
    const plant = new Plant(now - this.warmUp * TICK_MS)
    for (let s = this.warmUp - 1; s >= 0; s--) plant.tick(now - s * TICK_MS)
    const id = randomUUID()
    await this.store.create(id, tokens.operator, tokens.manager, plant.state)
    await this.store.save(id, plant.state, plant.drain())
    return tokens
  }

  async join(id: string, viewer: Viewer): Promise<'ok' | 'busy' | 'not_found'> {
    const known = this.rooms.has(id)
    if (!known && this.rooms.size >= this.maxPlants) return 'busy'
    const room = await this.room(id)
    if (!room) return 'not_found'
    if (room.viewers.size >= MAX_VIEWERS) return 'busy'
    room.viewers.add(viewer)
    room.emptySince = null
    // Others learn about the new viewer with the next update.
    viewer.send(room.plant.snapshot(viewer.role, Date.now(), room.viewers.size))
    return 'ok'
  }

  leave(id: string, viewer: Viewer): void {
    const room = this.open.get(id)
    if (!room?.viewers.delete(viewer)) return
    if (room.viewers.size === 0) room.emptySince = Date.now()
  }

  command(id: string, viewer: Viewer, command: Command): void {
    const room = this.open.get(id)
    if (!room) return
    const now = Date.now()
    const error = room.plant.command(viewer.role, command, now)
    if (error) viewer.send({ type: 'error', error })
    else this.publish(room, now)
  }

  tick(now: number): void {
    for (const room of this.open.values()) {
      if (room.viewers.size > 0) {
        room.plant.tick(now)
        this.publish(room, now)
        void this.save(room)
      } else if (room.emptySince !== null && now - room.emptySince > PAUSE_AFTER_MS) {
        void this.pause(room)
      }
    }
  }

  /** Waits until everything in memory is in the database. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    for (const room of this.open.values()) {
      for (const viewer of room.viewers) viewer.close()
      await room.saving
      await this.save(room)
    }
  }

  private room(id: string): Promise<Room | null> {
    let loading = this.rooms.get(id)
    if (!loading) {
      // Stored as a promise so two people joining at once share the same factory.
      loading = this.load(id)
      this.rooms.set(id, loading)
      loading.then(
        (room) => room ?? this.rooms.delete(id),
        () => this.rooms.delete(id),
      )
    }
    return loading
  }

  private async load(id: string): Promise<Room | null> {
    const saved = await this.store.load(id)
    if (!saved) return null
    const room: Room = {
      id,
      plant: new Plant(Date.now(), saved),
      viewers: new Set(),
      emptySince: Date.now(),
      unsaved: emptyBatch(),
      saving: null,
    }
    this.open.set(id, room)
    return room
  }

  private publish(room: Room, now: number): void {
    const changes = room.plant.drain()
    this.remember(room, changes)
    const { stats, control, monitor } = room.plant
    const message: ServerMessage = {
      type: 'update',
      now,
      readings: changes.readings,
      incidents: changes.incidents,
      events: changes.events,
      ...(changes.limitsChanged && { limits: monitor.state.limits }),
      stats,
      control,
      output: changes.output,
      viewers: room.viewers.size,
    }
    for (const viewer of room.viewers) viewer.send(message)
  }

  private remember(room: Room, changes: Batch): void {
    const { unsaved } = room
    unsaved.readings.push(...changes.readings)
    if (unsaved.readings.length > MAX_UNSAVED_READINGS) {
      unsaved.readings = unsaved.readings.slice(-MAX_UNSAVED_READINGS)
    }
    for (const incident of changes.incidents) {
      if (!unsaved.incidents.includes(incident)) unsaved.incidents.push(incident)
    }
    unsaved.events.push(...changes.events)
  }

  /** People see changes before they are saved, so a slow database never delays an alarm. */
  private save(room: Room): Promise<void> {
    if (room.saving) return room.saving
    const batch = room.unsaved
    room.unsaved = emptyBatch()
    room.saving = this.store
      .save(room.id, room.plant.state, batch)
      .catch((error: Error) => {
        console.error('Could not save, will retry:', error.message)
        const newer = room.unsaved
        room.unsaved = batch
        this.remember(room, newer)
      })
      .finally(() => {
        room.saving = null
      })
    return room.saving
  }

  private async pause(room: Room): Promise<void> {
    await room.saving
    await this.save(room)
    const { unsaved } = room
    const dirty = unsaved.readings.length + unsaved.incidents.length + unsaved.events.length > 0
    if (room.viewers.size > 0 || dirty) return
    this.open.delete(room.id)
    this.rooms.delete(room.id)
  }
}
