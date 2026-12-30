import { randomUUID } from 'node:crypto'
import {
  createE2eHospital,
  type E2eHospitalResult,
  makeE2eAdminClient,
} from './supabaseE2e.js'

/** Last day of the month that lies so many months from now. */
const endOfMonth = (months: number) => {
  const now = new Date()
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months + 1, 0),
  )
    .toISOString()
    .slice(0, 10)
}

interface SeedBatch {
  number: string
  expiry: string
  store: number
  pharmacy: number
}
interface SeedProduct {
  name: string
  strength: string
  form: string
  category: string
  price: number
  low: number
  barcode: string
  pack?: { name: string; size: number; barcode?: string }
  batches: SeedBatch[]
}

const product = (
  [name, strength, form, category, price, low, barcode]:
    [string, string, string, string, number, number, string],
  batches: Array<[string, number, number, number]>,
  pack?: SeedProduct['pack'],
): SeedProduct => ({
  name,
  strength,
  form,
  category,
  price,
  low,
  barcode,
  pack,
  batches: batches.map(([number, months, store, pharmacy]) => ({
    number,
    expiry: endOfMonth(months),
    store,
    pharmacy,
  })),
}) // prettier-ignore

/** The nine products of the approved stock page. Months are from today. */
const PRODUCTS = [
  product(['Paracetamol', '500 mg', 'tablet', 'Analgesics', 50, 100, '6201234567001'], [['PC-2604', 16, 640, 220], ['PC-2609', 21, 600, 100]], { name: 'pack', size: 100, barcode: '6201234567100' }),
  product(['Amoxicillin', '500 mg', 'capsule', 'Antibiotics', 100, 200, '6201234567018'], [['AM-2608', 20, 48, 120]], { name: 'pack', size: 100 }),
  product(['Ceftriaxone', '1 g', 'vial', 'Antibiotics', 1000, 20, '6201234567025'], [['CF-2602', 2, 86, 22]]),
  product(['Ibuprofen', '400 mg', 'tablet', 'Analgesics', 75, 100, '6201234567032'], [['IB-2610', 22, 640, 190]], { name: 'pack', size: 100 }),
  product(['Sterile gauze', '10 × 10 cm', 'pack', 'Medical supplies', 500, 20, '6201234567049'], [['GZ-2607', 19, 180, 42]]),
  product(['Syringe', '10 ml', 'piece', 'Medical supplies', 150, 10, '6201234567056'], [['SY-2605', 17, 0, 24]]),
  product(['IV giving set', 'Standard', 'piece', 'Medical supplies', 900, 10, '6201234567063'], [['IV-2602', 2, 72, 18]]),
  product(['Metronidazole', '500 mg', 'tablet', 'Antibiotics', 60, 100, '6201234567070'], [['MZ-2605', 17, 430, 85]]),
  product(['Normal saline', '500 ml', 'bottle', 'Fluids', 1200, 10, '6201234567087'], [['NS-2611', -1, 96, 28]]),
] as const // prettier-ignore

export interface StoreSeed {
  hosp: E2eHospitalResult
  productId: (name: string) => string
}

/**
 * A hospital with the products, requests and deliveries of the approved store
 * pictures. `opening` leaves out all stock, so everything needs a first count.
 */
export async function seedStoreHospital(
  short: string,
  { opening = false, more = 0 }: { opening?: boolean; more?: number } = {},
): Promise<StoreSeed> {
  const hosp = await createE2eHospital({
    code: `st-${short}-${randomUUID().slice(0, 6)}`,
    name: 'Palm Valley Test Hospital',
    shortName: 'Palm Valley Hospital',
    colour: 'teal',
    staffSpecs: [
      ['director1', 'Helen Mbua', 'admin'],
      ['store1', 'Jean Nfor', 'storekeeper'],
      ['pharmacist1', 'Esther Nkem', 'pharmacist'],
      ['accountant1', 'Linda Kome', 'accountant'],
    ].map(([username, full_name, role]) => ({
      username: username!,
      full_name: full_name!,
      roles: [role!],
      must_change_password: false,
    })),
  })
  const admin = makeE2eAdminClient()
  const staff = (name: string) =>
    hosp.staff.find((s) => s.username === name)!.staffId
  const at = (daysAgo: number, time: string) => {
    const day = new Date(Date.now() - daysAgo * 86_400_000)
      .toISOString()
      .slice(0, 10)
    const then = new Date(`${day}T${time}:00+01:00`).getTime()
    return new Date(Math.min(then, Date.now() - 60_000)).toISOString()
  }
  const by = (name: string, created_at = at(30, '08:00')) => ({
    clinic_id: hosp.clinicId,
    seq: 1,
    created_by: staff(name),
    created_at,
  })
  const put = async (table: string, rows: object[]) => {
    if (rows.length === 0) return
    const { error } = await admin.from(table).insert(rows)
    if (error) throw new Error(`${table}: ${error.message}`)
  }

  const list: SeedProduct[] = [
    ...PRODUCTS,
    ...Array.from({ length: more }, (_, n) => {
      const months = n < 6 ? 1 : n < 8 ? -2 : 24
      const store = n >= 8 && n < 12 ? 0 : n >= 12 && n < 23 ? 5 : 300
      return product(
        [`Test item ${String(n + 1).padStart(3, '0')}`, '', 'piece', 'Medical supplies', 100, 10, `62098${String(n).padStart(8, '0')}`],
        [[`TI-${n + 1}`, months, store, store === 5 ? 3 : 40]],
      ) // prettier-ignore
    }),
  ]
  const all = list.map((p) => ({
    ...p,
    id: randomUUID(),
    unitId: randomUUID(),
    packId: randomUUID(),
    batches: opening ? [] : p.batches.map((b) => ({ ...b, id: randomUUID() })),
  }))
  const named = (name: string) => all.find((p) => p.name === name)!

  await put(
    'products',
    all.map((p) => ({
      ...by('store1'),
      id: p.id,
      name: p.name,
      strength: p.strength || null,
      form: p.form,
      category: p.category,
      smallest_unit_name: p.form,
      low_stock_level: p.low,
      active: true,
    })),
  )
  await put(
    'product_units',
    all.flatMap((p) => [
      {
        ...by('store1'),
        id: p.unitId,
        product_id: p.id,
        name: p.form,
        size: 1,
        selling_price: p.price,
        active: true,
      },
      ...(p.pack
        ? [
            {
              ...by('store1'),
              id: p.packId,
              product_id: p.id,
              name: p.pack.name,
              size: p.pack.size,
              selling_price: null,
              active: true,
            },
          ]
        : []),
    ]),
  )
  const code = (product_id: string, unit_id: string, value: string) => ({
    ...by('store1'),
    id: randomUUID(),
    product_id,
    unit_id,
    code: value,
    active: true,
  })
  await put(
    'product_barcodes',
    all.flatMap((p) => [
      code(p.id, p.unitId, p.barcode),
      ...(p.pack?.barcode ? [code(p.id, p.packId, p.pack.barcode)] : []),
    ]),
  )
  const batches = all.flatMap((p) =>
    p.batches.map((b) => ({ ...b, product_id: p.id })),
  )
  await put(
    'batches',
    batches.map((b) => ({
      ...by('store1'),
      id: b.id,
      product_id: b.product_id,
      batch_number: b.number,
      expiry_date: b.expiry,
      is_not_known: false,
    })),
  )
  await put(
    'stock_levels',
    batches.flatMap((b) =>
      (['store', 'pharmacy'] as const).map((location) => ({
        ...by('store1'),
        id: randomUUID(),
        product_id: b.product_id,
        batch_id: b.id,
        location,
        quantity: b[location],
      })),
    ),
  )

  if (!opening) {
    const documents: object[] = []
    const movements: object[] = []
    const move = (
      when: string,
      who: string,
      kind: string,
      name: string,
      location: 'store' | 'pharmacy',
      quantity: number,
      document_id: string | null = null,
    ) =>
      movements.push({
        ...by(who, when),
        id: randomUUID(),
        product_id: named(name).id,
        batch_id: named(name).batches[0]!.id,
        location,
        quantity,
        kind,
        document_id,
      })
    // Every document has the same columns, as one insert needs.
    const paper = (when: string, id: string, more: object) =>
      documents.push({
        ...by('store1', when),
        id,
        doc_date: when.slice(0, 10),
        supplier: null,
        supplier_invoice: null,
        location: 'store',
        fixes_document_id: null,
        note: null,
        transfer_confirmed_at: null,
        transfer_confirmed_by: null,
        ...more,
      })

    const deliveries = [
      [1, '09:42', 'MedSupply Cameroon', 'INV-2026-1894', { Paracetamol: 1200, Amoxicillin: 500, 'Sterile gauze': 50 }],
      [2, '14:30', 'Central Medical Supply', 'CMS-11928', { Ibuprofen: 600, Metronidazole: 400 }],
      [4, '11:18', 'MedSupply Cameroon', 'INV-2026-1861', { Ceftriaxone: 100, 'IV giving set': 80, 'Normal saline': 90 }],
      [6, '08:55', 'HealthLink Distribution', 'HL-732', { Syringe: 60 }],
    ] as const // prettier-ignore
    for (const [days, time, supplier, supplier_invoice, lines] of deliveries) {
      const id = randomUUID()
      const when = at(days, time)
      paper(when, id, { kind: 'delivery', supplier, supplier_invoice })
      for (const [name, quantity] of Object.entries(lines)) {
        move(when, 'store1', 'delivery', name, 'store', quantity, id)
      }
      if (supplier_invoice === 'CMS-11928') {
        const fixId = randomUUID()
        const later = at(days, '16:05')
        paper(later, fixId, {
          kind: 'fix_delivery',
          fixes_document_id: id,
          note: 'Typed 600 instead of 590',
        })
        move(later, 'store1', 'fix_delivery', 'Ibuprofen', 'store', -10, fixId)
      }
    }
    const transferId = randomUUID()
    const sent = at(3, '14:06')
    paper(sent, transferId, {
      kind: 'transfer',
      location: 'pharmacy',
      transfer_confirmed_at: at(3, '14:14'),
      transfer_confirmed_by: staff('pharmacist1'),
    })
    move(sent, 'store1', 'transfer', 'Paracetamol', 'store', -100, transferId)
    move(sent, 'store1', 'transfer', 'Paracetamol', 'pharmacy', 100, transferId)
    await put('stock_documents', documents)
    await put('stock_movements', movements)

    const request = (
      minutes: number,
      lines: Record<string, number>,
      note: string | null,
    ) => {
      const asked = new Date(Date.now() - minutes * 60_000).toISOString()
      return {
        ...by('pharmacist1', asked),
        id: randomUUID(),
        asked_by: staff('pharmacist1'),
        asked_at: asked,
        lines: Object.entries(lines).map(([name, quantity]) => ({
          product_id: named(name).id,
          quantity,
        })),
        note,
        status: 'open',
      }
    }
    await put('stock_requests', [
      request(
        3,
        { Paracetamol: 100, Amoxicillin: 40, 'Sterile gauze': 20 },
        'Replenish the dispensing counter.',
      ),
      request(6, { Syringe: 50, Ibuprofen: 100 }, null),
    ])
  }

  const { error } = await admin
    .from('clinics')
    .update({ last_seq: 1 })
    .eq('id', hosp.clinicId)
  if (error) throw error
  return { hosp, productId: (name) => named(name).id }
}
