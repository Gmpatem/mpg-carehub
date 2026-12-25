import { createHash, randomUUID } from 'node:crypto'

const BATCH_UUID_NAMESPACE = '6f1e4c2a-5b7d-4e8f-9a1b-2c3d4e5f6a70'

function uuidToBytes(uuid) {
  const hex = uuid.replace(/-/g, '')
  return Buffer.from(hex, 'hex')
}

function bytesToUuid(bytes) {
  const hex = Buffer.from(bytes).toString('hex')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-')
}

export function computeBatchId(
  clinicId,
  productId,
  batchNumber,
  expiryDate,
  isNotKnown = false,
) {
  const name = isNotKnown
    ? `batch:${clinicId}:${productId}:not-known`
    : `batch:${clinicId}:${productId}:${(batchNumber ?? '').trim().toUpperCase()}:${(expiryDate ?? '').trim()}`
  const hash = createHash('sha1')
    .update(uuidToBytes(BATCH_UUID_NAMESPACE))
    .update(Buffer.from(name, 'utf8'))
    .digest()
  const out = Buffer.from(hash.subarray(0, 16))
  out[6] = (out[6] & 0x0f) | 0x50
  out[8] = (out[8] & 0x3f) | 0x80
  return bytesToUuid(out)
}

function padNum(n, width = 4) {
  return String(n).padStart(width, '0')
}

function daysAgoIso(daysAgo, hour = 9, minute = 0) {
  const d = new Date(Date.now() - daysAgo * 86_400_000)
  d.setUTCHours(hour, minute, 0, 0)
  return d.toISOString()
}

function daysFromNowDate(days) {
  const d = new Date(Date.now() + days * 86_400_000)
  return d.toISOString().slice(0, 10)
}

function monthsFromNowEndIso(months) {
  const d = new Date()
  const dt = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0),
  )
  return dt.toISOString().slice(0, 10)
}

export const SAMPLE_STAFF_SPECS = [
  { username: 'admin', full_name: 'Helen Mbua', roles: ['admin'] },
  { username: 'cashier1', full_name: 'Grace Ndi', roles: ['cashier'] },
  { username: 'cashier2', full_name: 'Daniel Fon', roles: ['cashier'] },
  { username: 'pharmacist1', full_name: 'Joseph Tabi', roles: ['pharmacist'] },
  { username: 'store1', full_name: 'Ruth Ndive', roles: ['storekeeper'] },
  { username: 'viewer1', full_name: 'Dr. Paul Enow', roles: ['viewer'] },
  {
    username: 'both1',
    full_name: 'Miriam Ngwane',
    roles: ['cashier', 'pharmacist'],
  },
]

export const SAMPLE_SERVICES = [
  { name: 'General consultation', category: 'consultation', price: 2000 },
  { name: 'Specialist consultation', category: 'consultation', price: 5000 },
  { name: 'Paediatric consultation', category: 'consultation', price: 3000 },
  { name: 'Antenatal visit', category: 'consultation', price: 2500 },
  { name: 'Emergency triage', category: 'consultation', price: 3500 },
  { name: 'Full blood count', category: 'lab', price: 5000 },
  { name: 'Malaria rapid test', category: 'lab', price: 1500 },
  { name: 'Thick blood film', category: 'lab', price: 2000 },
  { name: 'Widal test', category: 'lab', price: 3500 },
  { name: 'Urinalysis', category: 'lab', price: 2000 },
  { name: 'Blood sugar (fasting)', category: 'lab', price: 1500 },
  { name: 'Wound dressing', category: 'procedure', price: 2500 },
  { name: 'IV cannula placement', category: 'procedure', price: 1500 },
  { name: 'Shared ward', category: 'room', price: 5000 },
  { name: 'Private room', category: 'room', price: 15000 },
]

export const SAMPLE_DRUGS = [
  {
    name: 'Paracetamol',
    strength: '500 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 25,
    costPack: 1200,
    low: 500,
    storeQty: 2000,
    pharmQty: 400,
    batch: 'PC1147',
    expMonths: 14,
  },
  {
    name: 'Amoxicillin',
    strength: '500 mg',
    form: 'capsule',
    unit: 'capsule',
    packName: 'Box',
    packSize: 100,
    price: 50,
    costPack: 2800,
    low: 300,
    storeQty: 1500,
    pharmQty: 300,
    batch: 'AM2291',
    expMonths: 12,
  },
  {
    name: 'Artemether-lumefantrine',
    strength: '80/480 mg',
    form: 'tablet',
    unit: 'dose',
    packName: 'Box',
    packSize: 24,
    price: 1500,
    costPack: 18000,
    low: 30,
    storeQty: 120,
    pharmQty: 36,
    batch: 'AL2609',
    expMonths: 18,
  },
  {
    name: 'Ceftriaxone',
    strength: '1 g',
    form: 'injection',
    unit: 'vial',
    packName: 'Box',
    packSize: 10,
    price: 3500,
    costPack: 18000,
    low: 20,
    storeQty: 80,
    pharmQty: 25,
    batch: 'CF3310',
    expMonths: 10,
  },
  {
    name: 'Ibuprofen',
    strength: '400 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 50,
    costPack: 2400,
    low: 200,
    storeQty: 800,
    pharmQty: 200,
    batch: 'IB4012',
    expMonths: 15,
  },
  {
    name: 'Metronidazole',
    strength: '250 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 25,
    costPack: 1100,
    low: 300,
    storeQty: 1000,
    pharmQty: 250,
    batch: 'MZ5008',
    expMonths: 11,
  },
  {
    name: 'Ciprofloxacin',
    strength: '500 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 75,
    costPack: 4200,
    low: 200,
    storeQty: 600,
    pharmQty: 150,
    batch: 'CP6104',
    expMonths: 16,
  },
  {
    name: 'Oral rehydration salts',
    strength: '20.5 g',
    form: 'sachet',
    unit: 'sachet',
    packName: 'Box',
    packSize: 50,
    price: 250,
    costPack: 6000,
    low: 40,
    storeQty: 200,
    pharmQty: 60,
    batch: 'OR7002',
    expMonths: 20,
  },
  {
    name: 'Sodium chloride 0.9%',
    strength: '500 ml',
    form: 'infusion',
    unit: 'bottle',
    packName: 'Carton',
    packSize: 20,
    price: 1000,
    costPack: 11000,
    low: 20,
    storeQty: 100,
    pharmQty: 30,
    batch: 'NS8011',
    expMonths: 13,
  },
  {
    name: 'Ringer lactate',
    strength: '500 ml',
    form: 'infusion',
    unit: 'bottle',
    packName: 'Carton',
    packSize: 20,
    price: 1200,
    costPack: 12500,
    low: 20,
    storeQty: 80,
    pharmQty: 20,
    batch: 'RL8015',
    expMonths: 14,
  },
  {
    name: 'Omeprazole',
    strength: '20 mg',
    form: 'capsule',
    unit: 'capsule',
    packName: 'Box',
    packSize: 100,
    price: 100,
    costPack: 5000,
    low: 150,
    storeQty: 500,
    pharmQty: 120,
    batch: 'OM9022',
    expMonths: 17,
  },
  {
    name: 'Omeprazole injection',
    strength: '40 mg',
    form: 'injection',
    unit: 'vial',
    packName: 'Box',
    packSize: 10,
    price: 2500,
    costPack: 13000,
    low: 10,
    storeQty: 40,
    pharmQty: 15,
    batch: 'OI9030',
    expMonths: 12,
  },
  {
    name: 'Artesunate',
    strength: '60 mg',
    form: 'injection',
    unit: 'vial',
    packName: 'Box',
    packSize: 10,
    price: 2000,
    costPack: 11000,
    low: 15,
    storeQty: 60,
    pharmQty: 20,
    batch: 'AR1120',
    expMonths: 15,
  },
  {
    name: 'Diclofenac',
    strength: '75 mg/3 ml',
    form: 'injection',
    unit: 'ampoule',
    packName: 'Box',
    packSize: 10,
    price: 500,
    costPack: 2200,
    low: 30,
    storeQty: 100,
    pharmQty: 30,
    batch: 'DC2015',
    expMonths: 19,
  },
  {
    name: 'Tranexamic acid',
    strength: '500 mg/5 ml',
    form: 'injection',
    unit: 'ampoule',
    packName: 'Box',
    packSize: 10,
    price: 1500,
    costPack: 8500,
    low: 10,
    storeQty: 40,
    pharmQty: 12,
    batch: 'TX8841',
    expMonths: 14,
  },
  {
    name: 'Tetanus vaccine',
    strength: '0.5 ml',
    form: 'injection',
    unit: 'dose',
    packName: 'Box',
    packSize: 10,
    price: 2500,
    costPack: 14000,
    low: 10,
    storeQty: 30,
    pharmQty: 10,
    batch: 'TT5501',
    expMonths: 11,
  },
  {
    name: 'Gloves, examination',
    strength: 'medium',
    form: 'supply',
    unit: 'piece',
    packName: 'Box',
    packSize: 100,
    price: 50,
    costPack: 2800,
    low: 300,
    storeQty: 1200,
    pharmQty: 300,
    batch: 'GX1180',
    expMonths: 24,
  },
  {
    name: 'Gloves, sterile',
    strength: 'size 7',
    form: 'supply',
    unit: 'pair',
    packName: 'Box',
    packSize: 50,
    price: 500,
    costPack: 14000,
    low: 40,
    storeQty: 200,
    pharmQty: 50,
    batch: 'GL2200',
    expMonths: 24,
  },
  {
    name: 'Syringe',
    strength: '5 ml',
    form: 'supply',
    unit: 'piece',
    packName: 'Box',
    packSize: 100,
    price: 100,
    costPack: 3500,
    low: 200,
    storeQty: 600,
    pharmQty: 200,
    batch: 'SY5521',
    expMonths: 30,
  },
  {
    name: 'Cotton wool',
    strength: '500 g',
    form: 'supply',
    unit: 'roll',
    packName: 'Pack',
    packSize: 10,
    price: 1500,
    costPack: 9000,
    low: 10,
    storeQty: 30,
    pharmQty: 8,
    batch: 'CW0310',
    expMonths: 36,
  },
  {
    name: 'Azithromycin',
    strength: '500 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 30,
    price: 300,
    costPack: 4800,
    low: 30,
    storeQty: 120,
    pharmQty: 30,
    batch: 'AZ4410',
    expMonths: 14,
  },
  {
    name: 'Salbutamol inhaler',
    strength: '100 mcg',
    form: 'inhaler',
    unit: 'inhaler',
    packName: 'Pack',
    packSize: 10,
    price: 2500,
    costPack: 15000,
    low: 5,
    storeQty: 25,
    pharmQty: 8,
    batch: 'SB3102',
    expMonths: 15,
  },
  // LOW stock product
  {
    name: 'Quinine',
    strength: '600 mg/2 ml',
    form: 'injection',
    unit: 'ampoule',
    packName: 'Box',
    packSize: 10,
    price: 500,
    costPack: 2500,
    low: 50,
    storeQty: 12,
    pharmQty: 8,
    batch: 'QN1001',
    expMonths: 12,
  },
  // EXPIRING soon product (expires in 1 month)
  {
    name: 'Doxycycline',
    strength: '100 mg',
    form: 'capsule',
    unit: 'capsule',
    packName: 'Box',
    packSize: 100,
    price: 50,
    costPack: 2200,
    low: 50,
    storeQty: 200,
    pharmQty: 60,
    batch: 'DX7720',
    expMonths: 1,
  },
  // EXPIRED product (expired 2 months ago)
  {
    name: 'Erythromycin',
    strength: '500 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 100,
    costPack: 4500,
    low: 50,
    storeQty: 100,
    pharmQty: 20,
    batch: 'ER9901',
    expMonths: -2,
  },
]

export const SAMPLE_PATIENTS = [
  ['Florence Mokube Enanga', 'female', '1992-04-12', '670000142'],
  ['Emmanuel Tita Fon', 'male', '1984-08-23', '677112233'],
  ['Peter Njoh Elangwe', 'male', '1964-01-19', '695443322'],
  ['Aïssatou Bello', 'female', '1999-03-05', '655889900'],
  ['Mireille Nguefack', 'female', '1988-11-30', '674223344'],
  ['Samuel Eko Nkongho', 'male', '1976-06-15', '699556677'],
  ['Beatrice Ashu Agbor', 'female', '1995-09-10', '678334455'],
  ['Jean-Claude Mbia', 'male', '1972-12-03', '691667788'],
  ['Nadia Fouda', 'female', '2001-07-21', '656778899'],
  ['Patrick Ewome', 'male', '1980-02-14', '671889911'],
  ['Clarisse Tchoumi', 'female', '1990-05-18', '694223311'],
  ['Oumarou Hamadou', 'male', '1969-10-25', '650334422'],
  ['Esther Mbarga', 'female', '1997-08-09', '672445533'],
  ['Victor Tabe', 'male', '1985-03-27', '698556644'],
  ['Hortense Eyenga', 'female', '1978-01-08', '651667755'],
  ['Ibrahim Musa', 'male', '1993-04-02', '675778866'],
  ['Carole Ndamukong', 'female', '1986-09-16', '693889977'],
  ['Lionel Kamga', 'male', '2000-11-11', '652990088'],
  ['Sylvie Abena', 'female', '1974-06-29', '676110099'],
  ['Francis Ayuk', 'male', '1982-12-19', '690221100'],
  ['Madeleine Ngo Bikoi', 'female', '1967-07-04', '653332211'],
  ['Kevin Fotso', 'male', '1996-02-28', '679443322'],
  ['Rose-Marie Etoundi', 'female', '1989-10-12', '696554433'],
  ['Boubakar Siddiki', 'male', '1971-05-06', '654665544'],
  ['Juliette Mpondo', 'female', '1994-08-14', '673776655'],
  ['Georges Nkeng', 'male', '1983-03-01', '692887766'],
  ['Sandrine Biyiti', 'female', '1998-12-22', '657998877'],
  ['Eric Che', 'male', '1979-04-17', '670123456'],
  ['Aminatou Garba', 'female', '1991-01-25', '697234567'],
  ['Josephine Ndi', 'female', '1987-06-08', '658345678'],
]

async function pushBatch(client, hospitalCode, ops, label) {
  for (let i = 0; i < ops.length; i += 40) {
    const chunk = ops.slice(i, i + 40)
    const { data, error } = await client.rpc('push_ops', {
      p_hospital_code: hospitalCode,
      p_ops: chunk,
      p_sent_at: new Date().toISOString(),
    })
    if (error) {
      throw new Error(`Seed push_ops failed (${label}): ${error.message}`)
    }
    const results = Array.isArray(data)
      ? data
      : Array.isArray(data?.results)
        ? data.results
        : []
    if (results.length !== chunk.length) {
      throw new Error(
        `Seed push_ops unexpected result length (${label}): got ${results.length}, expected ${chunk.length}`,
      )
    }
    const rejected = results.filter((r) => r.status !== 'ok')
    if (rejected.length > 0) {
      throw new Error(
        `Seed push_ops rejected (${label}): ${JSON.stringify(rejected.slice(0, 3))}`,
      )
    }
  }
}

async function registerSampleDevice(client, hospitalCode, label, department) {
  const { data, error } = await client.rpc('register_device', {
    p_hospital_code: hospitalCode,
    p_label: label,
    p_department: department,
  })
  if (error || !data?.id) {
    throw new Error(
      `Failed registering ${label}: ${error?.message ?? 'empty response'}`,
    )
  }
  return data
}

async function signInAs(
  createPublishableClient,
  config,
  hospitalCode,
  username,
  password,
) {
  const c = createPublishableClient()
  const email = `${username}.${hospitalCode}@${config.staffEmailDomain}`
  const { error } = await c.auth.signInWithPassword({ email, password })
  if (error) throw new Error(`Failed signing in ${username}: ${error.message}`)
  return c
}

export async function seedFilledSampleHospital({
  adminClient,
  createPublishableClient,
  config,
  hospitalCode,
  clinicId,
  credentialsByUsername,
}) {
  // 1. Mark sample logins usable at once (local sample hospital ONLY)
  const { data: clinicCheck } = await adminClient
    .from('clinics')
    .select('is_sample')
    .eq('id', clinicId)
    .single()
  if (!clinicCheck?.is_sample) {
    throw new Error('Refusing to seed a non-sample hospital.')
  }
  const { error: flagErr } = await adminClient
    .from('staff')
    .update({ must_change_password: false })
    .eq('clinic_id', clinicId)
  if (flagErr) throw flagErr

  // 2. Sign in each role
  const admin = await signInAs(
    createPublishableClient,
    config,
    hospitalCode,
    'admin',
    credentialsByUsername.admin,
  )
  const cashier1 = await signInAs(
    createPublishableClient,
    config,
    hospitalCode,
    'cashier1',
    credentialsByUsername.cashier1,
  )
  const cashier2 = await signInAs(
    createPublishableClient,
    config,
    hospitalCode,
    'cashier2',
    credentialsByUsername.cashier2,
  )
  const pharmacist1 = await signInAs(
    createPublishableClient,
    config,
    hospitalCode,
    'pharmacist1',
    credentialsByUsername.pharmacist1,
  )
  const store1 = await signInAs(
    createPublishableClient,
    config,
    hospitalCode,
    'store1',
    credentialsByUsername.store1,
  )

  // 3. Register sample computers
  const devCash1 = await registerSampleDevice(
    cashier1,
    hospitalCode,
    'Cashier 1',
    'cashier',
  )
  const devCash2 = await registerSampleDevice(
    cashier2,
    hospitalCode,
    'Cashier 2',
    'cashier',
  )
  const devPharm1 = await registerSampleDevice(
    pharmacist1,
    hospitalCode,
    'Pharmacy 1',
    'pharmacy',
  )
  const devStore1 = await registerSampleDevice(
    store1,
    hospitalCode,
    'Store 1',
    'store',
  )

  // 4. Seed 15 services + 25 drugs as Admin
  const serviceRecords = []
  const serviceOps = SAMPLE_SERVICES.map((svc, idx) => {
    const id = randomUUID()
    serviceRecords.push({ id, ...svc })
    return {
      op_id: randomUUID(),
      type: 'service.save',
      device_id: devStore1.id,
      created_at: daysAgoIso(10, 8, idx),
      payload: {
        id,
        name: svc.name,
        category: svc.category,
        price: svc.price,
        active: true,
      },
    }
  })

  const drugRecords = []
  const drugOps = SAMPLE_DRUGS.map((drug, idx) => {
    const id = randomUUID()
    const smallestUnitId = randomUUID()
    const packUnitId = randomUUID()
    const batchId = computeBatchId(
      clinicId,
      id,
      drug.batch,
      monthsFromNowEndIso(drug.expMonths),
      false,
    )
    drugRecords.push({
      id,
      smallestUnitId,
      packUnitId,
      batchId,
      expDate: monthsFromNowEndIso(drug.expMonths),
      ...drug,
    })
    return {
      op_id: randomUUID(),
      type: 'product.save',
      device_id: devStore1.id,
      created_at: daysAgoIso(10, 9, idx),
      payload: {
        id,
        name: drug.name,
        strength: drug.strength,
        form: drug.form,
        category: drug.form === 'supply' ? 'Supply' : 'Medicine',
        smallest_unit_name: drug.unit,
        low_stock_level: drug.low,
        active: true,
        units: [
          {
            id: smallestUnitId,
            name: drug.unit,
            size: 1,
            selling_price: drug.price,
            active: true,
          },
          {
            id: packUnitId,
            name: `${drug.packName} of ${drug.packSize}`,
            size: drug.packSize,
            selling_price: drug.price * drug.packSize,
            active: true,
          },
        ],
      },
    }
  })
  await pushBatch(admin, hospitalCode, [...serviceOps, ...drugOps], 'catalog')

  // 5. Receive stock + send pharmacy share as Storekeeper (real ops!)
  const deliveryDate = daysFromNowDate(-8)
  const receiveOp = {
    op_id: randomUUID(),
    type: 'stock.receive',
    device_id: devStore1.id,
    created_at: daysAgoIso(8, 10, 0),
    payload: {
      document_id: randomUUID(),
      supplier: 'Fako Medical Supplies',
      supplier_invoice: 'FMS-2214',
      doc_date: deliveryDate,
      note: 'Initial sample delivery',
      lines: drugRecords.map((d) => ({
        product_id: d.id,
        batch_id: d.batchId,
        movement_id: randomUUID(),
        batch_number: d.batch,
        expiry_date: d.expDate,
        quantity: d.storeQty + d.pharmQty,
        unit_cost: d.costPack,
        cost_unit_name: `${d.packName} of ${d.packSize}`,
        cost_unit_size: d.packSize,
      })),
    },
  }
  const transferOp = {
    op_id: randomUUID(),
    type: 'stock.transfer',
    device_id: devStore1.id,
    created_at: daysAgoIso(8, 11, 0),
    payload: {
      document_id: randomUUID(),
      direction: 'to_pharmacy',
      doc_date: deliveryDate,
      note: 'Stocking pharmacy shelves',
      lines: drugRecords.map((d) => ({
        product_id: d.id,
        batch_id: d.batchId,
        out_movement_id: randomUUID(),
        in_movement_id: randomUUID(),
        quantity: d.pharmQty,
        is_not_known: false,
      })),
    },
  }
  await pushBatch(store1, hospitalCode, [receiveOp, transferOp], 'stock')

  // 6. Create 30 patients as Cashier 1
  const patients = []
  const patientOps = SAMPLE_PATIENTS.map(
    ([full_name, sex, birth_date, phone], idx) => {
      const id = randomUUID()
      const patient_number = `P-${padNum(idx + 1)}`
      patients.push({ id, patient_number, full_name, sex, birth_date, phone })
      return {
        op_id: randomUUID(),
        type: 'patient.create',
        device_id: devCash1.id,
        created_at: daysAgoIso(7, 8, idx),
        payload: {
          id,
          patient_number,
          full_name,
          sex,
          birth_date,
          birth_date_is_estimated: false,
          is_unknown_patient: false,
          phone,
        },
      }
    },
  )
  await pushBatch(cashier1, hospitalCode, patientOps, 'patients')

  // 7. Create 40 visits over last 7 days up to today
  const methods = ['cash', 'mtn_momo', 'orange_money']
  const cash1Payments = []
  const cash2Payments = []
  const visitOps1 = []
  const visitOps2 = []
  const payOps1 = []
  const payOps2 = []
  const dispOps = []
  let r1 = 1
  let r2 = 1

  for (let i = 0; i < 40; i += 1) {
    const isToday = i >= 32
    const daysAgo = isToday ? 0 : 7 - Math.floor((i / 32) * 6)
    const hour = 8 + (i % 8)
    const openedAt = daysAgoIso(daysAgo, hour, (i * 7) % 55)
    const visitId = randomUUID()
    const visitNum = `V-${padNum(i + 1)}`
    const isWalkIn = i === 33
    const isEmergency = i === 34
    const isWaitingAtPharm = i === 35 || i === 36 || i === 37
    const useCash2 = i % 2 === 1 && !isWaitingAtPharm
    const dev = useCash2 ? devCash2 : devCash1
    const pt = isWalkIn ? null : patients[i % patients.length]

    const svc = serviceRecords[i % 12]
    const drug1 = drugRecords[i % 10]
    const drug2 = drugRecords[(i + 3) % 10]
    const items = []
    if (!isWalkIn) {
      items.push({
        id: randomUUID(),
        kind: 'service',
        service_id: svc.id,
        product_id: null,
        name: svc.name,
        unit_name: 'service',
        unit_size: 1,
        quantity: 1,
        unit_price: svc.price,
        amount: svc.price,
        given_at: null,
      })
    }
    const q1 = isEmergency ? 2 : 10
    const dItem1 = {
      id: randomUUID(),
      kind: 'product',
      service_id: null,
      product_id: drug1.id,
      name: `${drug1.name} ${drug1.strength}`,
      unit_name: drug1.unit,
      unit_size: 1,
      quantity: q1,
      unit_price: drug1.price,
      amount: drug1.price * q1,
      given_at: null,
    }
    items.push(dItem1)
    let dItem2 = null
    if (i % 3 === 0 || isWaitingAtPharm) {
      const q2 = 4
      dItem2 = {
        id: randomUUID(),
        kind: 'product',
        service_id: null,
        product_id: drug2.id,
        name: `${drug2.name} ${drug2.strength}`,
        unit_name: drug2.unit,
        unit_size: 1,
        quantity: q2,
        unit_price: drug2.price,
        amount: drug2.price * q2,
        given_at: null,
      }
      items.push(dItem2)
    }

    const total = items.reduce((s, it) => s + (it.amount ?? 0), 0)
    const vOp = {
      op_id: randomUUID(),
      type: 'visit.open',
      device_id: dev.id,
      created_at: openedAt,
      payload: {
        id: visitId,
        patient_id: pt ? pt.id : null,
        visit_number: visitNum,
        opened_at: openedAt,
        is_walk_in: isWalkIn,
        buyer_name: isWalkIn ? 'Walk-in Buyer' : null,
        is_emergency: isEmergency,
        items,
      },
    }
    if (useCash2) visitOps2.push(vOp)
    else visitOps1.push(vOp)

    // Payments: unpaid (38, 39), part-paid (10, 20, 30), paid otherwise
    let payAmt = total
    if (i === 38 || i === 39 || isEmergency) payAmt = 0
    else if (i === 10 || i === 20 || i === 30) payAmt = Math.floor(total / 2)

    if (payAmt > 0) {
      const pId = randomUUID()
      const method = methods[i % 3]
      const rNo = useCash2
        ? `R-${devCash2.device_number}-${padNum(r2++)}`
        : `R-${devCash1.device_number}-${padNum(r1++)}`
      const pOp = {
        op_id: randomUUID(),
        type: 'payment.record',
        device_id: dev.id,
        created_at: openedAt,
        payload: {
          id: pId,
          visit_id: visitId,
          receipt_number: rNo,
          kind: 'payment',
          method,
          amount: payAmt,
          reference: method === 'cash' ? null : `MOMO-${1000 + i}`,
          taken_at: openedAt,
        },
      }
      if (useCash2) {
        payOps2.push(pOp)
        cash2Payments.push({ id: pId, method, amount: payAmt })
      } else {
        payOps1.push(pOp)
        cash1Payments.push({ id: pId, method, amount: payAmt })
      }
    }

    // Dispense older paid visits (leave 35, 36, 37 waiting at pharmacy!)
    if (!isWaitingAtPharm && !isEmergency && i < 20) {
      const dispList = [
        {
          id: randomUUID(),
          bill_item_id: dItem1.id,
          quantity: dItem1.quantity,
          batches: [
            {
              batch_id: drug1.batchId,
              movement_id: randomUUID(),
              quantity: dItem1.quantity,
              is_not_known: false,
            },
          ],
        },
      ]
      if (dItem2) {
        dispList.push({
          id: randomUUID(),
          bill_item_id: dItem2.id,
          quantity: dItem2.quantity,
          batches: [
            {
              batch_id: drug2.batchId,
              movement_id: randomUUID(),
              quantity: dItem2.quantity,
              is_not_known: false,
            },
          ],
        })
      }
      dispOps.push({
        op_id: randomUUID(),
        type: 'dispense.record',
        device_id: devPharm1.id,
        created_at: openedAt,
        payload: {
          visit_id: visitId,
          given_at: openedAt,
          items: [],
          dispenses: dispList,
        },
      })
    }
  }

  await pushBatch(cashier1, hospitalCode, visitOps1, 'visits1')
  await pushBatch(cashier2, hospitalCode, visitOps2, 'visits2')
  await pushBatch(cashier1, hospitalCode, payOps1, 'payments1')
  await pushBatch(cashier2, hospitalCode, payOps2, 'payments2')
  await pushBatch(pharmacist1, hospitalCode, dispOps, 'dispenses')

  // 8. Close all sample payments so the cashier starts clean
  const makeCloseOp = (dev, payments) => {
    const cashSum = payments
      .filter((p) => p.method === 'cash')
      .reduce((s, p) => s + p.amount, 0)
    return {
      op_id: randomUUID(),
      type: 'cash.close',
      device_id: dev.id,
      created_at: new Date().toISOString(),
      payload: {
        id: randomUUID(),
        closed_at: new Date().toISOString(),
        counted_cash: cashSum,
        note: 'Sample data initial closing',
        payment_ids: payments.map((p) => p.id),
      },
    }
  }
  if (cash1Payments.length > 0) {
    await pushBatch(
      cashier1,
      hospitalCode,
      [makeCloseOp(devCash1, cash1Payments)],
      'close1',
    )
  }
  if (cash2Payments.length > 0) {
    await pushBatch(
      cashier2,
      hospitalCode,
      [makeCloseOp(devCash2, cash2Payments)],
      'close2',
    )
  }

  return {
    patients: patients.length,
    visits: 40,
    services: serviceRecords.length,
    drugs: drugRecords.length,
    paymentsClosed: cash1Payments.length + cash2Payments.length,
  }
}
