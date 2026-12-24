import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// Runs the real script, with stand-ins for Docker, systemd and the update script.

let root: string

const file = (name: string) => join(root, name)
const read = (name: string) => (existsSync(file(name)) ? readFileSync(file(name), 'utf8') : '')
const executable = (name: string, script: string) =>
  writeFileSync(file(name), `#!/usr/bin/env bash\n${script}\n`, { mode: 0o755 })

/** `typed` is what a person answers on the terminal that `script` provides. */
function setup(env: Record<string, string> = {}, typed?: string) {
  const path = file('deploy/setup.sh')
  const [command, args] = typed ? ['script', ['-qec', path, '/dev/null']] : ['setsid', ['-w', path]]
  return spawnSync(command as string, args as string[], {
    env: { PATH: `${file('bin')}:/usr/bin:/bin`, ROOT: root, TERM: 'dumb', ...env },
    input: typed,
    encoding: 'utf8',
    timeout: 20_000,
  })
}
const saved = () =>
  Object.fromEntries(
    read('deploy/.env')
      .trim()
      .split('\n')
      .map((line) => line.split('=')),
  ) as Record<string, string>

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'line-watch-setup-'))
  mkdirSync(file('bin'))
  mkdirSync(file('deploy'))
  copyFileSync(join(import.meta.dirname, 'setup.sh'), file('deploy/setup.sh'))
  executable('deploy/auto-update.sh', 'echo "$*" >> "$ROOT/updates.log"; touch "$ROOT/timer"')
  executable('bin/docker', 'echo "$*" >> "$ROOT/docker.log"; [ ! -e "$ROOT/no-docker" ]')
  executable('bin/systemctl', '[ -e "$ROOT/timer" ]')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe.runIf(process.platform === 'linux')('setting up a server', () => {
  it('needs nothing but the token, and then keeps itself up to date', () => {
    const { status, stdout, stderr } = setup({ TUNNEL_TOKEN: 'secret' })
    expect({ status, stderr }).toEqual({ status: 0, stderr: '' })
    expect(stdout).not.toContain('secret')
    expect(saved()).toEqual({
      DB_PASSWORD: expect.stringMatching(/^\w{48}$/),
      TUNNEL_TOKEN: 'secret',
    })
    expect(statSync(file('deploy/.env')).mode & 0o777).toBe(0o600)
    expect(read('docker.log')).toContain('compose up -d --build --wait')
    expect(read('updates.log')).toBe('--install\n')
  })

  it('keeps the settings and the update task when it runs again', () => {
    setup({ TUNNEL_TOKEN: 'secret' })
    const before = saved()
    expect(setup().status).toBe(0)
    expect(saved()).toEqual(before)
    expect(setup({ TUNNEL_TOKEN: 'new' }).status).toBe(0)
    expect(saved()).toEqual({ ...before, TUNNEL_TOKEN: 'new' })
    expect(read('updates.log')).toBe('--install\n')
  })

  it('asks until it gets a token, and takes it from the whole install command', () => {
    const { status, stdout } = setup({}, '\ncloudflared service install secret\n')
    expect(status).toBe(0)
    expect(stdout.match(/Tunnel token/g)).toHaveLength(2)
    expect(saved().TUNNEL_TOKEN).toBe('secret')
  })

  it('says when Docker is missing, before changing anything', () => {
    writeFileSync(file('no-docker'), '')
    const { status, stderr } = setup({ TUNNEL_TOKEN: 'secret' })
    expect(status).toBe(1)
    expect(stderr).toContain('Install Docker')
    expect(existsSync(file('deploy/.env'))).toBe(false)
  })
})
