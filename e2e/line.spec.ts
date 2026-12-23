import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function start(page: Page) {
  await page.goto('/')
  await expect(heading(page)).toHaveText('The line is running normally.')
}

test('a visitor breaks a machine, repairs it and reads the report', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await start(page)
  await button(page, 'Overheat the pasteurizer').click()
  await expect(heading(page)).toHaveText('The pasteurizer is overheating.')
  await button(page, 'Acknowledge').click()
  await button(page, 'Repair').click()
  await expect(heading(page)).toHaveText('Fixed. The line is running again.')

  const savings = page.getByRole('region', { name: /^Line Watch named the pasteurizer/ })
  await expect(savings).toContainText('Would be checking now')
  await expect(savings).toContainText('Lost without it')
  await expect(savings).toContainText('R$576')
  await savings.getByRole('slider', { name: /to check a machine/ }).fill('5')
  await expect(savings).toContainText('R$1,440')

  await button(page, 'Read the report').click()
  const report = page.getByRole('dialog', { name: 'Incident 1' })
  await expect(report).toContainText('The pasteurizer overheated. It reached')
  await expect(report).toContainText('saved about R$1,440')
  await expect(report.getByRole('listitem')).toContainText([
    'cooling failed',
    'Alarm',
    'Acknowledged',
    'Started working',
    'Back to normal',
  ])
  await expect(report.getByRole('img', { name: /Temperature/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(report).toBeHidden()
  expect(errors).toEqual([])
})

test('readings missed while the signal is down come back', async ({ page }) => {
  await start(page)
  await button(page, 'Cut the capper signal').click()
  await expect(heading(page)).toHaveText('The capper went silent.')
  await expect(page.getByRole('button', { name: /^Capper No signal for/ })).toBeVisible()
  await button(page, 'Acknowledge').click()
  await button(page, 'Reconnect').click()
  await expect(page.getByText(/Signal back\. \d+ missing readings recovered\./)).toBeVisible()
  // One unbroken line per chart: nothing is missing.
  await expect(page.locator('.detail .line')).toHaveCount(2)
})

test('two screens share a factory, each with its own role', async ({ page, browser }) => {
  await start(page)
  await button(page, 'Open on another screen').click()
  const link = await page.getByRole('textbox', { name: 'Open on another screen' }).inputValue()
  const guest = await (await browser.newContext({ locale: 'en-US' })).newPage()
  await guest.goto(link)
  await expect(guest.getByText('2 screens connected')).toBeVisible()
  await expect(button(guest, 'Manager')).toHaveCount(0)

  await button(page, 'Manager').click()
  await button(guest, 'Jam the labeler').click()
  await expect(heading(page)).toHaveText('The labeler has stopped.')
  await button(page, 'Send Bruno').click()
  await expect(guest.getByText('Bruno is on the way.')).toBeVisible()
  await button(guest, 'Acknowledge').click()
  await expect(page.getByText('The operator is on it.')).toBeVisible()
})

test('a manager changes a limit and the alarm follows it', async ({ page }) => {
  await start(page)
  await expect(page.getByText('Only a manager can change the limits.')).toBeVisible()
  await button(page, 'Manager').click()
  const limit = page.getByRole('group', { name: 'Temperature limit' })
  await limit.getByRole('button', { name: 'Raise' }).click()
  await expect(page.getByText('Pasteurizer, temperature limit: 85 to 90 °C.')).toBeVisible()
  await expect(page.locator('.detail .chart-value').first()).toHaveText('Limit 90')
})

test('the factory is still there after a reload', async ({ page }) => {
  await start(page)
  await button(page, 'Jam the labeler').click()
  await expect(heading(page)).toHaveText('The labeler has stopped.')
  await page.reload()
  await expect(heading(page)).toHaveText('The labeler has stopped.')
  await expect(page.getByText('Labeler: jammed.')).toBeVisible()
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
  await button(page, 'Jam the labeler').click()
  await expect(page.getByText('Labeler: jammed.')).toBeVisible()
})

test('says so when an invitation no longer works', async ({ page }) => {
  await page.goto(`/#join=${'x'.repeat(32)}`)
  await expect(heading(page)).toContainText('This factory has closed.')
  await button(page, 'Start my own').click()
  await expect(heading(page)).toHaveText('The line is running normally.')
})

test('works without 3D graphics', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null
  })
  await start(page)
  await button(page, 'Jam the labeler').click()
  await expect(heading(page)).toHaveText('The labeler has stopped.')
})

test.describe('on a phone, in Portuguese', () => {
  test.use({ viewport: { width: 360, height: 740 }, locale: 'pt-BR', hasTouch: true })

  test('fits the screen in every state', async ({ page }) => {
    const overflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    await page.goto('/')
    await expect(heading(page)).toHaveText('A linha está funcionando normalmente.')
    expect(await overflow()).toBe(0)
    await button(page, 'Abrir em outra tela').click()
    expect(await overflow()).toBe(0)
    const box = await page.locator('.invite-box').boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(360)
    await button(page, 'Abrir em outra tela').click()
    await button(page, 'Travar a rotuladora').click()
    await expect(heading(page)).toHaveText('A rotuladora parou.')
    expect(await overflow()).toBe(0)
  })
})

test('has no accessibility problems a checker can find', async ({ page }) => {
  await start(page)
  const check = async () => (await new AxeBuilder({ page }).analyze()).violations
  expect(await check()).toEqual([])
  await button(page, 'Jam the labeler').click()
  await expect(heading(page)).toHaveText('The labeler has stopped.')
  expect(await check()).toEqual([])
  await button(page, 'Acknowledge').click()
  await button(page, 'Repair').click()
  await button(page, 'Read the report').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(await check()).toEqual([])
})
