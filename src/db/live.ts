import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import type { ClinicRecord, DeviceRecord, VisitRecord } from '@/db/types'
import { datePartsInTimeZone, hospitalDayRangeUtcIso } from '@/lib/format'
import {
  computeDayMoneyReport,
  computeNotClosedYetRows,
  type NotClosedYetRow,
} from '@/rules/reports'

function isIsoOnHospitalDay(
  iso: string | null | undefined,
  dayKey: string,
  timeZone?: string | null,
): boolean {
  if (!iso) return false
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return false
  const p = datePartsInTimeZone(d, timeZone)
  const key = `${p.year}-${String(p.month + 1).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
  return key === dayKey
}

function dayRangeForHospitalKey(
  dayKey: string,
  timeZone?: string | null,
): { startIso: string; endIso: string } {
  // Compute UTC range for the hospital's exact local day with a 2-hour DST margin;
  // every row is also checked by isIsoOnHospitalDay so nothing leaks from yesterday.
  const noon = new Date(`${dayKey}T12:00:00.000Z`)
  const range = hospitalDayRangeUtcIso(noon, timeZone)
  const padMs = 2 * 60 * 60 * 1000
  return {
    startIso: new Date(Date.parse(range.startIso) - padMs).toISOString(),
    endIso: new Date(Date.parse(range.endIso) + padMs).toISOString(),
  }
}

export type LivePlace = 'cashier' | 'pharmacy' | 'store'

export type LiveActionKind =
  | 'payment'
  | 'deposit'
  | 'refund'
  | 'correction'
  | 'closing'
  | 'handover'
  | 'cancel'
  | 'payment_request_asked'
  | 'payment_request_paid'
  | 'payment_request_refused'
  | 'payment_request_not_enough'
  | 'payment_request_no_account'
  | 'payment_request_no_answer'
  | 'payment_request_not_possible'
  | 'dispense'
  | 'return'
  | 'pharmacy_shift'
  | 'stock_delivery'
  | 'stock_fix_delivery'
  | 'stock_transfer'
  | 'stock_count'
  | 'stock_opening'
  | 'stock_remove'
  | 'stock_give'
  | 'stock_return'
  | 'stock_request'

export interface LiveActionItem {
  id: string
  place: LivePlace
  kind: LiveActionKind
  at: string
  staffId: string
  staffName: string
  deviceId?: string | null
  method?: string
  receiptNumber?: string
  detail?: string
  status?: string
  amount?: number | null
  quantity?: number | null
  linkTo?: string
}

export interface LivePersonStatus {
  staffId: string
  name: string
  lastActionAt: string
  working: boolean
}

export interface LiveOpenShift {
  key: string
  staffId: string
  deviceId: string
  deviceLabel: string
  name: string
  since: string
}

export interface LiveBoardData {
  dayKey: string
  observedAt: number
  devices: DeviceRecord[]
  openCash: NotClosedYetRow[]
  cashier: {
    receivedByMethod: Record<string, number>
    refundedByMethod: Record<string, number>
    waitingBillsCount: number
    openShifts: LiveOpenShift[]
    people: LivePersonStatus[]
    actions: LiveActionItem[]
  }
  pharmacy: {
    dispensedTodayCount: number
    waitingBillsCount: number
    openRequestsCount: number
    people: LivePersonStatus[]
    actions: LiveActionItem[]
  }
  store: {
    deliveriesTodayCount: number
    sendOutsTodayCount: number
    openRequestsCount: number
    unconfirmedTransfersCount: number
    people: LivePersonStatus[]
    actions: LiveActionItem[]
  }
  disconnectedDevices: Array<{ id: string; label: string; lastSeen: string }>
  staffList: Array<{ id: string; name: string }>
}

function buildPeopleStatus(
  actions: readonly LiveActionItem[],
  nowMs: number,
): LivePersonStatus[] {
  const latest = new Map<string, { name: string; at: string }>()
  for (const a of actions) {
    const prev = latest.get(a.staffId)
    if (!prev || a.at > prev.at) {
      latest.set(a.staffId, { name: a.staffName, at: a.at })
    }
  }
  const workingWindowMs = 30 * 60 * 1000
  return Array.from(latest.entries())
    .map(([staffId, v]) => ({
      staffId,
      name: v.name,
      lastActionAt: v.at,
      working: nowMs - Date.parse(v.at) <= workingWindowMs,
    }))
    .sort((a, b) => b.lastActionAt.localeCompare(a.lastActionAt))
}

export function useLiveBoardData(
  hospitalCode: string,
  clinic: ClinicRecord | null | undefined,
  dayKey: string,
) {
  const code = normalizeHospitalCode(hospitalCode)
  const clinicId = clinic?.id ?? ''
  const timeZone = clinic?.time_zone ?? null
  const valid =
    isValidHospitalCode(code) &&
    Boolean(clinicId) &&
    /^\d{4}-\d{2}-\d{2}$/.test(dayKey)

  const data = useLiveQuery(async (): Promise<LiveBoardData | null> => {
    if (!valid || !clinic) return null
    const db = getHospitalDb(code)
    const { startIso, endIso } = dayRangeForHospitalKey(dayKey, timeZone)
    const nowMs = Date.now()
    const clinicMethods = clinic.payment_methods ?? [
      'cash',
      'mtn_momo',
      'orange_money',
    ]

    // Strictly indexed reads bounded to the hospital day (no whole-table scans on visits or bill_items).
    const [
      staffList,
      devices,
      paymentsRaw,
      billItemsRaw,
      closingsRaw,
      handoversRaw,
      dispensesRaw,
      pharmShiftsRaw,
      stockDocsRaw,
      stockRequestsRaw,
      openStockRequests,
      paymentRequestsRaw,
      recentPaymentsForOpen,
      waitingDrugsCount,
    ] = await Promise.all([
      db.staff.where('clinic_id').equals(clinicId).toArray(),
      db.devices.where('clinic_id').equals(clinicId).toArray(),
      db.payments
        .where('[clinic_id+taken_at]')
        .between([clinicId, startIso], [clinicId, endIso], true, true)
        .toArray(),
      db.bill_items
        .where('[clinic_id+created_at]')
        .between([clinicId, startIso], [clinicId, endIso], true, true)
        .toArray(),
      db.cash_closings
        .where('[clinic_id+closed_at]')
        .between([clinicId, startIso], [clinicId, endIso], true, true)
        .toArray(),
      db.cash_handovers
        .where('[clinic_id+received_at]')
        .between([clinicId, startIso], [clinicId, endIso], true, true)
        .toArray(),
      db.dispenses
        .where('[clinic_id+created_at]')
        .between([clinicId, startIso], [clinicId, endIso], true, true)
        .toArray(),
      db.pharmacy_shifts
        .where('[clinic_id+closed_at]')
        .between([clinicId, startIso], [clinicId, endIso], true, true)
        .toArray(),
      db.stock_documents
        .where('[clinic_id+created_at]')
        .between([clinicId, startIso], [clinicId, endIso], true, true)
        .toArray(),
      db.stock_requests
        .where('[clinic_id+created_at]')
        .between([clinicId, startIso], [clinicId, endIso], true, true)
        .toArray(),
      db.stock_requests
        .where('clinic_id')
        .equals(clinicId)
        .filter((r) => r.status === 'open')
        .count(),
      db.payment_requests
        .where('[clinic_id+asked_at]')
        .between([clinicId, startIso], [clinicId, endIso], true, true)
        .toArray(),
      db.payments
        .where('clinic_id')
        .equals(clinicId)
        .filter((p) => p.closing_id === null)
        .toArray(),
      db.visit_totals
        .where('drugs_to_give')
        .above(0)
        .filter((vt) => vt.clinic_id === clinicId)
        .count(),
    ])

    const openParentIds = [
      ...new Set(
        recentPaymentsForOpen.flatMap((payment) =>
          payment.corrects_payment_id ? [payment.corrects_payment_id] : [],
        ),
      ),
    ]
    const openParents = openParentIds.length
      ? await db.payments.bulkGet(openParentIds)
      : []
    const openPaymentsWithParents = [
      ...recentPaymentsForOpen,
      ...openParents.filter((payment): payment is NonNullable<typeof payment> =>
        Boolean(payment && payment.clinic_id === clinicId),
      ),
    ]

    // Filter strictly to the exact hospital day in the hospital's time zone.
    const paymentsToday = paymentsRaw.filter((p) =>
      isIsoOnHospitalDay(p.taken_at, dayKey, timeZone),
    )
    const billItemsToday = billItemsRaw.filter(
      (b) =>
        isIsoOnHospitalDay(b.created_at, dayKey, timeZone) ||
        isIsoOnHospitalDay(b.cancelled_at, dayKey, timeZone),
    )
    const closingsToday = closingsRaw.filter((c) =>
      isIsoOnHospitalDay(c.closed_at, dayKey, timeZone),
    )
    const handoversToday = handoversRaw.filter((h) =>
      isIsoOnHospitalDay(h.received_at, dayKey, timeZone),
    )
    const dispensesToday = dispensesRaw.filter((d) =>
      isIsoOnHospitalDay(d.created_at, dayKey, timeZone),
    )
    const pharmShiftsToday = pharmShiftsRaw.filter((s) =>
      isIsoOnHospitalDay(s.closed_at, dayKey, timeZone),
    )
    const stockDocsToday = stockDocsRaw.filter(
      (d) =>
        d.doc_date === dayKey ||
        isIsoOnHospitalDay(d.created_at, dayKey, timeZone),
    )
    const stockRequestsToday = stockRequestsRaw.filter((r) =>
      isIsoOnHospitalDay(r.created_at, dayKey, timeZone),
    )
    const paymentRequestsToday = paymentRequestsRaw.filter(
      (r) =>
        isIsoOnHospitalDay(r.asked_at, dayKey, timeZone) ||
        isIsoOnHospitalDay(r.answered_at, dayKey, timeZone),
    )

    // Lookup only the referenced visits (and open balances for today's bills).
    const referencedVisitIds = Array.from(
      new Set([
        ...paymentsToday.map((p) => p.visit_id),
        ...billItemsToday.map((b) => b.visit_id),
        ...dispensesToday.map((d) => d.visit_id),
        ...paymentRequestsToday.map((r) => r.visit_id),
      ]),
    )
    const dispenseBillItemIds = Array.from(
      new Set(dispensesToday.map((d) => d.bill_item_id).filter(Boolean)),
    )
    const [visitsRaw, dispenseItemsRaw] = await Promise.all([
      referencedVisitIds.length > 0
        ? db.visits.bulkGet(referencedVisitIds)
        : Promise.resolve([]),
      dispenseBillItemIds.length > 0
        ? db.bill_items.bulkGet(dispenseBillItemIds)
        : Promise.resolve([]),
    ])
    const visitsList: VisitRecord[] = []
    for (const v of visitsRaw) {
      if (v) visitsList.push(v)
    }
    const visitMap = new Map(visitsList.map((v) => [v.id, v]))
    const dispenseItemNameById = new Map<string, string>()
    for (const bi of dispenseItemsRaw) {
      if (bi) dispenseItemNameById.set(bi.id, bi.name)
    }

    // Today's unpaid bills count via visit_totals indexed by [clinic_id+last_activity_at].
    const todayTotals = await db.visit_totals
      .where('[clinic_id+last_activity_at]')
      .between([clinicId, startIso], [clinicId, endIso], true, true)
      .toArray()
    const waitingPaymentBills = todayTotals.filter(
      (vt) =>
        vt.balance > 0 &&
        isIsoOnHospitalDay(vt.last_activity_at, dayKey, timeZone),
    ).length

    const staffById = new Map(staffList.map((s) => [s.id, s.full_name]))
    const deviceById = new Map(
      (devices as DeviceRecord[]).map((d) => [d.id, d.label]),
    )
    const staffName = (id: string) => staffById.get(id) ?? '—'
    const deviceLabel = (id: string) => deviceById.get(id) ?? '—'

    // Cashier totals reuse computeDayMoneyReport so numbers always match Reports > Money.
    const dayMoney = computeDayMoneyReport({
      dayKey,
      billItems: billItemsToday.map((b) => ({
        id: b.id,
        visit_id: b.visit_id,
        kind: b.kind,
        service_id: b.service_id,
        product_id: b.product_id,
        quantity: b.quantity,
        unit_price: b.unit_price,
        amount: b.amount,
        given_at: b.given_at ?? null,
        cancelled_at: b.cancelled_at,
        created_at: b.created_at,
        takes_back_item_id: b.takes_back_item_id ?? null,
      })),
      payments: paymentsToday.map((p) => ({
        id: p.id,
        visit_id: p.visit_id,
        kind: p.kind,
        method: p.method,
        amount: p.amount,
        receipt_number: p.receipt_number,
        reason: p.reason,
        taken_at: p.taken_at,
        created_by: p.created_by,
        created_at: p.created_at,
        corrects_payment_id: p.corrects_payment_id,
      })),
      serviceCategoryById: new Map(),
      visitDischargedAtById: new Map(
        visitsList.map((v) => [v.id, v.discharged_at ?? null]),
      ),
      paymentsByIdLookup: new Map(
        paymentsToday.map((p) => [
          p.id,
          {
            id: p.id,
            visit_id: p.visit_id,
            kind: p.kind,
            method: p.method,
            amount: p.amount,
            receipt_number: p.receipt_number,
            reason: p.reason,
            taken_at: p.taken_at,
            created_by: p.created_by,
            created_at: p.created_at,
            corrects_payment_id: p.corrects_payment_id,
          },
        ]),
      ),
      billItemsByIdLookup: new Map(
        billItemsToday.map((b) => [
          b.id,
          {
            id: b.id,
            visit_id: b.visit_id,
            kind: b.kind,
            service_id: b.service_id,
            product_id: b.product_id,
            quantity: b.quantity,
            unit_price: b.unit_price,
            amount: b.amount,
            given_at: b.given_at ?? null,
            cancelled_at: b.cancelled_at,
            created_at: b.created_at,
            takes_back_item_id: b.takes_back_item_id ?? null,
          },
        ]),
      ),
      timeZone,
    })

    const receivedByMethod: Record<string, number> = {}
    const refundedByMethod: Record<string, number> = {}
    for (const m of clinicMethods) {
      receivedByMethod[m] = dayMoney.receivedByMethod[m] ?? 0
      refundedByMethod[m] = dayMoney.refundRows
        .filter((r) => r.method === m)
        .reduce((sum, r) => sum + Math.abs(r.amount), 0)
    }

    // Group open shifts by cashier + computer, only where a real payment exists.
    const openShiftByKey = new Map<
      string,
      { staffId: string; deviceId: string; since: string }
    >()
    for (const p of recentPaymentsForOpen) {
      if (p.kind !== 'payment' && p.kind !== 'deposit' && p.kind !== 'refund') {
        continue
      }
      const k = `${p.created_by}:${p.device_id}`
      const prev = openShiftByKey.get(k)
      if (!prev || p.taken_at < prev.since) {
        openShiftByKey.set(k, {
          staffId: p.created_by,
          deviceId: p.device_id,
          since: p.taken_at,
        })
      }
    }

    const cashierActions: LiveActionItem[] = []
    for (const p of paymentsToday) {
      const v = visitMap.get(p.visit_id)
      const kind: LiveActionKind =
        p.kind === 'deposit'
          ? 'deposit'
          : p.kind === 'refund'
            ? 'refund'
            : p.kind === 'correction'
              ? 'correction'
              : 'payment'
      cashierActions.push({
        id: `pay:${p.id}`,
        deviceId: p.device_id,
        place: 'cashier',
        kind,
        at: p.taken_at,
        staffId: p.created_by,
        staffName: staffName(p.created_by),
        method: p.method,
        receiptNumber: p.receipt_number,
        amount: p.amount,
        linkTo: v ? `cashier/bill/${v.id}` : undefined,
      })
    }
    for (const r of paymentRequestsToday) {
      if (isIsoOnHospitalDay(r.asked_at, dayKey, timeZone)) {
        cashierActions.push({
          id: `preq-ask:${r.id}`,
          deviceId: r.device_id,
          place: 'cashier',
          kind: 'payment_request_asked',
          at: r.asked_at,
          staffId: r.asked_by,
          staffName: staffName(r.asked_by),
          method: r.method,
          amount: r.amount,
          linkTo: `cashier/bill/${r.visit_id}`,
        })
      }
      if (
        r.state !== 'waiting' &&
        isIsoOnHospitalDay(r.answered_at, dayKey, timeZone)
      ) {
        const answerKind: LiveActionKind =
          r.state === 'paid'
            ? 'payment_request_paid'
            : r.state === 'refused'
              ? 'payment_request_refused'
              : r.reason === 'not_enough_money'
                ? 'payment_request_not_enough'
                : r.reason === 'no_account'
                  ? 'payment_request_no_account'
                  : r.state === 'no_answer'
                    ? 'payment_request_no_answer'
                    : 'payment_request_not_possible'
        cashierActions.push({
          id: `preq-ans:${r.id}`,
          deviceId: r.device_id,
          place: 'cashier',
          kind: answerKind,
          at: r.answered_at!,
          staffId: r.asked_by,
          staffName: staffName(r.asked_by),
          method: r.method,
          amount: r.amount,
          linkTo: `cashier/bill/${r.visit_id}`,
        })
      }
    }
    for (const c of closingsToday) {
      cashierActions.push({
        id: `close:${c.id}`,
        deviceId: c.device_id,
        place: 'cashier',
        kind: 'closing',
        at: c.closed_at,
        staffId: c.cashier_id,
        staffName: staffName(c.cashier_id),
        amount: c.counted_cash,
        linkTo: 'reports/closings',
      })
    }
    for (const h of handoversToday) {
      cashierActions.push({
        id: `handover:${h.id}`,
        place: 'cashier',
        kind: 'handover',
        at: h.received_at,
        staffId: h.received_by,
        staffName: staffName(h.received_by),
        amount: h.amount_received,
        linkTo: 'reports/closings',
      })
    }
    for (const b of billItemsToday) {
      if (isIsoOnHospitalDay(b.cancelled_at, dayKey, timeZone)) {
        cashierActions.push({
          id: `cancel:${b.id}`,
          place: 'cashier',
          kind: 'cancel',
          at: b.cancelled_at!,
          staffId: b.cancelled_by ?? b.created_by,
          staffName: staffName(b.cancelled_by ?? b.created_by),
          detail: b.cancel_reason ? `${b.name} (${b.cancel_reason})` : b.name,
          linkTo: `cashier/bill/${b.visit_id}`,
        })
      }
    }
    cashierActions.sort((a, b) => b.at.localeCompare(a.at))

    const pharmacyActions: LiveActionItem[] = []
    for (const d of dispensesToday) {
      pharmacyActions.push({
        id: `disp:${d.id}`,
        deviceId: d.device_id,
        place: 'pharmacy',
        kind: d.kind === 'return' ? 'return' : 'dispense',
        at: d.created_at,
        staffId: d.created_by,
        staffName: staffName(d.created_by),
        quantity: Math.abs(d.quantity),
        detail: dispenseItemNameById.get(d.bill_item_id) || undefined,
        linkTo: `pharmacy/dispense/${d.visit_id}`,
      })
    }
    for (const ps of pharmShiftsToday) {
      pharmacyActions.push({
        id: `pshift:${ps.id}`,
        deviceId: ps.device_id,
        place: 'pharmacy',
        kind: 'pharmacy_shift',
        at: ps.closed_at,
        staffId: ps.pharmacist_id,
        staffName: staffName(ps.pharmacist_id),
        linkTo: 'reports/to-receive',
      })
    }
    pharmacyActions.sort((a, b) => b.at.localeCompare(a.at))

    const storeActions: LiveActionItem[] = []
    let deliveriesTodayCount = 0
    let sendOutsTodayCount = 0
    let unconfirmedTransfersCount = 0
    for (const d of stockDocsToday) {
      if (d.kind === 'delivery') deliveriesTodayCount += 1
      if (d.kind === 'transfer' && d.location === 'pharmacy') {
        sendOutsTodayCount += 1
        if (!d.transfer_confirmed_at) unconfirmedTransfersCount += 1
      }
      const docKind: LiveActionKind =
        d.kind === 'delivery'
          ? 'stock_delivery'
          : d.kind === 'fix_delivery'
            ? 'stock_fix_delivery'
            : d.kind === 'transfer'
              ? 'stock_transfer'
              : d.kind === 'count'
                ? 'stock_count'
                : d.kind === 'opening'
                  ? 'stock_opening'
                  : d.kind === 'given'
                    ? 'stock_give'
                    : 'stock_remove'
      const detail = [d.supplier || d.department, d.taken_by]
        .filter(Boolean)
        .join(' · ')
      storeActions.push({
        id: `sdoc:${d.id}`,
        deviceId: d.device_id,
        place: 'store',
        kind: docKind,
        at: d.created_at,
        staffId: d.created_by,
        staffName: staffName(d.created_by),
        detail: detail || undefined,
        linkTo:
          d.kind === 'delivery' || d.kind === 'fix_delivery'
            ? `stock/deliveries/${d.id}`
            : 'reports/stock-checks',
      })
    }
    for (const r of stockRequestsToday) {
      storeActions.push({
        id: `sreq:${r.id}`,
        deviceId: r.device_id,
        place: 'store',
        kind: 'stock_request',
        at: r.created_at,
        staffId: r.created_by,
        staffName: staffName(r.created_by),
        status: r.status,
      })
    }
    storeActions.sort((a, b) => b.at.localeCompare(a.at))

    const disconnectedDevices = (devices as DeviceRecord[])
      .filter(
        (d) =>
          Boolean(d.last_seen) &&
          nowMs - Date.parse(d.last_seen) > 15 * 60 * 1000,
      )
      .map((d) => ({
        id: d.id,
        label: d.label,
        lastSeen: d.last_seen,
      }))

    return {
      dayKey,
      observedAt: nowMs,
      devices,
      openCash: computeNotClosedYetRows(openPaymentsWithParents, clinicMethods),
      cashier: {
        receivedByMethod,
        refundedByMethod,
        waitingBillsCount: waitingPaymentBills,
        openShifts: Array.from(openShiftByKey.entries()).map(([key, s]) => ({
          key,
          staffId: s.staffId,
          deviceId: s.deviceId,
          deviceLabel: deviceLabel(s.deviceId),
          name: staffName(s.staffId),
          since: s.since,
        })),
        // Exclude cash handover receivers (Accountant/Treasurer/Director) from "Cashier" working status
        people: buildPeopleStatus(
          cashierActions.filter((a) => a.kind !== 'handover'),
          nowMs,
        ),
        actions: cashierActions,
      },
      pharmacy: {
        dispensedTodayCount: dispensesToday.filter((d) => d.kind === 'dispense')
          .length,
        waitingBillsCount: waitingDrugsCount,
        openRequestsCount: openStockRequests,
        people: buildPeopleStatus(pharmacyActions, nowMs),
        actions: pharmacyActions,
      },
      store: {
        deliveriesTodayCount,
        sendOutsTodayCount,
        openRequestsCount: openStockRequests,
        unconfirmedTransfersCount,
        people: buildPeopleStatus(storeActions, nowMs),
        actions: storeActions,
      },
      disconnectedDevices,
      staffList: staffList
        .map((s) => ({ id: s.id, name: s.full_name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }
  }, [code, clinicId, dayKey, timeZone])

  return { data: data ?? null, loading: valid && data === undefined }
}
