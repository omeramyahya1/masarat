import { expect, test } from '@playwright/test'
import { ACCOUNTS, URLS, apiAs, authorizedTrip, logIn, openSection } from './support'

// The platform operators' portal (ops.amd.gov.sd)
test.describe('Platform operators', () => {
  test('OPS-01 the platform admin lands on the overview of the ops portal', async ({ page }) => {
    await logIn(page, ACCOUNTS.opsAdmin, URLS.ops)
    await expect(page.getByRole('heading', { name: 'Platform overview' })).toBeVisible()
    await expect(page.getByText("AMD's revenue").first()).toBeVisible()
    const nav = page.locator('nav')
    for (const section of ['Overview', 'Trips', 'Manifest fee', 'Statements'])
      await expect(nav.getByRole('button', { name: section, exact: true })).toBeVisible()
    await expect(nav.getByRole('button', { name: 'System', exact: true })).toHaveCount(0)
  })

  test('OPS-02 the trips by route, with the map', async ({ page }) => {
    await logIn(page, ACCOUNTS.opsAdmin, URLS.ops)
    await openSection(page, 'Trips')
    await expect(page.getByRole('img', { name: 'Map of the trips by place' })).toBeVisible()
    await expect(page.locator('main table tbody tr').first()).toBeVisible()
  })

  test('OPS-03 the platform admin changes the manifest fee; the next bill carries it; the government sees it read-only', async ({
    page
  }) => {
    try {
      await logIn(page, ACCOUNTS.opsAdmin, URLS.ops)
      await openSection(page, 'Manifest fee')
      // 2% of the trip cost by default; switched to a fixed amount here
      await expect(
        page.getByRole('radio', { name: 'Percentage of the trip cost' })
      ).toHaveAttribute('aria-checked', 'true')
      await page.getByRole('radio', { name: 'Fixed amount' }).click()
      const cargo = page.locator('fieldset').filter({ hasText: 'Cargo trips' })
      await cargo.getByRole('textbox').fill('2000')
      const passenger = page.locator('fieldset').filter({ hasText: 'Passenger trips' })
      await passenger.getByRole('textbox').fill('1500')
      await page.getByRole('button', { name: 'Review the change' }).click()
      await expect(page.getByRole('heading', { name: 'Change the manifest fee?' })).toBeVisible()
      await page.getByRole('button', { name: 'Change the fee' }).click()
      await expect(page.getByText('The manifest fee is saved.')).toBeVisible()

      // A bill generated now carries the new amount
      const owner = await apiAs(ACCOUNTS.owner)
      const id = await authorizedTrip(owner)
      const trip = (await (await owner.get(`/trips/${id}`)).json()).data.trip
      expect(trip.taxes.find((l: { code: string }) => l.code === 'manifest_fee').amount).toBe(2000)

      // The government sees it as AMD's fee, changed by the platform, and can't edit it
      const govt = await page.context().browser()!.newPage()
      await logIn(govt, ACCOUNTS.govtAdmin, URLS.govt)
      await openSection(govt, 'Taxes and fees')
      const row = govt.locator('main table tbody tr').filter({ hasText: 'Manifest fee' }).first()
      await expect(row.getByText('AMD fee')).toBeVisible()
      await expect(row.getByRole('button')).toHaveCount(0)
      await expect(govt.getByText('AMD platform').first()).toBeVisible()
      await govt.close()
    } finally {
      // Back to 2% for the other scenarios, whatever happened above
      const ops = await apiAs(ACCOUNTS.opsAdmin, URLS.ops)
      await ops.put('/ops/manifest-fee', {
        data: { kind: 'percent', cargoValue: 200, passengerValue: 200 }
      })
    }
  })

  test('OPS-04 the platform admin prepares a month statement and downloads it', async ({
    page
  }) => {
    await logIn(page, ACCOUNTS.opsAdmin, URLS.ops)
    await openSection(page, 'Statements')
    const download = page.waitForEvent('download', { timeout: 60_000 })
    await page.getByRole('button', { name: 'Prepare the statement' }).click()
    expect((await download).suggestedFilename()).toMatch(/^amd-statement-\d{4}-\d{2}\.xlsx$/)
    await expect(page.getByText(/^Downloaded:/)).toBeVisible()
  })

  test('OPS-05 the developer sees the system and support only, in English until they pick a language', async ({
    page
  }) => {
    // No language cookie: the developer's portal opens in English by itself
    await page.goto(`${URLS.site}/login`)
    await page.locator('input[autocomplete=username]').fill(ACCOUNTS.opsDev.username)
    await page.locator('input[autocomplete=current-password]').fill(ACCOUNTS.opsDev.password)
    await page.locator('button[type=submit]').click()
    await page.waitForURL(`${URLS.ops}/**`)
    await expect(page.getByRole('heading', { name: 'System status' })).toBeVisible()
    await expect(page.getByText('Background jobs')).toBeVisible()
    await expect(page.getByText('amd.dev').first()).toBeVisible()
    await expect(page.getByText('Platform overview')).toHaveCount(0)
    const nav = page.locator('nav')
    for (const section of ['System', 'Support'])
      await expect(nav.getByRole('button', { name: section, exact: true })).toBeVisible()
    await expect(nav.getByRole('button', { name: 'Overview', exact: true })).toHaveCount(0)
  })

  test('OPS-06 the other portals send an ops account to its own', async ({ page }) => {
    await logIn(page, ACCOUNTS.opsAdmin, URLS.ops)
    await page.goto(`${URLS.govt}/`)
    await page.waitForURL(`${URLS.ops}/**`)
  })

  test('OPS-07 a member sends a support ticket; the developer resolves it; the member reads the answer', async ({
    page
  }) => {
    const subject = `E2E ticket ${Date.now()}`
    await logIn(page, ACCOUNTS.owner, URLS.owner)
    await openSection(page, 'Support')
    await page.getByRole('textbox', { name: 'Subject' }).fill(subject)
    await page.getByRole('textbox', { name: 'Message' }).fill('We need help with a bill.')
    await page.getByRole('button', { name: 'Send the ticket' }).click()
    await expect(page.getByText('Your ticket is sent.').first()).toBeVisible()
    await expect(page.getByText(subject)).toBeVisible()

    const dev = await page.context().browser()!.newPage()
    await logIn(dev, ACCOUNTS.opsDev, URLS.ops)
    await openSection(dev, 'Support')
    const card = dev.locator('li').filter({ hasText: subject })
    await card.getByRole('button', { name: 'Resolve' }).click()
    await dev.getByRole('textbox', { name: 'Answer to the member' }).fill('Fixed on our side.')
    await dev.getByRole('dialog').getByRole('button', { name: 'Resolve' }).click()
    // It leaves the open tickets; the resolved ones show it with the answer
    await expect(card).toHaveCount(0)
    await dev.getByRole('radio', { name: 'Resolved' }).click()
    await expect(card.getByText('Fixed on our side.')).toBeVisible()
    await dev.close()

    await page.reload()
    await openSection(page, 'Support')
    const mine = page.locator('li').filter({ hasText: subject })
    await expect(mine.getByText('Resolved')).toBeVisible()
    await expect(mine.getByText('Fixed on our side.')).toBeVisible()
  })
})
