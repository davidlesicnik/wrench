import { devices, expect, test } from '@playwright/test'

test('moves one selection lens between tabs and respects reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/vehicles/7/expenses')
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  const lens = nav.locator('.bottom-nav-lens')
  const home = nav.getByRole('link', { name: 'Home' })
  const expenses = nav.getByRole('link', { name: 'Expenses' })
  const stats = nav.getByRole('link', { name: 'Statistics' })
  await expect(lens).toHaveCount(1)
  await expect(lens).toHaveCSS('transition-property', 'transform')
  await expect(lens).not.toHaveCSS('transition-duration', '0s')
  await expect.poll(async () => Math.abs((await lens.boundingBox())!.x - (await expenses.boundingBox())!.x)).toBeLessThan(1)
  const initialLens = await lens.elementHandle()

  const target = (await stats.boundingBox())!
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2)
  await page.mouse.down()
  await expect(nav.locator('.bottom-nav-items')).toHaveAttribute('data-pressing', 'true')
  await page.mouse.up()
  await expect(nav.locator('.bottom-nav-items')).toHaveAttribute('data-pressing', 'false')
  await expect(stats).toHaveAttribute('aria-current', 'page')
  expect(await lens.evaluate((element, initial) => element === initial, initialLens)).toBe(true)
  await expect.poll(async () => Math.abs((await lens.boundingBox())!.x - (await stats.boundingBox())!.x)).toBeLessThan(1)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(lens).toHaveCSS('transition-duration', '0s')
  await home.focus()
  await page.keyboard.press('Enter')
  await expect(home).toHaveAttribute('aria-current', 'page')
  expect(Math.abs((await lens.boundingBox())!.x - (await home.boundingBox())!.x)).toBeLessThan(1)
})

test('drags the selection lens and snaps to Maintenance', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 })
  await page.goto('/vehicles/7/home')
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  const lens = nav.locator('.bottom-nav-lens')
  const home = nav.getByRole('link', { name: 'Home' })
  const maintenance = nav.getByRole('link', { name: 'Maintenance' })
  const { x, y, width, height } = (await home.boundingBox())!
  const centerX = x + width / 2
  const centerY = y + height / 2
  await page.mouse.move(centerX, centerY)
  await page.mouse.down()
  await page.mouse.move(centerX + width * 1.4, centerY, { steps: 6 })
  await expect(home).toHaveAttribute('aria-current', 'page')
  await expect.poll(async () => (await lens.boundingBox())!.x).toBeGreaterThan(x + width)
  await expect.poll(async () => (await lens.boundingBox())!.x).toBeLessThan(x + width * 2)
  await page.mouse.move(centerX + width * 3, centerY, { steps: 6 })
  await page.mouse.up()
  await expect(maintenance).toHaveAttribute('aria-current', 'page')
  await expect.poll(async () => Math.abs((await lens.boundingBox())!.x - (await maintenance.boundingBox())!.x)).toBeLessThan(1)
})

test('keeps glass legible and gives the expense editor a solid surface', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 568 })
  await page.goto('/vehicles/7/expenses?through=2026-11-30')
  const toolbar = page.locator('.panel-toolbar')
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  const add = toolbar.getByRole('button', { name: 'Add expense' })
  await expect(page.getByRole('button', { name: /Tire rotation/ })).toBeVisible()
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))

  const alpha = (surface: HTMLElement) => {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')!
    context.fillStyle = getComputedStyle(surface).backgroundColor
    context.fillRect(0, 0, 1, 1)
    return context.getImageData(0, 0, 1, 1).data[3] / 255
  }
  await expect(nav).toHaveCSS('backdrop-filter', /blur/)
  await expect(toolbar).toHaveCSS('backdrop-filter', /blur/)
  expect(await nav.evaluate(alpha)).toBeCloseTo(.88, 2)

  await add.click()
  const sheet = page.getByRole('dialog', { name: 'Add expense' })
  await expect(sheet).toHaveCSS('backdrop-filter', 'none')
  expect(await sheet.evaluate(alpha)).toBe(1)

  await page.emulateMedia({ contrast: 'more' })
  await expect(sheet).toHaveCSS('backdrop-filter', 'none')
  expect(await sheet.evaluate(alpha)).toBe(1)
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  for (const surface of [nav, toolbar]) {
    await expect(surface).toHaveCSS('backdrop-filter', 'none')
    expect(await surface.evaluate(alpha)).toBe(1)
  }
})

for (const device of ['iPhone 13', 'Pixel 7']) {
  test.describe(device, () => {
    const { userAgent, viewport, hasTouch, isMobile } = devices[device]
    test.use({ userAgent, viewport, hasTouch, isMobile })

    test('uses the shared grouped theme despite a saved Android preference', async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('wrench.platform-theme', 'android'))
      await page.goto('/')
      await expect(page.getByRole('combobox', { name: 'Garage layout' })).toHaveCount(0, { timeout: 1500 })
      await expect(page.locator('.garage-list')).toHaveCSS('display', 'block')
      await page.getByRole('link', { name: /Example Tourer/ }).click()
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await expect(page.locator('html')).toHaveCSS('background-color', colorScheme === 'light'
          ? 'rgb(242, 242, 247)' : 'rgb(0, 0, 0)')
        const add = page.getByRole('button', { name: 'Add expense' })
        await expect(page.locator('.panel-toolbar').getByRole('button', { name: 'Add expense' })).toBeVisible()
        const target = (await add.boundingBox())!
        expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44)
        await add.click()
        const sheet = page.getByRole('dialog', { name: 'Add expense' })
        await expect(sheet).toBeVisible()
        expect(await sheet.evaluate(el => el.matches(':modal'))).toBe(true)
        const full = sheet.getByRole('switch', { name: 'Filled to full' })
        await expect(full).toBeChecked()
        await expect(full).toHaveAttribute('switch', '')
        const supportsNativeSwitch = await full.evaluate(input => 'switch' in input)
        await expect(full).toHaveCSS('appearance', supportsNativeSwitch ? 'auto' : 'none')
        await page.keyboard.press('Escape')
        await expect(sheet).toHaveCount(0)
        await expect(add).toBeFocused()
      }
    })
  })
}

test('restores the Sold segment after returning from a vehicle', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 450 })
  await page.route('**/api/vehicles', async route => {
    const response = await route.fetch()
    const vehicles = await response.json()
    const classic = vehicles.find((vehicle: { id: number }) => vehicle.id === 3)
    const moreSold = Array.from({ length: 10 }, (_, index) => ({
      ...classic, id: 20 + index, model: 'Sold ' + index
    }))
    await route.fulfill({ response, json: [...vehicles, ...moreSold] })
  })
  await page.goto('/')
  await page.getByRole('button', { name: /Sold/ }).click()
  const lastSold = page.getByRole('link', { name: /Example Sold 9/ })
  await lastSold.scrollIntoViewIfNeeded()
  const scroll = await page.evaluate(() => scrollY)
  expect(scroll).toBeGreaterThan(0)
  await lastSold.click()
  await page.getByRole('link', { name: 'My vehicles' }).click()
  await expect(page.getByRole('button', { name: /Sold/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(lastSold).toBeInViewport()
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(scroll)
})

test('restores the Expenses category and position when switching tabs', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 450 })
  await page.goto('/vehicles/7/expenses')
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  const category = page.getByRole('combobox', { name: 'Category' })
  await category.selectOption('Fuel')
  const lastRow = page.getByRole('list').last().getByRole('button').last()
  await expect(lastRow).toBeVisible()
  await page.evaluate(async () => {
    window.scrollTo(0, document.documentElement.scrollHeight)
    await new Promise(requestAnimationFrame)
  })
  const scroll = await page.evaluate(() => scrollY)
  expect(scroll).toBeGreaterThan(0)
  expect((await lastRow.boundingBox())!.y + (await lastRow.boundingBox())!.height).toBeLessThanOrEqual((await nav.boundingBox())!.y)
  await nav.getByRole('link', { name: 'Home' }).click()
  await nav.getByRole('link', { name: 'Expenses' }).click()
  await expect(category).toHaveValue('Fuel')
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(scroll)
  await lastRow.click()
  const detail = page.getByRole('dialog')
  await expect(detail).toBeVisible()
  await detail.getByRole('button', { name: 'Close' }).click()
  await expect(lastRow).toBeFocused()
})

test('keeps the toolbar reachable with enlarged text and a short viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.goto('/vehicles/7/expenses?through=2026-11-30')
  await page.addStyleTag({ content: 'html { font-size: 200%; }' })
  await expect(page.getByText('This month to date')).toBeVisible()
  await expect(page.getByRole('button', { name: /Tire rotation/ })).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(page.locator('.panel-toolbar')).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)

  await page.getByRole('button', { name: 'Add expense' }).click()
  const sheet = page.getByRole('dialog', { name: 'Add expense' })
  const notes = sheet.getByLabel('Notes')
  await notes.fill('Enlarged text')
  await page.setViewportSize({ width: 320, height: 300 })
  await expect(notes).toBeFocused()
  await expect(notes).toBeInViewport()
  await expect(sheet.getByRole('button', { name: 'Save expense' })).toBeInViewport({ ratio: 1 })
  await expect(sheet.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 })
})

test('keeps navigation compact and labeled on a short screen at 200% text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.addInitScript(() => localStorage.setItem('wrench-text-size', '200'))
  await page.goto('/vehicles/7/stats')
  const heading = page.getByRole('heading', { name: 'Statistics', exact: true })
  await expect(heading).toBeVisible()
  expect((await heading.boundingBox())!.height).toBeLessThan(60)

  const toolbar = page.locator('.panel-toolbar')
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  const layout = () => Promise.all([toolbar.boundingBox(), nav.boundingBox()])
  const statsLayout = await layout()
  expect(statsLayout[1]!.height).toBeLessThan(112)
  for (const name of ['Home', 'Expenses', 'Statistics', 'Maintenance']) {
    const tab = nav.getByRole('link', { name })
    await expect(tab).toBeInViewport({ ratio: 1 })
    expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await tab.click()
    await expect(tab).toHaveAttribute('aria-current', 'page')
    await expect.poll(layout).toEqual(statsLayout)
  }
  const add = toolbar.getByRole('button', { name: 'Add reminder' })
  await expect(add).toHaveAttribute('title', 'Add reminder')
  await add.click()
  await expect(page.getByRole('dialog', { name: 'New reminder' })).toBeVisible()
})

test('keeps the vehicle toolbar on one line and aligned across all tabs', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const model = 'Fixture with a vehicle model name long enough to overflow the toolbar'
  await page.route('/api/vehicles', async route => {
    const response = await route.fetch()
    const vehicles = await response.json()
    await route.fulfill({ response, json: vehicles.map((vehicle: { id: number }) =>
      vehicle.id === 7 ? { ...vehicle, model } : vehicle) })
  })
  await page.goto('/vehicles/7/home')
  const toolbar = page.locator('.panel-toolbar')
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  const heading = page.getByRole('heading', { level: 1 })
  const compact = toolbar.locator('.toolbar-title')
  const back = toolbar.getByRole('link', { name: 'My vehicles' })
  const add = toolbar.getByRole('button', { name: /Add (expense|reminder)/ })
  const layout = () => Promise.all([toolbar, compact, back, add, nav].map(item => item.boundingBox()))

  await expect(heading).toContainText(model)
  for (const title of [heading, compact]) {
    await expect(title).toHaveCSS('white-space', 'nowrap')
    await expect(title).toHaveCSS('text-overflow', 'ellipsis')
    expect(await title.evaluate(element => element.scrollWidth)).toBeGreaterThan((await title.boundingBox())!.width)
  }
  const homeLayout = await layout()
  for (const control of [back, add]) {
    expect(await control.boundingBox()).toMatchObject({ width: 44, height: 44 })
  }

  for (const tab of ['Expenses', 'Statistics', 'Maintenance']) {
    await nav.getByRole('link', { name: tab }).click()
    await expect(heading).toHaveText(tab)
    await expect(compact).toHaveText(tab)
    await expect.poll(layout).toEqual(homeLayout)
  }
  await expect(add).toHaveAccessibleName('Add reminder')
  await add.click()
  await expect(page.getByRole('dialog', { name: 'New reminder' })).toBeVisible()
})

test('collapses the large title into the sticky toolbar as the page scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 568 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/vehicles/7/expenses?through=2026-11-30')
  await expect(page.getByRole('button', { name: /Tire rotation/ })).toBeVisible()
  const heading = page.getByRole('heading', { name: 'Expenses', exact: true })
  const compact = page.locator('.toolbar-title')
  await expect(heading).toHaveCSS('opacity', '1')
  await expect(compact).toHaveCSS('opacity', '0')
  const size = (title: Element) => parseFloat(getComputedStyle(title).fontSize)
  expect(await heading.evaluate(size)).toBeGreaterThan(await compact.evaluate(size))

  const scrollDistance = (await page.locator('.panel-heading').boundingBox())!.height
  await page.evaluate(distance => scrollTo(0, distance / 2), scrollDistance)
  const compactOpacity = () => compact.evaluate(title => Number(getComputedStyle(title).opacity))
  await expect.poll(compactOpacity).toBeGreaterThan(.1)
  expect(await compactOpacity()).toBeLessThan(.9)
  await expect(compact).not.toHaveCSS('transform', 'none')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(compact).toHaveCSS('transform', 'none')
  await expect(heading).toHaveCSS('transform', 'none')
  await page.evaluate(distance => scrollTo(0, distance + 1), scrollDistance)
  await expect(compact).toHaveCSS('opacity', '1')
  await expect(heading).toHaveCSS('opacity', '0')
  await page.evaluate(() => scrollTo(0, 0))
  await expect(heading).toHaveCSS('opacity', '1')
  await expect(compact).toHaveCSS('opacity', '0')
})

test('keeps the reminder toolbar visible while its fields scroll', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 480 })
  await page.goto('/vehicles/7/maintenance')
  await page.addStyleTag({ content: 'html { font-size: 130%; }' })
  await page.getByRole('button', { name: 'Add reminder' }).click()
  const sheet = page.getByRole('dialog', { name: 'New reminder' })
  await sheet.getByText('Notes and tags').click()
  await sheet.getByLabel('Tags (space separated)').fill('test')
  await page.setViewportSize({ width: 360, height: 340 })
  await expect(sheet.getByLabel('Tags (space separated)')).toBeInViewport()
  await expect(sheet.getByRole('button', { name: 'Save reminder' })).toBeInViewport({ ratio: 1 })
  await expect(sheet.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 })
  await page.goBack()
  const prompt = page.getByRole('dialog', { name: 'Discard changes?' })
  await expect(prompt.getByRole('button', { name: 'Keep editing' })).toBeFocused()
  await prompt.getByRole('button', { name: 'Keep editing' }).click()
  await expect(sheet.getByLabel('Tags (space separated)')).toHaveValue('test')
})

test('shows all categories when opening expenses from Home links', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-30T12:00:00+01:00'))
  await page.goto('/vehicles/7/expenses')
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  const picker = page.getByRole('combobox', { name: 'Category' })
  for (const link of ['View all', /Spending/]) {
    await picker.selectOption('Fuel')
    await nav.getByRole('link', { name: 'Home' }).click()
    await page.getByRole('link', { name: link }).click()
    await expect(picker).toHaveValue('All')
    await expect(page.getByRole('button', { name: /Tire rotation/ })).toBeVisible()
  }
})

test('restores the expense scroll position after reopening a vehicle', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 450 })
  await page.goto('/vehicles/7/expenses')
  const lastRow = page.getByRole('list').last().getByRole('button').last()
  await expect(lastRow).toBeVisible()
  await page.evaluate(async () => {
    window.scrollTo(0, document.documentElement.scrollHeight)
    await new Promise(requestAnimationFrame)
  })
  const scroll = await page.evaluate(() => scrollY)
  expect(scroll).toBeGreaterThan(0)
  // Activate the sticky back link without Playwright scrolling it into view.
  await page.getByRole('link', { name: 'My vehicles' }).evaluate((link: HTMLElement) => link.click())
  await expect(page.getByRole('heading', { name: 'My vehicles' })).toBeVisible()
  let releaseHistory!: () => void
  const historyGate = new Promise<void>(resolve => { releaseHistory = resolve })
  await page.route('**/api/vehicles/7/expenses', async route => {
    await historyGate
    await route.continue()
  })
  await page.goBack()
  const loading = page.getByRole('status').filter({ hasText: 'Loading expenses…' })
  await expect(loading.locator('.loading-row')).toHaveCount(3)
  releaseHistory()
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(scroll)
})

test('the whole Category row is a native picker target', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/vehicles/7/expenses')
  const picker = page.getByRole('combobox', { name: 'Category' })
  const row = page.locator('.expense-category')
  const bounds = (await row.boundingBox())!
  const target = (await picker.boundingBox())!
  expect(target.height).toBeGreaterThanOrEqual(44)
  expect(target.width).toBe(bounds.width)
  expect(await picker.evaluate(element => {
    const area = element.getBoundingClientRect()
    return document.elementFromPoint(area.left + 6, area.top + area.height / 2) === element
  })).toBe(true)
  await picker.selectOption('Service')
  await expect(page.getByRole('button', { name: /Tire rotation/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Fuel/ })).toHaveCount(0)
})

test('swipe dismisses detail and asks before discarding edits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 })
  await page.goto('/vehicles/7/expenses')
  const row = page.getByRole('button', { name: /Tire rotation/ })
  const dialog = page.getByRole('dialog')
  const swipe = (x: number, y: number) =>
    dialog.locator('header h2').evaluate(async (heading, delta) => {
      const sheet = heading.closest('dialog')!
      await Promise.all(sheet.getAnimations().map(animation => animation.finished.catch(() => {})))
      const restingTop = sheet.getBoundingClientRect().top
      const fire = (type: string, clientX: number, clientY: number) => {
        const event = new Event(type, { bubbles: true })
        const touch = { identifier: 1, clientX, clientY }
        Object.defineProperties(event, {
          touches: { value: type === 'touchend' ? [] : [touch] },
          changedTouches: { value: [touch] }
        })
        heading.dispatchEvent(event)
      }
      fire('touchstart', 100, 100)
      fire('touchmove', 100 + delta.x, 100 + delta.y)
      const dragged = sheet.getBoundingClientRect().top - restingTop
      fire('touchend', 100 + delta.x, 100 + delta.y)
      return { dragged, restingTop, displayedOnRelease: sheet.open && sheet.isConnected }
    }, { x, y })

  await row.click()
  expect((await swipe(95, 20)).dragged).toBe(0)
  const shortDrag = await swipe(2, 36)
  expect(shortDrag.dragged).toBeCloseTo(36)
  await expect.poll(async () => (await dialog.boundingBox())!.y).toBeCloseTo(shortDrag.restingTop)
  expect((await swipe(5, 100)).displayedOnRelease).toBe(true)
  await expect(dialog).toHaveCount(0)
  await expect(row).toBeFocused()

  const add = page.getByRole('button', { name: 'Add expense' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await add.click()
  await expect(dialog).toHaveCSS('transition-duration', '0s')
  await swipe(5, 100)
  await expect(dialog).toHaveCount(0)
  await add.click()
  await dialog.getByLabel('Notes').fill('Keep this draft')
  await swipe(5, 100)
  const prompt = page.getByRole('dialog', { name: 'Discard expense?' })
  await expect(prompt.getByRole('button', { name: 'Keep editing' })).toBeFocused()
  await prompt.getByRole('button', { name: 'Keep editing' }).click()
  await expect(dialog.getByLabel('Notes')).toHaveValue('Keep this draft')
  await expect(dialog.getByLabel('Notes')).toBeFocused()
  await swipe(5, 100)
  await prompt.getByRole('button', { name: 'Discard' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(add).toBeFocused()
})
