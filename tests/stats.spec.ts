import { expect, test } from '@playwright/test'

const today = new Date('2026-11-30T12:00:00+01:00')
const expensesPath = '/api/vehicles/1/expenses'
const reference = [
  { id: 3, date: '2026-11-10', type: 'Fuel', cost: 82.16, odometer: 145582, fuelConsumed: 48.27 },
  { id: 2, date: '2026-11-20', type: 'Service', cost: 160, odometer: 146184 },
  { id: 1, date: '2026-11-30', type: 'Fuel', cost: 84.82, odometer: 146848, fuelConsumed: 52.13 }
]

test.use({ locale: 'en-US', timezoneId: 'Europe/Ljubljana', viewport: { width: 390, height: 700 }, hasTouch: true })

test('direct link opens defaults and Stats restores controls and scroll between vehicle tabs', async ({ page }) => {
  await page.clock.setFixedTime(today)
  await page.route(expensesPath, route => route.fulfill({ json: { rows: reference, missing: [] } }))
  const response = await page.goto('/vehicles/1/stats')
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Statistics' })).toBeVisible()
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(nav.getByRole('link', { name: 'Statistics' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('button', { name: '12mo' })).toHaveAttribute('aria-pressed', 'true')
  const sections = page.getByRole('group', { name: 'Statistics section' })
  await expect(sections.getByRole('button', { name: 'Spending' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '30d' }).click()
  await expect(page.getByRole('region', { name: 'Total spending' })).toContainText('€326.98')
  const breakdown = page.getByRole('region', { name: 'Expense breakdown' })
  await expect(breakdown.getByRole('listitem')).toHaveText([/Fuel.*51%.*€166.98/, /Service.*49%.*€160.00/])
  await expect(page.getByText('€0.26/km', { exact: true })).toBeVisible()
  await sections.getByRole('button', { name: 'Mileage' }).click()
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  const offset = await page.evaluate(() => window.scrollY)
  expect(offset).toBeGreaterThan(0)
  await nav.getByRole('link', { name: 'Home' }).click()
  await nav.getByRole('link', { name: 'Expenses' }).click()
  await nav.getByRole('link', { name: 'Statistics' }).click()
  await expect(page.getByRole('button', { name: '30d' })).toHaveAttribute('aria-pressed', 'true')
  await expect(sections.getByRole('button', { name: 'Mileage' })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(offset)
  await page.getByRole('link', { name: 'My vehicles' }).click()
  await page.getByRole('link', { name: /Example Volt/ }).click()
  await nav.getByRole('link', { name: 'Statistics' }).click()
  await expect(page.getByRole('button', { name: '12mo' })).toHaveAttribute('aria-pressed', 'true')
  await expect(sections.getByRole('button', { name: 'Spending' })).toHaveAttribute('aria-pressed', 'true')
})

// The Android screenshot supplies precomputed consumption. An earlier full fill lets
// the web calculate both points from raw records while preserving the 30-day totals.
const previousFill = { id: 4, date: '2026-10-20', type: 'Fuel', cost: 80, odometer: 144938, fuelConsumed: 49 }
const history = [previousFill, ...reference]

test('selects chart values by touch, month control and keyboard without fetching expense history', async ({ page }) => {
  await page.clock.setFixedTime(today)
  let reads = 0
  await page.route(expensesPath, route => {
    reads++
    return route.fulfill({ json: { rows: history, missing: [] } })
  })
  await page.goto('/vehicles/1/stats')
  const chart = page.getByRole('slider', { name: 'Monthly spending chart' })
  await expect(chart).toHaveAttribute('aria-valuetext', 'Nov 2026, Fuel €166.98, Other €160.00')
  const month = page.getByLabel('Month', { exact: true })
  await month.selectOption('2026-10-01')
  await expect(chart).toHaveAttribute('aria-valuetext', 'Oct 2026, Fuel €80.00, Other €0.00')
  await chart.press('Home')
  await expect(month).toHaveValue('2025-12-01')
  await chart.tap({ position: { x: (await chart.boundingBox())!.width - 8, y: 35 } })
  await expect(month).toHaveValue('2026-11-01')

  const sections = page.getByRole('group', { name: 'Statistics section' })
  await page.getByRole('button', { name: '30d' }).click()
  await sections.getByRole('button', { name: 'Fuel' }).click()
  const fuel = page.getByRole('slider', { name: 'Fuel economy chart' })
  await fuel.tap({ position: { x: 8, y: 60 } })
  await expect(fuel).toHaveAttribute('aria-valuetext', 'Nov 10, 2026, 7.5 L/100 km')
  await fuel.press('ArrowRight')
  await expect(page.getByText('4.1 L/100 km', { exact: true }).first()).toBeVisible()
  await expect(fuel).toHaveAttribute('aria-valuetext', 'Nov 30, 2026, 4.1 L/100 km')

  await sections.getByRole('button', { name: 'Mileage' }).click()
  const odometer = page.getByRole('slider', { name: 'Odometer chart' })
  await odometer.press('ArrowLeft')
  await expect(odometer).toHaveAttribute('aria-valuetext', 'Nov 20, 2026, 146,184 km')
  expect(reads).toBe(1)
})

test('scrubs each chart with a drag and updates the reading before release', async ({ page }) => {
  await page.clock.setFixedTime(today)
  await page.route(expensesPath, route => route.fulfill({ json: { rows: history, missing: [] } }))
  await page.goto('/vehicles/1/stats')
  const sections = page.getByRole('group', { name: 'Statistics section' })
  for (const [section, title, first, last] of [
    ['Spending', 'Monthly spending chart', /^Dec 2025,/, /^Nov 2026,/],
    ['Fuel', 'Fuel economy chart', /^Nov 10, 2026,/, /^Nov 30, 2026,/],
    ['Mileage', 'Odometer chart', /^Oct 20, 2026,/, /^Nov 30, 2026,/]
  ] as const) {
    await sections.getByRole('button', { name: section }).click()
    const chart = page.getByRole('slider', { name: title })
    await chart.scrollIntoViewIfNeeded()
    const bounds = (await chart.boundingBox())!
    const y = bounds.y + bounds.height / 2
    await page.mouse.move(bounds.x + 8, y)
    await page.mouse.down()
    await page.mouse.move(bounds.x + 9, y)
    await expect(chart).toHaveAttribute('aria-valuetext', first)
    await page.mouse.move(bounds.x + bounds.width + 5, y, { steps: 8 })
    await expect(chart).toHaveAttribute('aria-valuetext', last)
    await page.mouse.up()
    await page.mouse.move(bounds.x + 8, y)
    await expect(chart).toHaveAttribute('aria-valuetext', last)
  }
})

test('scrubs a chart with a horizontal touch gesture', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Native touch movement is dispatched through Chromium CDP.')
  await page.clock.setFixedTime(today)
  await page.route(expensesPath, route => route.fulfill({ json: { rows: history, missing: [] } }))
  await page.goto('/vehicles/1/stats')
  const chart = page.getByRole('slider', { name: 'Monthly spending chart' })
  await chart.scrollIntoViewIfNeeded()
  const bounds = (await chart.boundingBox())!
  const y = Math.round(bounds.y + bounds.height / 2)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(bounds.x + 8), y }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(bounds.x + bounds.width * 0.56), y }] })
  await expect(chart).toHaveAttribute('aria-valuetext', /^Jun 2026,/)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: Math.round(bounds.x + bounds.width - 8), y }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(chart).toHaveAttribute('aria-valuetext', /^Nov 2026,/)
  await cdp.detach()
})

test('labels partial spending and recalculates after Retry, save and pull-to-refresh', async ({ page, browserName }) => {
  await page.clock.setFixedTime(today)
  let rows = reference.filter(row => row.type === 'Fuel')
  let missing = ['Service', 'Repair', 'Upgrade', 'Tax']
  let reads = 0
  await page.route(expensesPath, async route => {
    if (route.request().method() === 'POST') {
      const form = route.request().postDataJSON()
      rows = [...rows, { id: 5, ...form }]
      return route.fulfill({ status: 201, json: { saved: true } })
    }
    reads++
    return route.fulfill({ json: { rows, missing } })
  })
  await page.goto('/vehicles/1/stats')
  const total = page.getByRole('region', { name: 'Total spending' })
  await expect(total).toContainText('€166.98')
  await expect(total).toContainText('Partial total')
  await expect(page.getByRole('alert')).toContainText('Missing categories: Service, Repair, Upgrade, Tax')
  await expect(page.getByRole('slider', { name: 'Monthly spending chart' })).toHaveAttribute('aria-valuetext', 'Nov 2026, Fuel €166.98, Other —')
  await expect(page.getByText('Monthly average (partial)', { exact: false })).toBeVisible()
  expect(reads).toBe(1)
  rows = reference
  missing = []
  await total.getByRole('button', { name: 'Retry' }).click()
  await expect(total).toContainText('€326.98')
  await expect(page.getByRole('alert')).toHaveCount(0)

  await page.getByRole('button', { name: 'Add expense' }).click()
  await page.getByLabel('Expense type').selectOption('Service')
  await page.getByLabel('Total cost').fill('10.01')
  await page.getByLabel('Odometer (km)').fill('146849')
  await page.getByLabel('Description').fill('New service')
  await page.getByRole('button', { name: 'Save expense' }).click()
  await expect(page.getByText('Expense saved.')).toBeVisible()
  await expect(total).toContainText('€336.99')
  expect(reads).toBe(3)

  rows = reference
  await page.evaluate(() => window.scrollTo(0, 0))
  const periodButton = page.getByRole('button', { name: '30d' })
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page)
    const bounds = (await periodButton.boundingBox())!
    const x = Math.round(bounds.x + bounds.width / 2)
    const start = Math.round(bounds.y + 20)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: start }] })
    for (const distance of [8, 24, 48, 72, 96]) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: start + distance }] })
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
  } else {
    await periodButton.evaluate(el => {
      for (const [type, clientY] of [['touchstart', 150], ['touchmove', 195], ['touchend', 240]] as const) {
        const touch = { identifier: 1, clientX: 150, clientY }
        const event = new Event(type, { bubbles: true, cancelable: true })
        Object.defineProperties(event, {
          touches: { value: type === 'touchend' ? [] : [touch] },
          changedTouches: { value: [touch] }
        })
        el.dispatchEvent(event)
      }
    })
  }
  await expect(total).toContainText('€326.98')
  expect(reads).toBe(4)
  await expect(page.getByRole('button', { name: '12mo' })).toHaveAttribute('aria-pressed', 'true')
})

test('empty periods show zero spending and unavailable mileage and keep the period control', async ({ page }) => {
  await page.clock.setFixedTime(today)
  await page.route(expensesPath, route => route.fulfill({ json: { rows: [previousFill], missing: [] } }))
  await page.goto('/vehicles/1/stats')
  await page.getByRole('button', { name: '30d' }).click()
  await expect(page.getByRole('region', { name: 'Total spending' })).toContainText('€0.00')
  await expect(page.getByRole('region', { name: 'Cost per km' })).toContainText('—')
  await expect(page.getByText('No expenses in this period.')).toBeVisible()
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Total spending' })).toContainText('€80.00')
})

test('uses Home’s labels for electric vehicles measured in hours', async ({ page }) => {
  await page.clock.setFixedTime(today)
  await page.route('/api/vehicles', async route => {
    const response = await route.fetch()
    const vehicles = await response.json()
    await route.fulfill({ response, json: vehicles.map((vehicle: { id: number }) => vehicle.id === 1
      ? { ...vehicle, isElectric: true, useHours: true } : vehicle) })
  })
  await page.route(expensesPath, route => route.fulfill({ json: { rows: history, missing: [] } }))
  await page.goto('/vehicles/1/stats')
  const sections = page.getByRole('group', { name: 'Statistics section' })
  await sections.getByRole('button', { name: 'Charging' }).click()
  await expect(page.getByRole('region', { name: 'Energy consumption', exact: true })).toContainText('kWh/h')
  await expect(page.getByText('Charging spending')).toBeVisible()
  await sections.getByRole('button', { name: 'Hours' }).click()
  await expect(page.getByRole('region', { name: 'Hours recorded' })).toContainText('1,910 h')
  await expect(page.getByRole('slider', { name: 'Hours trend chart' })).toBeVisible()
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`lays out all Stats sections at 320px in ${colorScheme} mode`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 720 })
    await page.emulateMedia({ colorScheme })
    await page.clock.setFixedTime(new Date('2026-11-05T12:00:00+01:00'))
    const rows = [
      { ...previousFill, date: '2026-09-05' },
      { ...reference[0], date: '2026-10-16' },
      { ...reference[1], date: '2026-10-26' },
      { ...reference[2], date: '2026-11-05' }
    ]
    await page.route(expensesPath, route => route.fulfill({ json: { rows, missing: [] } }))
    await page.goto('/vehicles/1/stats')
    await page.getByRole('button', { name: '30d' }).click()
    const maintenance = page.getByText('Maintenance', { exact: true })
    expect(await maintenance.evaluate(label => {
      const range = document.createRange()
      range.selectNodeContents(label)
      return range.getClientRects().length
    })).toBe(1)
    const sections = page.getByRole('group', { name: 'Statistics section' })
    for (const name of ['Spending', 'Fuel', 'Mileage']) {
      await sections.getByRole('button', { name }).click()
      await page.evaluate(() => window.scrollTo(0, 0))
      const chart = page.getByRole('slider')
      await expect(chart).toBeVisible()
      await expect.poll(() => chart.evaluate((canvas: HTMLCanvasElement) => {
        const context = canvas.getContext('2d')!
        return context.getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) => index % 4 === 3 && value > 0)
      })).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
      await page.screenshot({ path: testInfo.outputPath(`${name.toLowerCase()}.png`), fullPage: true })
    }
  })
}
