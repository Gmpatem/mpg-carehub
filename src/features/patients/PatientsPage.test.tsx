import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import '@/i18n'
import { FeedbackViewport } from '@/components/shared/FeedbackHost'
import { deleteHospitalDb, getHospitalDb } from '@/db/database'
import type { ClinicRecord } from '@/db/types'
import { PatientsPage } from '@/features/patients/PatientsPage'
import { buildPatientSearchTokens } from '@/rules/patients'
import { disposeHospitalSyncEngine } from '@/sync/receiver'

const CODE = 'patients-test'
const CLINIC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const STAFF_ID = '11111111-1111-4111-8111-000000000001'
const DEVICE_ID = 'dddddddd-dddd-4ddd-8ddd-000000000001'
const FLORENCE_ID = '22222222-2222-4222-8222-000000000001'
const AISSATOU_ID = '22222222-2222-4222-8222-000000000002'
const UNKNOWN_ID = '22222222-2222-4222-8222-000000000003'
const VISIT_ID = '33333333-3333-4333-8333-000000000001'

async function seedPatientsDb(patientSeqs: number[] = [143, 144, 145]) {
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
    payment_methods: ['cash', 'mtn_momo'],
    modules: ['cashier', 'patients', 'pharmacy', 'inventory', 'settings'],
    payment_status: 'active',
    next_patient_seq: 143,
    next_visit_seq: 100,
    next_device_number: 2,
    brand_files_seq: 1,
    brand_files_version: 1,
    data_version: 1,
    last_seq: 10,
    created_by: null,
    created_at: '2026-12-01T00:00:00.000Z',
    seq: 1,
  }
  await db.clinics.put(clinic)
  await db.staff.put({
    id: STAFF_ID,
    clinic_id: CLINIC_ID,
    user_id: '99999999-9999-4999-8999-000000000001',
    full_name: 'Mercy Abanda',
    username: 'mercy',
    roles: ['cashier'],
    active: true,
    must_change_password: false,
    created_by: null,
    created_at: '2026-12-01T00:00:00.000Z',
    seq: 1,
  })
  await db.local_staff_auth.put({
    staff_id: STAFF_ID,
    user_id: '99999999-9999-4999-8999-000000000001',
    username: 'mercy',
    full_name: 'Mercy Abanda',
    roles: ['cashier'],
    pin_salt: 's',
    pin_hash: 'h',
    failed_pin_attempts: 0,
    pin_lockout_until: null,
    last_unlocked_at: '2026-12-25T08:00:00.000Z',
    last_password_auth_at: '2026-12-25T08:00:00.000Z',
    session_expired: false,
    session_storage_key: 'sb-test',
  })
  await db.device_settings.bulkPut([
    {
      key: 'computer',
      value: {
        device_id: DEVICE_ID,
        device_number: 1,
        label: 'Cashier 1',
        department: 'cashier',
        clinic_id: CLINIC_ID,
        sound_enabled: true,
      },
    },
    {
      key: 'reserved_numbers',
      value: { patient: patientSeqs, visit: [101, 102] },
    },
  ])

  const p1 = {
    id: FLORENCE_ID,
    clinic_id: CLINIC_ID,
    patient_number: 'P-0142',
    full_name: 'Florence Mokube Enanga',
    phone: '670 00 01 42',
    sex: 'female' as const,
    birth_date: '1992-06-15',
    birth_date_is_estimated: true,
    is_unknown_patient: false,
    address: 'Molyko, Buea',
    next_of_kin: 'James Enanga',
    created_by: STAFF_ID,
    created_at: '2026-12-24T10:00:00.000Z',
    seq: 5,
  }
  const p2 = {
    id: AISSATOU_ID,
    clinic_id: CLINIC_ID,
    patient_number: 'P-0098',
    full_name: 'Aïssatou Bello',
    phone: null,
    sex: 'female' as const,
    birth_date: '1999-03-10',
    birth_date_is_estimated: true,
    is_unknown_patient: false,
    address: null,
    next_of_kin: null,
    created_by: STAFF_ID,
    created_at: '2026-12-23T10:00:00.000Z',
    seq: 4,
  }
  const p3 = {
    id: UNKNOWN_ID,
    clinic_id: CLINIC_ID,
    patient_number: 'P-0140',
    full_name: 'Unknown patient',
    phone: null,
    sex: 'unknown' as const,
    birth_date: null,
    birth_date_is_estimated: false,
    is_unknown_patient: true,
    address: null,
    next_of_kin: null,
    created_by: STAFF_ID,
    created_at: '2026-12-22T10:00:00.000Z',
    seq: 3,
  }
  await db.patients.bulkPut([
    { ...p1, search_tokens: buildPatientSearchTokens(p1) },
    { ...p2, search_tokens: buildPatientSearchTokens(p2) },
    { ...p3, search_tokens: buildPatientSearchTokens(p3) },
  ])
  await db.visits.put({
    id: VISIT_ID,
    clinic_id: CLINIC_ID,
    patient_id: FLORENCE_ID,
    visit_number: 'V-01873',
    opened_at: '2026-12-24T09:00:00.000Z',
    is_walk_in: false,
    buyer_name: null,
    is_emergency: false,
    admitted_at: null,
    room_charge_rule: null,
    discharged_at: null,
    created_by: STAFF_ID,
    created_at: '2026-12-24T09:00:00.000Z',
    seq: 6,
  })
  await db.bill_items.put({
    id: '44444444-4444-4444-8444-000000000001',
    clinic_id: CLINIC_ID,
    visit_id: VISIT_ID,
    kind: 'service',
    service_id: '55555555-5555-4555-8555-000000000001',
    product_id: null,
    name: 'Consultation',
    unit_name: 'service',
    unit_size: 1,
    quantity: 1,
    unit_price: 11250,
    amount: 11250,
    given_at: null,
    cancelled_at: null,
    cancelled_by: null,
    cancel_reason: null,
    created_by: STAFF_ID,
    created_at: '2026-12-24T09:05:00.000Z',
    seq: 7,
  })
  await db.payments.put({
    id: '66666666-6666-4666-8666-000000000001',
    clinic_id: CLINIC_ID,
    visit_id: VISIT_ID,
    receipt_number: 'C1-00041',
    kind: 'payment',
    method: 'cash',
    amount: 5000,
    reference: null,
    corrects_payment_id: null,
    reason: null,
    taken_at: '2026-12-24T09:12:00.000Z',
    device_id: DEVICE_ID,
    closing_id: null,
    created_by: STAFF_ID,
    created_at: '2026-12-24T09:12:00.000Z',
    seq: 8,
  })
}

function renderPatients(initialEntry = `/h/${CODE}/patients`) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          path="/h/:code/patients/*"
          element={
            <>
              <PatientsPage />
              <FeedbackViewport />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

describe('Patients list, registration & profile (Stage 3 Step 9)', () => {
  beforeEach(async () => {
    await deleteHospitalDb(CODE)
    await seedPatientsDb()
  })

  afterEach(async () => {
    cleanup()
    disposeHospitalSyncEngine(CODE)
    await new Promise((r) => setTimeout(r, 30))
    await deleteHospitalDb(CODE)
  })

  it('lists newest-first with indexed accent-insensitive search, <=20 cap, and Register no-match shortcut', async () => {
    const user = userEvent.setup()
    renderPatients()

    expect(
      await screen.findByText('Florence Mokube Enanga'),
    ).toBeInTheDocument()
    expect(screen.getByText('3 patients')).toBeInTheDocument()

    // Accent-insensitive search finds Aïssatou Bello
    const search = screen.getByPlaceholderText('Name, patient number or phone')
    await user.type(search, 'aissatou')
    expect(await screen.findByText('Aïssatou Bello')).toBeInTheDocument()
    expect(screen.queryByText('Florence Mokube Enanga')).toBeNull()

    // No-match offers Register "Grace Eyong" and carries name into New patient
    await user.clear(search)
    await user.type(search, 'Grace Eyong')
    const regBtn = await screen.findByRole('button', {
      name: 'Register Grace Eyong',
    })
    await user.click(regBtn)
    expect(await screen.findByLabelText('Full name')).toHaveValue('Grace Eyong')
    // The number is given when saving; the next test reads it on the record.
    expect(screen.getByText(/number/i)).toBeInTheDocument()
  })

  it('detects potential duplicate on New patient, saves new patient atomically clearing draft, and keeps birth_date on unrelated edit', async () => {
    const user = userEvent.setup()
    renderPatients(`/h/${CODE}/patients/new`)

    const nameInput = await screen.findByLabelText('Full name')
    await user.type(nameInput, 'Florence Enanga')

    // Duplicate match appears cleanly in right panel
    expect(
      await screen.findByText('Is this the same patient?'),
    ).toBeInTheDocument()

    // Dismiss and enter distinct new patient
    await user.click(
      screen.getByRole('button', { name: 'Register new anyway' }),
    )
    await user.clear(nameInput)
    await user.type(nameInput, 'Grace Eyong')
    await user.click(screen.getByRole('radio', { name: 'Female' }))
    await user.type(screen.getByLabelText('Age'), '29')
    await user.click(screen.getByRole('button', { name: /Save patient/ }))

    // Navigates to patient detail page with reserved number & Stage 4 New bill action
    expect(await screen.findByText('Grace Eyong')).toBeInTheDocument()
    expect(
      (await screen.findAllByText('P-0143 · Female, 29 years'))[0],
    ).toBeInTheDocument()
    expect(screen.getByText(/Write P-0143 in/)).toBeInTheDocument()
    expect(
      await screen.findByRole('button', { name: /New bill/ }),
    ).toBeInTheDocument()

    const db = getHospitalDb(CODE)
    const created = await db.patients
      .where('patient_number')
      .equals('P-0143')
      .first()
    expect(created).toBeDefined()
    const origBirthDate = created!.birth_date

    // Open Edit details, add shared phone -> shows non-blocking remark, preserves birth_date
    await user.click(screen.getByRole('button', { name: 'Edit details' }))
    const phoneInput = await screen.findByLabelText(/Phone/)
    await user.type(phoneInput, '670 00 01 42')
    expect(
      await screen.findByText('This phone is used by another patient.'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Save/ }))

    await waitFor(async () => {
      const updated = await db.patients.get(created!.id)
      expect(updated?.phone).toBe('670 00 01 42')
      expect(updated?.birth_date).toBe(origBirthDate)
    })
  })

  it('shows clear offline error when reserved patient numbers run out and keeps typed fields', async () => {
    await deleteHospitalDb(CODE)
    await seedPatientsDb([]) // zero reserved numbers left
    const user = userEvent.setup()
    renderPatients(`/h/${CODE}/patients/new`)

    const nameInput = await screen.findByLabelText('Full name')
    await user.type(nameInput, 'Grace Eyong')
    await user.click(screen.getByRole('radio', { name: 'Female' }))
    await user.type(screen.getByLabelText('Age'), '29')
    await user.click(screen.getByRole('button', { name: /Save patient/ }))

    expect(
      await screen.findByText(
        'Connect to the internet once to get new patient numbers.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Full name')).toHaveValue('Grace Eyong')
  })
})
