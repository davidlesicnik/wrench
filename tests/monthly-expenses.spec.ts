import { expect, test } from '@playwright/test'

test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles' })

test('groups calendar dates and filters totals locally, including after a save', async ({ page, browserName }) => {
  let historyRequests = 0
  page.on('request', request => {
    if (request.method() === 'GET' && /\/api\/vehicles\/\d+\/expenses$/.test(request.url())) historyRequests++
  })

  await page.goto('/vehicles/' + (browserName === 'chromium' ? 4 : 5) + '/expenses')
  const picker = page.getByRole('combobox', { name: 'Category', exact: true })
  await expect(picker).toHaveValue('All')
  await expect(picker.locator('option')).toHaveText(['All', 'Fuel', 'Service', 'Repair', 'Upgrade', 'Tax'])
  const headings = page.getByRole('heading', { level: 2 })
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(headings).toHaveText([/November 2026\s+Total\s+€20\.00/, /October 2026\s+Total\s+€5\.00/])
  }
  await expect(page.getByRole('listitem')).toHaveText([/November service/, /November fill/, /October fill.*5\.00/])
  await picker.selectOption('Fuel')
  await expect(headings).toHaveText([/November 2026\s+Total\s+€12\.34/, /October 2026\s+Total\s+€5\.00/])
  await expect(page.getByText('November service')).toHaveCount(0)
  expect(historyRequests).toBe(1)

  await page.getByRole('button', { name: 'Add expense' }).click()
  await page.getByLabel('Date', { exact: true }).fill('2026-11-03')
  await page.getByLabel('Total cost').fill('2.50')
  await page.getByLabel('Odometer (km)').fill('100')
  await page.getByLabel('Fuel consumed').fill('1')
  await page.getByRole('button', { name: 'Save expense' }).click()
  await expect(picker).toHaveValue('Fuel')
  await expect(headings).toHaveText([/November 2026\s+Total\s+€14\.84/, /October 2026\s+Total\s+€5\.00/])
  expect(historyRequests).toBe(2)

  await picker.selectOption('Tax')
  await expect(page.getByText('No tax expenses yet.')).toBeVisible()
  await page.getByRole('button', { name: 'Show all expenses' }).click()
  await expect(picker).toHaveValue('All')
  await expect(headings.first()).toContainText('22.50')
  await picker.selectOption('Fuel')
  await page.getByRole('link', { name: /My vehicles/ }).click()
  await page.getByRole('link', { name: /Example Volt/ }).click()
  await page.getByRole('link', { name: 'View all' }).click()
  await expect(picker).toHaveValue('All')
  await expect(page.getByText('No expenses yet.')).toBeVisible()
  await expect(headings).toHaveCount(0)
})

test('shows partial totals for All and retries a failed category', async ({ page }) => {
  await page.goto('/vehicles/6/expenses')
  const picker = page.getByRole('combobox', { name: 'Category', exact: true })
  const headings = page.getByRole('heading', { level: 2 })
  await expect(headings).toHaveText([/November 2026\s+Partial total\s+€20\.00/, /October 2026\s+Partial total\s+€5\.00/])
  await picker.selectOption('Fuel')
  await expect(headings.first()).toHaveText(/November 2026\s+Total\s+€12\.34/)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await picker.selectOption('Repair')
  await expect(page.getByRole('alert')).toContainText('Could not load Repair expenses.')
  await expect(headings).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Show all expenses' })).toHaveCount(0)
  const retry = page.waitForResponse(response => response.url().endsWith('/api/vehicles/6/expenses'))
  await page.getByRole('button', { name: 'Retry' }).click()
  expect((await retry).ok()).toBe(true)
  await expect(picker).toHaveValue('Repair')
  await expect(page.getByRole('alert')).toContainText('Could not load Repair expenses.')
})
