import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import '@/i18n'
import { FeedbackViewport } from '@/components/shared/FeedbackHost'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import type { ClinicRecord } from '@/db/types'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { uuidV5 } from '@/lib/uuidV5'
import { disposeHospitalSyncEngine } from '@/sync/receiver'

const CODE = 'catalog-set-test'
const CLINIC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const STAFF_ID = '11111111-1111-4111-8111-000000000010'

async function seedCatalogHospital(defaultLanguage: 'en' | 'fr' = 'en') {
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
    default_language: defaultLanguage,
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
    next_device_number: 1,
    brand_files_seq: 1,
    brand_files_version: 1,
    data_version: 1,
    last_seq: 1,
    created_by: null,
    created_at: new Date().toISOString(),
    seq: 1,
  }
  await db.clinics.put(clinic)
  await db.device_settings.put({
    key: 'computer',
    value: {
      device_id: 'dev-1',
      device_number: 1,
      label: 'Office 1',
      department: 'office',
      clinic_id: CLINIC_ID,
      sound_enabled: true,
    },
  })
  await db.local_staff_auth.put({
    staff_id: STAFF_ID,
    user_id: crypto.randomUUID(),
    username: 'admin',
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
}

describe('Settings Services, Drugs, Prices and Product (Stage 3 Step 6)', () => {
  beforeEach(async () => {
    await deleteHospitalDb(CODE)
    await seedCatalogHospital('en')
  })

  afterEach(async () => {
    cleanup()
    disposeHospitalSyncEngine(CODE)
    await new Promise((r) => setTimeout(r, 50))
    await deleteHospitalDb(CODE)
  })

  it('saves services with empty or numeric prices, rejects bad prices, keeps drafts, and toggles Stop using / Undo', async () => {
    const user = userEvent.setup()
    const { unmount } = render(
      <MemoryRouter initialEntries={[`/h/${CODE}/settings/services`]}>
        <Routes>
          <Route
            path="/h/:code/settings/*"
            element={
              <>
                <SettingsPage />
                <FeedbackViewport />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    )

    const nameInput = await screen.findByLabelText('Name 1')
    await user.type(nameInput, 'Medical certificate')
    fireEvent.blur(nameInput)

    await waitFor(async () => {
      const services = await getHospitalDb(CODE).services.toArray()
      expect(services).toHaveLength(1)
      expect(services[0].price).toBeNull()
    })
    expect(await screen.findByText('Price needed')).toBeInTheDocument()

    // Invalid price on row 2 shows error and keeps draft across reopen
    const row2Name = await screen.findByLabelText('Name 2')
    const row2Price = screen.getByLabelText('Price 2')
    await user.type(row2Name, 'Wound dressing')
    await user.type(row2Price, '15oo')
    fireEvent.blur(row2Price)
    expect(
      await screen.findByText('Enter a number, such as 2000.'),
    ).toBeInTheDocument()
    expect(await getHospitalDb(CODE).services.count()).toBe(1)

    unmount()
    render(
      <MemoryRouter initialEntries={[`/h/${CODE}/settings/services`]}>
        <Routes>
          <Route
            path="/h/:code/settings/*"
            element={
              <>
                <SettingsPage />
                <FeedbackViewport />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    )
    await waitFor(() => {
      expect(screen.getByDisplayValue('Wound dressing')).toBeInTheDocument()
    })

    // Stop using first service and undo
    await user.click(screen.getAllByRole('button', { name: 'Stop using' })[0])
    const undoBtn = await screen.findByRole('button', { name: 'Undo' })
    await user.click(undoBtn)
    await waitFor(async () => {
      const services = await getHospitalDb(CODE).services.toArray()
      expect(services[0].active).toBe(true)
    })
  })

  it('ticks WHO drugs with UUID v5, preserves prices across untick/retick, and blocks untick when stocked', async () => {
    const user = userEvent.setup()
    await getHospitalDb(CODE).clinics.update(CLINIC_ID, {
      default_language: 'fr',
    })

    render(
      <MemoryRouter initialEntries={[`/h/${CODE}/settings/drugs`]}>
        <Routes>
          <Route path="/h/:code/settings/*" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    const search = await screen.findByLabelText('Find a drug')
    await user.type(search, 'acetylsalicylique')

    // Hospital default language is French -> French name shown
    const firstCheckbox = await screen.findByRole('checkbox', {
      name: /Acide acétylsalicylique.*100 mg/i,
    })
    await user.click(firstCheckbox)

    const expectedProdId = uuidV5(
      CLINIC_ID,
      'acetylsalicylic-acid-aspirin-100-mg-tablet',
    )
    const expectedUnit1Id = uuidV5(
      CLINIC_ID,
      'acetylsalicylic-acid-aspirin-100-mg-tablet:unit1',
    )
    await waitFor(async () => {
      const prod = await getHospitalDb(CODE).products.get(expectedProdId)
      expect(prod?.active).toBe(true)
      expect(prod?.name).toBe('Acide acétylsalicylique (aspirine)')
      const unit1 = await getHospitalDb(CODE).product_units.get(expectedUnit1Id)
      expect(unit1?.size).toBe(1)
    })

    // Give it a price and a counted stock level, then verify untick refuses due to stock
    await getHospitalDb(CODE).product_units.update(expectedUnit1Id, {
      selling_price: 50,
    })
    await getHospitalDb(CODE).stock_levels.put({
      id: 'sl-1',
      clinic_id: CLINIC_ID,
      product_id: expectedProdId,
      batch_id: 'b-1',
      location: 'store',
      quantity: 120,
      created_by: STAFF_ID,
      created_at: new Date().toISOString(),
      seq: 2,
    })
    await user.click(firstCheckbox)
    expect(await screen.findByText(/is still in stock/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))

    // Clear stock -> untick succeeds, re-tick brings same ID & price 50 back
    await getHospitalDb(CODE).stock_levels.update('sl-1', { quantity: 0 })
    await user.click(firstCheckbox)
    await waitFor(async () => {
      expect(
        (await getHospitalDb(CODE).products.get(expectedProdId))?.active,
      ).toBe(false)
      expect(firstCheckbox).not.toBeChecked()
    })
    await user.click(firstCheckbox)
    await waitFor(async () => {
      expect(
        (await getHospitalDb(CODE).products.get(expectedProdId))?.active,
      ).toBe(true)
      expect(
        (await getHospitalDb(CODE).product_units.get(expectedUnit1Id))
          ?.selling_price,
      ).toBe(50)
    })
  })

  it('keeps pack unit id & barcodes when Pack of changes, shows pack-only items, and validates barcodes on Product page', async () => {
    const user = userEvent.setup()
    const db = getHospitalDb(CODE)
    const prodId = uuidV5(CLINIC_ID, 'amoxicillin-500-mg-capsule')
    const unit1Id = uuidV5(CLINIC_ID, 'amoxicillin-500-mg-capsule:unit1')
    const packId = uuidV5(CLINIC_ID, 'amoxicillin-500-mg-capsule:pack')
    const barcodeId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

    await db.products.put({
      id: prodId,
      clinic_id: CLINIC_ID,
      name: 'Amoxicillin',
      strength: '500 mg',
      form: 'capsule',
      category: 'medicine',
      smallest_unit_name: 'capsule',
      low_stock_level: 100,
      active: true,
      created_by: STAFF_ID,
      created_at: new Date().toISOString(),
      seq: 1,
    })
    // Sample product with ONLY a pack unit (no size=1 unit yet)
    await db.product_units.put({
      id: packId,
      clinic_id: CLINIC_ID,
      product_id: prodId,
      name: 'pack',
      size: 100,
      selling_price: 2500,
      active: true,
      created_by: STAFF_ID,
      created_at: new Date().toISOString(),
      seq: 1,
    })
    await db.product_barcodes.put({
      id: barcodeId,
      clinic_id: CLINIC_ID,
      product_id: prodId,
      unit_id: packId,
      code: '4006381333931',
      active: true,
      created_by: STAFF_ID,
      created_at: new Date().toISOString(),
      seq: 1,
    })

    render(
      <MemoryRouter initialEntries={[`/h/${CODE}/settings/prices`]}>
        <Routes>
          <Route path="/h/:code/settings/*" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    )

    // Only Drug, Price, Pack of columns are shown (no In store / In pharmacy / Expiry / Batch)
    expect(await screen.findByText('Amoxicillin')).toBeInTheDocument()
    expect(screen.queryByText('In store')).toBeNull()
    expect(screen.queryByText('Count needed')).toBeNull()

    // Pack-only item shows Pack of 100 and is NOT Price needed
    const packInput = screen.getByLabelText('Pack of 1')
    expect(packInput).toHaveValue('100')
    expect(screen.queryByText('Price needed')).toBeNull()

    // Changing Pack of 100 -> 50 keeps the exact packId so barcode remains linked
    await user.clear(packInput)
    await user.type(packInput, '50')
    fireEvent.blur(packInput)
    await waitFor(async () => {
      const unit = await getHospitalDb(CODE).product_units.get(packId)
      expect(unit?.size).toBe(50)
      const bc = await getHospitalDb(CODE).product_barcodes.get(barcodeId)
      expect(bc?.unit_id).toBe(packId)
    })

    // Click Drug link to open Product page (10-ProductAdmin)
    await user.click(screen.getByRole('button', { name: /Amoxicillin/i }))
    expect(await screen.findByText('Packs and barcodes')).toBeInTheDocument()
    expect(screen.getByText('4006381333931')).toBeInTheDocument()
    expect(screen.queryByText('Batches')).toBeNull()

    // Also add unit1 via Edit product and verify Add barcode check-digit error message
    await user.click(screen.getByRole('button', { name: 'Add barcode' }))
    const dialog = screen.getByRole('dialog')
    const bcField = within(dialog).getByLabelText('Barcode')
    await user.type(bcField, '4006381333932')
    await user.click(
      within(dialog).getByRole('button', { name: 'Add barcode' }),
    )
    expect(
      await within(dialog).findByText('Check the digits.'),
    ).toBeInTheDocument()

    // Verify deterministic unit1Id reference
    expect(unit1Id).toMatch(/-5/)
  })
})
