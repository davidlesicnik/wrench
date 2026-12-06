import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 } })

test('preserves a dirty expense through an outage and restores it only for the same sign-in', async ({ context, page, baseURL }) => {
  await page.goto('/vehicles/7/home')
  await page.getByRole('button', { name: 'Add expense', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Add expense' })
  await editor.getByLabel('Expense type').selectOption('Tax')
  await editor.getByLabel('Description').fill('Registration draft')
  await editor.getByLabel('Total cost').fill('42.10')
  await editor.getByLabel('Notes').fill('Keep this after sign-in')

  let status = 503
  const route = '**/api/vehicles'
  await page.route(route, request => request.fulfill({ status, headers: { 'X-Wrench-Auth': 'required' } }))
  const failed = page.waitForResponse(response => response.url().endsWith('/api/vehicles') && response.status() === 503)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await failed
  await expect(editor).toBeVisible()
  await expect(editor.getByLabel('Notes')).toHaveValue('Keep this after sign-in')

  status = 401
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  const signIn = page.getByRole('link', { name: 'Continue to sign-in' })
  await expect(signIn).toBeVisible()
  await expect(editor).toHaveCount(0)
  const response = await page.request.get((await signIn.getAttribute('href'))!, { maxRedirects: 0 })
  expect(response.status()).toBe(302)
  expect(new URL(response.headers().location).searchParams.get('rd')).toBe(`${baseURL}/vehicles/7/home`)

  await page.unroute(route)
  await context.addCookies([{ name: 'session', value: 'other-member', url: baseURL! }])
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Home Fixture' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Resume expense draft' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Add expense', exact: true }).click()
  await expect(editor.getByLabel('Notes')).toHaveValue('')
  await editor.getByRole('button', { name: 'Cancel' }).click()
  await expect(editor).toHaveCount(0)

  await context.addCookies([{ name: 'session', value: 'member', url: baseURL! }])
  await page.reload()
  await page.getByRole('button', { name: 'Resume expense draft' }).click()
  await expect(editor.getByLabel('Expense type')).toHaveValue('Tax')
  await expect(editor.getByLabel('Total cost')).toHaveValue('42.10')
  await expect(editor.getByLabel('Description')).toHaveValue('Registration draft')
  await expect(editor.getByLabel('Notes')).toHaveValue('Keep this after sign-in')
  await editor.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Resume expense draft' })).toHaveCount(0)
})

test('restores a reminder draft after reopening Wrench', async ({ page }) => {
  await page.goto('/vehicles/7/maintenance')
  await page.getByRole('button', { name: 'Add reminder' }).click()
  const editor = page.getByRole('dialog', { name: 'New reminder' })
  await editor.getByRole('button', { name: 'Date', exact: true }).click()
  await editor.getByLabel('Reminder', { exact: true }).fill('Book an inspection')
  await editor.getByLabel('Due date').fill('2027-01-15')
  await page.reload()
  await page.getByRole('button', { name: 'Resume reminder draft' }).click()
  await expect(editor.getByLabel('Reminder', { exact: true })).toHaveValue('Book an inspection')
  await expect(editor.getByLabel('Due date')).toHaveValue('2027-01-15')
})

test('offers recovery on a direct denied load and restricts the sign-in return destination', async ({ context, page, request, baseURL }) => {
  await context.addCookies([{ name: 'session', value: 'outsider', url: baseURL! }])
  const denied = await page.goto('/vehicles/7/home')
  expect(denied?.status()).toBe(403)
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open sign-in portal' })).toBeVisible()
  const redirect = await request.get('/auth/sign-in?returnTo=%2F%2Fexample.org', { maxRedirects: 0 })
  expect(new URL(redirect.headers().location).searchParams.get('rd')).toBe(`${baseURL}/`)
})

test('keeps expense rows readable at twice the text size and moves focus between screens', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Display and Home Screen', { exact: true }).click()
  await page.getByLabel('Text size').selectOption('200')
  await page.getByRole('link', { name: /Home Fixture/ }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Home Fixture' })).toBeFocused()
  const row = page.getByRole('button', { name: /Tire rotation/ })
  await expect(row).toBeVisible()
  const sizes = await row.evaluate(element => ({ height: element.getBoundingClientRect().height,
    textWidth: element.querySelector('.expense-copy')!.getBoundingClientRect().width }))
  expect(sizes.height).toBeLessThan(230)
  expect(sizes.textWidth).toBeGreaterThan(170)
  expect(await page.locator('.home-metrics').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(1)
  await page.getByRole('navigation').getByRole('link', { name: 'Statistics' }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Statistics', exact: true })).toBeFocused()
  await expect(page).toHaveTitle('Statistics · Home Fixture · Wrench')
})

test('places irregular readings on a time scale and exposes their values in a table', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-01T12:00:00Z'))
  await page.route('**/api/vehicles/7/expenses', route => route.fulfill({ json: { missing: [], rows: [
    { id: 1, type: 'Service', date: '2026-11-01', cost: 10, odometer: 100 },
    { id: 2, type: 'Service', date: '2026-11-02', cost: 10, odometer: 200 },
    { id: 3, type: 'Service', date: '2026-12-01', cost: 10, odometer: 900 }
  ] } }))
  await page.goto('/vehicles/7/stats')
  await page.getByRole('button', { name: 'Mileage' }).click()
  const chart = page.getByRole('slider', { name: 'Odometer chart' })
  const bounds = (await chart.boundingBox())!
  await chart.click({ position: { x: bounds.width * .2, y: bounds.height / 2 } })
  await expect(chart).toHaveAttribute('aria-valuenow', '2')
  await page.getByText('View data', { exact: true }).click()
  await expect(page.getByRole('table', { name: 'Odometer' }).getByRole('row')).toHaveCount(4)
})

test('labels EV inputs and associates invalid charge levels with the matching field', async ({ page, browserName }) => {
  await page.goto('/vehicles/3/expenses')
  await page.getByRole('button', { name: 'Add expense', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Add expense' })
  await expect(editor.getByRole('option', { name: 'Charging' })).toHaveAttribute('value', 'Fuel')
  await editor.getByLabel('Odometer (km)').fill('1600')
  await editor.getByLabel('Total cost (EUR)').fill('24.10')
  await editor.getByLabel('Energy added (kWh)').fill('48.4')
  await editor.getByLabel('Starting charge (%)').fill('60')
  const endCharge = editor.getByLabel('Ending charge (%)')
  await endCharge.fill('30')
  await editor.getByLabel('Notes').fill(`Charging test ${browserName}`)
  await editor.getByRole('button', { name: 'Save expense' }).click()
  await expect(endCharge).toBeFocused()
  await expect(endCharge).toHaveAccessibleDescription('Enter a charge level higher than the starting level.')
  await endCharge.fill('97')
  const pendingWrite = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/api/vehicles/3/expenses'))
  await editor.getByRole('button', { name: 'Save expense' }).click()
  expect((await pendingWrite).postDataJSON()).toMatchObject({ type: 'Fuel', fuelConsumed: '48.4', startingSoc: '60', endingSoc: '97' })
  await expect(page.getByRole('status').filter({ hasText: 'Expense saved.' })).toBeVisible()
})
