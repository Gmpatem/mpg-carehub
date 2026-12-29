export const SYNCED_TABLES = [
  'clinics',
  'staff',
  'devices',
  'patients',
  'visits',
  'services',
  'products',
  'product_units',
  'product_barcodes',
  'bed_stays',
  'bill_items',
  'cash_closings',
  'cash_handovers',
  'pharmacy_shifts',
  'payments',
  'payment_requests',
  'batches',
  'stock_documents',
  'stock_requests',
  'stock_count_lines',
  'stock_checks',
  'dispenses',
  'stock_movements',
  'stock_levels',
  'issues',
  'price_lists',
  'staff_requests',
] as const

export type SyncedTableName = (typeof SYNCED_TABLES)[number]

export interface ClinicRecord {
  id: string
  clinic_id: string
  code: string
  name: string
  short_name: string
  is_sample: boolean
  logo: string | null
  main_colour: string
  phone: string | null
  address: string | null
  receipt_footer: string | null
  paper_width: string
  default_language: string
  unpaid_dispensing: string
  room_charge_rule: string
  expiry_warning_days: number
  country: string
  currency: string
  time_zone: string
  payment_methods: string[]
  payment_request_methods?: string[]
  modules: string[]
  cash_handover_enabled?: boolean
  cash_handover_from?: string
  cash_handover_receiver?: 'accountant' | 'treasurer' | 'both'
  payment_status: string
  data_version: number
  last_seq: number
  brand_files_seq: number
  brand_files_version: number
  next_patient_seq: number
  next_visit_seq: number
  next_device_number: number
  created_by: string | null
  created_at: string
  seq: number
}

export interface StaffRecord {
  id: string
  clinic_id: string
  user_id: string
  full_name: string
  username: string
  roles: string[]
  active: boolean
  must_change_password: boolean
  undone_by_director?: boolean
  created_by: string | null
  created_at: string
  seq: number
}

export interface DeviceRecord {
  id: string
  clinic_id: string
  device_number: number
  label: string
  department: 'cashier' | 'pharmacy' | 'store' | 'office'
  device_kind?: 'computer' | 'store_phone'
  last_seen: string
  created_by: string | null
  created_at: string
  seq: number
}

export interface PatientRecord {
  id: string
  clinic_id: string
  patient_number: string
  full_name: string
  phone: string | null
  sex: 'male' | 'female' | 'unknown'
  birth_date: string | null
  birth_date_is_estimated: boolean
  is_unknown_patient: boolean
  address: string | null
  next_of_kin: string | null
  created_by: string
  created_at: string
  seq: number
  /** Client-only accent/case-folded tokens indexed in Dexie for < 100 ms prefix search. */
  search_tokens?: string[]
}

export interface VisitRecord {
  id: string
  clinic_id: string
  patient_id: string | null
  visit_number: string
  opened_at: string
  is_walk_in: boolean
  buyer_name: string | null
  is_emergency: boolean
  admitted_at: string | null
  room_charge_rule: string | null
  discharged_at: string | null
  created_by: string
  created_at: string
  seq: number
}

export interface ServiceRecord {
  id: string
  clinic_id: string
  name: string
  category: string
  price: number | null
  active: boolean
  created_by: string
  created_at: string
  seq: number
}

export interface ProductRecord {
  id: string
  clinic_id: string
  name: string
  strength: string | null
  form: string | null
  category: string
  smallest_unit_name: string
  low_stock_level: number
  active: boolean
  created_by: string
  created_at: string
  seq: number
}

export interface ProductUnitRecord {
  id: string
  clinic_id: string
  product_id: string
  name: string
  size: number
  selling_price: number | null
  active: boolean
  created_by: string
  created_at: string
  seq: number
}

export interface ProductBarcodeRecord {
  id: string
  clinic_id: string
  product_id: string
  unit_id: string
  code: string
  active: boolean
  created_by: string
  created_at: string
  seq: number
}

export interface BedStayRecord {
  id: string
  clinic_id: string
  visit_id: string
  room_service_id: string
  bed_label: string
  price_per_night: number
  started_at: string
  ended_at: string | null
  created_by: string
  created_at: string
  seq: number
}

export interface BillItemRecord {
  /** Set by the local database only, on lines that still need a price. */
  missing_price?: 1
  id: string
  clinic_id: string
  visit_id: string
  kind: 'service' | 'product' | 'room'
  service_id: string | null
  product_id: string | null
  name: string
  unit_name: string
  unit_size: number
  quantity: number
  unit_price: number | null
  amount: number | null
  given_at: string | null
  takes_back_item_id?: string | null
  cancelled_at: string | null
  cancelled_by: string | null
  cancel_reason: string | null
  created_by: string
  created_at: string
  seq: number
}

export interface CashClosingRecord {
  id: string
  clinic_id: string
  cashier_id: string
  device_id: string
  closed_at: string
  expected_by_method: Record<string, number>
  corrections_by_method: Record<string, number>
  counted_cash: number
  difference: number
  note: string | null
  created_by: string
  created_at: string
  seq: number
}

export interface CashHandoverRecord {
  id: string
  clinic_id: string
  closing_id: string
  amount_received: number
  difference: number
  reason: string | null
  remark?: string | null
  received_by: string
  received_at: string
  corrects_handover_id: string | null
  created_by: string
  created_at: string
  seq: number
}

export interface PaymentRequestRecord {
  id: string
  clinic_id: string
  visit_id: string
  method: string
  amount: number
  phone_masked: string
  state: 'waiting' | 'paid' | 'refused' | 'no_answer' | 'not_possible'
  reason: string | null
  asked_by: string
  device_id: string
  asked_at: string
  answered_at: string | null
  last_checked_at: string | null
  provider: string
  provider_ref: string | null
  payment_id: string | null
  created_by: string
  created_at: string
  seq: number
}

export interface PharmacyShiftRecord {
  id: string
  clinic_id: string
  pharmacist_id: string
  device_id: string
  period_from: string | null
  closed_at: string
  note: string | null
  created_by: string
  created_at: string
  seq: number
}

export interface StockRequestLine {
  product_id: string
  quantity: number
}

export interface StockCountLineRecord {
  id: string
  clinic_id: string
  document_id: string
  product_id: string
  batch_id: string
  location: 'store' | 'pharmacy'
  expected_quantity: number
  first_counted_quantity: number
  counted_quantity: number
  reason:
    | 'found_after_recount'
    | 'given_without_record'
    | 'broken_or_expired'
    | 'not_known'
    | null
  self_counted: boolean
  created_by: string
  created_at: string
  seq: number
}

export interface StockCheckRecord {
  id: string
  clinic_id: string
  target_kind:
    'delivery' | 'fix_delivery' | 'transfer' | 'count' | 'remove' | 'return'
  target_id: string
  verdict: 'ok' | 'problem'
  remark: string | null
  checked_by: string
  checked_at: string
  created_by: string
  created_at: string
  seq: number
}

export interface StockRequestRecord {
  /** Originating computer, only when recorded by the creating operation. */
  device_id?: string | null
  id: string
  clinic_id: string
  asked_by: string
  asked_at: string
  lines: StockRequestLine[]
  note: string | null
  status: 'open' | 'sent' | 'closed'
  closed_by: string | null
  closed_at: string | null
  reason: string | null
  document_id: string | null
  created_by: string
  created_at: string
  seq: number
}

export interface PaymentRecord {
  id: string
  clinic_id: string
  visit_id: string
  receipt_number: string
  kind: 'payment' | 'deposit' | 'refund' | 'correction'
  method: string
  amount: number
  reference: string | null
  corrects_payment_id: string | null
  payment_request_id?: string | null
  provider?: string | null
  provider_ref?: string | null
  reason: string | null
  taken_at: string
  device_id: string
  closing_id: string | null
  created_by: string
  created_at: string
  seq: number
}

export interface BatchRecord {
  id: string
  clinic_id: string
  product_id: string
  batch_number: string | null
  expiry_date: string | null
  is_not_known?: boolean
  unit_cost: number | null
  cost_unit_name?: string | null
  cost_unit_size?: number | null
  created_by: string
  created_at: string
  seq: number
}

export interface StockDocumentRecord {
  /** Originating computer, only when recorded by the creating operation. */
  device_id?: string | null
  id: string
  clinic_id: string
  kind:
    | 'delivery'
    | 'transfer'
    | 'count'
    | 'opening'
    | 'given'
    | 'removed'
    | 'fix_delivery'
  doc_date: string
  supplier: string | null
  supplier_invoice: string | null
  location: string | null
  department?: 'ward' | 'laboratory' | 'theatre' | 'emergency' | 'other' | null
  taken_by?: string | null
  self_counted?: boolean
  transfer_confirmed_by?: string | null
  transfer_confirmed_at?: string | null
  transfer_confirmed_note?: string | null
  transfer_confirm_diff?: number | null
  reason?:
    'expired' | 'damaged' | 'lost' | 'sent_back_to_supplier' | 'other' | null
  fixes_document_id?: string | null
  note: string | null
  created_by: string
  created_at: string
  seq: number
}

export interface DispenseRecord {
  /** Originating computer, only when recorded by the creating operation. */
  device_id?: string | null
  id: string
  clinic_id: string
  visit_id: string
  bill_item_id: string
  quantity: number
  kind: 'dispense' | 'return'
  given_at: string
  reason: string | null
  created_by: string
  created_at: string
  seq: number
}

export interface StockMovementRecord {
  id: string
  clinic_id: string
  product_id: string
  batch_id: string
  location: 'store' | 'pharmacy'
  quantity: number
  kind:
    | 'delivery'
    | 'transfer'
    | 'dispense'
    | 'return'
    | 'count'
    | 'opening'
    | 'given'
    | 'removed'
    | 'fix_delivery'
  document_id: string | null
  dispense_id: string | null
  unit_cost?: number | null
  cost_unit_name?: string | null
  cost_unit_size?: number | null
  department?: 'ward' | 'laboratory' | 'theatre' | 'emergency' | 'other' | null
  taken_by?: string | null
  self_counted?: boolean
  transfer_confirmed_by?: string | null
  transfer_confirmed_at?: string | null
  transfer_confirmed_note?: string | null
  transfer_confirm_diff?: number | null
  reason?:
    'expired' | 'damaged' | 'lost' | 'sent_back_to_supplier' | 'other' | null
  note?: string | null
  created_by: string
  created_at: string
  seq: number
}

export interface StockLevelRecord {
  id: string
  clinic_id: string
  product_id: string
  batch_id: string
  location: 'store' | 'pharmacy'
  quantity: number
  created_by: string
  created_at: string
  seq: number
}

export interface IssueRecord {
  id: string
  clinic_id: string
  kind:
    | 'stock_below_zero'
    | 'dispensed_twice'
    | 'overpaid'
    | 'payment_changed_twice'
    | 'clock_wrong'
    | 'cash_confirmed_twice'
    | 'transfer_confirmed_twice'
  record_id: string
  details: Record<string, unknown>
  resolved_at: string | null
  resolved_by: string | null
  created_by: string
  created_at: string
  seq: number
}

export type LocalOpStatus = 'pending' | 'sent' | 'rejected' | 'set_aside'

export interface AffectedRecordRef {
  table: SyncedTableName
  id: string
}

export interface LocalOpRecord {
  op_id: string
  type: string
  device_id: string
  created_at: string
  local_seq: number
  payload: Record<string, unknown>
  maker_staff_id: string
  maker_name: string
  maker_username: string
  status: LocalOpStatus
  seq: number | null
  reason: string | null
  detail: string | null
  depends_on_op_id: string | null
  affected_records: AffectedRecordRef[]
  retry_after_pull: boolean
  attempts: number
  sent_at: string | null
}

export interface PendingMarkRecord {
  key: string
  table: SyncedTableName
  record_id: string
  op_id: string
  status: 'waiting' | 'rejected'
}

export interface ServerShadowRecord {
  key: string
  table: SyncedTableName
  record_id: string
  seq: number
  row: Record<string, unknown> | null
}

export interface DraftRecord {
  key: string
  staff_id: string
  screen: string
  data: Record<string, unknown>
  updated_at: string
}

export interface DeviceSettingRecord {
  key: string
  value: unknown
}

export interface ComputerConfig {
  device_id: string
  device_number: number
  label: string
  department: 'cashier' | 'pharmacy' | 'store' | 'office'
  device_kind?: 'computer' | 'store_phone'
  clinic_id: string
  sound_enabled: boolean
  /** Local receipt destination; existing computers default to PDF downloads. */
  receipt_output?: 'download' | 'printer'
}

export interface SyncStateMeta {
  last_seq: number
  data_version: number
  last_sync_at: string | null
  initial_download_done: boolean
  total_estimated_rows: number
  downloaded_rows: number
  current_table: string | null
}

export type RestoreJobStep =
  'register_device' | 'replay_ops' | 'reserve_numbers' | 'pulling' | 'cleanup'

export interface RestoreJobState {
  job_id: string
  target_data_version: number
  step: RestoreJobStep
  pull_cursor_seq: number
  server_last_seq: number
  cutoff_iso: string
  started_at: string
}

export interface ReservedNumbersState {
  patient: number[]
  visit: number[]
}

export interface LocalStaffAuthRecord {
  staff_id: string
  user_id: string
  username: string
  full_name: string
  roles: string[]
  pin_salt: string
  pin_hash: string
  failed_pin_attempts: number
  pin_lockout_until: string | null
  last_unlocked_at: string
  last_password_auth_at: string
  session_expired: boolean
  session_storage_key: string
}

export interface NotificationReadRecord {
  key: string
  staff_id: string
  notification_id: string
  read_at: string
}

export interface LocalAppErrorRecord {
  id: string
  hospital_code: string
  device_number: number | null
  screen: string
  error_code: string
  app_version: string
  occurred_at: string
  sent_at: string | null
}

/** Local-only derived summary table, never synced. Updated atomically with visits/bill_items/payments/dispenses. */
export interface VisitTotalsRecord {
  visit_id: string
  clinic_id: string
  patient_id: string | null
  total: number
  paid: number
  balance: number
  status: 'unpaid' | 'part_paid' | 'paid' | 'credit'
  missing_prices: number
  drugs_to_give?: number
  last_activity_at: string
}

export interface PriceListItem {
  target_type: 'service' | 'product_unit' | 'cash_receiver'
  target_id: string | null
  name?: string
  old_price?: number | null
  new_price?: number | null
  /** Only when the size of a unit changes too, e.g. Box of 100 becomes 200. */
  old_size?: number
  new_size?: number
  old_value?: unknown
  new_value?: unknown
}

export type PriceListStatus =
  | 'waiting'
  | 'confirmed'
  | 'refused'
  | 'taken_back'
  | 'unconfirmed'
  | 'one_person'

export interface PriceListRecord {
  id: string
  clinic_id: string
  kind: 'prices' | 'cash_receiver'
  status: PriceListStatus
  items: PriceListItem[]
  note: string | null
  entered_by: string
  entered_at: string
  server_entered_at?: string
  decided_by: string | null
  decided_at: string | null
  decision_reason: string | null
  created_by: string
  created_at: string
  seq: number
}

export type StaffRequestStatus =
  | 'waiting'
  | 'approved_away'
  | 'approved'
  | 'refused'
  | 'kept'
  | 'undone'
  | 'used'
  | 'done'

export interface StaffRequestRecord {
  id: string
  clinic_id: string
  action: 'add' | 'set_roles' | 'deactivate' | 'activate' | 'reset_password'
  target_staff_id: string | null
  full_name: string
  username: string
  roles: string[]
  /** The state before the change, so Undo can restore it. */
  previous_roles?: string[] | null
  previous_active?: boolean | null
  previous_undone_by_director?: boolean | null
  status: StaffRequestStatus
  asked_by: string
  asked_at: string
  decided_by: string | null
  decided_at: string | null
  decision_reason: string | null
  created_by: string
  created_at: string
  seq: number
}
