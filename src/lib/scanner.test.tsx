import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@/i18n'
import { appFeedback, FeedbackViewport } from '@/components/shared/FeedbackHost'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import type { ClinicRecord } from '@/db/types'
import ComputersSection from '@/features/settings/sections/ComputersSection'
import ProductDetailSection from '@/features/settings/sections/ProductDetailSection'
import {
  clearAllScannerListeners,
  createBarcodeScannerListener,
  sendSimulatedScan,
  type ScanEvent,
} from '@/lib/scanner'
import { disposeHospitalSyncEngine } from '@/sync/receiver'

const CODE = 'scanner-test'
const CLINIC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const PROD_ID = 'cccccccc-cccc-4ccc-8ccc-000000000001'
const UNIT_ID = 'dddddddd-dddd-4ddd-8ddd-000000000001'
const STAFF_ID = 'eeeeeeee-eeee-4eee-8eee-000000000001'

async function seedProductDb() {
  const db = getHospitalDb(CODE)
  const clinic: ClinicRecord = {
    id: CLINIC_ID,
    clinic_id: CLINIC_ID,
    code: CODE,
    name: 'Palm Valley Hospital',
    short_name: 'Palm Valley',
    is_sample: false,
    logo: null,
    main_colour: 'teal',
    phone: null,
    address: null,
    receipt_footer: null,
    paper_width: '80',
    default_language: 'en',
    unpaid_dispensing: 'warn',
    room_charge_rule: 'per_night',
    expiry_warning_days: 90,
    country: 'CM',
    currency: 'XAF',
    time_zone: 'Africa/Douala',
    payment_methods: ['cash'],
    modules: ['cashier', 'patients', 'pharmacy', 'inventory', 'settings'],
    payment_status: 'active',
    next_patient_seq: 1,
    next_visit_seq: 1,
    next_device_number: 2,
    brand_files_seq: 1,
    brand_files_version: 1,
    data_version: 1,
    last_seq: 1,
    created_by: null,
    created_at: new Date().toISOString(),
    seq: 1,
  }
  await db.clinics.put(clinic)
  await db.local_staff_auth.put({
    staff_id: STAFF_ID,
    user_id: '11111111-1111-4111-8111-000000000001',
    username: 'helen',
    full_name: 'Helen Mbua',
    roles: ['admin'],
    pin_salt: 's',
    pin_hash: 'h',
    failed_pin_attempts: 0,
    pin_lockout_until: null,
    last_unlocked_at: new Date().toISOString(),
    last_password_auth_at: new Date().toISOString(),
    session_expired: false,
    session_storage_key: 'sb-test',
  })
  await db.products.put({
    id: PROD_ID,
    clinic_id: CLINIC_ID,
    name: 'Paracetamol',
    category: 'drug',
    strength: '500 mg',
    form: 'tablet',
    smallest_unit_name: 'tablet',
    low_stock_level: 10,
    active: true,
    created_by: STAFF_ID,
    created_at: '2026-12-20T08:00:00.000Z',
    seq: 1,
  })
  await db.product_units.put({
    id: UNIT_ID,
    clinic_id: CLINIC_ID,
    product_id: PROD_ID,
    name: 'box',
    size: 100,
    selling_price: 2500,
    active: true,
    created_by: STAFF_ID,
    created_at: '2026-12-20T08:00:00.000Z',
    seq: 1,
  })
  await db.product_barcodes.put({
    id: 'ffffffff-ffff-4fff-8fff-000000000001',
    clinic_id: CLINIC_ID,
    product_id: PROD_ID,
    unit_id: UNIT_ID,
    code: '05901234123457',
    active: true,
    created_by: STAFF_ID,
    created_at: '2026-12-20T08:00:00.000Z',
    seq: 1,
  })
  await db.device_settings.put({
    key: 'computer',
    value: {
      device_id: 'dddddddd-dddd-4ddd-8ddd-000000000001',
      device_number: 1,
      label: 'Office 1',
      department: 'office',
      clinic_id: CLINIC_ID,
      sound_enabled: true,
    },
  })
}

describe('Barcode scanner engine & UI integration (Stage 3 Step 8)', () => {
  beforeEach(async () => {
    clearAllScannerListeners()
    appFeedback.clear()
    await deleteHospitalDb(CODE)
    await seedProductDb()
  })

  afterEach(async () => {
    cleanup()
    clearAllScannerListeners()
    appFeedback.clear()
    disposeHospitalSyncEngine(CODE)
    await new Promise((r) => setTimeout(r, 30))
    await deleteHospitalDb(CODE)
  })

  it('distinguishes QWERTY/AZERTY fast scans, 100ms pause, held keys, dedup, GS1 DataMatrix, URLs, and keeps typed text untouched', async () => {
    const events: ScanEvent[] = []
    const controller = createBarcodeScannerListener({
      onScan: (ev) => events.push(ev),
    })
    controller.attach(window)

    const input = document.createElement('input')
    input.value = 'Patient Note'
    document.body.appendChild(input)
    input.focus()
    input.setSelectionRange(12, 12)

    const buttonClick = vi.fn()
    const btn = document.createElement('button')
    btn.addEventListener('click', buttonClick)
    document.body.appendChild(btn)

    // 1. QWERTY EAN-13 with valid check digit -> normalized to 14 digits, preserves input text
    sendSimulatedScan(input, {
      code: '5901234123457',
      layout: 'qwerty',
      ending: 'Enter',
      intervalMs: 12,
      startTimeMs: 1000,
      mutateInputValue: true,
    })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      ok: true,
      code: '05901234123457',
      rawCode: '5901234123457',
      hadEnter: true,
      reason: 'ok',
    })
    expect(input.value).toBe('Patient Note')

    // Focused button must NOT click on scanner Enter
    btn.focus()
    sendSimulatedScan(btn, {
      code: '5901234123457',
      layout: 'qwerty',
      ending: 'Enter',
      intervalMs: 10,
      startTimeMs: 1700, // > 500ms later
    })
    expect(events).toHaveLength(2)
    expect(buttonClick).not.toHaveBeenCalled()

    // 2. Duplicate within 500ms ignored
    sendSimulatedScan(input, {
      code: '5901234123457',
      layout: 'qwerty',
      ending: 'Enter',
      intervalMs: 10,
      startTimeMs: 1900,
    })
    expect(events).toHaveLength(2)

    // 3. AZERTY unshifted symbols (&é"'(-è_çà...) with Tab ending
    sendSimulatedScan(input, {
      code: '4006381333931',
      layout: 'azerty',
      ending: 'Tab',
      intervalMs: 15,
      startTimeMs: 3000,
    })
    expect(events).toHaveLength(3)
    expect(events[2]).toMatchObject({
      ok: true,
      code: '04006381333931',
      hadEnter: false,
      hadTerminator: true,
    })

    // 4. Held key never triggers scan
    sendSimulatedScan(input, {
      code: '12345678',
      layout: 'qwerty',
      ending: 'Enter',
      intervalMs: 10,
      startTimeMs: 4000,
      repeatKeys: true,
    })
    expect(events).toHaveLength(3)

    // 5. Slow human typing (70ms) ignored by normal scan handler
    sendSimulatedScan(input, {
      code: '12345678',
      layout: 'qwerty',
      ending: 'Enter',
      intervalMs: 70,
      startTimeMs: 5000,
    })
    expect(events).toHaveLength(3)

    // 6. 8+ fast digits without ending + 100ms pause -> emits no_enter / ok
    sendSimulatedScan(input, {
      code: '5901234123457',
      layout: 'qwerty',
      ending: 'none',
      intervalMs: 10,
      startTimeMs: 6000,
    })
    await new Promise((r) => setTimeout(r, 140))
    expect(events).toHaveLength(4)
    expect(events[3]).toMatchObject({
      ok: true,
      code: '05901234123457',
      hadTerminator: false,
      hadEnter: false,
    })

    // 7. Wrong check digit 13 digits IS still accepted when scanned
    sendSimulatedScan(input, {
      code: '5901234123450',
      layout: 'qwerty',
      ending: 'Enter',
      intervalMs: 10,
      startTimeMs: 7000,
    })
    expect(events).toHaveLength(5)
    expect(events[4]).toMatchObject({
      ok: true,
      code: '5901234123450',
    })

    // 8. GS1 DataMatrix extracts 14-digit GTIN
    sendSimulatedScan(input, {
      code: '01034531200000111726123110BATCH1',
      layout: 'qwerty',
      ending: 'Enter',
      intervalMs: 8,
      startTimeMs: 8000,
    })
    expect(events).toHaveLength(6)
    expect(events[5]).toMatchObject({
      ok: true,
      code: '03453120000011',
    })

    // 9. Web link refused as not a product barcode
    sendSimulatedScan(input, {
      code: 'https://example.org/meds/123',
      layout: 'qwerty',
      ending: 'Enter',
      intervalMs: 8,
      startTimeMs: 9000,
    })
    expect(events).toHaveLength(7)
    expect(events[6]).toMatchObject({
      ok: false,
      reason: 'not_a_product_barcode',
    })

    // 10. Active = false (login/lock) ignores everything
    controller.setActive(false)
    sendSimulatedScan(input, {
      code: '05901234123457',
      layout: 'qwerty',
      ending: 'Enter',
      intervalMs: 10,
      startTimeMs: 10000,
    })
    expect(events).toHaveLength(7)

    controller.detach()
    input.remove()
    btn.remove()
  })

  it('ComputersSection Test scanner shows works (with product name), no_enter, too_slow, and wrong_chars', async () => {
    const user = userEvent.setup()
    const listener = createBarcodeScannerListener({})
    listener.attach(window)

    render(
      <MemoryRouter initialEntries={[`/h/${CODE}/settings/computers`]}>
        <Routes>
          <Route
            path="/h/:code/settings/computers"
            element={
              <>
                <ComputersSection onlineOverride={false} />
                <FeedbackViewport />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    await user.click(
      await screen.findByRole('button', { name: 'Test scanner' }),
    )
    expect(await screen.findByText('Scan any box.')).toBeInTheDocument()

    // Good scan -> matches known product Paracetamol 500 mg
    act(() => {
      sendSimulatedScan(document.body, {
        code: '5901234123457',
        layout: 'qwerty',
        ending: 'Enter',
        intervalMs: 10,
        startTimeMs: 12000,
      })
    })
    expect(await screen.findByText('Your scanner works.')).toBeInTheDocument()
    expect(await screen.findByText(/Paracetamol 500 mg/)).toBeInTheDocument()

    // Too slow -> shows delay message
    act(() => {
      sendSimulatedScan(document.body, {
        code: '5901234123457',
        layout: 'qwerty',
        ending: 'Enter',
        intervalMs: 85,
        startTimeMs: 14000,
      })
    })
    expect(
      await screen.findByText(/The scanner sends its code too slowly/),
    ).toBeInTheDocument()

    // No Enter -> 100ms pause scan
    act(() => {
      sendSimulatedScan(document.body, {
        code: '5901234123457',
        layout: 'qwerty',
        ending: 'none',
        intervalMs: 10,
        startTimeMs: 16000,
      })
    })
    await waitFor(() => {
      expect(
        screen.getByText(/The scanner works, but does not send Enter/),
      ).toBeInTheDocument()
    })

    // Wrong chars -> keyboard layout warning
    act(() => {
      sendSimulatedScan(document.body, {
        code: '590123;?,123',
        layout: 'qwerty',
        ending: 'Enter',
        intervalMs: 10,
        startTimeMs: 18000,
      })
    })
    expect(
      await screen.findByText(/The scanner sends wrong characters/),
    ).toBeInTheDocument()

    listener.detach()
  })

  it('ProductDetailSection Add barcode dialog accepts a scan directly into the Barcode field', async () => {
    const user = userEvent.setup()
    const listener = createBarcodeScannerListener({})
    listener.attach(window)

    render(
      <MemoryRouter initialEntries={[`/h/${CODE}/settings/prices/${PROD_ID}`]}>
        <Routes>
          <Route
            path="/h/:code/settings/prices/:productId"
            element={
              <>
                <ProductDetailSection />
                <FeedbackViewport />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    await user.click(await screen.findByRole('button', { name: 'Add barcode' }))
    const input = await screen.findByLabelText('Barcode')

    act(() => {
      sendSimulatedScan(input, {
        code: '4006381333931',
        layout: 'azerty',
        ending: 'Enter',
        intervalMs: 12,
        startTimeMs: 22000,
        mutateInputValue: true,
      })
    })

    await waitFor(() => {
      expect((input as HTMLInputElement).value).toBe('04006381333931')
    })

    listener.detach()
  })
})
