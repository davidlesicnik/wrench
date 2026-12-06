import { expect, test } from '@playwright/test'

test('opens the vehicle maintenance agenda and switches views', async ({ page }) => {
  await page.goto('/vehicles/1/home')
  await page.getByRole('link', { name: 'Maintenance', exact: true }).click({ timeout: 3000 })
  await expect(page.getByRole('heading', { name: 'Maintenance', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Next month' })).toBeVisible()
  await page.getByRole('button', { name: 'Mileage', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Mileage reminders' })).toBeVisible()
})

test('opens saved maintenance when Wrench can no longer reach LubeLogger', async ({ page }) => {
  const path = '/vehicles/7/maintenance'
  await page.goto(path)
  await expect(page.getByRole('button', { name: /Oil change/ })).toBeVisible()
  await page.route('/api/vehicles', async route => {
    const response = await route.fetch()
    await route.fulfill({ status: 502, headers: response.headers(), body: '' })
  })
  await page.route('/api/vehicles/7/reminders', route => route.fulfill({ status: 502 }))
  await page.reload()
  await expect(page.getByText('Showing saved reminders')).toBeVisible()
  await expect(page.getByRole('button', { name: /Oil change/ })).toBeVisible()
})

test.describe('installed app shell', () => {
  test.use({ serviceWorkers: 'allow' })

test('queues offline and reconciles a committed service whose response was lost', async ({ page, context, request }, testInfo) => {
  const vehicle = testInfo.project.name === 'chromium' ? 8 : 9
  const path = `/api/vehicles/${vehicle}`
  const description = 'Maintenance recovery ' + testInfo.project.name
  await page.goto('/')
  await expect(page.getByText('Ready for offline use')).toBeVisible()
  await page.getByRole('link', { name: new RegExp(vehicle === 8 ? 'Maintenance Chromium' : 'Maintenance WebKit') }).click()
  await page.getByRole('link', { name: 'Maintenance', exact: true }).click()
  await page.getByRole('button', { name: 'Add reminder' }).click()
  const editor = page.getByRole('dialog', { name: 'New reminder' })
  await editor.getByRole('textbox', { name: 'Reminder', exact: true }).fill(description)
  await editor.getByRole('button', { name: 'Both', exact: true }).click()
  await editor.getByRole('button', { name: 'In 1 month' }).click()
  await editor.getByRole('button', { name: /^5,000/ }).click()
  await editor.getByText('Notes and tags').click()
  await editor.getByRole('textbox', { name: 'Notes', exact: true }).fill('Preserve this note')
  await editor.getByRole('textbox', { name: /Tags/ }).fill('oil scheduled')
  await editor.getByRole('button', { name: 'Save on this device' }).click()
  await expect(page.getByText('Reminder saved on this device')).toBeVisible()
  await expect(page.getByRole('button', { name: new RegExp(description) })).toBeVisible()
  const remote = await (await request.get(path + '/reminders')).json()
  const original = remote.find((row: { description: string }) => row.description === description)
  expect(original).toMatchObject({ dueOdometer: '6900', userMetric: 'Both' })
  await page.getByRole('button', { name: 'Agenda' }).click()
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
  await context.setOffline(true)
  await page.getByRole('button', { name: new RegExp(description) }).click()
  await page.getByRole('button', { name: 'Record service' }).click()
  const service = page.getByRole('dialog', { name: 'Record service' })
  await service.getByLabel(vehicle === 8 ? 'Odometer (km)' : 'Odometer (mi)').fill('2400')
  await service.getByLabel('Total cost').fill('12.34')
  await service.getByRole('radio', { name: 'Set next due date and mileage' }).click()
  await service.getByLabel('Next due date', { exact: true }).fill('2030-01-15')
  await service.getByText('Add distance to service odometer').click()
  await service.getByLabel(/Distance after this service/).fill('500')
  await service.getByRole('button', { name: 'Save on this device' }).click()
  await expect(page.getByText('Waiting for service upload')).toBeVisible()


  await context.setOffline(false)
  const review = page.getByRole('button', { name: 'Review service upload' })
  // Refresh is also available on browsers that don't wake the page on reconnect.
  await page.getByRole('button', { name: 'Refresh reminders' }).click()
  await review.click()
  await page.getByRole('button', { name: /Use #/ }).click()
  await expect(page.getByText('Synced with LubeLogger')).toBeVisible()
  await page.getByRole('button', { name: 'Refresh reminders' }).click()
  const rows = await (await request.get(path + '/reminders')).json()
  expect(rows.find((row: { id: string }) => String(row.id) === String(original.id))).toMatchObject({
    dueDate: '2030-01-15', dueOdometer: '2900', notes: 'Preserve this note', tags: 'oil scheduled'
  })
  const expenses = await (await request.get(path + '/expenses')).json()
  expect(expenses.rows.filter((row: { description?: string }) => row.description === description)).toHaveLength(1)
  await context.setOffline(true)
  await page.getByRole('link', { name: 'Expenses', exact: true }).click()
  await page.getByLabel('Category').selectOption('Service')
  await expect(page.getByRole('button', { name: new RegExp(description) })).toBeVisible()
  const freshPage = await context.newPage()
  await freshPage.goto(path.replace('/api', '') + '/maintenance')
  await expect(freshPage.getByRole('heading', { name: 'Maintenance', exact: true })).toBeVisible()
})
})

test('keeps remote notes and lets the user resolve overlapping reminder edits', async ({ page, request }, testInfo) => {
  const vehicle = testInfo.project.name === 'chromium' ? 4 : 5
  const path = `/api/vehicles/${vehicle}/reminders`
  const garage = await request.get('/api/vehicles')
  const headers = { Origin: new URL(garage.url()).origin, 'X-Wrench-Garage': garage.headers()['x-wrench-garage'] }
  const original = { description: 'Conflict fixture', metric: 'Date', dueDate: '2027-01-21',
    dueOdometer: null, notes: '', tags: 'inspection' }
  const created = await request.post(path, { headers, data: { target: original } })
  expect(created.ok()).toBe(true)
  const { id } = await created.json()
  await page.goto(`/vehicles/${vehicle}/maintenance`)
  await page.getByRole('button', { name: /Conflict fixture/ }).click()
  await page.getByRole('button', { name: 'Edit reminder', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Edit reminder' })
  await editor.getByRole('textbox', { name: 'Reminder', exact: true }).fill('My inspection')
  const remote = { ...original, description: 'Server inspection', notes: 'Remote note' }
  expect((await request.put(path + '/' + id, { headers, data: { original, target: remote } })).ok()).toBe(true)
  await editor.getByRole('button', { name: 'Save on this device' }).click()
  const activity = page.getByRole('region', { name: 'Maintenance activity' })
  await expect(activity.getByRole('status')).toContainText('Needs review')
  await expect(activity.getByText('The same reminder fields changed in LubeLogger.')).toBeVisible()
  await page.getByRole('button', { name: 'Apply my change' }).click()
  await expect(page.getByText('Synced with LubeLogger')).toBeVisible()
  await page.getByRole('button', { name: /My inspection/ }).click()
  await expect(page.getByRole('dialog')).toContainText('Remote note')
  await page.getByRole('button', { name: 'Remove reminder' }).click()
  await expect(page.getByRole('dialog')).toContainText('recurring schedule')
  await page.getByRole('button', { name: 'Remove permanently' }).click()
  await expect(page.getByRole('button', { name: /My inspection/ })).toHaveCount(0)
})

test('keeps calendar content readable on a compact iPhone in light and dark mode', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await page.goto('/vehicles/7/maintenance')
  await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  const calendar = page.getByRole('region', { name: 'Month calendar' })
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(navigation).toHaveCSS('backdrop-filter', /blur/)
    await expect(calendar).toHaveCSS('backdrop-filter', 'none')
    await expect(calendar).toHaveCSS('background-color', colorScheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(28, 28, 30)')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  }
  await page.getByRole('button', { name: 'Add reminder' }).click()
  const editor = page.getByRole('dialog', { name: 'New reminder' })
  await expect(editor).toHaveCSS('backdrop-filter', 'none')
  await page.emulateMedia({ contrast: 'more' })
  await expect(editor).toHaveCSS('backdrop-filter', 'none')
})

test('offers hour-based presets and keeps a permission-rejected reminder editable', async ({ page }) => {
  await page.route('/api/vehicles', async route => {
    const response = await route.fetch()
    const rows = await response.json()
    await route.fulfill({ response, json: rows.map((row: { id: number }) => row.id === 7 ? { ...row, useHours: true } : row) })
  })
  await page.route('/api/vehicles/7/reminders', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 403, json: {} }) : route.continue())
  await page.goto('/vehicles/7/maintenance')
  await page.getByRole('button', { name: 'Add reminder' }).click()
  const editor = page.getByRole('dialog', { name: 'New reminder' })
  await editor.getByRole('textbox', { name: 'Reminder', exact: true }).fill('Change generator oil')
  await editor.getByRole('button', { name: '50 h', exact: true }).click()
  await expect(editor.getByText('Reminder at 1,950 h')).toBeVisible()
  await editor.getByRole('button', { name: 'Save reminder' }).click()
  await expect(editor.getByRole('alert')).toContainText('needs permission')
  await expect(editor.getByRole('textbox', { name: 'Reminder', exact: true })).toBeEditable()
  await editor.getByRole('button', { name: 'Cancel' }).click()
  const modalDuringExit = await page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Discard' }).evaluate((button: HTMLButtonElement) => {
    const sheet = button.closest('dialog')!
    button.click()
    return sheet.matches(':modal') && sheet.hasAttribute('data-closing')
  })
  expect(modalDuringExit).toBe(true)
  await expect(editor).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Add reminder' })).toBeFocused()
})

test('can discard a definitively rejected unsent service', async ({ page }) => {
  await page.route('/api/vehicles/7/maintenance-service', route => route.fulfill({ status: 422, json: {} }))
  await page.goto('/vehicles/7/maintenance')
  await page.getByRole('button', { name: /Oil change/ }).click()
  await page.getByRole('button', { name: 'Record service' }).click()
  const editor = page.getByRole('dialog', { name: 'Record service' })
  await editor.getByLabel('Odometer (km)').fill('2400')
  await editor.getByLabel('Total cost').fill('12')
  await editor.getByRole('button', { name: 'Save on this device' }).click()
  await expect(page.getByText('Needs review')).toBeVisible()
  await page.getByRole('link', { name: 'Expenses', exact: true }).click()
  const discard = page.getByRole('button', { name: 'Delete unsent service · Oil change' })
  await discard.click()
  await page.getByRole('dialog', { name: 'Delete unsent service?' }).getByRole('button', { name: 'Delete unsent service' }).click()
  await expect(discard).toHaveCount(0)
  await page.getByRole('link', { name: 'Maintenance', exact: true }).click()
  await expect(page.getByText('Needs review')).toHaveCount(0)
})

test('keeps reminder rows in place while refreshing', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/vehicles/7/maintenance')
  const row = page.getByRole('button', { name: /Oil change/ })
  await expect(row).toBeVisible()
  const top = (await row.boundingBox())!.y
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('/api/vehicles/7/reminders', async route => {
    await gate
    await route.continue()
  })
  try {
    await page.getByRole('button', { name: 'Refresh reminders' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Refreshing reminders…' })).toBeVisible()
    await expect(row).toBeVisible()
    expect((await row.boundingBox())!.y).toBe(top)
  } finally {
    release()
  }
  await expect(page.getByRole('button', { name: 'Refresh reminders' })).toBeEnabled()
})
