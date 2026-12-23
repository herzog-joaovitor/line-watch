import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import { startPostgres } from './postgres.ts'

// `npm run dev`: a temporary database, the server (restarts on changes) and the web app.
const database = await startPostgres()
const server = spawn(
  process.execPath,
  ['--watch-preserve-output', '--watch', 'server/src/main.ts'],
  {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: database.url, PORT: '8080', HOST: '127.0.0.1' },
  },
)
const web = await createServer({ root: 'web' })
await web.listen()
web.printUrls()

let stopping = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (stopping) return
    stopping = true
    const exited = new Promise((resolve) => server.once('exit', resolve))
    server.kill()
    await Promise.all([exited, web.close()])
    await database.stop()
    process.exit(0)
  })
}
