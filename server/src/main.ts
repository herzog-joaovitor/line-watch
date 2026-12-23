import { fileURLToPath } from 'node:url'
import { buildApp } from './app.ts'
import { Hub } from './hub.ts'
import { Store } from './store.ts'

const { DATABASE_URL, PORT = '8080', HOST = '0.0.0.0', MAX_PLANTS = '200' } = process.env
if (!DATABASE_URL) {
  console.error('Set DATABASE_URL, for example postgres://user:password@localhost:5432/line_watch')
  process.exit(1)
}

const store = new Store(DATABASE_URL)
await store.migrate()
const hub = new Hub(store, Number(MAX_PLANTS))
const app = await buildApp({
  store,
  hub,
  webDir: fileURLToPath(new URL('../../web/dist', import.meta.url)),
  addressHeader: process.env.ADDRESS_HEADER,
  plantsPerMinute: Number(process.env.PLANTS_PER_MINUTE ?? 10),
  connectionsPerAddress: Number(process.env.CONNECTIONS_PER_ADDRESS ?? 40),
})
await app.listen({ port: Number(PORT), host: HOST })
hub.start()
const clean = () => store.clean().catch((e: Error) => console.error('Cleaning failed:', e.message))
void clean()
const cleaning = setInterval(clean, 10 * 60_000)
console.log(`Line Watch is listening on port ${PORT}`)

let stopping = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (stopping) return
    stopping = true
    clearInterval(cleaning)
    await hub.stop()
    await app.close()
    await store.close()
    process.exit(0)
  })
}
