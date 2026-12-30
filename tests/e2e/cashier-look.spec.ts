import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from './helpers/artifactTest.js'
import {
  completeBrowserOnboarding,
  createE2eHospital,
  deleteE2eHospital,
  makeE2eAdminClient,
  typePin,
} from './helpers/supabaseE2e.js'

const REVIEW_DIR = path.resolve('docs/review/cashier-look')
mkdirSync(REVIEW_DIR, { recursive: true })

async function navTo(page: Page, targetPath: string) {
  await page.evaluate((p) => {
    window.history.pushState({}, '', p)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, targetPath)
  const whoIsWorking = page.getByRole('heading', { name: 'Who is working?' })
  if (await whoIsWorking.isVisible().catch(() => false)) {
    await page.getByRole('button', { name: /Grace Ndi/ }).click()
    await typePin(page, '1234')
  }
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const result = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(
    result.scrollWidth,
    `Horizontal overflow on ${label}: scrollWidth=${result.scrollWidth} > clientWidth=${result.clientWidth}`,
  ).toBeLessThanOrEqual(result.clientWidth + 1)
}

async function seedCashierLookHospital(code: string) {
  const hospital = await createE2eHospital({
    code,
    name: 'Palm Valley Test Hospital',
    shortName: 'Palm Valley Hospital',
    colour: 'teal',
    staffSpecs: [
      {
        username: 'admin',
        full_name: 'Helen Mbua',
        roles: ['admin'],
        must_change_password: false,
      },
      {
        username: 'cashier1',
        full_name: 'Grace Ndi',
        roles: ['cashier'],
        must_change_password: false,
      },
      {
        username: 'accountant1',
        full_name: 'Paul Mba',
        roles: ['accountant'],
        must_change_password: false,
      },
    ],
  })

  const admin = makeE2eAdminClient()
  const clinicId = hospital.clinicId
  const cashier = hospital.staff.find(
    (s: { username: string }) => s.username === 'cashier1',
  )!
  const nowIso = new Date().toISOString()

  const svcConsult = randomUUID()
  const svcMalaria = randomUUID()
  const svcCbc = randomUUID()
  const svcXray = randomUUID()
  const svcBig = randomUUID()
  const roomShared = randomUUID()
  const roomPrivate = randomUUID()

  const must = <T extends { error: { message: string } | null }>(
    res: T,
    label: string,
  ) => {
    if (res.error) throw new Error(`Seed ${label}: ${res.error.message}`)
  }

  const devId = randomUUID()
  must(
    await admin.from('devices').insert({
      id: devId,
      clinic_id: clinicId,
      device_number: 99,
      label: 'Seed Desk',
      department: 'cashier',
      created_by: cashier.staffId,
      seq: 2,
    }),
    'devices',
  )

  must(
    await admin.from('services').insert([
      {
        id: svcConsult,
        clinic_id: clinicId,
        name: 'General Consultation',
        category: 'consultation',
        price: 2000,
        active: true,
        created_by: cashier.staffId,
        seq: 2,
      },
      {
        id: svcMalaria,
        clinic_id: clinicId,
        name: 'Malaria Rapid Test',
        category: 'lab',
        price: 1500,
        active: true,
        created_by: cashier.staffId,
        seq: 2,
      },
      {
        id: svcCbc,
        clinic_id: clinicId,
        name: 'Full Blood Count (CBC)',
        category: 'lab',
        price: 3500,
        active: true,
        created_by: cashier.staffId,
        seq: 2,
      },
      {
        id: svcXray,
        clinic_id: clinicId,
        name: 'Chest X-Ray',
        category: 'procedure',
        price: 12000,
        active: true,
        created_by: cashier.staffId,
        seq: 2,
      },
      {
        id: svcBig,
        clinic_id: clinicId,
        name: 'Complex Orthopaedic Surgery Package',
        category: 'procedure',
        price: 12345678,
        active: true,
        created_by: cashier.staffId,
        seq: 2,
      },
      {
        id: roomShared,
        clinic_id: clinicId,
        name: 'Shared Ward',
        category: 'room',
        price: 5000,
        active: true,
        created_by: cashier.staffId,
        seq: 2,
      },
      {
        id: roomPrivate,
        clinic_id: clinicId,
        name: 'Private Suite',
        category: 'room',
        price: 15000,
        active: true,
        created_by: cashier.staffId,
        seq: 2,
      },
    ]),
    'services',
  )

  const pt1 = randomUUID()
  const ptLong = randomUUID()
  const ptAdm = randomUUID()
  const ptBig = randomUUID()

  must(
    await admin.from('patients').insert([
      {
        id: pt1,
        clinic_id: clinicId,
        patient_number: 'P-0001',
        full_name: 'Marie-Claire Ngassa',
        phone: '677001122',
        sex: 'female',
        birth_date: '1992-04-12',
        birth_date_is_estimated: false,
        is_unknown_patient: false,
        created_by: cashier.staffId,
        seq: 3,
      },
      {
        id: ptLong,
        clinic_id: clinicId,
        patient_number: 'P-0002',
        full_name: 'Jean-Baptiste Emmanuel Nkoulou-Mbarga Eyenga',
        phone: '699112233',
        sex: 'male',
        birth_date: '1984-07-08',
        birth_date_is_estimated: false,
        is_unknown_patient: false,
        created_by: cashier.staffId,
        seq: 3,
      },
      {
        id: ptAdm,
        clinic_id: clinicId,
        patient_number: 'P-0003',
        full_name: 'Josephine Tanyi',
        phone: '655443322',
        sex: 'female',
        birth_date: '1978-02-20',
        birth_date_is_estimated: false,
        is_unknown_patient: false,
        created_by: cashier.staffId,
        seq: 3,
      },
      {
        id: ptBig,
        clinic_id: clinicId,
        patient_number: 'P-0004',
        full_name: 'Samuel Ewane',
        phone: '670889900',
        sex: 'male',
        birth_date: '1990-01-15',
        birth_date_is_estimated: false,
        is_unknown_patient: false,
        created_by: cashier.staffId,
        seq: 3,
      },
    ]),
    'patients',
  )

  const v1 = randomUUID()
  const vLong40 = randomUUID()
  const vAdm = randomUUID()
  const vBig = randomUUID()
  const vOldPaid = randomUUID()

  const oneDayAgo = new Date(Date.now() - 86_400_000).toISOString()

  must(
    await admin.from('visits').insert([
      {
        id: v1,
        clinic_id: clinicId,
        visit_number: 'V-0001',
        patient_id: pt1,
        opened_at: nowIso,
        created_by: cashier.staffId,
        is_walk_in: false,
        is_emergency: false,
        seq: 4,
      },
      {
        id: vLong40,
        clinic_id: clinicId,
        visit_number: 'V-0002',
        patient_id: ptLong,
        opened_at: nowIso,
        created_by: cashier.staffId,
        is_walk_in: false,
        is_emergency: false,
        seq: 4,
      },
      {
        id: vAdm,
        clinic_id: clinicId,
        visit_number: 'V-0003',
        patient_id: ptAdm,
        opened_at: oneDayAgo,
        created_by: cashier.staffId,
        admitted_at: oneDayAgo,
        room_charge_rule: 'per_night',
        is_walk_in: false,
        is_emergency: false,
        seq: 4,
      },
      {
        id: vBig,
        clinic_id: clinicId,
        visit_number: 'V-0004',
        patient_id: ptBig,
        opened_at: nowIso,
        created_by: cashier.staffId,
        is_walk_in: false,
        is_emergency: false,
        seq: 4,
      },
      {
        id: vOldPaid,
        clinic_id: clinicId,
        visit_number: 'V-0005',
        patient_id: pt1,
        opened_at: oneDayAgo,
        created_by: cashier.staffId,
        is_walk_in: false,
        is_emergency: false,
        seq: 4,
      },
    ]),
    'visits',
  )

  const items: Array<Record<string, unknown>> = [
    {
      id: randomUUID(),
      clinic_id: clinicId,
      visit_id: v1,
      kind: 'service',
      service_id: svcConsult,
      name: 'General Consultation',
      unit_name: 'service',
      unit_size: 1,
      quantity: 1,
      unit_price: 2000,
      amount: 2000,
      created_by: cashier.staffId,
      seq: 5,
    },
    {
      id: randomUUID(),
      clinic_id: clinicId,
      visit_id: v1,
      kind: 'service',
      service_id: svcMalaria,
      name: 'Malaria Rapid Test',
      unit_name: 'service',
      unit_size: 1,
      quantity: 1,
      unit_price: 1500,
      amount: 1500,
      created_by: cashier.staffId,
      seq: 5,
    },
    {
      id: randomUUID(),
      clinic_id: clinicId,
      visit_id: v1,
      kind: 'service',
      service_id: svcCbc,
      name: 'Full Blood Count (CBC)',
      unit_name: 'service',
      unit_size: 1,
      quantity: 1,
      unit_price: 3500,
      amount: 3500,
      created_by: cashier.staffId,
      seq: 5,
    },
    {
      id: randomUUID(),
      clinic_id: clinicId,
      visit_id: vBig,
      kind: 'service',
      service_id: svcBig,
      name: 'Complex Orthopaedic Surgery Package',
      unit_name: 'service',
      unit_size: 1,
      quantity: 1,
      unit_price: 12345678,
      amount: 12345678,
      created_by: cashier.staffId,
      seq: 5,
    },
    {
      id: randomUUID(),
      clinic_id: clinicId,
      visit_id: vOldPaid,
      kind: 'service',
      service_id: svcXray,
      name: 'Chest X-Ray',
      unit_name: 'service',
      unit_size: 1,
      quantity: 1,
      unit_price: 12000,
      amount: 12000,
      created_by: cashier.staffId,
      seq: 5,
    },
    {
      id: randomUUID(),
      clinic_id: clinicId,
      visit_id: vAdm,
      kind: 'service',
      service_id: svcConsult,
      name: 'General Consultation',
      unit_name: 'service',
      unit_size: 1,
      quantity: 1,
      unit_price: 2000,
      amount: 2000,
      created_by: cashier.staffId,
      seq: 5,
    },
  ]

  // 40-row bill on the long patient name
  for (let i = 1; i <= 40; i += 1) {
    items.push({
      id: randomUUID(),
      clinic_id: clinicId,
      visit_id: vLong40,
      kind: 'service',
      service_id: i % 2 === 0 ? svcMalaria : svcConsult,
      name: `Line item ${i} — Diagnostic Panel`,
      unit_name: 'service',
      unit_size: 1,
      quantity: 1,
      unit_price: 1000,
      amount: 1000,
      created_by: cashier.staffId,
      seq: 5,
    })
  }

  must(await admin.from('bill_items').insert(items), 'bill_items')

  must(
    await admin.from('bed_stays').insert({
      id: randomUUID(),
      clinic_id: clinicId,
      visit_id: vAdm,
      room_service_id: roomShared,
      bed_label: 'Bed 2',
      started_at: oneDayAgo,
      price_per_night: 5000,
      created_by: cashier.staffId,
      seq: 5,
    }),
    'bed_stays',
  )

  must(
    await admin.from('payments').insert([
      {
        id: randomUUID(),
        clinic_id: clinicId,
        visit_id: vOldPaid,
        kind: 'payment',
        receipt_number: 'R-0001',
        method: 'cash',
        amount: 12000,
        device_id: devId,
        created_by: cashier.staffId,
        taken_at: oneDayAgo,
        seq: 6,
      },
      {
        id: randomUUID(),
        clinic_id: clinicId,
        visit_id: vAdm,
        kind: 'deposit',
        receipt_number: 'R-0002',
        method: 'cash',
        amount: 15000,
        device_id: devId,
        created_by: cashier.staffId,
        taken_at: oneDayAgo,
        seq: 6,
      },
    ]),
    'payments',
  )

  must(
    await admin.from('clinics').update({ last_seq: 6 }).eq('id', clinicId),
    'clinics.last_seq',
  )

  return {
    hospital,
    cashier,
    visits: { v1, vLong40, vAdm, vBig, vOldPaid },
    patients: { pt1, ptLong, ptAdm, ptBig },
  }
}

test('cashier-look: 1600x900 screenshots, #17 responsive sizes (EN/FR), #18 timings, #19 flows', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const code = `cl-${randomUUID().slice(0, 6)}`
  const { cashier, visits, patients } = await seedCashierLookHospital(code)

  try {
    await page.addInitScript(() => {
      window.print = () => undefined
    })
    await page.setViewportSize({ width: 1600, height: 900 })
    await completeBrowserOnboarding(page, {
      code,
      username: cashier.username,
      password: cashier.password,
      pin: '1234',
      computerName: 'Cashier 1',
    })

    // 1. Cashier Workspace V7 screenshot
    await navTo(page, `/h/${code}/cashier/bill/${visits.v1}`)
    await expect(page.getByText('Marie-Claire Ngassa').first()).toBeVisible({
      timeout: 15_000,
    })
    await expect(page.getByText('General Consultation').first()).toBeVisible()
    await assertNoHorizontalOverflow(page, 'Cashier 1600x900 EN')
    await page.screenshot({
      path: path.join(REVIEW_DIR, 'MPG-CareHub-Cashier-Workspace-V7.png'),
    })

    // 2. Speed #18: select another bill (40-row long name) & open New bill pop-up
    const tPickStart = Date.now()
    await page.getByText('Jean-Baptiste Emmanuel').first().click()
    await expect(page.getByText('Line item 40').first()).toBeVisible()
    const pickMs = Date.now() - tPickStart
    console.log(`[speed] Select 40-row bill: ${pickMs} ms`)
    await assertNoHorizontalOverflow(page, 'Cashier 40-row bill 1600x900')

    // Big amount 12,345,678
    await navTo(page, `/h/${code}/cashier/bill/${visits.vBig}`)
    await expect(page.getByText('12,345,678').first()).toBeVisible()
    await assertNoHorizontalOverflow(page, 'Cashier 12,345,678 bill 1600x900')

    // New bill pop-up (F2)
    await navTo(page, `/h/${code}/cashier/bill/${visits.v1}`)
    await expect(page.getByText('Marie-Claire Ngassa').first()).toBeVisible()
    const tPopupStart = Date.now()
    await page.keyboard.press('F2')
    await expect(page.getByRole('dialog')).toBeVisible()
    const popupMs = Date.now() - tPopupStart
    console.log(`[speed] Open New bill popup: ${popupMs} ms`)
    await page.waitForTimeout(300)
    await page.screenshot({
      path: path.join(REVIEW_DIR, 'MPG-CareHub-Cashier-New-Bill.png'),
    })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()

    // Emergency bill pop-up
    await page.getByRole('button', { name: /Emergency/i }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.waitForTimeout(300)
    await page.screenshot({
      path: path.join(REVIEW_DIR, 'MPG-CareHub-Cashier-Emergency-Bill.png'),
    })
    await page.keyboard.press('Escape')

    // Patients list & record screenshots
    await navTo(page, `/h/${code}/patients`)
    await expect(page.getByText('Marie-Claire Ngassa').first()).toBeVisible()
    await expect(page.getByText('7,000').first()).toBeVisible({ timeout: 5000 })
    await assertNoHorizontalOverflow(page, 'Patients 1600x900')
    await page.screenshot({
      path: path.join(REVIEW_DIR, 'MPG-CareHub-Patients-Workspace-V1.png'),
    })

    await navTo(page, `/h/${code}/patients/${patients.pt1}`)
    await expect(page.getByText('P-0001').first()).toBeVisible()
    await assertNoHorizontalOverflow(page, 'Patient record 1600x900')
    await page.screenshot({
      path: path.join(REVIEW_DIR, 'MPG-CareHub-Patients-Patient-Record.png'),
    })

    // Admitted list & record screenshots
    await navTo(page, `/h/${code}/admitted`)
    await expect(page.getByText('Josephine Tanyi').first()).toBeVisible()
    await assertNoHorizontalOverflow(page, 'Admitted 1600x900')
    await page.screenshot({
      path: path.join(REVIEW_DIR, 'MPG-CareHub-Admitted-Workspace-V1.png'),
    })

    await navTo(page, `/h/${code}/admitted/${visits.vAdm}`)
    await expect(page.getByText('Bed 2').first()).toBeVisible()
    await assertNoHorizontalOverflow(page, 'Inpatient record 1600x900')
    await page.screenshot({
      path: path.join(REVIEW_DIR, 'MPG-CareHub-Admitted-Inpatient-Record.png'),
    })

    // Take cash payment (F4 -> 10,000 -> Enter) and screenshot Payment Saved
    await navTo(page, `/h/${code}/cashier/bill/${visits.v1}`)
    await expect(page.getByText('Marie-Claire Ngassa').first()).toBeVisible()
    await page.keyboard.press('F4')
    const cashInput = page.getByLabel('Cash received')
    await cashInput.fill('10000')
    await expect(page.getByText('3,000').first()).toBeVisible()
    await cashInput.press('Enter')
    await expect(page.getByText('Payment saved').first()).toBeVisible({
      timeout: 10_000,
    })
    await page.screenshot({
      path: path.join(REVIEW_DIR, 'MPG-CareHub-Cashier-Payment-Saved.png'),
    })

    // Close shift screenshot
    await navTo(page, `/h/${code}/close-day`)
    await expect(page.getByText('Collections by payment method')).toBeVisible()
    await assertNoHorizontalOverflow(page, 'Close shift 1600x900')
    await page.screenshot({
      path: path.join(REVIEW_DIR, 'MPG-CareHub-Close-Shift-Workspace-V1.png'),
    })

    // Check #17 viewports on Cashier bill vLong40 (40-row long name)
    for (const vp of [
      { width: 1366, height: 650, label: '1366x650' },
      { width: 1280, height: 720, label: '1280x720' },
      { width: 1024, height: 700, label: '1024x700' },
      { width: 390, height: 844, label: '390x844' },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await navTo(page, `/h/${code}/cashier/bill/${visits.vLong40}`)
      await expect(page.getByText('Line item 1').first()).toBeVisible()
      await assertNoHorizontalOverflow(page, `Cashier ${vp.label} EN`)

      if (vp.label === '1366x650') {
        // Verify Receive payment main button fits inside viewport without scrolling the panel body
        const payBtn = page
          .locator('[data-slot="ws-pay"]')
          .getByRole('button', { name: /Take payment/i })
        await expect(payBtn).toBeVisible()
        const box = await payBtn.boundingBox()
        expect(box!.y + box!.height).toBeLessThanOrEqual(650)
      }

      if (vp.label === '1024x700') {
        // Rail menu must be 72px wide; queue hidden when bill selected
        const sideBox = await page
          .locator('[data-slot="side-menu-desktop"] [data-slot="side-menu"]')
          .boundingBox()
        expect(sideBox!.width).toBeLessThanOrEqual(76)
        await expect(page.locator('[data-slot="ws-queue"]')).toBeHidden()
        await expect(
          page
            .locator('[data-slot="ws-pay"]')
            .getByRole('button', { name: /Back to queue/i }),
        ).toBeVisible()
      }

      if (vp.label === '390x844') {
        // One panel at a time: Bill visible, Queue & Pay hidden until clicked
        await expect(page.locator('[data-slot="ws-bill"]')).toBeVisible()
        await expect(page.locator('[data-slot="ws-queue"]')).toBeHidden()
        await expect(page.locator('[data-slot="ws-pay"]')).toBeHidden()
        const takePayBtn = page
          .locator('[data-slot="ws-bill"]')
          .getByRole('button', { name: /Receive payment/i })
        await expect(takePayBtn).toBeVisible()
        const btnBox = await takePayBtn.boundingBox()
        expect(btnBox!.height).toBeGreaterThanOrEqual(44)
        await takePayBtn.click()
        await expect(page.locator('[data-slot="ws-pay"]')).toBeVisible()
        await assertNoHorizontalOverflow(page, 'Cashier 390x844 pay step')
      }
    }

    // Switch to French via person menu and re-check 1366x650 + 390x844
    await page.setViewportSize({ width: 1366, height: 650 })
    await navTo(page, `/h/${code}/cashier/bill/${visits.vBig}`)
    await page.locator('[data-side-part="footer-btn"]').nth(1).click()
    await page
      .getByRole('radio', { name: 'Français' })
      .or(page.getByRole('button', { name: 'Français' }))
      .first()
      .click()
    await page.keyboard.press('Escape')
    await expect(page.getByText('File de facturation')).toBeVisible()
    await assertNoHorizontalOverflow(page, 'Cashier 1366x650 FR')

    await page.setViewportSize({ width: 390, height: 844 })
    await assertNoHorizontalOverflow(page, 'Cashier 390x844 FR')
  } finally {
    await deleteE2eHospital(code)
  }
})
