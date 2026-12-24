import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function start(page: Page) {
  await page.goto('/')
  await expect(heading(page)).toHaveText(
    'When a machine fails, Line Watch keeps production moving.',
  )
}

/** The next step is offered both at the top and next to the machine. This is the one at the top. */
const next = (page: Page, name: string) =>
  page.locator('.guide').getByRole('button', { name, exact: true })
/** The log is folded away until somebody wants every detail. */
const openLog = (page: Page) => page.getByText('Everything that happened, minute by minute').click()

test('a stopped line hands its work over, is repaired and catches up', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await start(page)
  await button(page, 'Jam the line 2 labeler').click()
  await expect(heading(page)).toHaveText('The line 2 labeler has stopped.')
  await expect(page.locator('.action')).toHaveText(
    'Line 2 stopped, so its bottles go to the others. The lines now run at 48, 0 and 48, 96 of the 120 bottles planned each minute.',
  )
  await expect(page.getByRole('button', { name: /^Line 2 Stopped, gets no bottles/ })).toBeVisible()
  const options = page.getByRole('region', { name: /^Ways to handle line 2/ })
  await expect(options.locator('.is-best')).toContainText('Speed them up, then catch up')
  await next(page, 'Acknowledge').click()
  await next(page, 'Repair').click()
  await expect(heading(page)).toContainText('Making up for lost production', { timeout: 40_000 })
  await expect(heading(page)).toHaveText('Fixed, and production is back on plan.', {
    timeout: 60_000,
  })

  await button(page, 'Read the report').click()
  const report = page.getByRole('dialog', { name: 'Incident 1' })
  await expect(report).toContainText('Without moving the work to the other lines, it would have')
  await expect(report.getByRole('listitem').first()).toContainText('jammed')
  await expect(report.getByText('Acknowledged the alarm.')).toBeVisible()
  await expect(report.getByRole('img', { name: /Temperature/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(report).toBeHidden()
  expect(errors).toEqual([])
})

test('the demo breaks and repairs a machine without any help', async ({ page }) => {
  await start(page)
  await button(page, 'Show me a failure').click()
  await expect(heading(page)).toHaveText('The line 1 pasteurizer is overheating.')
  await expect(page.locator('.action')).toContainText('24, 48 and 48, enough for the whole plan.')
  await expect(heading(page)).toHaveText('Fixed, and production is back on plan.', {
    timeout: 100_000,
  })
  // It never claims to be back on plan too early.
  await expect(page.locator('.totals')).toContainText('Ahead of plan', { timeout: 1000 })
  await expect(button(page, 'Show me a failure')).toBeVisible()
})

test('compares every failure with a regular factory', async ({ page }) => {
  await start(page)
  const compared = page.getByRole('region', { name: 'Compared with a regular factory' })
  await expect(compared).toContainText('Nothing has been lost yet, so both are the same.')
  await button(page, 'Jam the line 2 labeler').click()
  await expect(compared).not.toContainText('Nothing has been lost yet')
  await expect(page.locator('.totals')).toContainText('Regular factory: 80')
  await expect(page.locator('.incidents')).toContainText(/Lost R\$\d+\. A regular factory: R\$\d+/)
})

test('choosing a line goes to its machines', async ({ page }) => {
  await start(page)
  await page.getByRole('button', { name: /^Line 3 Healthy/ }).click()
  await expect(page.getByRole('heading', { name: 'Pick a machine and break it' })).toBeInViewport()
  await expect(page.getByRole('button', { name: /^Line 3 pasteurizer/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})

test('planned maintenance gets a reserve first', async ({ page }) => {
  await start(page)
  await button(page, 'Plan maintenance on line 2').click()
  await expect(heading(page)).toHaveText('Getting ahead before line 2 stops for maintenance.')
  await expect(page.locator('.totals')).toContainText('Ahead of plan')
})

test('the owner decides what Line Watch may do alone', async ({ page }) => {
  await start(page)
  const autopilot = page.getByRole('checkbox', { name: /^Move work between lines/ })
  await expect(autopilot).toBeEnabled()
  await autopilot.click()
  await expect(autopilot).not.toBeChecked()
  await button(page, 'Jam the line 2 labeler').click()
  await expect(page.locator('.action')).toHaveText(
    'The autopilot is off, so every line keeps its normal speed.',
  )
})

test('readings missed while the signal is down come back', async ({ page }) => {
  await start(page)
  await button(page, 'Cut the line 1 capper signal').click()
  await expect(heading(page)).toHaveText('The line 1 capper went silent.')
  await expect(page.getByRole('button', { name: /^Line 1 capper, No signal for/ })).toBeVisible()
  await next(page, 'Acknowledge').click()
  await next(page, 'Reconnect').click()
  await openLog(page)
  await expect(page.getByText(/Signal back\. \d+ missing readings recovered\./)).toBeVisible()
  // One unbroken line: nothing is missing.
  await expect(page.locator('.detail .line')).toHaveCount(1)
})

test('two tabs share a factory', async ({ page, context }) => {
  await start(page)
  const other = await context.newPage()
  await start(other)
  await button(other, 'Jam the line 2 labeler').click()
  await expect(heading(page)).toHaveText('The line 2 labeler has stopped.')
  await next(page, 'Acknowledge').click()
  await expect(next(other, 'Repair')).toBeVisible()
})

test('a machine picked on the map can be broken and repaired right there', async ({ page }) => {
  await start(page)
  const map = page.getByRole('region', { name: 'Pick a machine and break it' })
  await map.getByRole('button', { name: 'Line 3 packer, Running' }).click()
  const chosen = map.getByRole('region', { name: 'Line 3 packer', exact: true })
  const jam = chosen.getByRole('button', { name: /^Jam it/ })
  await jam.click()
  await expect(chosen).toContainText('Something may be wrong.')
  await expect(jam).toBeHidden()
  await expect(chosen).toContainText('The line 3 packer has stopped.')
  await chosen.getByRole('button', { name: 'Acknowledge' }).click()
  await chosen.getByRole('button', { name: 'Repair' }).click()
  await expect(chosen).toContainText('Repairing.')
})

test('the factory is still there after a reload', async ({ page }) => {
  await start(page)
  await button(page, 'Jam the line 2 labeler').click()
  await expect(heading(page)).toHaveText('The line 2 labeler has stopped.')
  await page.reload()
  await openLog(page)
  await expect(heading(page)).toHaveText('The line 2 labeler has stopped.')
  await expect(page.getByText('Line 2 labeler: jammed.')).toBeVisible()
})

test('reconnects by itself when the connection drops', async ({ page }) => {
  let drop = () => {}
  let blocked = false
  await page.routeWebSocket('**/api/live', (ws) => {
    if (blocked) return void ws.close()
    ws.connectToServer()
    drop = () => void ws.close()
  })
  await start(page)
  blocked = true
  drop()
  await expect(page.getByText('Connection lost. Reconnecting.')).toBeVisible()
  blocked = false
  await expect(page.getByText('Connection lost. Reconnecting.')).toBeHidden()
  await openLog(page)
  await button(page, 'Jam the line 2 labeler').click()
  await expect(page.getByText('Line 2 labeler: jammed.')).toBeVisible()
})

test('opens a new factory when the saved one is gone', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('line-watch')) {
      localStorage.setItem('line-watch', JSON.stringify({ token: 'x'.repeat(32) }))
    }
  })
  await start(page)
})

test('says when to try again, and does', async ({ page }) => {
  await page.route('/api/plants', (route) => route.fulfill({ status: 429 }), { times: 1 })
  await page.goto('/')
  await expect(heading(page)).toHaveText(
    'Too many new factories from this network. Try again in a minute.',
  )
  await page.routeWebSocket('/api/live', (socket) => socket.close({ code: 4001 }))
  await button(page, 'Try again').click()
  await expect(heading(page)).toHaveText(
    'All factories are in use right now. Try again in a few minutes.',
  )
})

test('works without 3D graphics', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null
  })
  await start(page)
  await button(page, 'Jam the line 2 labeler').click()
  await expect(heading(page)).toHaveText('The line 2 labeler has stopped.')
})

test.describe('on a phone, in Portuguese', () => {
  test.use({ viewport: { width: 360, height: 740 }, locale: 'pt-BR', hasTouch: true })

  test('fits the screen in every state', async ({ page }) => {
    const overflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    await page.goto('/')
    await expect(heading(page)).toHaveText(
      'Quando uma máquina falha, o Line Watch mantém a produção.',
    )
    expect(await overflow()).toBe(0)
    await button(page, 'Travar a rotuladora da linha 2').click()
    await expect(heading(page)).toHaveText('A rotuladora da linha 2 parou.')
    expect(await overflow()).toBe(0)
  })
})

test('has no accessibility problems a checker can find', async ({ page }) => {
  await start(page)
  const check = async () => (await new AxeBuilder({ page }).analyze()).violations
  expect(await check()).toEqual([])
  await button(page, 'Jam the line 2 labeler').click()
  await expect(heading(page)).toHaveText('The line 2 labeler has stopped.')
  expect(await check()).toEqual([])
  await next(page, 'Acknowledge').click()
  await next(page, 'Repair').click()
  await page.getByRole('button', { name: 'Report', exact: true }).click({ timeout: 60_000 })
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(await check()).toEqual([])
})
