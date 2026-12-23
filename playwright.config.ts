import { defineConfig, devices } from '@playwright/test'

const PORT = 8091

// Set CHROMIUM to use a browser that is already installed.
const launchOptions = {
  executablePath: process.env.CHROMIUM,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], // 3D without a graphics card
}

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'en-US',
    trace: 'retain-on-failure',
    launchOptions,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node scripts/preview.ts',
    env: { PORT: String(PORT) },
    url: `http://localhost:${PORT}/api/health`,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
  },
})
