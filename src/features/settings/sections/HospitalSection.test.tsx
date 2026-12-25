import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@/i18n'
import { FeedbackViewport } from '@/components/shared/FeedbackHost'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import { readPersonDraft } from '@/db/drafts'
import type { ClinicRecord, ComputerConfig } from '@/db/types'
import { SettingsPage } from '@/features/settings/SettingsPage'
import {
  flushPendingBrandFiles,
  type BrandFilesUploader,
} from '@/sync/brandUpload'
import { disposeHospitalSyncEngine } from '@/sync/receiver'

const CODE = 'hosp-set-test'
const STAFF_ID = '11111111-1111-4111-8111-000000000010'
const DEVICE_ID = '22222222-2222-4222-8222-000000000020'

async function seedHospital() {
  const db = getHospitalDb(CODE)
  const clinicId = crypto.randomUUID()
  const clinic: ClinicRecord = {
    id: clinicId,
    clinic_id: clinicId,
    code: CODE,
    name: 'Palm Valley Hospital',
    short_name: 'Palm Valley',
    is_sample: false,
    logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    main_colour: 'teal',
    phone: '677 00 00 00',
    address: 'Hospital Road, Buea',
    receipt_footer: 'Thank you.',
    paper_width: '80',
    default_language: 'en',
    unpaid_dispensing: 'warn',
    room_charge_rule: 'per_night',
    expiry_warning_days: 90,
    country: 'CM',
    currency: 'XAF',
    time_zone: 'Africa/Douala',
    payment_methods: ['cash', 'mtn_momo'],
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
  const comp: ComputerConfig = {
    device_id: DEVICE_ID,
    device_number: 1,
    label: 'Office 1',
    department: 'office',
    clinic_id: clinicId,
    sound_enabled: true,
  }
  await db.clinics.put(clinic)
  await db.device_settings.put({ key: 'computer', value: comp })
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

describe('HospitalSection & brand upload retry (Stage 3 Step 4)', () => {
  beforeEach(async () => {
    await deleteHospitalDb(CODE)
    await seedHospital()
  })

  afterEach(async () => {
    cleanup()
    disposeHospitalSyncEngine(CODE)
    await new Promise((r) => setTimeout(r, 0))
    await deleteHospitalDb(CODE)
  })

  it('updates preview live, persists draft, prompts on leave, saves offline op, and supports Undo logo removal', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={[`/h/${CODE}/settings/hospital`]}>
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

    const fullNameInput = await screen.findByLabelText('Full name')
    expect(fullNameInput).toHaveValue('Palm Valley Hospital')
    expect(screen.getByText('Everything is saved.')).toBeInTheDocument()

    await user.clear(fullNameInput)
    await user.type(fullNameInput, 'St. Luke Clinic')
    await user.click(screen.getByRole('radio', { name: 'Blue' }))

    expect(screen.getByText('Not saved yet.')).toBeInTheDocument()
    const clinicBeforeSave = await getHospitalDb(CODE)
      .clinics.toCollection()
      .first()
    expect(clinicBeforeSave?.name).toBe('Palm Valley Hospital')
    expect(clinicBeforeSave?.main_colour).toBe('teal')

    const draft = await readPersonDraft(CODE, STAFF_ID, 'settings.hospital')
    expect(draft?.data.name).toBe('St. Luke Clinic')

    // Leaving to Staff triggers "Save your changes?"
    await user.click(screen.getByRole('radio', { name: 'Staff' }))
    expect(await screen.findByText('Save your changes?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    // Remove logo and undo via toast
    await user.click(screen.getByRole('button', { name: 'Remove logo' }))
    const undoBtn = await screen.findByRole('button', { name: 'Undo' })
    await user.click(undoBtn)

    // Save changes -> saves clinic.save op, clears draft, queues pending_brand_files, shows update notice
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(async () => {
      const savedClinic = await getHospitalDb(CODE)
        .clinics.toCollection()
        .first()
      expect(savedClinic?.name).toBe('St. Luke Clinic')
      expect(savedClinic?.main_colour).toBe('blue')
    })

    expect(
      await readPersonDraft(CODE, STAFF_ID, 'settings.hospital'),
    ).toBeNull()
    const ops = await getHospitalDb(CODE).local_ops.toArray()
    expect(
      ops.some((o) => o.type === 'clinic.save' && o.status === 'pending'),
    ).toBe(true)
    const queuedBrand = await getHospitalDb(CODE).device_settings.get(
      'pending_brand_files',
    )
    expect(queuedBrand).toBeDefined()
    expect(
      await screen.findByText(/Computers that already have the app/i),
    ).toBeInTheDocument()
  })

  it('waits for clinic.save acceptance then retries brand-files upload until it succeeds', async () => {
    const db = getHospitalDb(CODE)
    await db.local_ops.put({
      op_id: 'op-clinic-1',
      type: 'clinic.save',
      device_id: DEVICE_ID,
      created_at: new Date().toISOString(),
      local_seq: 1,
      payload: { name: 'Palm Valley Hospital' },
      maker_staff_id: STAFF_ID,
      maker_name: 'Helen Mbua',
      maker_username: 'admin',
      status: 'pending',
      seq: null,
      reason: null,
      detail: null,
      depends_on_op_id: null,
      affected_records: [{ table: 'clinics', id: 'c1' }],
      retry_after_pull: false,
      attempts: 0,
      sent_at: null,
    })
    await db.device_settings.put({
      key: 'pending_brand_files',
      value: {
        maker_staff_id: STAFF_ID,
        logo_for_icons_data_url: null,
        queued_at: new Date().toISOString(),
      },
    })

    const uploader = vi
      .fn<BrandFilesUploader>()
      .mockRejectedValueOnce(new Error('network_down'))
      .mockResolvedValueOnce({
        brand: {
          code: CODE,
          name: 'Palm Valley Hospital',
          shortName: 'Palm Valley',
          colour: 'teal',
          icon192: 'https://example.test/icon-192.png',
          seq: 2,
          version: 2,
        },
      })

    const renderIcons = vi.fn().mockResolvedValue({
      icon192: new Uint8Array([1, 2, 3]),
      icon512: new Uint8Array([4, 5, 6]),
      iconMaskable512: new Uint8Array([7, 8, 9]),
    })

    // While clinic.save is still pending, uploader is not called
    await flushPendingBrandFiles(CODE, STAFF_ID, { uploader, renderIcons })
    expect(uploader).not.toHaveBeenCalled()

    // Once clinic.save is sent, first upload fails -> stays queued; second upload succeeds -> clears queue
    await db.local_ops.update('op-clinic-1', { status: 'sent', seq: 2 })
    await flushPendingBrandFiles(CODE, STAFF_ID, { uploader, renderIcons })
    expect(uploader).toHaveBeenCalledTimes(1)
    expect(await db.device_settings.get('pending_brand_files')).toBeDefined()

    await flushPendingBrandFiles(CODE, STAFF_ID, { uploader, renderIcons })
    expect(uploader).toHaveBeenCalledTimes(2)
    expect(await db.device_settings.get('pending_brand_files')).toBeUndefined()
  })
})
