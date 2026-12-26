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
  const maxMs = Date.now() - 5 * 60_000
  const d = new Date(Date.now() - daysAgo * 86_400_000)
  d.setUTCHours(hour, minute, 0, 0)
  if (d.getTime() > maxMs) {
    // Keep today's sample timestamps strictly in the past (before now)
    const offsetMin = 10 + ((hour * 13 + minute) % 180)
    return new Date(Math.max(0, maxMs - offsetMin * 60_000)).toISOString()
  }
  return d.toISOString()
}

function daysAgoDate(daysAgo) {
  return new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)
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
  { username: 'accountant1', full_name: 'Claudine Mba', roles: ['accountant'] },
  { username: 'treasurer1', full_name: 'Henriette Fon', roles: ['treasurer'] },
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
  // Core 22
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
    storeQty: 2200,
    pharmQty: 600,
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
    storeQty: 1800,
    pharmQty: 500,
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
    storeQty: 160,
    pharmQty: 60,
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
    storeQty: 120,
    pharmQty: 40,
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
    storeQty: 1200,
    pharmQty: 400,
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
    storeQty: 1400,
    pharmQty: 400,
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
    storeQty: 900,
    pharmQty: 300,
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
    storeQty: 260,
    pharmQty: 100,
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
    storeQty: 140,
    pharmQty: 50,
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
    storeQty: 120,
    pharmQty: 40,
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
    storeQty: 600,
    pharmQty: 200,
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
    storeQty: 50,
    pharmQty: 20,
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
    storeQty: 70,
    pharmQty: 25,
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
    storeQty: 120,
    pharmQty: 40,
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
    pharmQty: 15,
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
    pharmQty: 12,
    batch: 'TT5501',
    expMonths: 11,
  },
  {
    name: 'Gloves, examination',
    strength: 'medium',
    form: 'supply',
    unit: 'piece',
    packName: 'Box',
    packSize: 10,
    price: 50,
    costPack: 350,
    noPackPrice: true,
    low: 300,
    storeQty: 1500,
    pharmQty: 400,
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
    storeQty: 220,
    pharmQty: 60,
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
    storeQty: 700,
    pharmQty: 250,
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
    pharmQty: 10,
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
    storeQty: 140,
    pharmQty: 40,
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
  // 38 more (60 total)
  {
    name: 'Amoxicillin-clavulanate',
    strength: '625 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 20,
    price: 350,
    costPack: 4200,
    low: 40,
    storeQty: 120,
    pharmQty: 40,
    batch: 'AC1201',
    expMonths: 15,
  },
  {
    name: 'Metformin',
    strength: '500 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 50,
    costPack: 2000,
    low: 200,
    storeQty: 800,
    pharmQty: 200,
    batch: 'MF2304',
    expMonths: 18,
  },
  {
    name: 'Amlodipine',
    strength: '5 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 75,
    costPack: 2600,
    low: 150,
    storeQty: 600,
    pharmQty: 150,
    batch: 'AD3408',
    expMonths: 16,
  },
  {
    name: 'Losartan',
    strength: '50 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 30,
    price: 150,
    costPack: 2100,
    low: 60,
    storeQty: 240,
    pharmQty: 60,
    batch: 'LS4509',
    expMonths: 14,
  },
  {
    name: 'Furosemide',
    strength: '40 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 50,
    costPack: 1800,
    low: 100,
    storeQty: 400,
    pharmQty: 100,
    batch: 'FR5612',
    expMonths: 20,
  },
  {
    name: 'Furosemide injection',
    strength: '20 mg/2 ml',
    form: 'injection',
    unit: 'ampoule',
    packName: 'Box',
    packSize: 10,
    price: 400,
    costPack: 1900,
    low: 20,
    storeQty: 60,
    pharmQty: 20,
    batch: 'FI5619',
    expMonths: 13,
  },
  {
    name: 'Dexamethasone',
    strength: '4 mg/ml',
    form: 'injection',
    unit: 'ampoule',
    packName: 'Box',
    packSize: 10,
    price: 400,
    costPack: 1700,
    low: 20,
    storeQty: 80,
    pharmQty: 25,
    batch: 'DX6721',
    expMonths: 17,
  },
  {
    name: 'Hydrocortisone',
    strength: '100 mg',
    form: 'injection',
    unit: 'vial',
    packName: 'Box',
    packSize: 10,
    price: 1200,
    costPack: 6500,
    low: 15,
    storeQty: 50,
    pharmQty: 15,
    batch: 'HC7822',
    expMonths: 15,
  },
  {
    name: 'Gentamicin',
    strength: '80 mg/2 ml',
    form: 'injection',
    unit: 'ampoule',
    packName: 'Box',
    packSize: 10,
    price: 300,
    costPack: 1400,
    low: 30,
    storeQty: 40,
    pharmQty: 15,
    batch: 'GN8923',
    expMonths: 2,
  },
  {
    name: 'Metronidazole infusion',
    strength: '500 mg/100 ml',
    form: 'infusion',
    unit: 'bottle',
    packName: 'Carton',
    packSize: 20,
    price: 800,
    costPack: 8500,
    low: 20,
    storeQty: 100,
    pharmQty: 30,
    batch: 'MI9024',
    expMonths: 12,
  },
  {
    name: 'Glucose 5%',
    strength: '500 ml',
    form: 'infusion',
    unit: 'bottle',
    packName: 'Carton',
    packSize: 20,
    price: 1000,
    costPack: 10500,
    low: 20,
    storeQty: 80,
    pharmQty: 25,
    batch: 'G51025',
    expMonths: 14,
  },
  {
    name: 'Glucose 50%',
    strength: '20 ml',
    form: 'injection',
    unit: 'ampoule',
    packName: 'Box',
    packSize: 10,
    price: 500,
    costPack: 2400,
    low: 15,
    storeQty: 50,
    pharmQty: 15,
    batch: 'G50126',
    expMonths: 16,
  },
  {
    name: 'Oxytocin',
    strength: '10 IU/ml',
    form: 'injection',
    unit: 'ampoule',
    packName: 'Box',
    packSize: 10,
    price: 600,
    costPack: 3100,
    low: 20,
    storeQty: 60,
    pharmQty: 20,
    batch: 'OX1127',
    expMonths: 11,
  },
  {
    name: 'Magnesium sulfate',
    strength: '5 g/10 ml',
    form: 'injection',
    unit: 'ampoule',
    packName: 'Box',
    packSize: 10,
    price: 1000,
    costPack: 5000,
    low: 10,
    storeQty: 30,
    pharmQty: 10,
    batch: 'MS1228',
    expMonths: 19,
  },
  {
    name: 'Paracetamol syrup',
    strength: '120 mg/5 ml',
    form: 'syrup',
    unit: 'bottle',
    packName: 'Carton',
    packSize: 20,
    price: 1000,
    costPack: 11000,
    low: 30,
    storeQty: 12,
    pharmQty: 8,
    batch: 'PS1329',
    expMonths: 10,
  },
  {
    name: 'Amoxicillin syrup',
    strength: '250 mg/5 ml',
    form: 'syrup',
    unit: 'bottle',
    packName: 'Carton',
    packSize: 20,
    price: 1500,
    costPack: 16000,
    low: 20,
    storeQty: 60,
    pharmQty: 20,
    batch: 'AS1430',
    expMonths: 12,
  },
  {
    name: 'Albendazole',
    strength: '400 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 50,
    price: 200,
    costPack: 4500,
    low: 40,
    storeQty: 200,
    pharmQty: 60,
    batch: 'AB1531',
    expMonths: 22,
  },
  {
    name: 'Folic acid',
    strength: '5 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 25,
    costPack: 900,
    low: 200,
    storeQty: 900,
    pharmQty: 250,
    batch: 'FA1632',
    expMonths: 24,
  },
  {
    name: 'Ferrous sulfate',
    strength: '200 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 25,
    costPack: 1000,
    low: 200,
    storeQty: 800,
    pharmQty: 200,
    batch: 'FS1733',
    expMonths: 24,
  },
  {
    name: 'Prednisolone',
    strength: '5 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 50,
    costPack: 1500,
    low: 100,
    storeQty: 400,
    pharmQty: 100,
    batch: 'PR1834',
    expMonths: 15,
  },
  {
    name: 'Cetirizine',
    strength: '10 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 50,
    costPack: 1600,
    low: 100,
    storeQty: 300,
    pharmQty: 80,
    batch: 'CT1935',
    expMonths: 18,
  },
  {
    name: 'Promethazine',
    strength: '25 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 50,
    costPack: 1700,
    low: 100,
    storeQty: 300,
    pharmQty: 80,
    batch: 'PM2036',
    expMonths: 16,
  },
  {
    name: 'Metoclopramide',
    strength: '10 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 50,
    costPack: 1500,
    low: 100,
    storeQty: 250,
    pharmQty: 70,
    batch: 'MC2137',
    expMonths: 14,
  },
  {
    name: 'Hyoscine butylbromide',
    strength: '10 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 100,
    costPack: 3200,
    low: 80,
    storeQty: 250,
    pharmQty: 70,
    batch: 'HB2238',
    expMonths: 13,
  },
  {
    name: 'Tramadol',
    strength: '50 mg',
    form: 'capsule',
    unit: 'capsule',
    packName: 'Box',
    packSize: 100,
    price: 150,
    costPack: 6000,
    low: 50,
    storeQty: 200,
    pharmQty: 50,
    batch: 'TM2339',
    expMonths: 12,
  },
  {
    name: 'Lidocaine 2%',
    strength: '20 ml',
    form: 'injection',
    unit: 'vial',
    packName: 'Box',
    packSize: 10,
    price: 1200,
    costPack: 5800,
    low: 10,
    storeQty: 40,
    pharmQty: 12,
    batch: 'LD2440',
    expMonths: 17,
  },
  {
    name: 'Povidone iodine',
    strength: '125 ml',
    form: 'solution',
    unit: 'bottle',
    packName: 'Pack',
    packSize: 10,
    price: 1200,
    costPack: 6500,
    low: 10,
    storeQty: 30,
    pharmQty: 10,
    batch: 'PI2541',
    expMonths: 20,
  },
  {
    name: 'Alcohol 70%',
    strength: '500 ml',
    form: 'solution',
    unit: 'bottle',
    packName: 'Carton',
    packSize: 12,
    price: 1500,
    costPack: 9000,
    low: 12,
    storeQty: 36,
    pharmQty: 12,
    batch: 'AL2642',
    expMonths: 24,
  },
  {
    name: 'Gauze bandage',
    strength: '10 cm',
    form: 'supply',
    unit: 'roll',
    packName: 'Pack',
    packSize: 20,
    price: 250,
    costPack: 2400,
    low: 30,
    storeQty: 120,
    pharmQty: 40,
    batch: 'GZ2743',
    expMonths: 36,
  },
  {
    name: 'Plaster tape',
    strength: '5 cm',
    form: 'supply',
    unit: 'roll',
    packName: 'Box',
    packSize: 12,
    price: 750,
    costPack: 4800,
    low: 10,
    storeQty: 36,
    pharmQty: 12,
    batch: 'PL2844',
    expMonths: 30,
  },
  {
    name: 'IV giving set',
    strength: 'adult',
    form: 'supply',
    unit: 'piece',
    packName: 'Pack',
    packSize: 50,
    price: 500,
    costPack: 10000,
    low: 40,
    storeQty: 150,
    pharmQty: 50,
    batch: 'IV2945',
    expMonths: 30,
  },
  {
    name: 'Cannula 20G',
    strength: '20G',
    form: 'supply',
    unit: 'piece',
    packName: 'Box',
    packSize: 50,
    price: 400,
    costPack: 8500,
    low: 40,
    storeQty: 150,
    pharmQty: 50,
    batch: 'CN3046',
    expMonths: 30,
  },
  {
    name: 'Vitamin B complex',
    strength: '100 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 25,
    costPack: 1000,
    low: 100,
    storeQty: 400,
    pharmQty: 100,
    batch: 'VB3147',
    expMonths: 22,
  },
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
  {
    name: 'Chloroquine',
    strength: '250 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 50,
    costPack: null,
    low: 50,
    storeQty: 40,
    pharmQty: 10,
    batch: 'CQ8810',
    expMonths: 10,
  },
  {
    name: 'Mebendazole',
    strength: '100 mg',
    form: 'tablet',
    unit: 'tablet',
    packName: 'Box',
    packSize: 100,
    price: 50,
    costPack: 1800,
    low: 40,
    storeQty: 0,
    pharmQty: 0,
    batch: 'MB5540',
    expMonths: 12,
  },
]

const FIRST_NAMES_F = [
  'Florence',
  'Aïssatou',
  'Mireille',
  'Beatrice',
  'Nadia',
  'Clarisse',
  'Esther',
  'Hortense',
  'Carole',
  'Sylvie',
  'Madeleine',
  'Rose-Marie',
  'Juliette',
  'Sandrine',
  'Aminatou',
  'Josephine',
  'Mercy',
  'Brenda',
  'Grace',
  'Viviane',
  'Christine',
  'Delphine',
  'Nathalie',
  'Patience',
  'Yvonne',
  'Rachel',
  'Solange',
  'Fadimatou',
  'Celine',
  'Bertha',
]
const FIRST_NAMES_M = [
  'Emmanuel',
  'Peter',
  'Samuel',
  'Jean-Claude',
  'Patrick',
  'Oumarou',
  'Victor',
  'Ibrahim',
  'Lionel',
  'Francis',
  'Kevin',
  'Boubakar',
  'Georges',
  'Eric',
  'Joseph',
  'Pascal',
  'Hassan',
  'David',
  'Alain',
  'Benoît',
  'Martin',
  'Thierry',
  'Christian',
  'Sébastien',
  'Yannick',
  'Abdoulaye',
  'François',
  'Gilbert',
  'Richard',
  'Paul',
]
const LAST_NAMES = [
  'Mokube Enanga',
  'Tita Fon',
  'Njoh Elangwe',
  'Bello',
  'Nguefack',
  'Eko Nkongho',
  'Ashu Agbor',
  'Mbia',
  'Fouda',
  'Ewome',
  'Tchoumi',
  'Hamadou',
  'Mbarga',
  'Tabe',
  'Eyenga',
  'Musa',
  'Ndamukong',
  'Kamga',
  'Abena',
  'Ayuk Oben',
  'Ngo Bikoi',
  'Fotso',
  'Etoundi',
  'Siddiki',
  'Mpondo',
  'Nkeng',
  'Biyiti',
  'Che',
  'Garba',
  'Ndi',
  'Mbella Ngoh',
  'Achu Tabe',
  'Ebong Nfor',
  'Oumarou',
  'Ngo Bassong',
  'Tanyi',
  'Fokou',
  'Enow',
  'Ndive',
  'Tabi',
]

function buildSamplePatients(count = 150) {
  const out = []
  for (let i = 0; i < count; i++) {
    const isFemale = i % 2 === 0
    const first = isFemale
      ? FIRST_NAMES_F[i % FIRST_NAMES_F.length]
      : FIRST_NAMES_M[i % FIRST_NAMES_M.length]
    const last = LAST_NAMES[(i * 7 + Math.floor(i / 3)) % LAST_NAMES.length]
    const year = 1955 + ((i * 11) % 62)
    const month = padNum(((i * 5) % 12) + 1, 2)
    const day = padNum(((i * 9) % 28) + 1, 2)
    const prefix = ['670', '677', '695', '655', '674', '699'][i % 6]
    const phone = `${prefix}${padNum(100000 + ((i * 7919) % 899999), 6)}`
    out.push([
      `${first} ${last}`,
      isFemale ? 'female' : 'male',
      `${year}-${month}-${day}`,
      phone,
    ])
  }
  return out
}

export const SAMPLE_PATIENTS = buildSamplePatients(150)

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
  const accountant1 = credentialsByUsername.accountant1
    ? await signInAs(
        createPublishableClient,
        config,
        hospitalCode,
        'accountant1',
        credentialsByUsername.accountant1,
      )
    : null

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

  const serviceRecords = []
  const serviceOps = SAMPLE_SERVICES.map((svc, idx) => {
    const id = randomUUID()
    serviceRecords.push({ id, ...svc })
    return {
      op_id: randomUUID(),
      type: 'service.save',
      device_id: devStore1.id,
      created_at: daysAgoIso(45, 8, idx),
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
    const expDate = monthsFromNowEndIso(drug.expMonths)
    const batchId = computeBatchId(clinicId, id, drug.batch, expDate, false)
    const isUnpricedProduct = idx === 59
    const boostPharm = idx < 12 ? 600 : 0
    const pharmQty = drug.pharmQty + boostPharm
    const storeQty = drug.storeQty
    drugRecords.push({
      id,
      smallestUnitId,
      packUnitId,
      batchId,
      expDate,
      ...drug,
      pharmQty,
      storeQty,
    })
    return {
      op_id: randomUUID(),
      type: 'product.save',
      device_id: devStore1.id,
      created_at: daysAgoIso(45, 9, idx),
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
            selling_price: isUnpricedProduct ? null : drug.price,
            active: true,
          },
          {
            id: packUnitId,
            name: `${drug.packName} of ${drug.packSize}`,
            size: drug.packSize,
            selling_price:
              isUnpricedProduct || drug.noPackPrice
                ? null
                : drug.price * drug.packSize,
            active: true,
          },
        ],
      },
    }
  })
  await pushBatch(admin, hospitalCode, [...serviceOps, ...drugOps], 'catalog')

  // 5 sample barcodes (including Gloves box of 10 w/o box price & Amoxicillin capsule box of 100 w/ box price)
  const barcodeSpecs = [
    { idx: 16, code: '03700012345676', unitKind: 'pack' }, // Gloves, box of 10 (no box price)
    { idx: 1, code: '03700012345683', unitKind: 'pack' }, // Amoxicillin 500 mg capsule, box of 100 (has box price)
    { idx: 0, code: '03700012345690', unitKind: 'pack' }, // Paracetamol 500 mg
    { idx: 2, code: '03700012345706', unitKind: 'pack' }, // Artemether-lumefantrine
    { idx: 7, code: '03700012345713', unitKind: 'pack' }, // Oral rehydration salts
  ]
  const barcodes = []
  const barcodeOps = barcodeSpecs.map((spec) => {
    const d = drugRecords[spec.idx]
    const unitId = spec.unitKind === 'pack' ? d.packUnitId : d.smallestUnitId
    barcodes.push({
      name: `${d.name} ${d.strength} (${d.packName} of ${d.packSize})`,
      code: spec.code,
    })
    return {
      op_id: randomUUID(),
      type: 'barcode.link',
      device_id: devStore1.id,
      created_at: daysAgoIso(44, 9, 0),
      payload: {
        id: randomUUID(),
        product_id: d.id,
        unit_id: unitId,
        code: spec.code,
        active: true,
      },
    }
  })
  await pushBatch(admin, hospitalCode, barcodeOps, 'barcodes')

  const stockedDrugs = drugRecords.filter((d) => d.storeQty + d.pharmQty > 0)
  const deliveryDate1 = daysAgoDate(43)
  const receiveOp = {
    op_id: randomUUID(),
    type: 'stock.receive',
    device_id: devStore1.id,
    created_at: daysAgoIso(43, 10, 0),
    payload: {
      document_id: randomUUID(),
      supplier: 'Fako Medical Supplies',
      supplier_invoice: 'FMS-2214',
      doc_date: deliveryDate1,
      note: 'Initial 6-week sample delivery',
      lines: stockedDrugs.map((d) => ({
        product_id: d.id,
        batch_id: d.batchId,
        movement_id: randomUUID(),
        batch_number: d.batch,
        expiry_date: d.expDate,
        quantity: d.storeQty + d.pharmQty,
        unit_cost: d.costPack,
        cost_unit_name:
          d.costPack === null ? null : `${d.packName} of ${d.packSize}`,
        cost_unit_size: d.costPack === null ? null : d.packSize,
      })),
    },
  }
  const transferOp = {
    op_id: randomUUID(),
    type: 'stock.transfer',
    device_id: devStore1.id,
    created_at: daysAgoIso(43, 11, 0),
    payload: {
      document_id: randomUUID(),
      direction: 'to_pharmacy',
      doc_date: deliveryDate1,
      note: 'Stocking pharmacy shelves',
      lines: stockedDrugs
        .filter((d) => d.pharmQty > 0)
        .map((d) => ({
          product_id: d.id,
          batch_id: d.batchId,
          out_movement_id: randomUUID(),
          in_movement_id: randomUUID(),
          quantity: d.pharmQty,
          is_not_known: false,
        })),
    },
  }
  const giveOp = {
    op_id: randomUUID(),
    type: 'stock.give',
    device_id: devStore1.id,
    created_at: daysAgoIso(12, 10, 30),
    payload: {
      document_id: randomUUID(),
      department: 'laboratory',
      taken_by: 'Lab Tech Samuel',
      doc_date: daysAgoDate(12),
      note: 'Weekly lab supplies',
      lines: [
        {
          product_id: drugRecords[16].id,
          batch_id: drugRecords[16].batchId,
          movement_id: randomUUID(),
          quantity: 50,
          is_not_known: false,
        },
      ],
    },
  }
  const removeOp = {
    op_id: randomUUID(),
    type: 'stock.remove',
    device_id: devStore1.id,
    created_at: daysAgoIso(6, 14, 0),
    payload: {
      document_id: randomUUID(),
      movement_id: randomUUID(),
      product_id: drugRecords[13].id,
      batch_id: drugRecords[13].batchId,
      location: 'store',
      quantity: 3,
      reason: 'damaged',
      doc_date: daysAgoDate(6),
      note: 'Broken vials in transit',
    },
  }
  const countDrug = drugRecords[2]
  const countOp = {
    op_id: randomUUID(),
    type: 'stock.count',
    device_id: devStore1.id,
    created_at: daysAgoIso(4, 15, 0),
    payload: {
      document_id: randomUUID(),
      location: 'pharmacy',
      doc_date: daysAgoDate(4),
      note: 'Routine spot count',
      lines: [
        {
          product_id: countDrug.id,
          batch_id: countDrug.batchId,
          batch_number: countDrug.batch,
          expiry_date: countDrug.expDate,
          movement_id: randomUUID(),
          expected_quantity: countDrug.pharmQty,
          first_counted_quantity: Math.max(0, countDrug.pharmQty - 2),
          counted_quantity: Math.max(0, countDrug.pharmQty - 2),
          reason: 'given_without_record',
          is_not_known: false,
        },
      ],
    },
  }
  const lostOp = {
    op_id: randomUUID(),
    type: 'stock.remove',
    device_id: devStore1.id,
    created_at: daysAgoIso(3, 16, 0),
    payload: {
      document_id: randomUUID(),
      movement_id: randomUUID(),
      product_id: drugRecords[0].id,
      batch_id: drugRecords[0].batchId,
      location: 'store',
      quantity: 5,
      reason: 'lost',
      doc_date: daysAgoDate(3),
      note: 'Missing after weekend clinic',
    },
  }
  // Extra second batch in pharmacy for Gloves (16) and Amoxicillin (1)
  const gloves = drugRecords[16]
  const amox = drugRecords[1]
  const extraBatches = [
    { d: gloves, batch: 'GLV-B2', exp: monthsFromNowEndIso(20), qty: 50 },
    { d: amox, batch: 'AMX-B2', exp: monthsFromNowEndIso(18), qty: 200 },
  ]
  const extraDeliveryDocId = randomUUID()
  const extraTransferDocId = randomUUID()
  const extraGlovesBatchId = computeBatchId(
    clinicId,
    gloves.id,
    'GLV-B2',
    extraBatches[0].exp,
    false,
  )
  const extraAmoxBatchId = computeBatchId(
    clinicId,
    amox.id,
    'AMX-B2',
    extraBatches[1].exp,
    false,
  )
  const extraBatchOps = [
    {
      op_id: randomUUID(),
      type: 'stock.receive',
      device_id: devStore1.id,
      created_at: daysAgoIso(10, 10, 0),
      payload: {
        document_id: extraDeliveryDocId,
        supplier: 'CENAME',
        supplier_invoice: 'CEN-4012',
        doc_date: daysAgoDate(10),
        note: 'Second batch delivery',
        lines: extraBatches.map((eb) => {
          const bid = computeBatchId(clinicId, eb.d.id, eb.batch, eb.exp, false)
          return {
            product_id: eb.d.id,
            batch_id: bid,
            movement_id: randomUUID(),
            batch_number: eb.batch,
            expiry_date: eb.exp,
            quantity: eb.qty,
            unit_cost: eb.d.costPack,
            cost_unit_name: `${eb.d.packName} of ${eb.d.packSize}`,
            cost_unit_size: eb.d.packSize,
          }
        }),
      },
    },
    // Put right one delivery line (1 delivery fixed in sample)
    {
      op_id: randomUUID(),
      type: 'stock.fix_delivery',
      device_id: devStore1.id,
      created_at: daysAgoIso(9, 11, 0),
      payload: {
        document_id: randomUUID(),
        fixes_document_id: extraDeliveryDocId,
        doc_date: daysAgoDate(9),
        note: 'Corrected Amoxicillin count on invoice',
        lines: [
          {
            movement_id: randomUUID(),
            product_id: amox.id,
            batch_id: computeBatchId(
              clinicId,
              amox.id,
              'AMX-B2',
              extraBatches[1].exp,
              false,
            ),
            batch_number: 'AMX-B2',
            expiry_date: extraBatches[1].exp,
            expected_quantity: 200,
            right_quantity: 180,
          },
        ],
      },
    },
    {
      op_id: randomUUID(),
      type: 'stock.transfer',
      device_id: devStore1.id,
      created_at: daysAgoIso(8, 12, 0),
      payload: {
        document_id: extraTransferDocId,
        direction: 'to_pharmacy',
        doc_date: daysAgoDate(8),
        note: 'Stocking second batches in pharmacy',
        lines: [
          {
            product_id: gloves.id,
            batch_id: extraGlovesBatchId,
            out_movement_id: randomUUID(),
            in_movement_id: randomUUID(),
            quantity: 30,
            is_not_known: false,
          },
          {
            product_id: amox.id,
            batch_id: extraAmoxBatchId,
            out_movement_id: randomUUID(),
            in_movement_id: randomUUID(),
            quantity: 100,
            is_not_known: false,
          },
        ],
      },
    },
  ]

  const todayTransferDocId = randomUUID()
  const todayTransferOp = {
    op_id: randomUUID(),
    type: 'stock.transfer',
    device_id: devStore1.id,
    created_at: daysAgoIso(0, 8, 30),
    payload: {
      document_id: todayTransferDocId,
      direction: 'to_pharmacy',
      doc_date: daysAgoDate(0),
      note: 'Morning restock waiting confirmation',
      lines: [
        {
          product_id: drugRecords[0].id,
          batch_id: drugRecords[0].batchId,
          out_movement_id: randomUUID(),
          in_movement_id: randomUUID(),
          quantity: 10,
          is_not_known: false,
        },
      ],
    },
  }

  await pushBatch(
    store1,
    hospitalCode,
    [
      receiveOp,
      transferOp,
      giveOp,
      removeOp,
      countOp,
      lostOp,
      ...extraBatchOps,
      todayTransferOp,
    ],
    'stock',
  )

  // Confirm older send-outs: 43d ago arrived in full; 8d ago arrived with 2 fewer gloves (28 of 30)
  await pushBatch(
    pharmacist1,
    hospitalCode,
    [
      {
        op_id: randomUUID(),
        type: 'stock.confirm_transfer',
        device_id: devPharm1.id,
        created_at: daysAgoIso(43, 12, 0),
        payload: {
          document_id: transferOp.payload.document_id,
          note: 'All arrived',
          lines: transferOp.payload.lines.map((l) => ({
            product_id: l.product_id,
            batch_id: l.batch_id,
            sent_quantity: l.quantity,
            arrived_quantity: l.quantity,
          })),
        },
      },
      {
        op_id: randomUUID(),
        type: 'stock.confirm_transfer',
        device_id: devPharm1.id,
        created_at: daysAgoIso(8, 13, 0),
        payload: {
          document_id: extraTransferDocId,
          note: '2 gloves fewer than sent',
          lines: [
            {
              product_id: gloves.id,
              batch_id: extraGlovesBatchId,
              sent_quantity: 30,
              arrived_quantity: 28,
              out_movement_id: randomUUID(),
              in_movement_id: randomUUID(),
            },
            {
              product_id: amox.id,
              batch_id: extraAmoxBatchId,
              sent_quantity: 100,
              arrived_quantity: 100,
            },
          ],
        },
      },
    ],
    'confirm-old-transfers',
  )

  // 2 checked items in Stock checks (1 ok, 1 problem)
  if (accountant1) {
    await pushBatch(
      accountant1,
      hospitalCode,
      [
        {
          op_id: randomUUID(),
          type: 'stock.check',
          device_id: devStore1.id,
          created_at: daysAgoIso(2, 10, 0),
          payload: {
            id: randomUUID(),
            target_kind: 'delivery',
            target_id: receiveOp.payload.document_id,
            verdict: 'ok',
            remark: 'Matched invoice FMS-2214',
          },
        },
        {
          op_id: randomUUID(),
          type: 'stock.check',
          device_id: devStore1.id,
          created_at: daysAgoIso(2, 10, 15),
          payload: {
            id: randomUUID(),
            target_kind: 'remove',
            target_id: removeOp.payload.document_id,
            verdict: 'problem',
            remark: 'Missing broken-vial photo — please check with store.',
          },
        },
      ],
      'stock-checks',
    )
  }

  // 1 open request from pharmacy to store
  await pushBatch(
    pharmacist1,
    hospitalCode,
    [
      {
        op_id: randomUUID(),
        type: 'stock.request',
        device_id: devPharm1.id,
        created_at: daysAgoIso(0, 9, 5),
        payload: {
          id: randomUUID(),
          lines: [
            { product_id: drugRecords[0].id, quantity: 200 },
            { product_id: gloves.id, quantity: 20 },
          ],
          note: 'Needed for afternoon clinic',
        },
      },
    ],
    'open-request',
  )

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
        created_at: daysAgoIso(42, 8, idx % 55),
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

  const methods = ['cash', 'mtn_momo', 'orange_money']
  const visitOps1 = []
  const visitOps2 = []
  const payOps1 = []
  const payOps2 = []
  const dispOps = []
  const refundOps1 = []
  const dailyPayments1 = new Map()
  const dailyPayments2 = new Map()
  let r1 = 1
  let r2 = 1

  for (let i = 0; i < 400; i += 1) {
    const daysAgo = i >= 388 ? 0 : Math.max(1, 41 - Math.floor((i / 387) * 41))
    const hour = 8 + (i % 9)
    const openedAt = daysAgoIso(daysAgo, hour, (i * 7) % 55)
    const visitId = randomUUID()
    const visitNum = `V-${padNum(i + 1, 5)}`
    const isWalkIn = i % 25 === 0
    const isEmergency = i === 389
    const isWaitingAtPharm = i >= 390 && i <= 395 // exactly 6 paid bills waiting today
    const isUnpaidPatientList = i === 396
    const isUnpaidWalkInList = i === 397
    const useCash2 =
      i % 2 === 1 &&
      !isWaitingAtPharm &&
      !isEmergency &&
      !isUnpaidPatientList &&
      !isUnpaidWalkInList
    const dev = useCash2 ? devCash2 : devCash1
    const pt =
      isWalkIn || isUnpaidWalkInList ? null : patients[i % patients.length]

    const svc = serviceRecords[i % 13]
    const drug1 = drugRecords[i % 12]
    const drug2 = drugRecords[(i + 4) % 12]
    const items = []
    if (!isWalkIn && !isUnpaidWalkInList) {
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
        given_at: openedAt,
      })
    }
    const q1 = isEmergency ? 2 : 1 + (i % 2)
    const dItem1 = {
      id: randomUUID(),
      kind: 'product',
      service_id: null,
      product_id: isEmergency ? drugRecords[59].id : drug1.id,
      name: isEmergency
        ? `${drugRecords[59].name} ${drugRecords[59].strength}`
        : `${drug1.name} ${drug1.strength}`,
      unit_name: isEmergency ? drugRecords[59].unit : drug1.unit,
      unit_size: 1,
      quantity: q1,
      unit_price: isEmergency ? null : drug1.price,
      amount: isEmergency ? null : drug1.price * q1,
      given_at: openedAt,
    }
    items.push(dItem1)
    let dItem2 = null
    if (!isEmergency && (i % 3 === 0 || isWaitingAtPharm)) {
      const q2 = 1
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
        given_at: openedAt,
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
        is_walk_in: isWalkIn || isUnpaidWalkInList,
        buyer_name: isUnpaidWalkInList
          ? 'Pauline Kembe'
          : isWalkIn
            ? 'Walk-in Buyer'
            : null,
        is_emergency: isEmergency,
        items,
      },
    }
    if (useCash2) visitOps2.push(vOp)
    else visitOps1.push(vOp)

    let payAmt = total
    if (
      isEmergency ||
      isUnpaidPatientList ||
      isUnpaidWalkInList ||
      i === 398 ||
      i === 399
    ) {
      payAmt = 0
    } else if (i % 19 === 0 && i < 380) {
      payAmt = Math.floor(total / 2)
    } else if (i === 350) {
      payAmt = total + 1500
    }

    if (payAmt > 0) {
      const pId = randomUUID()
      const method = methods[i % 3]
      const rNo = useCash2
        ? `C${devCash2.device_number}-${padNum(r2++, 5)}`
        : `C${devCash1.device_number}-${padNum(r1++, 5)}`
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
        if (!dailyPayments2.has(daysAgo)) dailyPayments2.set(daysAgo, [])
        dailyPayments2.get(daysAgo).push({ id: pId, method, amount: payAmt })
      } else {
        payOps1.push(pOp)
        if (!dailyPayments1.has(daysAgo)) dailyPayments1.set(daysAgo, [])
        dailyPayments1.get(daysAgo).push({ id: pId, method, amount: payAmt })
      }

      if (!useCash2 && (i === 120 || i === 260) && payAmt >= 1000) {
        const refId = randomUUID()
        const refAt = daysAgoIso(daysAgo, Math.min(20, hour + 1), 15)
        refundOps1.push({
          op_id: randomUUID(),
          type: 'payment.refund',
          device_id: devCash1.id,
          created_at: refAt,
          payload: {
            id: refId,
            visit_id: visitId,
            corrects_payment_id: pId,
            receipt_number: `C${devCash1.device_number}-${padNum(r1++, 5)}`,
            method: 'cash',
            amount: 500,
            reason: 'Test cancelled',
            taken_at: refAt,
          },
        })
        dailyPayments1
          .get(daysAgo)
          .push({ id: refId, method: 'cash', amount: -500 })
      }
    }

    // Dispense all bills except the 6 paid waiting today, unpaid lists, and emergency
    if (
      !isWaitingAtPharm &&
      !isEmergency &&
      !isUnpaidPatientList &&
      !isUnpaidWalkInList
    ) {
      const dispenseLines = [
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
        dispenseLines.push({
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
          dispenses: dispenseLines,
        },
      })
    }
  }

  await pushBatch(cashier1, hospitalCode, visitOps1, 'visits1')
  await pushBatch(cashier2, hospitalCode, visitOps2, 'visits2')
  await pushBatch(cashier1, hospitalCode, payOps1, 'payments1')
  await pushBatch(cashier2, hospitalCode, payOps2, 'payments2')
  await pushBatch(cashier1, hospitalCode, refundOps1, 'refunds1')
  await pushBatch(pharmacist1, hospitalCode, dispOps, 'dispenses')

  // Admit 4 current patients
  const sharedWard = serviceRecords[13]
  const privateRoom = serviceRecords[14]
  const admitOps = []
  const admitPayOps = []
  for (let a = 0; a < 4; a++) {
    const pt = patients[140 + a]
    const vId = randomUUID()
    const admDaysAgo = 2 + a
    const admAt = daysAgoIso(admDaysAgo, 10, 0)
    const roomSvc = a % 2 === 0 ? sharedWard : privateRoom
    admitOps.push(
      {
        op_id: randomUUID(),
        type: 'visit.open',
        device_id: devCash1.id,
        created_at: admAt,
        payload: {
          id: vId,
          patient_id: pt.id,
          visit_number: `V-${padNum(401 + a, 5)}`,
          opened_at: admAt,
          is_walk_in: false,
          buyer_name: null,
          is_emergency: false,
          items: [],
        },
      },
      {
        op_id: randomUUID(),
        type: 'visit.admit',
        device_id: devCash1.id,
        created_at: admAt,
        payload: {
          visit_id: vId,
          bed_stay_id: randomUUID(),
          room_service_id: roomSvc.id,
          bed_label: a % 2 === 0 ? `Bed ${a + 1}` : `Room ${a}`,
          admitted_at: admAt,
        },
      },
    )
    const depId = randomUUID()
    admitPayOps.push({
      op_id: randomUUID(),
      type: 'payment.record',
      device_id: devCash1.id,
      created_at: admAt,
      payload: {
        id: depId,
        visit_id: vId,
        receipt_number: `C${devCash1.device_number}-${padNum(r1++, 5)}`,
        kind: 'deposit',
        method: 'cash',
        amount: 10000,
        reference: null,
        taken_at: admAt,
      },
    })
    if (!dailyPayments1.has(admDaysAgo)) dailyPayments1.set(admDaysAgo, [])
    dailyPayments1
      .get(admDaysAgo)
      .push({ id: depId, method: 'cash', amount: 10000 })
  }
  await pushBatch(
    cashier1,
    hospitalCode,
    [...admitOps, ...admitPayOps],
    'admissions',
  )

  // Second real issue: stock_below_zero on Quinine
  const quinine = drugRecords.find((d) => d.name === 'Quinine')
  if (quinine) {
    await pushBatch(
      store1,
      hospitalCode,
      [
        {
          op_id: randomUUID(),
          type: 'stock.give',
          device_id: devStore1.id,
          created_at: daysAgoIso(2, 11, 0),
          payload: {
            document_id: randomUUID(),
            department: 'ward',
            taken_by: 'Sister Beatrice',
            doc_date: daysAgoDate(2),
            note: 'Urgent ward request',
            lines: [
              {
                product_id: quinine.id,
                batch_id: quinine.batchId,
                movement_id: randomUUID(),
                quantity: quinine.storeQty + 2,
                is_not_known: false,
              },
            ],
          },
        },
      ],
      'stock-below-zero-issue',
    )
  }

  // Daily closings for past days (daysAgo >= 1), leaving today open
  const closeOps1 = []
  const closeOps2 = []
  const handoverOps = []
  let diffApplied = 0
  let handoverDiffApplied = false
  let totalClosed = 0

  for (const [daysAgo, pmts] of Array.from(dailyPayments1.entries()).sort(
    (a, b) => b[0] - a[0],
  )) {
    if (daysAgo === 0 || pmts.length === 0) continue
    const expectedCash = pmts
      .filter((p) => p.method === 'cash')
      .reduce((s, p) => s + p.amount, 0)
    const delta = diffApplied === 0 && daysAgo <= 10 ? -1000 : 0
    if (delta !== 0) diffApplied += 1
    const closedAt = daysAgoIso(daysAgo, 18, 0)
    const closingId = randomUUID()
    const counted = Math.max(0, expectedCash + delta)
    closeOps1.push({
      op_id: randomUUID(),
      type: 'cash.close',
      device_id: devCash1.id,
      created_at: closedAt,
      payload: {
        id: closingId,
        closed_at: closedAt,
        counted_cash: counted,
        note:
          daysAgo === 1
            ? 'Night shift waiting handover'
            : delta !== 0
              ? 'Change error'
              : null,
        payment_ids: pmts.map((p) => p.id),
      },
    })
    // Confirm all closings older than yesterday (daysAgo >= 2); leave yesterday waiting
    if (accountant1 && daysAgo >= 2) {
      const hDiff = !handoverDiffApplied && counted >= 500 ? -500 : 0
      if (hDiff !== 0) handoverDiffApplied = true
      handoverOps.push({
        op_id: randomUUID(),
        type: 'cash.receive',
        device_id: devStore1.id,
        created_at: daysAgoIso(daysAgo, 19, 0),
        payload: {
          id: randomUUID(),
          closing_id: closingId,
          amount_received: counted + hDiff,
          reason: hDiff !== 0 ? 'Short one 500 note' : null,
          received_at: daysAgoIso(daysAgo, 19, 0),
        },
      })
    }
    totalClosed += pmts.length
  }

  for (const [daysAgo, pmts] of Array.from(dailyPayments2.entries()).sort(
    (a, b) => b[0] - a[0],
  )) {
    if (daysAgo === 0 || pmts.length === 0) continue
    const expectedCash = pmts
      .filter((p) => p.method === 'cash')
      .reduce((s, p) => s + p.amount, 0)
    const delta = diffApplied === 1 && daysAgo <= 12 ? 250 : 0
    if (delta !== 0) diffApplied += 1
    const closedAt = daysAgoIso(daysAgo, 18, 10)
    const closingId = randomUUID()
    const counted = Math.max(0, expectedCash + delta)
    closeOps2.push({
      op_id: randomUUID(),
      type: 'cash.close',
      device_id: devCash2.id,
      created_at: closedAt,
      payload: {
        id: closingId,
        closed_at: closedAt,
        counted_cash: counted,
        note: delta !== 0 ? 'Small overage' : null,
        payment_ids: pmts.map((p) => p.id),
      },
    })
    if (accountant1 && daysAgo >= 2) {
      handoverOps.push({
        op_id: randomUUID(),
        type: 'cash.receive',
        device_id: devStore1.id,
        created_at: daysAgoIso(daysAgo, 19, 10),
        payload: {
          id: randomUUID(),
          closing_id: closingId,
          amount_received: counted,
          reason: null,
          received_at: daysAgoIso(daysAgo, 19, 10),
        },
      })
    }
    totalClosed += pmts.length
  }

  await pushBatch(cashier1, hospitalCode, closeOps1, 'close1')
  await pushBatch(cashier2, hospitalCode, closeOps2, 'close2')
  if (accountant1 && handoverOps.length > 0) {
    if (handoverOps[0]?.payload) {
      handoverOps[0].payload.remark = 'Counted together, all bills clean.'
    }
    await pushBatch(accountant1, hospitalCode, handoverOps, 'handovers')
  }

  // Ensure cash_handover_from lies before the oldest closing so older closings show Received/Waiting, never a dash
  await adminClient
    .from('clinics')
    .update({
      cash_handover_from: daysAgoIso(60, 0, 0),
      payment_request_methods: ['mtn_momo', 'orange_money'],
    })
    .eq('id', clinicId)

  // Seed 1 waiting + 1 refused payment request on recent unpaid visits
  const [{ data: unpaidVisitRows }, { data: cashier1Row }] = await Promise.all([
    adminClient
      .from('visits')
      .select('id, created_by')
      .eq('clinic_id', clinicId)
      .order('opened_at', { ascending: false })
      .limit(10),
    adminClient
      .from('staff')
      .select('id')
      .eq('clinic_id', clinicId)
      .eq('username', 'cashier1')
      .single(),
  ])
  if (unpaidVisitRows && unpaidVisitRows.length >= 2 && cashier1Row?.id) {
    const cashier1StaffId = cashier1Row.id
    const { data: clinicSeqRow } = await adminClient
      .from('clinics')
      .select('last_seq')
      .eq('id', clinicId)
      .single()
    const nextSeq = Number(clinicSeqRow?.last_seq ?? 1) + 1
    const waitingAskedAt = new Date(Date.now() - 18 * 60_000).toISOString()
    const refusedAskedAt = new Date(Date.now() - 45 * 60_000).toISOString()
    const refusedAnsweredAt = new Date(Date.now() - 44 * 60_000).toISOString()
    const { error: preqErr } = await adminClient
      .from('payment_requests')
      .insert([
        {
          id: randomUUID(),
          clinic_id: clinicId,
          visit_id: unpaidVisitRows[0].id,
          method: 'mtn_momo',
          amount: 2500,
          phone: '670000111',
          state: 'waiting',
          asked_by: cashier1StaffId,
          device_id: devCash1.id,
          asked_at: waitingAskedAt,
          last_checked_at: waitingAskedAt,
          provider: 'test',
          provider_ref: 'TEST-SEED-WAIT',
          created_by: cashier1StaffId,
          created_at: waitingAskedAt,
          seq: nextSeq,
        },
        {
          id: randomUUID(),
          clinic_id: clinicId,
          visit_id: unpaidVisitRows[1].id,
          method: 'orange_money',
          amount: 3000,
          phone: '690000222',
          state: 'refused',
          reason: null,
          asked_by: cashier1StaffId,
          device_id: devCash1.id,
          asked_at: refusedAskedAt,
          answered_at: refusedAnsweredAt,
          last_checked_at: refusedAnsweredAt,
          provider: 'test',
          provider_ref: 'TEST-SEED-REF',
          created_by: cashier1StaffId,
          created_at: refusedAskedAt,
          seq: nextSeq + 1,
        },
      ])
    if (preqErr) throw preqErr
    await adminClient
      .from('clinics')
      .update({ last_seq: nextSeq + 1 })
      .eq('id', clinicId)
  }

  // One pharmacy shift with a note for the next pharmacist
  await pushBatch(
    pharmacist1,
    hospitalCode,
    [
      {
        op_id: randomUUID(),
        type: 'pharmacy.close_shift',
        device_id: devPharm1.id,
        created_at: daysAgoIso(1, 18, 30),
        payload: {
          id: randomUUID(),
          period_from: daysAgoIso(1, 8, 0),
          closed_at: daysAgoIso(1, 18, 30),
          note: 'Check fridge temperature in the morning.',
        },
      },
    ],
    'pharm-shift',
  )

  // New Layout examples (strictly past timestamps — never in the future):
  // - a waiting price list
  // - a missing price on a recent bill item
  // - a waiting staff request
  // - a person approved while the director was away
  const [{ data: accRow }, { data: trRow }, { data: firstSvcs }] =
    await Promise.all([
      adminClient
        .from('staff')
        .select('id')
        .eq('clinic_id', clinicId)
        .eq('username', 'accountant1')
        .maybeSingle(),
      adminClient
        .from('staff')
        .select('id')
        .eq('clinic_id', clinicId)
        .eq('username', 'treasurer1')
        .maybeSingle(),
      adminClient
        .from('services')
        .select('id, name, price')
        .eq('clinic_id', clinicId)
        .not('price', 'is', null)
        .limit(2),
    ])

  if (accRow?.id) {
    const { data: nlSeqRow } = await adminClient
      .from('clinics')
      .select('last_seq')
      .eq('id', clinicId)
      .single()
    let nlSeq = Number(nlSeqRow?.last_seq ?? 1) + 1
    const twoHoursAgo = new Date(Date.now() - 120 * 60_000).toISOString()
    const ninetyMinAgo = new Date(Date.now() - 90 * 60_000).toISOString()
    const fiftyMinAgo = new Date(Date.now() - 50 * 60_000).toISOString()

    if (firstSvcs && firstSvcs.length > 0) {
      await adminClient.from('price_lists').insert({
        id: randomUUID(),
        clinic_id: clinicId,
        kind: 'prices',
        status: 'waiting',
        note: 'Agreed in the weekly meeting',
        items: firstSvcs.map((svc) => ({
          target_type: 'service',
          target_id: svc.id,
          name: svc.name,
          old_price: svc.price,
          new_price: Number(svc.price) + 500,
        })),
        entered_by: accRow.id,
        entered_at: twoHoursAgo,
        created_by: accRow.id,
        created_at: twoHoursAgo,
        seq: nlSeq,
      })
      nlSeq += 1
    }

    const reqRows = [
      {
        id: randomUUID(),
        clinic_id: clinicId,
        action: 'add',
        target_staff_id: null,
        full_name: 'Linda Kome',
        username: 'linda.kome',
        roles: ['cashier'],
        status: 'waiting',
        asked_by: accRow.id,
        asked_at: ninetyMinAgo,
        created_by: accRow.id,
        created_at: ninetyMinAgo,
        seq: nlSeq,
      },
      {
        id: randomUUID(),
        clinic_id: clinicId,
        action: 'add',
        target_staff_id: null,
        full_name: 'Samuel Mbarga',
        username: 'samuel.mbarga',
        roles: ['pharmacist'],
        status: 'approved_away',
        asked_by: trRow?.id ?? accRow.id,
        asked_at: fiftyMinAgo,
        created_by: trRow?.id ?? accRow.id,
        created_at: fiftyMinAgo,
        seq: nlSeq + 1,
      },
    ]
    await adminClient.from('staff_requests').insert(reqRows)
    nlSeq += 2

    if (unpaidVisitRows && unpaidVisitRows.length > 0) {
      await adminClient.from('bill_items').insert({
        id: randomUUID(),
        clinic_id: clinicId,
        visit_id: unpaidVisitRows[0].id,
        kind: 'service',
        name: 'Special dressing (price needed)',
        unit_name: 'each',
        quantity: 1,
        unit_price: null,
        amount: null,
        created_by: accRow.id,
        created_at: fiftyMinAgo,
        seq: nlSeq,
      })
      nlSeq += 1
    }

    await adminClient
      .from('clinics')
      .update({ last_seq: nlSeq })
      .eq('id', clinicId)
  }

  return {
    patients: patients.length,
    visits: 404,
    services: serviceRecords.length,
    drugs: drugRecords.length,
    paymentsClosed: totalClosed,
    barcodes,
  }
}
