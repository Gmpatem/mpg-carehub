import Dexie, { type Table, type Transaction } from 'dexie'
import { hospitalDbName, normalizeHospitalCode } from '@/config/hospital'
import { buildPatientSearchTokens } from '@/rules/patients'
import type {
  BatchRecord,
  BedStayRecord,
  BillItemRecord,
  CashClosingRecord,
  CashHandoverRecord,
  PharmacyShiftRecord,
  ClinicRecord,
  DeviceRecord,
  DeviceSettingRecord,
  DispenseRecord,
  DraftRecord,
  IssueRecord,
  LocalAppErrorRecord,
  LocalOpRecord,
  LocalStaffAuthRecord,
  NotificationReadRecord,
  PatientRecord,
  PaymentRecord,
  PaymentRequestRecord,
  PendingMarkRecord,
  PriceListRecord,
  ProductBarcodeRecord,
  ProductRecord,
  ProductUnitRecord,
  ServerShadowRecord,
  ServiceRecord,
  StaffRecord,
  StaffRequestRecord,
  StockDocumentRecord,
  StockCountLineRecord,
  StockCheckRecord,
  StockLevelRecord,
  StockMovementRecord,
  StockRequestRecord,
  VisitRecord,
  VisitTotalsRecord,
} from '@/db/types'

export class CareHubDatabase extends Dexie {
  readonly hospitalCode: string

  clinics!: Table<ClinicRecord, string>
  staff!: Table<StaffRecord, string>
  devices!: Table<DeviceRecord, string>
  patients!: Table<PatientRecord, string>
  visits!: Table<VisitRecord, string>
  services!: Table<ServiceRecord, string>
  products!: Table<ProductRecord, string>
  product_units!: Table<ProductUnitRecord, string>
  product_barcodes!: Table<ProductBarcodeRecord, string>
  bed_stays!: Table<BedStayRecord, string>
  bill_items!: Table<BillItemRecord, string>
  cash_closings!: Table<CashClosingRecord, string>
  cash_handovers!: Table<CashHandoverRecord, string>
  pharmacy_shifts!: Table<PharmacyShiftRecord, string>
  payments!: Table<PaymentRecord, string>
  payment_requests!: Table<PaymentRequestRecord, string>
  batches!: Table<BatchRecord, string>
  stock_documents!: Table<StockDocumentRecord, string>
  stock_requests!: Table<StockRequestRecord, string>
  stock_count_lines!: Table<StockCountLineRecord, string>
  stock_checks!: Table<StockCheckRecord, string>
  dispenses!: Table<DispenseRecord, string>
  stock_movements!: Table<StockMovementRecord, string>
  stock_levels!: Table<StockLevelRecord, string>
  issues!: Table<IssueRecord, string>
  price_lists!: Table<PriceListRecord, string>
  staff_requests!: Table<StaffRequestRecord, string>

  local_ops!: Table<LocalOpRecord, string>
  pending_marks!: Table<PendingMarkRecord, string>
  server_shadows!: Table<ServerShadowRecord, string>
  drafts!: Table<DraftRecord, string>
  device_settings!: Table<DeviceSettingRecord, string>
  local_staff_auth!: Table<LocalStaffAuthRecord, string>
  local_app_errors!: Table<LocalAppErrorRecord, string>
  notification_reads!: Table<NotificationReadRecord, string>
  visit_totals!: Table<VisitTotalsRecord, string>

  constructor(code: string) {
    const normalized = normalizeHospitalCode(code)
    super(hospitalDbName(normalized))
    this.hospitalCode = normalized

    this.version(1).stores({
      clinics: '&id, code, seq',
      staff: '&id, clinic_id, user_id, username, active, seq',
      devices: '&id, clinic_id, device_number, department, seq',
      patients:
        '&id, clinic_id, patient_number, full_name, phone, seq, created_at',
      visits:
        '&id, clinic_id, patient_id, visit_number, opened_at, admitted_at, discharged_at, seq',
      services: '&id, clinic_id, category, active, seq',
      products: '&id, clinic_id, name, active, seq',
      product_units: '&id, clinic_id, product_id, active, seq',
      product_barcodes:
        '&id, clinic_id, product_id, unit_id, code, active, seq',
      bed_stays: '&id, clinic_id, visit_id, seq',
      bill_items: '&id, clinic_id, visit_id, seq',
      cash_closings: '&id, clinic_id, cashier_id, device_id, closed_at, seq',
      payments:
        '&id, clinic_id, visit_id, receipt_number, taken_at, closing_id, seq',
      batches: '&id, clinic_id, product_id, expiry_date, seq',
      stock_documents: '&id, clinic_id, kind, doc_date, seq',
      dispenses: '&id, clinic_id, visit_id, bill_item_id, seq',
      stock_movements: '&id, clinic_id, product_id, batch_id, location, seq',
      stock_levels:
        '&id, clinic_id, product_id, batch_id, location, [clinic_id+product_id+location], seq',
      issues: '&id, clinic_id, kind, record_id, resolved_at, seq',

      local_ops:
        '&op_id, status, seq, created_at, maker_staff_id, [status+created_at]',
      pending_marks: '&key, table, record_id, op_id, status',
      server_shadows: '&key, table, record_id, seq',
      drafts: '&key, staff_id, screen, updated_at',
      device_settings: '&key',
      local_staff_auth: '&staff_id, user_id, username, last_unlocked_at',
      local_app_errors: '&id, sent_at, occurred_at',
    })

    // v2 adds monotonic local_seq on local_ops while keeping all existing local rows
    this.version(2)
      .stores({
        local_ops:
          '&op_id, status, seq, created_at, local_seq, maker_staff_id, [status+created_at], [status+local_seq]',
      })
      .upgrade(async (tx) => {
        const opsTable = tx.table<LocalOpRecord, string>('local_ops')
        const settingsTable = tx.table<DeviceSettingRecord, string>(
          'device_settings',
        )
        const existingOps = await opsTable.toArray()
        existingOps.sort((a, b) => {
          const timeCmp = a.created_at.localeCompare(b.created_at)
          return timeCmp !== 0 ? timeCmp : a.op_id.localeCompare(b.op_id)
        })
        let nextSeq = 0
        for (const op of existingOps) {
          if (typeof op.local_seq === 'number' && op.local_seq > nextSeq) {
            nextSeq = op.local_seq
          }
        }
        for (const op of existingOps) {
          if (
            typeof op.local_seq !== 'number' ||
            !Number.isFinite(op.local_seq)
          ) {
            nextSeq += 1
            await opsTable.update(op.op_id, { local_seq: nextSeq })
          }
        }
        await settingsTable.put({ key: 'local_op_seq', value: nextSeq })
      })

    // v3 adds multi-entry *search_tokens on patients while preserving all existing rows
    this.version(3)
      .stores({
        patients:
          '&id, clinic_id, patient_number, full_name, phone, seq, created_at, *search_tokens',
      })
      .upgrade(async (tx) => {
        const patientsTable = tx.table<PatientRecord, string>('patients')
        await patientsTable.toCollection().modify((patient) => {
          if (!Array.isArray(patient.search_tokens)) {
            patient.search_tokens = buildPatientSearchTokens(patient)
          }
        })
      })

    // v4 ensures phone-suffix and compact patient-number tokens (P2 / P-2) exist for upgraded DBs
    this.version(4)
      .stores({
        patients:
          '&id, clinic_id, patient_number, full_name, phone, seq, created_at, *search_tokens',
      })
      .upgrade(async (tx) => {
        const settingsTable = tx.table<DeviceSettingRecord, string>(
          'device_settings',
        )
        await settingsTable.put({
          key: 'search_reindex_v4_pending',
          value: true,
        })
      })

    // v5 adds pair search tokens (\u0001word1 word2) for fast multi-word lookups on upgraded DBs
    this.version(5)
      .stores({
        patients:
          '&id, clinic_id, patient_number, full_name, phone, seq, created_at, *search_tokens',
      })
      .upgrade(async (tx) => {
        const settingsTable = tx.table<DeviceSettingRecord, string>(
          'device_settings',
        )
        await settingsTable.put({
          key: 'search_reindex_v4_pending',
          value: true,
        })
      })

    // v6 adds local-only visit_totals summary table, built incrementally without re-downloading
    this.version(6)
      .stores({
        visit_totals:
          '&visit_id, clinic_id, patient_id, last_activity_at, [clinic_id+last_activity_at], [clinic_id+patient_id]',
      })
      .upgrade(async (tx) => {
        const settingsTable = tx.table<DeviceSettingRecord, string>(
          'device_settings',
        )
        await settingsTable.put({
          key: 'visit_totals_rebuild_pending',
          value: true,
        })
      })

    // v7 adds drugs_to_give on visit_totals and stock/dispense query indexes
    this.version(7)
      .stores({
        bill_items: '&id, clinic_id, visit_id, takes_back_item_id, seq',
        dispenses: '&id, clinic_id, visit_id, bill_item_id, seq',
        stock_movements:
          '&id, clinic_id, product_id, batch_id, document_id, dispense_id, created_at, seq',
        stock_levels:
          '&id, clinic_id, product_id, batch_id, location, [clinic_id+product_id+location], [clinic_id+product_id], [clinic_id+batch_id], seq',
        batches: '&id, clinic_id, product_id, expiry_date, seq',
        visit_totals:
          '&visit_id, clinic_id, patient_id, last_activity_at, drugs_to_give, [clinic_id+last_activity_at], [clinic_id+patient_id]',
      })
      .upgrade(async (tx) => {
        const settingsTable = tx.table<DeviceSettingRecord, string>(
          'device_settings',
        )
        await settingsTable.put({
          key: 'visit_totals_rebuild_pending',
          value: true,
        })
      })

    // v8 adds date indexes on bill_items for fast indexed report queries
    this.version(8).stores({
      bill_items:
        '&id, clinic_id, visit_id, takes_back_item_id, given_at, created_at, seq',
    })

    // v9 adds stock_requests (item 16) and cash_handovers (item 19)
    this.version(9).stores({
      stock_requests: '&id, clinic_id, status, asked_at, seq',
      cash_handovers: '&id, clinic_id, closing_id, created_at, seq',
    })

    // v10 adds pharmacy_shifts (next-build #7)
    this.version(10).stores({
      pharmacy_shifts:
        '&id, clinic_id, pharmacist_id, device_id, closed_at, seq',
    })

    this.version(11).stores({
      stock_count_lines:
        '&id, clinic_id, document_id, product_id, batch_id, location, seq',
      stock_checks:
        '&id, clinic_id, target_kind, target_id, checked_by, checked_at, seq',
    })

    this.version(12).stores({
      payment_requests:
        '&id, clinic_id, visit_id, state, asked_by, asked_at, seq',
    })

    // v13 adds compound clinic_id+date indexes for fast hospital-day Live queries (last-round #3)
    this.version(13).stores({
      payments:
        '&id, clinic_id, visit_id, receipt_number, taken_at, closing_id, seq, [clinic_id+taken_at]',
      bill_items:
        '&id, clinic_id, visit_id, takes_back_item_id, given_at, created_at, seq, [clinic_id+created_at]',
      cash_closings:
        '&id, clinic_id, cashier_id, device_id, closed_at, seq, [clinic_id+closed_at]',
      cash_handovers:
        '&id, clinic_id, closing_id, created_at, seq, [clinic_id+received_at]',
      dispenses:
        '&id, clinic_id, visit_id, bill_item_id, seq, [clinic_id+created_at]',
      pharmacy_shifts:
        '&id, clinic_id, pharmacist_id, device_id, closed_at, seq, [clinic_id+closed_at]',
      stock_documents:
        '&id, clinic_id, kind, doc_date, created_at, seq, [clinic_id+created_at]',
      stock_requests:
        '&id, clinic_id, status, asked_at, seq, [clinic_id+created_at]',
      payment_requests:
        '&id, clinic_id, visit_id, state, asked_by, asked_at, seq, [clinic_id+asked_at]',
    })

    // v14 adds local-only per-person notification read marks (new-layout #8)
    this.version(14).stores({
      notification_reads: '&key, staff_id, read_at',
    })

    // v15 adds synced price_lists and staff_requests (new-layout #12-#13)
    this.version(15).stores({
      price_lists: '&id, clinic_id, status, entered_at, seq',
      staff_requests: '&id, clinic_id, status, asked_at, seq',
    })

    // v16 finds bill lines without a price through an index (null has no place in an index)
    this.version(16)
      .stores({
        bill_items:
          '&id, clinic_id, visit_id, takes_back_item_id, given_at, created_at, seq, [clinic_id+created_at], [clinic_id+missing_price+created_at]',
      })
      .upgrade((tx) =>
        tx
          .table<BillItemRecord, string>('bill_items')
          .filter(needsPrice)
          .modify({ missing_price: 1 }),
      )
    this.use({
      stack: 'dbcore',
      name: 'missing-price',
      create: (core) => ({
        ...core,
        table: (name) => {
          const table = core.table(name)
          if (name !== 'bill_items') return table
          return {
            ...table,
            mutate: (req) =>
              table.mutate(
                req.type === 'add' || req.type === 'put'
                  ? { ...req, values: req.values.map(withMissingPrice) }
                  : req,
              ),
          }
        },
      }),
    })

    const notifiedTxs = new WeakSet<Transaction>()
    const schedulePatientsNotify = () => {
      const tx = Dexie.currentTransaction
      if (tx) {
        if (notifiedTxs.has(tx)) return
        notifiedTxs.add(tx)
        tx.on('complete', () => {
          notifyPatientsChanged(normalized)
        })
      } else {
        queueMicrotask(() => notifyPatientsChanged(normalized))
      }
    }
    this.patients.hook('creating', schedulePatientsNotify)
    this.patients.hook('updating', schedulePatientsNotify)
    this.patients.hook('deleting', schedulePatientsNotify)
    this.pending_marks.hook('creating', schedulePatientsNotify)
    this.pending_marks.hook('updating', schedulePatientsNotify)
    this.pending_marks.hook('deleting', schedulePatientsNotify)

    const notifiedDraftTxs = new WeakSet<Transaction>()
    const scheduleDraftsNotify = () => {
      const tx = Dexie.currentTransaction
      if (tx) {
        if (notifiedDraftTxs.has(tx)) return
        notifiedDraftTxs.add(tx)
        tx.on('complete', () => {
          notifyDraftsChanged(normalized)
        })
      } else {
        queueMicrotask(() => notifyDraftsChanged(normalized))
      }
    }
    this.drafts.hook('creating', scheduleDraftsNotify)
    this.drafts.hook('updating', scheduleDraftsNotify)
    this.drafts.hook('deleting', scheduleDraftsNotify)

    // The one place that asks for sending: every saved action writes a local op.
    const notifiedOpTxs = new WeakSet<Transaction>()
    this.local_ops.hook('creating', () => {
      const tx = Dexie.currentTransaction
      if (notifiedOpTxs.has(tx)) return
      notifiedOpTxs.add(tx)
      tx.on('complete', () => {
        for (const listener of opSavedListeners.get(normalized) ?? []) {
          listener()
        }
      })
    })
  }
}

function needsPrice(item: BillItemRecord): boolean {
  return item.unit_price === null && item.cancelled_at === null
}

function withMissingPrice(item: BillItemRecord): BillItemRecord {
  if (needsPrice(item)) {
    return item.missing_price === 1 ? item : { ...item, missing_price: 1 }
  }
  if (item.missing_price === undefined) return item
  const priced = { ...item }
  delete priced.missing_price
  return priced
}

const dbInstances = new Map<string, CareHubDatabase>()
const crossTabChannels = new Map<string, BroadcastChannel>()
const remoteChangeListeners = new Map<string, Set<() => void>>()
const deviceMetaListeners = new Map<string, Set<() => void>>()
const patientsChangeListeners = new Map<string, Set<() => void>>()
const draftsChangeListeners = new Map<string, Set<() => void>>()
const opSavedListeners = new Map<string, Set<() => void>>()

function notifyDraftsChanged(code: string, fromBroadcast = false) {
  const normalized = normalizeHospitalCode(code)
  const listeners = draftsChangeListeners.get(normalized)
  if (listeners) {
    for (const listener of listeners) {
      listener()
    }
  }
  if (!fromBroadcast) {
    const channel = ensureChannel(normalized)
    try {
      channel?.postMessage({ type: 'drafts-changed', at: Date.now() })
    } catch {
      // Ignore closed channel
    }
  }
}

export function subscribeDraftsChanges(
  code: string,
  listener: () => void,
): () => void {
  const normalized = normalizeHospitalCode(code)
  let set = draftsChangeListeners.get(normalized)
  if (!set) {
    set = new Set()
    draftsChangeListeners.set(normalized, set)
  }
  set.add(listener)
  return () => {
    set?.delete(listener)
    if (set && set.size === 0) {
      draftsChangeListeners.delete(normalized)
    }
  }
}

/** Called after each saved action, whichever screen it came from. */
export function subscribeOpSaved(
  code: string,
  listener: () => void,
): () => void {
  const normalized = normalizeHospitalCode(code)
  const set = opSavedListeners.get(normalized) ?? new Set<() => void>()
  opSavedListeners.set(normalized, set)
  set.add(listener)
  return () => {
    set.delete(listener)
  }
}

function notifyPatientsChanged(code: string) {
  const normalized = normalizeHospitalCode(code)
  const listeners = patientsChangeListeners.get(normalized)
  if (listeners) {
    for (const listener of listeners) {
      listener()
    }
  }
}

export function subscribePatientsChanges(
  code: string,
  listener: () => void,
): () => void {
  const normalized = normalizeHospitalCode(code)
  let set = patientsChangeListeners.get(normalized)
  if (!set) {
    set = new Set()
    patientsChangeListeners.set(normalized, set)
  }
  set.add(listener)
  return () => {
    set?.delete(listener)
    if (set && set.size === 0) {
      patientsChangeListeners.delete(normalized)
    }
  }
}

function ensureChannel(code: string): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  const existing = crossTabChannels.get(code)
  if (existing) return existing
  const channel = new BroadcastChannel(`mpg-carehub:db:${code}`)
  channel.addEventListener('message', (event) => {
    if (event.data?.type === 'db-changed') {
      const listeners = remoteChangeListeners.get(code)
      if (listeners) {
        for (const listener of listeners) {
          listener()
        }
      }
    } else if (event.data?.type === 'drafts-changed') {
      notifyDraftsChanged(code, true)
    }
  })
  crossTabChannels.set(code, channel)
  return channel
}

export function getHospitalDb(code: string): CareHubDatabase {
  const normalized = normalizeHospitalCode(code)
  let db = dbInstances.get(normalized)
  if (!db) {
    db = new CareHubDatabase(normalized)
    dbInstances.set(normalized, db)
    ensureChannel(normalized)
  }
  return db
}

export function notifyHospitalDbChanged(code: string) {
  const normalized = normalizeHospitalCode(code)
  const channel = ensureChannel(normalized)
  try {
    channel?.postMessage({ type: 'db-changed', at: Date.now() })
  } catch {
    // Ignore closed channel
  }
}

export function subscribeHospitalDbChanges(
  code: string,
  listener: () => void,
): () => void {
  const normalized = normalizeHospitalCode(code)
  ensureChannel(normalized)
  let set = remoteChangeListeners.get(normalized)
  if (!set) {
    set = new Set()
    remoteChangeListeners.set(normalized, set)
  }
  set.add(listener)
  return () => {
    set?.delete(listener)
    if (set && set.size === 0) {
      remoteChangeListeners.delete(normalized)
    }
  }
}

export function notifyDeviceMetaChanged(code: string) {
  const normalized = normalizeHospitalCode(code)
  const listeners = deviceMetaListeners.get(normalized)
  if (listeners) {
    for (const listener of listeners) {
      listener()
    }
  }
  notifyHospitalDbChanged(normalized)
}

export function subscribeDeviceMetaChanges(
  code: string,
  listener: () => void,
): () => void {
  const normalized = normalizeHospitalCode(code)
  let set = deviceMetaListeners.get(normalized)
  if (!set) {
    set = new Set()
    deviceMetaListeners.set(normalized, set)
  }
  set.add(listener)
  return () => {
    set?.delete(listener)
    if (set && set.size === 0) {
      deviceMetaListeners.delete(normalized)
    }
  }
}

export function closeHospitalDb(code: string) {
  const normalized = normalizeHospitalCode(code)
  const db = dbInstances.get(normalized)
  if (db) {
    db.close()
    dbInstances.delete(normalized)
  }
  const channel = crossTabChannels.get(normalized)
  if (channel) {
    channel.close()
    crossTabChannels.delete(normalized)
  }
}

export async function deleteHospitalDb(code: string) {
  const normalized = normalizeHospitalCode(code)
  closeHospitalDb(normalized)
  await Dexie.delete(hospitalDbName(normalized))
}
