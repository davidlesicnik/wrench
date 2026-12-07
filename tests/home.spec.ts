import { expect, test } from '@playwright/test'

test.use({ locale: 'en-US', timezoneId: 'Europe/Ljubljana', viewport: { width: 390, height: 844 } })

test('Home summarizes recorded activity and compares spending through the same day', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-30T12:00:00+01:00'))
  await page.goto('/')
  await page.getByRole('link', { name: /Home Fixture/ }).click()
  await expect(page).toHaveURL(/\/vehicles\/7\/home$/)
  const tabs = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(tabs.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByText('1,900 km', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Oil change', { exact: true })).toBeVisible()
  await expect(page.getByText('600 km remaining')).toBeVisible()
  const fuel = page.getByRole('region', { name: 'Fuel consumption' })
  await expect(fuel.getByText('7.5', { exact: true })).toBeVisible()
  await expect(fuel.getByText('8.0', { exact: true })).toBeVisible()
  const spending = page.getByRole('region', { name: /Spending/ })
  await expect(spending.getByText('€110.00', { exact: true })).toBeVisible()
  await expect(spending.getByText('€100.00 more so far')).toBeVisible()
  const recent = page.getByRole('region', { name: 'Recent activity' })
  await expect(recent.getByRole('listitem')).toHaveCount(3)
  await recent.getByRole('button', { name: /Tire rotation.*1,900 km/ }).click()
  await expect(page.getByRole('dialog', { name: 'Tire rotation' })).toContainText('Front to rear')
  await page.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('link', { name: /Spending/ }).click()
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([/November 2026\s+Total\s+€110\.00/])
  await page.getByRole('button', { name: /Tire rotation/ }).click()
  await expect(page.getByRole('dialog', { name: 'Tire rotation' })).toContainText('€25.00')
  await page.getByRole('button', { name: 'Close' }).click()
  await tabs.getByRole('link', { name: 'Home' }).click()
  await page.reload()
  await page.getByRole('link', { name: 'View all' }).click()
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(3)
})


test('leads with the vehicle and opens the exact reminder from Home', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-30T12:00:00+01:00'))
  await page.goto('/vehicles/1/home')
  const vehicle = page.getByRole('heading', { name: 'Example Tourer', exact: true })
  await expect(vehicle).toBeVisible()
  await expect(page.locator('main img[src="/api/vehicles/1/photo"]')).toHaveCount(0)

  await page.goto('/vehicles/7/home')
  const recent = page.getByRole('region', { name: 'Recent activity' })
  const fuel = page.getByRole('region', { name: 'Fuel consumption' })
  const spending = page.getByRole('region', { name: /Spending/ })
  await expect(recent.getByRole('button', { name: /Tire rotation/ })).toBeVisible()
  expect((await recent.boundingBox())!.y).toBeLessThan((await fuel.boundingBox())!.y)
  expect((await fuel.boundingBox())!.y).toBe((await spending.boundingBox())!.y)
  await page.getByRole('link', { name: /Oil change.*600 km remaining/ }).click()
  await expect(page).toHaveURL(/maintenance\?reminder=2$/)
  const detail = page.getByRole('dialog', { name: 'Oil change' })
  await expect(detail.getByRole('button', { name: 'Record service' })).toBeVisible()
  await page.reload()
  await expect(detail).toBeVisible()
  await detail.getByRole('button', { name: 'Close' }).click()
  await expect(detail).toHaveCount(0)
  await expect(page).toHaveURL(/maintenance$/)
  await expect(page.getByRole('button', { name: /Inspection/ })).toBeVisible()
})

test('shows Home maintenance within 30 days or 2,000 km', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-30T12:00:00+01:00'))
  const inspection = { id: 1, vehicleId: 7, description: 'Inspection', userMetric: 'Date', urgency: 'NotUrgent', dueDate: '2026-12-31' }
  const service = { id: 2, vehicleId: 7, description: 'Oil change', userMetric: 'Both', urgency: 'Urgent',
    dueDate: '2027-01-20', dueOdometer: 3901, dueDistance: 2001 }
  await page.route('/api/vehicles/7/reminders', route => route.fulfill({ json: [inspection, service] }))

  await page.goto('/vehicles/7/maintenance')
  await expect(page.getByRole('button', { name: /Inspection/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Oil change/ })).toBeVisible()
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Home' }).click()
  const next = page.getByRole('region', { name: 'Next maintenance' })
  await expect(next).toHaveCount(0)

  service.dueOdometer = 3900
  service.dueDistance = 2000
  await page.reload()
  await expect(next.getByRole('link', { name: /Oil change.*2,000 km remaining/ })).toBeVisible()

  service.dueOdometer = 3901
  service.dueDistance = 2001
  inspection.dueDate = '2026-12-30'
  await page.reload()
  await expect(next.getByRole('link', { name: /Inspection/ })).toBeVisible()
})
