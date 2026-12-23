import { startPostgres } from './postgres.ts'

// The built app with a temporary database, on one port. Used by the browser and load tests.
const given = process.env.DATABASE_URL
const database = given ? { url: given, stop: async () => {} } : await startPostgres()
process.env.DATABASE_URL = database.url
process.env.PORT ??= '8090'
process.env.PLANTS_PER_MINUTE ??= '1000'
process.env.CONNECTIONS_PER_ADDRESS ??= '1000'
process.once('exit', () => void database.stop())
await import('../server/src/main.ts')
