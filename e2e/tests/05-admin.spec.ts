import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { ACCOUNTS, URLS, apiAs, english, logIn, openSection } from './support'

const PDF = Buffer.from('%PDF-1.4\n%e2e\n%%EOF\n')

// The two verification documents, through the file chooser of each slot
async function attachDocuments(page: Page): Promise<void> {
  for (const name of ['id.pdf', 'tax-certificate.pdf']) {
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Choose a file' }).first().click()
    await (await chooser).setFiles({ name, mimeType: 'application/pdf', buffer: PDF })
  }
}

test.describe('Company admin', () => {
  test('ADM-01 sign up a company: it waits for approval', async ({ page }) => {
    await english(page)
    await page.goto(`${URLS.site}/signup`)
    await page.getByLabel('Full name').fill('E2E Founder')
    await page.getByLabel('Username').fill('e2e.founder')
    await page.getByLabel('Phone number').fill('0918880001')
    await page.getByLabel('Company name').fill('E2E Haulage')
    await page.getByLabel('Tax Identification Number (TIN)').fill('E2E-TIN-1')
    await page.getByLabel('ID number').fill('12345678901')
    await attachDocuments(page)
    await page.getByLabel('Password', { exact: true }).fill('e2e-founder-pass')
    await page.getByLabel('Confirm password').fill('e2e-founder-pass')
    await page.getByRole('button', { name: 'Create account' }).click()
    await page.waitForURL(`${URLS.owner}/**`)
    await expect(page.getByText('E2E Haulage').first()).toBeVisible()
    await expect(page.getByText(/Your company is awaiting approval/).first()).toBeVisible()
  })

  test('ADM-07 a supervisor declines the company, it sends its documents again, and is approved', async ({
    page
  }) => {
    const supervisor = await page.context().browser()!.newPage()
    await logIn(supervisor, ACCOUNTS.supervisor, URLS.govt)
    await openSection(supervisor, 'Company approvals')
    await supervisor.getByRole('row').filter({ hasText: 'E2E Haulage' }).click()
    await expect(supervisor.getByText('12345678901')).toBeVisible()
    await supervisor.getByRole('button', { name: 'Decline' }).click()
    await supervisor.getByLabel('Reason, for the company').fill('The certificate is unreadable.')
    await supervisor.getByRole('dialog').getByRole('button', { name: 'Decline' }).click()
    await expect(supervisor.getByText('Declined').first()).toBeVisible()
    await supervisor.getByRole('button', { name: 'All companies' }).click()

    // The company reads why, and sends its documents again
    await logIn(page, { username: 'e2e.founder', password: 'e2e-founder-pass' }, URLS.owner)
    await expect(page.getByText('The certificate is unreadable.').first()).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: 'Send the documents again' }).click()
    await page.getByLabel('ID number').fill('12345678901')
    await attachDocuments(page)
    await page.getByRole('button', { name: 'Send for review' }).click()
    await expect(page.getByText('Your documents are sent.').first()).toBeVisible()

    // The resent review is pending again, at the top of the list
    await supervisor.reload()
    await openSection(supervisor, 'Company approvals')
    await supervisor.getByRole('row').filter({ hasText: 'E2E Haulage' }).first().click()
    await supervisor.getByRole('button', { name: 'Approve' }).click()
    await supervisor.getByRole('dialog').getByRole('button', { name: 'Approve' }).click()
    await expect(supervisor.getByText('Approved').first()).toBeVisible()
    await supervisor.close()

    // Told once
    await page.reload()
    await expect(page.getByText(/Your company is approved and active/)).toBeVisible()
  })

  test('ADM-02 company details are saved', async ({ page }) => {
    await logIn(page, ACCOUNTS.owner, URLS.owner)
    await openSection(page, 'Profile')
    await page.getByLabel('Address').last().fill('Bahri, Khartoum North')
    await page.getByRole('button', { name: 'Save company details' }).click()
    await expect(page.getByText(/saved/i).last()).toBeVisible()
  })

  test('ADM-03 add a branch', async ({ page }) => {
    await logIn(page, ACCOUNTS.owner, URLS.owner)
    await openSection(page, 'Branches')
    await page.getByRole('button', { name: 'New branch' }).first().click()
    await page.getByLabel('Branch name').fill('E2E Kassala booth')
    await page.getByLabel('City').selectOption({ label: 'Kassala' })
    await page.getByRole('button', { name: 'Save branch' }).click()
    await expect(page.getByRole('cell', { name: 'E2E Kassala booth' }).first()).toBeVisible()
  })

  test('ADM-04 a custom role can be given in Team', async ({ page }) => {
    const api = await apiAs(ACCOUNTS.owner)
    const created = await api.post('/roles', {
      data: { name: 'E2E Dispatcher', scope: 'company', permissions: ['trips.view'] }
    })
    expect(created.ok()).toBeTruthy()
    await logIn(page, ACCOUNTS.owner, URLS.owner)
    await openSection(page, 'Team')
    await page.getByRole('button', { name: 'New account' }).first().click()
    await expect(page.locator('dialog select').first()).toContainText('E2E Dispatcher')
  })

  test('ADM-05 add a member: the temporary password is shown once', async ({ page }) => {
    await logIn(page, ACCOUNTS.owner, URLS.owner)
    await openSection(page, 'Team')
    await page.getByRole('button', { name: 'New account' }).first().click()
    const dialog = page.locator('dialog')
    await dialog.getByLabel('Full name').fill('E2E Member')
    await dialog.getByLabel('Username').fill('e2e.member')
    await dialog.getByLabel('Phone number').fill('0918880002')
    await dialog.locator('select').first().selectOption({ label: 'Accountant' })
    await dialog.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByText(/temporary password/i).first()).toBeVisible()
  })

  test('ADM-06 a disabled member cannot log in', async ({ page }) => {
    const api = await apiAs(ACCOUNTS.owner)
    const members = (await (await api.get('/members')).json()).data as {
      id: number
      username: string
    }[]
    const accountant = members.find((m) => m.username === 'nile.accountant')!
    // Done last in the file: other scenarios log in as the accountant before
    expect((await api.post(`/members/${accountant.id}/disable`)).ok()).toBeTruthy()
    await english(page)
    await page.goto(`${URLS.site}/login`)
    await page.locator('input[autocomplete=username]').fill(ACCOUNTS.accountant.username)
    await page.locator('input[autocomplete=current-password]').fill(ACCOUNTS.accountant.password)
    await page.getByRole('button', { name: 'Log in' }).click()
    await expect(
      page.getByText('This account has been disabled. Contact your administrator.')
    ).toBeVisible()
    await api.post(`/members/${accountant.id}/enable`)
  })
})

test.describe('Accountant', () => {
  test('ACC-01 sees and bills trips, manages nothing', async ({ page }) => {
    await logIn(page, ACCOUNTS.accountant, URLS.owner)
    const nav = page.locator('nav')
    for (const visible of ['Trips', 'Vehicles', 'Drivers']) {
      await expect(nav.getByRole('button', { name: visible, exact: true })).toBeVisible()
    }
    for (const hidden of ['Team', 'Branches', 'Roles']) {
      await expect(nav.getByRole('button', { name: hidden, exact: true })).toHaveCount(0)
    }
    await openSection(page, 'Vehicles')
    await expect(page.getByRole('button', { name: 'Add vehicle' })).toHaveCount(0)
  })
})
