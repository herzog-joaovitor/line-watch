import { createHash } from 'node:crypto'
import pg from 'pg'
import {
  HISTORY,
  type Incident,
  type MachineId,
  type PlantEvent,
  type Reading,
  type Role,
} from '../../shared/protocol.ts'
import { STATE_VERSION, type Pending, type PlantState, type Saved } from './plant.ts'

// All the SQL. Every write can be repeated safely, so a batch that may or may not have been saved
// before a connection dropped is simply sent again.

const SCHEMA = `
CREATE TABLE IF NOT EXISTS plants (
  id            uuid PRIMARY KEY,
  operator_hash text NOT NULL UNIQUE,
  manager_hash  text NOT NULL UNIQUE,
  state         jsonb NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  seen_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plants_seen_at ON plants (seen_at);
CREATE TABLE IF NOT EXISTS readings (
  plant_id    uuid NOT NULL REFERENCES plants ON DELETE CASCADE,
  machine     text NOT NULL,
  seq         integer NOT NULL,
  at          timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  temperature real NOT NULL,
  vibration   real NOT NULL,
  rate        real NOT NULL,
  state       text NOT NULL,
  PRIMARY KEY (plant_id, machine, seq)
);
CREATE INDEX IF NOT EXISTS readings_by_time ON readings (plant_id, machine, at);
CREATE TABLE IF NOT EXISTS incidents (
  plant_id uuid NOT NULL REFERENCES plants ON DELETE CASCADE,
  id       integer NOT NULL,
  data     jsonb NOT NULL,
  PRIMARY KEY (plant_id, id)
);
CREATE TABLE IF NOT EXISTS events (
  plant_id uuid NOT NULL REFERENCES plants ON DELETE CASCADE,
  id       integer NOT NULL,
  data     jsonb NOT NULL,
  PRIMARY KEY (plant_id, id)
);`

const READING_COLUMNS = `machine, seq, (extract(epoch FROM at) * 1000)::float8 AS at,
  temperature::float8, vibration::float8, rate::float8, state`

// Tokens are random and long, so a plain hash is enough: there is nothing to guess.
const hash = (token: string) => createHash('sha256').update(token).digest('hex')

export type Batch = Pick<Pending, 'readings' | 'incidents' | 'events'>

export class Store {
  private pool: pg.Pool

  constructor(url: string) {
    this.pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 5000 })
    // A dropped connection must not take the process down, whether it is idle (reported by the pool)
    // or in the middle of a save (reported by the client). The next query reconnects.
    this.pool.on('error', (error) => console.error('Database connection lost:', error.message))
    this.pool.on('connect', (client) => client.on('error', () => {}))
  }

  async migrate(): Promise<void> {
    await this.pool.query(SCHEMA)
  }

  async ping(): Promise<boolean> {
    return this.pool.query('SELECT 1').then(
      () => true,
      () => false,
    )
  }

  async create(id: string, operator: string, manager: string, state: PlantState): Promise<void> {
    await this.pool.query(
      'INSERT INTO plants (id, operator_hash, manager_hash, state) VALUES ($1, $2, $3, $4)',
      [id, hash(operator), hash(manager), JSON.stringify(state)],
    )
  }

  async find(token: string): Promise<{ id: string; role: Role } | null> {
    const h = hash(token)
    const { rows } = await this.pool.query<{ id: string; operator_hash: string }>(
      'SELECT id, operator_hash FROM plants WHERE operator_hash = $1 OR manager_hash = $1',
      [h],
    )
    const row = rows[0]
    return row ? { id: row.id, role: row.operator_hash === h ? 'operator' : 'manager' } : null
  }

  async load(id: string): Promise<Saved | null> {
    const plant = await this.pool.query<{ state: PlantState }>(
      'SELECT state FROM plants WHERE id = $1',
      [id],
    )
    // A factory saved by an older version can't be continued, so its owner gets a new one.
    if (plant.rows[0]?.state.version !== STATE_VERSION) return null
    const [readings, incidents, events] = await Promise.all([
      this.pool.query<Reading>(
        `SELECT ${READING_COLUMNS} FROM (
           SELECT *, row_number() OVER (PARTITION BY machine ORDER BY seq DESC) AS age
           FROM readings WHERE plant_id = $1
         ) recent WHERE age <= $2 ORDER BY seq`,
        [id, HISTORY],
      ),
      this.pool.query<{ data: Incident }>(
        'SELECT data FROM incidents WHERE plant_id = $1 ORDER BY id DESC LIMIT 50',
        [id],
      ),
      this.pool.query<{ data: PlantEvent }>(
        'SELECT data FROM events WHERE plant_id = $1 ORDER BY id DESC LIMIT 100',
        [id],
      ),
    ])
    return {
      state: plant.rows[0].state,
      readings: readings.rows,
      incidents: incidents.rows.map((r) => r.data).reverse(),
      events: events.rows.map((r) => r.data).reverse(),
    }
  }

  /** Saves a plant's state together with what changed, so the two never disagree. */
  async save(id: string, state: PlantState, batch: Batch): Promise<void> {
    const client = await this.pool.connect()
    let broken = false
    try {
      await client.query('BEGIN')
      await client.query('UPDATE plants SET state = $2, seen_at = now() WHERE id = $1', [
        id,
        JSON.stringify(state),
      ])
      if (batch.readings.length > 0) {
        await client.query(
          `INSERT INTO readings (plant_id, machine, seq, at, temperature, vibration, rate, state)
           SELECT $1, machine, seq, to_timestamp(at / 1000), temperature, vibration, rate, state
           FROM jsonb_to_recordset($2::jsonb) AS r(machine text, seq integer, at float8,
             temperature real, vibration real, rate real, state text)
           ON CONFLICT DO NOTHING`,
          [id, JSON.stringify(batch.readings)],
        )
      }
      for (const [table, rows] of [
        ['incidents', batch.incidents],
        ['events', batch.events],
      ] as const) {
        if (rows.length === 0) continue
        await client.query(
          `INSERT INTO ${table} (plant_id, id, data)
           SELECT $1, (data->>'id')::integer, data FROM jsonb_array_elements($2::jsonb) AS data
           ON CONFLICT (plant_id, id) DO UPDATE SET data = excluded.data`,
          [id, JSON.stringify(rows)],
        )
      }
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => (broken = true))
      throw error
    } finally {
      client.release(broken)
    }
  }

  async readingsBetween(
    id: string,
    machine: MachineId,
    from: number,
    to: number,
  ): Promise<Reading[]> {
    const { rows } = await this.pool.query<Reading>(
      `SELECT ${READING_COLUMNS} FROM readings
       WHERE plant_id = $1 AND machine = $2
         AND at BETWEEN to_timestamp($3::float8 / 1000) AND to_timestamp($4::float8 / 1000)
       ORDER BY seq LIMIT 1200`,
      [id, machine, from, to],
    )
    return rows
  }

  /** Factories nobody opened for a day go away, and so do readings older than an hour. */
  async clean(): Promise<void> {
    await this.pool.query("DELETE FROM plants WHERE seen_at < now() - interval '24 hours'")
    await this.pool.query("DELETE FROM readings WHERE received_at < now() - interval '1 hour'")
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}
