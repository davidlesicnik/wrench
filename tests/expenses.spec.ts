import { test, expect } from '@playwright/test'

for (const type of ['Fuel', 'Service', 'Repair', 'Upgrade', 'Tax']) {
  test('adds and edits a vehicle-specific ' + type + ' expense', async ({page, browserName}) => {
    const note = browserName + ' ' + type + ' receipt'
    await page.goto('/')
    await page.getByRole('link', {name:/Example Tourer/}).click()
    await page.getByRole('button', {name:'Add expense'}).click()
    await page.getByLabel('Expense type').selectOption(type)
    await page.getByLabel('Total cost').fill('12.34')
    if (type !== 'Tax') await page.getByLabel('Odometer (km)').fill('100')
    if (type === 'Fuel') await page.getByLabel('Fuel consumed').fill('2.345')
    else await page.getByLabel('Description').fill('Fixture entry')
    await page.getByLabel('Notes').fill(note)
    await page.getByRole('button', {name:'Save expense'}).click()
    await expect(page.getByRole('status').filter({ hasText: 'Expense saved.' })).toBeVisible()
    await page.getByRole('link', { name: 'View all' }).click()
    await expect(page.getByText(note, {exact:true})).toBeVisible()
    await page.reload()
    await expect(page.getByText(note, {exact:true})).toBeVisible()

    await page.getByRole('button', { name: new RegExp(note) }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Edit expense' }).click()
    const editor = page.getByRole('dialog', { name: 'Edit expense' })
    await expect(editor.getByLabel('Total cost')).toHaveValue('12.34')
    if (type !== 'Tax') {
      await expect(editor.getByLabel('Odometer (km)')).toHaveValue('100')
      await editor.getByLabel('Odometer (km)').fill('120')
    }
    if (type === 'Fuel') {
      await expect(editor.getByLabel('Fuel consumed')).toHaveValue('2.345')
      await expect(editor.getByRole('switch', { name: 'Filled to full' })).toBeChecked()
      await editor.getByRole('switch', { name: 'Filled to full' }).uncheck()
    } else await expect(editor.getByLabel('Description')).toHaveValue('Fixture entry')
    await editor.getByLabel('Date', { exact: true }).fill('2025-03-05')
    await editor.getByLabel('Total cost').fill('56.78')
    await editor.getByLabel('Notes').fill('Updated ' + note)
    await editor.getByRole('button', { name: 'Save changes' }).press('Enter')
    await expect(page.getByRole('status').filter({ hasText: 'Expense updated.' })).toBeVisible()
    await expect(page.getByText(note, { exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /March 2025.*Total/ })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Category' })).toBeFocused()
    await page.reload()
    const updated = page.getByRole('button', { name: new RegExp('Updated ' + note) })
    await expect(updated).toContainText('56.78')
    if (type !== 'Tax') await expect(updated).toContainText('120 km')
    if (type === 'Fuel') {
      await updated.click()
      await page.getByRole('dialog').getByRole('button', { name: 'Edit expense' }).click()
      await expect(editor.getByRole('switch', { name: 'Filled to full' })).not.toBeChecked()
      await editor.getByRole('button', { name: 'Cancel' }).click()
      await expect(updated).toBeFocused()
    }

    await page.getByRole('link', {name:/My vehicles/}).click()
    await page.getByRole('link', {name:/Example Volt/}).click()
    await page.getByRole('link', { name: 'View all' }).click()
    await expect(page.getByText('No expenses yet.')).toBeVisible()
  })
}

test('directs EV charge edits to LubeLogger and rejects writes from older clients', async ({ page, request, baseURL }) => {
  const path = '/api/vehicles/3/expenses'
  const { rows } = await (await request.get(path)).json()
  const charge = rows.find((row: { notes?: string }) => row.notes === 'Second charge')
  expect(charge.fuelConsumed).toBe(30)

  await page.goto('/vehicles/3/expenses')
  await page.getByRole('button', { name: /Second charge/ }).click()
  const detail = page.getByRole('dialog', { name: 'Charging' })
  await expect(detail.getByRole('link', { name: 'Edit in LubeLogger' })).toHaveAttribute('href', '/api/manage-lubelogger/vehicles/3/gas')
  await expect(detail.getByRole('button', { name: 'Edit expense' })).toHaveCount(0)

  const rejected = await request.put(`${path}/${charge.id}`, {
    headers: { origin: baseURL! }, data: { type: 'Fuel', version: charge.version, changes: { notes: 'Notes-only edit' } }
  })
  expect(rejected.status()).toBe(422)
  const after = await (await request.get(path)).json()
  expect(after.rows).toContainEqual(charge)
})

test('validates changed readings while allowing notes edits on older expenses', async ({ page, request, baseURL, browserName }) => {
  const path = '/api/vehicles/9/expenses'
  const note = 'Imported reading ' + browserName
  const { rows } = await (await request.get(path)).json()
  const record = rows.find((row: { notes?: string }) => row.notes === note)
  for (const changes of [{ odometer: '-2' }, { fuelConsumed: '-1' }]) {
    const response = await request.put(`${path}/${record.id}`, {
      headers: { origin: baseURL! }, data: { type: 'Fuel', version: record.version, changes }
    })
    expect(response.status()).toBe(400)
  }

  await page.goto('/vehicles/9/expenses')
  await page.getByRole('button', { name: new RegExp(note) }).click()
  await page.getByRole('button', { name: 'Edit expense' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit expense' })
  const odometer = editor.getByLabel('Odometer (mi)')
  const fuel = editor.getByLabel('Fuel consumed')
  const save = editor.getByRole('button', { name: 'Save changes' })
  await odometer.fill('-2')
  await save.click()
  await expect(editor.getByRole('alert')).toContainText('nonnegative odometer reading')
  await odometer.fill('-1')
  await fuel.fill('-1')
  await save.click()
  await expect(editor.getByRole('alert')).toContainText('fuel amount greater than zero')
  await fuel.fill('0')

  await editor.getByLabel('Notes').fill('Updated ' + note)
  await save.click()
  await expect(page.getByText('Updated ' + note, { exact: true })).toBeVisible()
  const after = await (await request.get(path)).json()
  expect(after.rows).toContainEqual(expect.objectContaining({ id: record.id, odometer: -1, fuelConsumed: 0, notes: 'Updated ' + note }))
})

test('keeps a Home expense draft open if a newer version is already saved', async ({ page }) => {
  await page.route('**/api/vehicles/7/expenses/*', route => route.fulfill({ status: 409 }))
  await page.clock.setFixedTime(new Date('2026-11-30T12:00:00Z'))
  await page.goto('/vehicles/7/home')
  const record = page.getByRole('button', { name: /Tire rotation/ })
  await record.click()
  await page.getByRole('button', { name: 'Edit expense' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit expense' })
  await editor.getByLabel('Notes').fill('Unsaved edit')
  await editor.getByRole('button', { name: 'Save changes' }).click()
  await expect(editor.getByRole('alert')).toContainText('This expense has changed.')
  await expect(editor.getByLabel('Notes')).toHaveValue('Unsaved edit')
  await page.goBack()
  await page.getByRole('dialog', { name: 'Discard expense?' }).getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(record).toBeFocused()
})

test('rejects stale changes and edits to an expense on another vehicle', async ({ request, baseURL }) => {
  const history = await request.get('/api/vehicles/7/expenses')
  expect(history.ok()).toBe(true)
  const { rows } = await history.json()
  const tireRotation = rows.find((row: { description?: string }) => row.description === 'Tire rotation')
  const data = { type: 'Service', version: tireRotation.version, changes: { cost: '999.99' } }
  const headers = { origin: baseURL! }
  const wrongVehicle = await request.put(`/api/vehicles/2/expenses/${tireRotation.id}`, { headers, data })
  expect(wrongVehicle.status()).toBe(404)
  const stale = await request.put(`/api/vehicles/7/expenses/${tireRotation.id}`, { headers, data: { ...data, version: 'stale' } })
  expect(stale.status()).toBe(409)
})

test('keeps a rejected entry editable and prevents resubmission after an unconfirmed save', async ({ page }) => {
  let writes = 0
  await page.route('**/api/vehicles/7/expenses', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    writes++
    if (writes === 1) return route.fulfill({ status: 422 })
    return route.abort()
  })
  await page.goto('/vehicles/7/expenses')
  const add = page.getByRole('button', { name: 'Add expense' })
  await add.click()
  const sheet = page.getByRole('dialog', { name: 'Add expense' })
  await sheet.getByLabel('Expense type').selectOption('Tax')
  await sheet.getByLabel('Total cost').fill('12.34')
  await sheet.getByLabel('Description').fill('Registration')
  const save = sheet.getByRole('button', { name: 'Save expense' })
  await save.click()
  await expect(sheet.getByRole('alert')).toContainText('expense was rejected')
  await expect(save).toBeEnabled()
  await expect(sheet.getByLabel('Description')).toHaveValue('Registration')

  await save.click()
  await expect(sheet.getByRole('alert')).toContainText('Save could not be confirmed')
  await expect(save).toBeDisabled()
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(add).toBeFocused()
  expect(writes).toBe(2)
})

test('a save from a previous screen leaves a newer draft open', async ({ page }) => {
  let releaseSave!: () => void
  const saveGate = new Promise<void>(resolve => { releaseSave = resolve })
  await page.route('**/api/vehicles/7/expenses', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    await saveGate
    await route.fulfill({ status: 200 })
  })
  await page.goto('/vehicles/7/home')
  await page.getByRole('link', { name: 'Expenses' }).click()
  const add = page.getByRole('button', { name: 'Add expense' })
  await add.click()
  const editor = page.getByRole('dialog', { name: 'Add expense' })
  await editor.getByLabel('Expense type').selectOption('Tax')
  await editor.getByLabel('Total cost').fill('12.34')
  await editor.getByLabel('Description').fill('Previous screen')
  const request = page.waitForRequest(req => req.method() === 'POST')
  await editor.getByRole('button', { name: 'Save expense' }).click()
  await request

  await page.evaluate(() => history.go(-2))
  await expect(page).toHaveURL(/\/home$/)
  await add.click()
  await editor.getByLabel('Notes').fill('New draft')
  const refreshed = page.waitForResponse(response =>
    response.url().endsWith('/api/vehicles/7/expenses') && response.request().method() === 'GET')
  releaseSave()
  await refreshed
  await expect(editor.getByLabel('Notes')).toHaveValue('New draft')
})

test('browser Back protects a dirty expense and then returns to the underlying tab', async ({ page }) => {
  await page.goto('/vehicles/7/home')
  await page.getByRole('link', { name: 'Expenses', exact: true }).click()
  await page.getByRole('combobox', { name: 'Category' }).selectOption('Fuel')
  const add = page.getByRole('button', { name: 'Add expense' })
  await add.click()
  const editor = page.getByRole('dialog', { name: 'Add expense' })
  await editor.getByLabel('Notes').fill('Keep this draft')
  await page.goBack()
  const prompt = page.getByRole('dialog', { name: 'Discard expense?' })
  await expect(prompt).toBeVisible()
  await expect(page).toHaveURL(/\/expenses$/)
  await prompt.getByRole('button', { name: 'Keep editing' }).click()
  await expect(editor.getByLabel('Notes')).toHaveValue('Keep this draft')
  await page.goBack()
  await prompt.getByRole('button', { name: 'Discard' }).click()
  await expect(add).toBeFocused()
  await expect(page.getByRole('combobox', { name: 'Category' })).toHaveValue('Fuel')
  await page.goBack()
  await expect(page).toHaveURL(/\/home$/)
})

test('browser Forward skips a dismissed sheet', async ({ page }) => {
  await page.goto('/vehicles/7/home')
  await page.getByRole('link', { name: 'Expenses', exact: true }).click()
  await page.getByRole('button', { name: 'Add expense' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goForward()
  await expect.poll(() => page.evaluate(() => Boolean(history.state?.wrenchSheet))).toBe(false)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(/\/home$/)
})
