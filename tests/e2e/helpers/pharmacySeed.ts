import { randomUUID } from 'node:crypto'
import {
  createE2eHospital,
  type E2eHospitalResult,
  makeE2eAdminClient,
} from './supabaseE2e.js'

/** name, strength, unit, price, category, batch, expiry, in pharmacy, barcode */
const DRUGS = [
  ['Paracetamol', '500 mg', 'tablet', 100, 'Analgesics', 'PC-2604', '2028-04-30', 93, '6001234567892'],
  ['Amoxicillin', '500 mg', 'capsule', 250, 'Antibiotics', 'AM-2608', '2028-08-31', 43, '6001234567908'],
  ['Examination gloves', '', 'piece', 500, 'Medical supplies', 'GL-2609', '2029-09-30', 100, '6001234567915'],
  ['Syringe 5 ml', '', 'piece', 500, 'Medical supplies', 'SY-2611', '2029-11-30', 86, '6001234567922'],
  ['Sterile gauze', '', 'pack', 1000, 'Medical supplies', 'GZ-2607', '2028-07-31', 24, '6001234567939'],
  ['Syringe 10 ml', '', 'piece', 700, 'Medical supplies', 'SX-2612', '2029-12-31', 40, '6001234567946'],
  ['Cotton wool', '', 'pack', 1500, 'Medical supplies', 'CW-2605', '2029-05-31', 12, '6001234567953'],
] as const // prettier-ignore

export type SeedDrug = (typeof DRUGS)[number][0]

export interface PharmacySeed {
  hosp: E2eHospitalResult
  visits: Record<
    'unknown' | 'marie' | 'daniel' | 'paul' | 'walkIn' | 'olivia',
    string
  >
  productId: (name: SeedDrug) => string
}

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString()

/** A hospital with the patients, drugs and deliveries of the approved pictures. */
export async function seedPharmacyHospital(
  short: string,
): Promise<PharmacySeed> {
  const hosp = await createE2eHospital({
    code: `ph-${short}-${randomUUID().slice(0, 6)}`,
    name: 'Palm Valley Test Hospital',
    shortName: 'Palm Valley Hospital',
    colour: 'teal',
    staffSpecs: [
      ['director1', 'Helen Mbua', 'admin'],
      ['pharmacist1', 'Esther Nkem', 'pharmacist'],
      ['pharmacist2', 'Samuel Tabe', 'pharmacist'],
      ['cashier1', 'Grace Ndi', 'cashier'],
      ['store1', 'Peter Ewane', 'storekeeper'],
      ['both1', 'Ruth Eyong', 'cashier pharmacist'],
    ].map(([username, full_name, role]) => ({
      username: username!,
      full_name: full_name!,
      roles: role!.split(' '),
      must_change_password: false,
    })),
  })
  const admin = makeE2eAdminClient()
  const staff = (name: string) =>
    hosp.staff.find((s) => s.username === name)!.staffId
  const base = { clinic_id: hosp.clinicId, seq: 1 }
  const by = (name: string, created_at = minutesAgo(600)) => ({
    ...base,
    created_by: staff(name),
    created_at,
  })
  const put = async (table: string, rows: object[]) => {
    const { error } = await admin.from(table).insert(rows)
    if (error) throw new Error(`${table}: ${error.message}`)
  }

  const products = new Map(
    DRUGS.map((d) => [
      d[0] as string,
      { id: randomUUID(), unitId: randomUUID(), batchId: randomUUID(), row: d },
    ]),
  )
  const drug = (name: SeedDrug) => products.get(name)!
  const all = [...products.values()]
  await put(
    'products',
    all.map(({ id, row }) => ({
      ...by('store1'),
      id,
      name: row[0],
      strength: row[1] || null,
      form: row[2],
      category: row[4],
      smallest_unit_name: row[2],
      low_stock_level: 5,
      active: true,
    })),
  )
  await put(
    'product_units',
    all.map(({ id, unitId, row }) => ({
      ...by('store1'),
      id: unitId,
      product_id: id,
      name: row[2],
      size: 1,
      selling_price: row[3],
      active: true,
    })),
  )
  await put(
    'product_barcodes',
    all.map(({ id, unitId, row }) => ({
      ...by('store1'),
      id: randomUUID(),
      product_id: id,
      unit_id: unitId,
      code: row[8],
      active: true,
    })),
  )
  await put(
    'batches',
    all.map(({ id, batchId, row }) => ({
      ...by('store1'),
      id: batchId,
      product_id: id,
      batch_number: row[5],
      expiry_date: row[6],
      is_not_known: false,
    })),
  )
  await put(
    'stock_levels',
    all.flatMap(({ id, batchId, row }) =>
      (['pharmacy', 'store'] as const).map((location) => ({
        ...by('store1'),
        id: randomUUID(),
        product_id: id,
        batch_id: batchId,
        location,
        quantity: location === 'pharmacy' ? row[7] : 500,
      })),
    ),
  )
  const roomId = randomUUID()
  const consultId = randomUUID()
  await put('services', [
    {
      ...by('director1'),
      id: roomId,
      name: 'Ward B',
      category: 'room',
      price: 5000,
      active: true,
    },
    {
      ...by('director1'),
      id: consultId,
      name: 'Consultation',
      category: 'consultation',
      price: 7500,
      active: true,
    },
  ])
  const deviceId = randomUUID()
  await put('devices', [
    {
      ...base,
      id: deviceId,
      device_number: 90,
      label: 'Cashier 1',
      department: 'cashier',
    },
  ])

  const visits = {} as PharmacySeed['visits']
  const patients: object[] = []
  const visitRows: object[] = []
  const items: object[] = []
  const payments: object[] = []
  const dispenses: object[] = []
  const movements: object[] = []

  const add = (
    key: keyof PharmacySeed['visits'],
    p: {
      n: number
      name: string | null
      sex?: string
      born?: string
      patientNumber?: string
      visit?: object
      minutes: number
      drugs: Array<[SeedDrug, number, 'given'?]>
      consult?: boolean
      paid?: number
      receipt?: string
    },
  ) => {
    const visitId = randomUUID()
    visits[key] = visitId
    const at = minutesAgo(p.minutes)
    const patientId = p.name === null ? null : randomUUID()
    if (patientId) {
      patients.push({
        ...by('cashier1', at),
        id: patientId,
        patient_number: p.patientNumber,
        full_name: p.name,
        sex: p.sex ?? 'unknown',
        birth_date: p.born ?? null,
        is_unknown_patient: p.name === 'Unknown patient',
      })
    }
    visitRows.push({
      ...by('cashier1', at),
      id: visitId,
      patient_id: patientId,
      visit_number: `B-2601${p.n}`,
      opened_at: at,
      is_walk_in: patientId === null,
      is_emergency: false,
      ...p.visit,
    })
    if (p.consult) {
      items.push({
        ...by('cashier1', at),
        id: randomUUID(),
        visit_id: visitId,
        kind: 'service',
        service_id: consultId,
        name: 'Consultation',
        unit_name: 'visit',
        unit_size: 1,
        quantity: 1,
        unit_price: 7500,
        amount: 7500,
      })
    }
    for (const [line, [name, quantity, given]] of p.drugs.entries()) {
      const { id, batchId, row } = drug(name)
      const itemId = randomUUID()
      items.push({
        ...by('cashier1', new Date(Date.parse(at) + line * 1000).toISOString()),
        id: itemId,
        visit_id: visitId,
        kind: 'product',
        product_id: id,
        name: [row[0], row[1]].filter(Boolean).join(' '),
        unit_name: row[2],
        unit_size: 1,
        quantity,
        unit_price: row[3],
        amount: row[3] * quantity,
        given_at: given ? at : null,
      })
      if (!given) continue
      const dispenseId = randomUUID()
      dispenses.push({
        ...by('pharmacist1', at),
        id: dispenseId,
        visit_id: visitId,
        bill_item_id: itemId,
        quantity,
        kind: 'dispense',
        given_at: at,
      })
      movements.push({
        ...by('pharmacist1', at),
        id: randomUUID(),
        product_id: id,
        batch_id: batchId,
        location: 'pharmacy',
        quantity: -quantity,
        kind: 'dispense',
        dispense_id: dispenseId,
      })
    }
    if (p.paid) {
      payments.push({
        ...by('cashier1', minutesAgo(p.minutes - 1)),
        id: randomUUID(),
        visit_id: visitId,
        receipt_number: p.receipt,
        kind: 'payment',
        method: 'cash',
        amount: p.paid,
        taken_at: minutesAgo(p.minutes - 1),
        device_id: deviceId,
      })
    }
  }

  const given: Array<[SeedDrug, number, 'given']> = [
    ['Syringe 10 ml', 2, 'given'],
    ['Cotton wool', 1, 'given'],
  ]
  add('unknown', {
    n: 42,
    name: 'Unknown patient',
    patientNumber: 'P-002190',
    visit: { is_emergency: true },
    minutes: 5,
    drugs: [
      ['Sterile gauze', 1],
      ['Paracetamol', 2],
    ],
  })
  add('marie', {
    n: 41,
    name: 'Marie Tchoumi',
    sex: 'female',
    born: `${new Date().getFullYear() - 36}-01-10`,
    patientNumber: 'P-002146',
    minutes: 8,
    consult: true,
    drugs: [
      ['Paracetamol', 10],
      ['Amoxicillin', 6],
      ['Sterile gauze', 2],
      ...given,
    ],
    paid: 14900,
    receipt: 'RC-004217',
  })
  add('daniel', {
    n: 39,
    name: 'Daniel Meka',
    sex: 'male',
    born: `${new Date().getFullYear() - 51}-01-10`,
    patientNumber: 'P-002184',
    visit: { admitted_at: minutesAgo(200), room_charge_rule: 'per_night' },
    minutes: 16,
    drugs: [['Sterile gauze', 2], ...given],
  })
  add('paul', {
    n: 38,
    name: 'Paul Njoya',
    sex: 'male',
    born: `${new Date().getFullYear() - 44}-01-10`,
    patientNumber: 'P-002150',
    minutes: 22,
    consult: true,
    drugs: [
      ['Paracetamol', 6],
      ['Amoxicillin', 4],
    ],
    paid: 5000,
    receipt: 'RC-004216',
  })
  add('walkIn', {
    n: 40,
    name: null,
    minutes: 15,
    drugs: [
      ['Paracetamol', 4],
      ['Cotton wool', 1],
    ],
  })
  add('olivia', {
    n: 37,
    name: 'Olivia Nsame',
    sex: 'female',
    born: `${new Date().getFullYear() - 27}-01-10`,
    patientNumber: 'P-002195',
    minutes: 30,
    drugs: [['Amoxicillin', 10]],
  })
  await put('patients', patients)
  await put('visits', visitRows)
  await put('bill_items', items)
  await put('payments', payments)
  await put('dispenses', dispenses)
  await put('bed_stays', [
    {
      ...by('cashier1'),
      id: randomUUID(),
      visit_id: visits.daniel,
      room_service_id: roomId,
      bed_label: 'Bed 4',
      price_per_night: 5000,
      started_at: minutesAgo(200),
    },
  ])

  const documentId = randomUUID()
  const sentAt = minutesAgo(50)
  await put('stock_documents', [
    {
      ...by('store1', sentAt),
      id: documentId,
      kind: 'transfer',
      doc_date: sentAt.slice(0, 10),
      location: 'pharmacy',
    },
  ])
  for (const [name, quantity] of [
    ['Paracetamol', 200],
    ['Syringe 5 ml', 50],
  ] as const) {
    for (const [location, sign] of [
      ['store', -1],
      ['pharmacy', 1],
    ] as const) {
      movements.push({
        ...by('store1', sentAt),
        id: randomUUID(),
        product_id: drug(name).id,
        batch_id: drug(name).batchId,
        location,
        quantity: sign * quantity,
        kind: 'transfer',
        document_id: documentId,
      })
    }
  }
  await put('stock_movements', movements)
  await put('stock_requests', [
    {
      ...by('pharmacist1', minutesAgo(35)),
      id: randomUUID(),
      asked_by: staff('pharmacist1'),
      asked_at: minutesAgo(35),
      lines: [{ product_id: drug('Amoxicillin').id, quantity: 100 }],
      note: 'For the weekend.',
      status: 'open',
    },
  ])
  const { error } = await admin
    .from('clinics')
    .update({ last_seq: 1 })
    .eq('id', hosp.clinicId)
  if (error) throw error
  return { hosp, visits, productId: (name) => drug(name).id }
}
