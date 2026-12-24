import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// Runs the real script with real git repositories. Docker, GitHub's answer and sudo are stand-ins.

let root: string
let github: string // where commits are made
let server: string // the copy that is running
let passed: string[] // versions whose tests passed

const env = () => ({
  PATH: `${root}/bin:${process.env.PATH}`,
  HOME: root,
  ROOT: root,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
})
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd,
    env: env(),
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim()

function write(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}
function commit(file: string, text = 'x') {
  write(join(github, file), text)
  git(github, 'add', '-A')
  git(github, 'commit', '-qm', file)
  return git(github, 'rev-parse', 'HEAD')
}
function command(name: string, script: string) {
  write(join(root, 'bin', name), `#!/usr/bin/env bash\n${script}\n`)
  chmodSync(join(root, 'bin', name), 0o755)
}
const read = (file: string) => {
  const path = join(root, file)
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}
const running = () => git(server, 'rev-parse', 'HEAD')
const script = () => join(server, 'deploy/auto-update.sh')

/** Runs the script once and returns the docker commands it used. */
function update() {
  rmSync(join(root, 'docker.log'), { force: true })
  write(join(root, 'passed'), passed.join('\n'))
  const { status, stderr } = spawnSync(script(), { env: env(), encoding: 'utf8' })
  return { status, stderr, docker: read('docker.log').trim().split('\n').filter(Boolean) }
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'line-watch-update-')))
  github = join(root, 'github.com/somebody/app')
  server = join(root, 'server/app')
  passed = []
  command('docker', 'echo "$*" >> "$ROOT/docker.log"; [ "$2" != build ] || [ ! -e "$ROOT/broken" ]')
  // Answers as GitHub does: how many successful runs this version has.
  command(
    'curl',
    `url="\${@: -1}"; echo "$url" >> "$ROOT/curl.log"; [ ! -e "$ROOT/offline" ] || exit 6
sha="\${url##*head_sha=}"; count=$(grep -c "$sha" "$ROOT/passed")
printf '{\\n  "total_count": %s,\\n  "workflow_runs": [' "$count"; head -c 200000 /dev/zero | tr '\\0' x; echo ']}'`,
  )
  command(
    'sudo',
    'if [ "$1" = tee ]; then cat > "$ROOT/$(basename "$2")"; else echo "$*" >> "$ROOT/sudo.log"; fi',
  )
  mkdirSync(github, { recursive: true })
  git(github, 'init', '-q', '-b', 'main')
  cpSync(join(import.meta.dirname, 'auto-update.sh'), join(github, 'deploy/auto-update.sh'), {
    recursive: true,
  })
  commit('.github/workflows/ci.yml')
  git(root, 'clone', '-q', github, server)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe.runIf(process.platform === 'linux')('updating the server', () => {
  it('waits for the tests, updates once, then has nothing to do', () => {
    const old = running()
    const version = commit('new-feature')
    expect(update()).toEqual({ status: 0, stderr: '', docker: [] })
    expect(running()).toBe(old)
    expect(read('curl.log')).toContain(
      `/repos/somebody/app/actions/runs?status=success&event=push&head_sha=${version}`,
    )

    passed = [version]
    expect(update().docker).toEqual(['compose build --quiet', 'compose up -d'])
    expect(running()).toBe(version)
    expect(update()).toEqual({ status: 0, stderr: '', docker: [] })
  })

  it('leaves the running version up when a build fails, and tries again after an hour', () => {
    const version = commit('new-feature')
    passed = [version]
    write(join(root, 'broken'), '')
    const first = update()
    expect(first.status).not.toBe(0)
    expect(first.docker).toEqual(['compose build --quiet'])
    expect(update().docker).toEqual([])

    rmSync(join(root, 'broken'))
    const anHourAgo = Date.now() / 1000 - 62 * 60
    utimesSync(join(server, '.git/auto-update/failed'), anHourAgo, anHourAgo)
    expect(update().docker).toEqual(['compose build --quiet', 'compose up -d'])
    expect(update().docker).toEqual([])
  })

  it('tries a fixed version at once after one that failed', () => {
    passed = [commit('mistake')]
    write(join(root, 'broken'), '')
    update()
    rmSync(join(root, 'broken'))
    passed = [commit('fix')]
    expect(update().docker).toHaveLength(2)
    expect(running()).toBe(passed[0])
  })

  it('changes nothing when GitHub gives no answer', () => {
    passed = [commit('new-feature')]
    write(join(root, 'offline'), '')
    expect(update()).toMatchObject({ status: 6, docker: [] })
    rmSync(join(root, 'offline'))
    expect(update().docker).toHaveLength(2) // and it wasn't marked as failed
  })

  it("doesn't wait for tests in a project that has none", () => {
    git(github, 'rm', '-rq', '.github')
    commit('new-feature')
    expect(update().docker).toHaveLength(2)
    expect(read('curl.log')).toBe('')
  })

  it('installs one task that looks after every project named', () => {
    const other = join(root, 'server/other')
    mkdirSync(other)
    expect(spawnSync(script(), ['--install', other], { env: env() }).status).toBe(0)
    const runs = read('line-watch-update.service').match(/^ExecStart=.*$/gm)
    expect(runs).toEqual([server, other].map((p) => `ExecStart=-"${script()}" "${p}"`))
    expect(read('line-watch-update.timer')).toContain('OnUnitInactiveSec=2min')
    expect(read('sudo.log')).toContain('systemctl enable --now line-watch-update.timer')
  })
})
