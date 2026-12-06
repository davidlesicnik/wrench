import { once } from 'node:events'
import { createServer, request as proxyRequest } from 'node:http'
import { expect, firefox, test } from '@playwright/test'

test.use({ serviceWorkers: 'allow' })

test('shows the saved garage photo on reopen while an older copy refreshes', async ({ context, page, baseURL }) => {
  const photoPath = '/api/vehicles/1/photo'
  let pausePhoto = false
  let releasePhoto!: () => void
  const paused = new Promise<void>(resolve => { releasePhoto = resolve })
  const proxy = createServer(async (incoming, outgoing) => {
    if (pausePhoto && incoming.url === photoPath) await paused
    const upstream = proxyRequest(new URL(incoming.url!, baseURL), { headers: incoming.headers }, response => {
      outgoing.writeHead(response.statusCode!, response.headers)
      response.pipe(outgoing)
    })
    upstream.on('error', () => outgoing.destroy())
    incoming.pipe(upstream)
  })
  await once(proxy.listen(0, '127.0.0.1'), 'listening')
  const address = proxy.address()
  if (!address || typeof address === 'string') throw new Error('Loopback proxy did not start.')
  const url = `http://127.0.0.1:${address.port}`
  try {
    await page.goto(url)
    await expect(page.getByText('Ready for offline use')).toBeVisible()
    const garagePhoto = page.getByRole('link', { name: /Example Tourer/ }).locator('img')
    await expect.poll(() => garagePhoto.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1)
    await page.evaluate(async path => {
      const name = (await caches.keys()).find(key => key.startsWith('wrench-offline-data-'))!
      const cache = await caches.open(name)
      const photo = (await cache.match(path))!
      const headers = new Headers(photo.headers)
      headers.set('X-Wrench-Saved-At', '0')
      await cache.put(path, new Response(photo.body, { headers }))
    }, photoPath)
    await page.close()
    pausePhoto = true

    const reopened = await context.newPage()
    await reopened.goto(url, { waitUntil: 'domcontentloaded' })
    const photo = reopened.getByRole('link', { name: /Example Tourer/ }).locator('img')
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1)

    releasePhoto()
    await expect.poll(() => reopened.evaluate(async path => {
      const photo = await caches.match(path)
      return Number(photo?.headers.get('X-Wrench-Saved-At'))
    }, photoPath)).toBeGreaterThan(0)
  } finally {
    releasePhoto()
    await once(proxy.close(), 'close')
  }
})

test('downloads by default, reopens offline, and syncs expenses and reminders', async ({ context, page, request, browserName }) => {
  const name = `Offline reminder ${browserName}`
  const note = `Offline fuel ${browserName}`
  await page.goto('/')
  await expect(page.getByText('Ready for offline use')).toBeVisible()
  await expect(page.getByRole('button', { name: /offline access|offline downloads/i })).toHaveCount(0)
  await page.close()
  await context.setOffline(true)

  const reopened = await context.newPage()
  await reopened.goto('/vehicles/7/maintenance')
  await expect(reopened.getByText('Offline · Showing saved data')).toBeVisible()
  await expect(reopened.getByRole('button', { name: /Oil change/ })).toBeVisible()
  await reopened.getByRole('button', { name: 'Add reminder' }).click()
  let editor = reopened.getByRole('dialog', { name: 'New reminder' })
  await editor.getByRole('textbox', { name: 'Reminder', exact: true }).fill(name)
  await editor.getByRole('button', { name: 'Date', exact: true }).click()
  await editor.getByRole('button', { name: 'Save on this device' }).click()
  await expect(reopened.getByText(name, { exact: true })).toBeVisible()
  await reopened.getByRole('link', { name: 'Expenses', exact: true }).click()
  await reopened.getByRole('button', { name: 'Add expense' }).click()
  editor = reopened.getByRole('dialog', { name: 'Add expense' })
  await editor.getByLabel('Total cost').fill('12.34')
  await editor.getByLabel('Odometer (km)').fill('2400')
  await editor.getByLabel('Fuel consumed').fill('2.34')
  await editor.getByLabel('Notes').fill(note)
  await editor.getByRole('button', { name: 'Save on this device' }).click()
  await expect(reopened.locator('.expenses-content').getByText(note, { exact: true })).toBeVisible()
  await reopened.getByRole('link', { name: 'Home', exact: true }).click()
  const recent = reopened.getByRole('region', { name: 'Recent activity' })
  await expect(recent.getByRole('button', { name: /Fuel.*Pending sync/ })).toHaveCount(1)
  await reopened.close()
  const restarted = await context.newPage()
  await restarted.goto('/vehicles/7/expenses')
  await expect(restarted.locator('.expenses-content').getByText(note, { exact: true })).toBeVisible()
  await restarted.getByRole('link', { name: /My vehicles/ }).click()
  await context.setOffline(false)

  await expect.poll(async () => {
    const response = await request.get('/api/vehicles/7/expenses')
    return (await response.json()).rows.filter((row: { notes?: string }) => row.notes === note).length
  }).toBe(1)
  await expect.poll(async () => {
    const response = await request.get('/api/vehicles/7/reminders')
    return (await response.json()).filter((row: { description?: string }) => row.description === name).length
  }).toBe(1)
  await restarted.goto('/vehicles/7/expenses')
  const expense = restarted.locator('.expenses-content').getByRole('button', { name: new RegExp(note) })
  await expect(expense).toHaveCount(1)
  await expect(expense).not.toContainText('Pending sync')
})

test('drops offline access after a live Authelia denial', async ({ context, page, baseURL }) => {
  await page.goto('/')
  await expect(page.getByText('Ready for offline use')).toBeVisible()
  await context.clearCookies({ name: 'session' })
  await context.addCookies([{ name: 'session', value: 'outsider', url: baseURL!, httpOnly: true }])
  await expect.poll(() => page.evaluate(async () => (await fetch('/api/vehicles')).status)).toBe(403)
  await page.close()
  await context.setOffline(true)
  const reopened = await context.newPage()
  await reopened.goto('/').catch(() => undefined)
  await expect(reopened.getByRole('link', { name: /Example Tourer/ })).toHaveCount(0)
})

for (const type of ['Service', 'Tax']) {
  test(`reconciles an accepted ${type} when the server changes the notes`, async ({ page, browserName }) => {
    const name = `Normalized ${type} ${browserName}`
    await page.goto('/')
    await expect(page.getByText('Ready for offline use')).toBeVisible()
    await page.goto('/vehicles/7/expenses')
    await page.getByRole('button', { name: 'Add expense' }).click()
    const editor = page.getByRole('dialog', { name: 'Add expense' })
    await editor.getByLabel('Expense type').selectOption(type)
    if (type === 'Service') await editor.getByLabel('Odometer (km)').fill('2400')
    await editor.getByLabel('Description').fill(name)
    await editor.getByLabel('Total cost').fill('13')
    await editor.getByLabel('Notes').fill('Normalize on read: Server notes')
    const receipt = page.waitForResponse(response => response.url().endsWith('/api/vehicles/7/expenses') &&
      response.request().method() === 'POST')
    await editor.getByRole('button', { name: 'Save on this device' }).click()
    if (type === 'Service') expect((await (await receipt).json()).id).toBeGreaterThan(0)
    const row = page.locator('.expenses-content').getByRole('button', { name: new RegExp(name) })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('Server notes')
    await expect(row).not.toContainText(/Normalize on read|Pending sync|Syncing|Refresh pending/)
    await expect(page.getByText('Expense sync', { exact: true })).toHaveCount(0)
  })
}

test('updates an open pending expense when LubeLogger rejects it', async ({ page }) => {
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      if (input !== '/api/vehicles/7/expenses' || init?.method !== 'POST') return originalFetch(input, init)
      await new Promise<void>(resolve => {
        window.addEventListener('test-reject-expense', () => resolve(), { once: true })
        document.documentElement.dataset.expenseUpload = 'waiting'
      })
      return new Response(null, { status: 422 })
    }
  })
  await page.goto('/')
  await expect(page.getByText('Ready for offline use')).toBeVisible()
  await page.goto('/vehicles/7/home')
  await page.getByRole('button', { name: 'Add expense' }).click()
  const editor = page.getByRole('dialog', { name: 'Add expense' })
  await editor.getByLabel('Expense type').selectOption('Tax')
  await editor.getByLabel('Description').fill('Rejected while open')
  await editor.getByLabel('Total cost').fill('13')
  await editor.getByRole('button', { name: 'Save on this device' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-expense-upload', 'waiting')
  await page.getByRole('button', { name: /Rejected while open.*Syncing/ }).click()
  const detail = page.getByRole('dialog', { name: 'Rejected while open' })
  await expect(detail.getByRole('status')).toHaveText('Syncing')
  await page.evaluate(() => dispatchEvent(new Event('test-reject-expense')))
  await expect(detail.getByRole('status')).toHaveText('Rejected by LubeLogger')
})

test('keeps an ambiguous expense upload for review without sending it again', async ({ context, page, request, browserName }) => {
  const name = `Maintenance recovery offline ${browserName}`
  const path = '/vehicles/8/expenses'
  await page.goto('/')
  await expect(page.getByText('Ready for offline use')).toBeVisible()
  await page.goto(path)
  await context.setOffline(true)
  await page.getByRole('button', { name: 'Add expense' }).click()
  const editor = page.getByRole('dialog', { name: 'Add expense' })
  await editor.getByLabel('Expense type').selectOption('Service')
  await editor.getByLabel('Total cost').fill('20')
  await editor.getByLabel('Odometer (km)').fill('2400')
  await editor.getByLabel('Description').fill(name)
  await editor.getByRole('button', { name: 'Save on this device' }).click()
  await expect(page.locator('.expenses-content').getByText('Pending sync')).toBeVisible()
  await context.setOffline(false)
  const activity = page.getByRole('region', { name: 'Offline activity' })
  await expect(activity.getByText('Upload unconfirmed')).toBeVisible({ timeout: 10000 })
  await page.reload()
  await expect(activity.getByText('Upload unconfirmed')).toBeVisible()
  const rows = (await (await request.get('/api' + path)).json()).rows
  expect(rows.filter((row: { description?: string }) => row.description === name)).toHaveLength(1)
})

test('protects the only copy of a rejected expense and retries the corrected fields', async ({ page, browserName }) => {
  await page.addInitScript(() => {
    const send = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      if (input === '/api/vehicles/7/expenses' && init?.method === 'POST' && JSON.parse(String(init.body)).cost === '13') {
        return new Response(null, { status: 422 })
      }
      return send(input, init)
    }
  })
  const name = `Corrected registration ${browserName}`
  await page.goto('/')
  await expect(page.getByText('Ready for offline use')).toBeVisible()
  await page.getByRole('link', { name: /Home Fixture/ }).click()
  await page.getByRole('button', { name: 'Add expense', exact: true }).click()
  const add = page.getByRole('dialog', { name: 'Add expense' })
  await add.getByLabel('Expense type').selectOption('Tax')
  await add.getByLabel('Description').fill(name)
  await add.getByLabel('Total cost').fill('13')
  await add.getByRole('button', { name: 'Save on this device' }).click()
  await page.getByRole('link', { name: 'Review expense uploads' }).click()
  const queue = page.getByRole('region', { name: 'Offline activity' })
  await expect(queue.getByText('Rejected by LubeLogger')).toBeVisible()
  await queue.getByRole('button', { name: 'Remove from queue' }).click()
  const confirm = page.getByRole('dialog', { name: 'Remove queued entry?' })
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(queue.getByText(name)).toBeVisible()
  await queue.getByRole('button', { name: 'Edit and retry' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit queued expense' })
  await expect(edit.getByLabel('Description')).toHaveValue(name)
  await expect(edit.getByLabel('Total cost')).toHaveValue('13')
  await edit.getByLabel('Total cost').fill('14')
  await edit.getByRole('button', { name: 'Save and retry' }).click()
  await expect(queue).toHaveCount(0)
  await expect(page.getByRole('button', { name: new RegExp(name) })).toContainText('14.00')
})

test('cold starts Firefox with its persisted profile and no reachable Wrench server', async ({ browserName, baseURL }, testInfo) => {
  test.skip(browserName !== 'firefox', 'Exercises a full Firefox restart.')
  let upstreamAvailable = true
  const proxy = createServer((incoming, outgoing) => {
    if (!upstreamAvailable) return outgoing.writeHead(502).end()
    const upstream = proxyRequest(new URL(incoming.url!, baseURL), { headers: incoming.headers }, response => {
      outgoing.writeHead(response.statusCode!, response.headers)
      response.pipe(outgoing)
    })
    upstream.on('error', () => outgoing.destroy())
    incoming.pipe(upstream)
  })
  await once(proxy.listen(0, '127.0.0.1'), 'listening')
  const address = proxy.address()
  if (!address || typeof address === 'string') throw new Error('Loopback proxy did not start.')
  const url = `http://127.0.0.1:${address.port}`
  const profile = testInfo.outputPath('firefox-profile')
  let browser = await firefox.launchPersistentContext(profile)
  try {
    await browser.addCookies([{ name: 'session', value: 'member', url }])
    const page = browser.pages()[0]
    await page.goto(url)
    await expect(page.getByText('Ready for offline use')).toBeVisible()
    await browser.close()
    upstreamAvailable = false

    browser = await firefox.launchPersistentContext(profile)
    const reopened = browser.pages()[0]
    await reopened.goto(url + '/vehicles/7/maintenance')
    await expect(reopened.getByText('Offline · Showing saved data')).toBeVisible()
    await expect(reopened.getByRole('button', { name: /Oil change/ })).toBeVisible()
    await browser.close()
    await once(proxy.close(), 'close')

    browser = await firefox.launchPersistentContext(profile)
    const disconnected = browser.pages()[0]
    await disconnected.goto(url + '/vehicles/7/maintenance')
    await expect(disconnected.getByText('Offline · Showing saved data')).toBeVisible()
    await expect(disconnected.getByRole('button', { name: /Oil change/ })).toBeVisible()
  } finally {
    await browser.close()
    if (proxy.listening) await once(proxy.close(), 'close')
  }
})

test('retries queued work when Wrench becomes reachable without a browser online event', async ({ context, page, request, browserName, baseURL }) => {
  const note = `Gateway retry ${browserName}`
  await page.goto('/')
  await expect(page.getByText('Ready for offline use')).toBeVisible()
  await page.goto('/vehicles/7/expenses')
  await page.getByRole('button', { name: 'Add expense' }).click()
  const editor = page.getByRole('dialog', { name: 'Add expense' })
  await editor.getByLabel('Expense type').selectOption('Tax')
  await editor.getByLabel('Total cost').fill('13')
  await editor.getByLabel('Description').fill(note)
  await context.clearCookies({ name: 'session' })
  await context.addCookies([{ name: 'session', value: 'unavailable', url: baseURL!, httpOnly: true }])
  const unavailable = page.waitForResponse(response => response.url().endsWith('/api/session') && response.status() === 503)
  await editor.getByRole('button', { name: 'Save on this device' }).click()
  const row = page.locator('.expenses-content').getByRole('button', { name: new RegExp(note) })
  await expect(row).toContainText('Pending sync')
  const pendingRow = await row.elementHandle()
  await unavailable
  await context.clearCookies({ name: 'session' })
  await context.addCookies([{ name: 'session', value: 'member', url: baseURL!, httpOnly: true }])
  await expect.poll(async () => {
    const rows = (await (await request.get('/api/vehicles/7/expenses')).json()).rows
    return rows.filter((row: { description?: string }) => row.description === note).length
  }, { timeout: 10000 }).toBe(1)
  await expect(row).not.toContainText(/Pending sync|Syncing|Refresh pending/)
  expect(await row.evaluate((element, before) => element === before, pendingRow)).toBe(true)
})

test('reviews older maintenance work before sending it under the current account', async ({ page, request, browserName }) => {
  const name = `Older device service ${browserName}`
  const garage = await request.get('/api/vehicles')
  const scope = garage.headers()['x-wrench-garage']
  await page.goto('/')
  await page.getByRole('heading', { name: 'My vehicles' }).waitFor()
  await page.evaluate(async ({ key, name }) => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('wrench-maintenance', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('records')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const write = db.transaction('records', 'readwrite')
        write.objectStore('records').put([{
          id: name, phase: 'queued',
          reminder: { id: 1, description: name },
          service: { date: '2026-11-29', cost: '25', odometer: '2000', description: name, notes: '' }
        }], key)
        write.oncomplete = () => { db.close(); resolve() }
        write.onabort = () => { db.close(); reject(write.error) }
      }
    })
  }, { key: `maintenance:${scope}:3`, name })
  await page.goto('/vehicles/3/maintenance')
  const importButton = page.getByRole('button', { name: 'Import older changes' })
  await expect(importButton).toBeVisible()
  expect(await (await request.get('/api/vehicles/3/maintenance-service')).json()).toEqual(
    expect.not.arrayContaining([expect.objectContaining({ description: name })])
  )
  await importButton.click()
  await page.getByRole('dialog', { name: 'Import older changes?' }).getByRole('button', { name: 'Import for review' }).click()
  const activity = page.getByRole('region', { name: 'Maintenance activity' })
  await expect(activity.getByText(name)).toBeVisible()
  await expect(activity.getByRole('button', { name: 'Review service upload' })).toBeVisible()
  expect(await (await request.get('/api/vehicles/3/maintenance-service')).json()).toEqual(
    expect.not.arrayContaining([expect.objectContaining({ description: name })])
  )
})
