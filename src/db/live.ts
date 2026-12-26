import { useLiveQuery } from 'dexie-react-hooks'
import { isValidHospitalCode, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import type { ClinicRecord, DeviceRecord } from '@/db/types'
import { computeDayMoneyReport } from '@/rules/reports'

function localDayBoundsUtcIso(dayKey: string): {
  startIso: string
  endIso: string
} {
  // ±1 day buffer handles hospital time zones cleanly; computeDayMoneyReport filters by exact hospital day.
  const baseMs = Date.parse(`${dayKey}T00:00:00.000Z`)
  return {
    startIso: new Date(baseMs - 24 * 60 * 60 * 1000).toISOString(),
    endIso: new Date(baseMs + 48 * 60 * 60 * 1000 - 1).toISOString(),
  }
}

export type LivePlace = 'cashier' | 'pharmacy' | 'store'

export interface LiveActionItem {
  id: string
  place: LivePlace
  kind: string
  at: string
  staffId: string
  staffName: string
  summary: string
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

export interface LiveBoardData {
  dayKey: string
  cashier: {
    receivedByMethod: Record<string, number>
    refundedByMethod: Record<string, number>
    waitingBillsCount: number
    openShifts: Array<{ staffId: string; name: string; since: string }>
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
    const { startIso, endIso } = localDayBoundsUtcIso(dayKey)
    const nowMs = Date.now()
    const clinicMethods = clinic.payment_methods ?? [
      'cash',
      'mtn_momo',
      'orange_money',
    ]

    // Use indexed bounds where available to stay fast on large hospitals.
    const [
      staffList,
      devices,
      paymentsToday,
      billItemsAll,
      visits,
      closingsToday,
      handoversToday,
      dispensesToday,
      pharmShiftsToday,
      stockDocsToday,
      stockRequests,
      openPayments,
      visitTotals,
    ] = await Promise.all([
      db.staff.where('clinic_id').equals(clinicId).toArray(),
      db.devices.where('clinic_id').equals(clinicId).toArray(),
      db.payments
        .where('taken_at')
        .between(startIso, endIso, true, true)
        .filter((p) => p.clinic_id === clinicId)
        .toArray(),
      db.bill_items
        .where('clinic_id')
        .equals(clinicId)
        .filter((b) => b.created_at >= startIso && b.created_at <= endIso)
        .toArray(),
      db.visits.where('clinic_id').equals(clinicId).toArray(),
      db.cash_closings
        .where('closed_at')
        .between(startIso, endIso, true, true)
        .filter((c) => c.clinic_id === clinicId)
        .toArray(),
      db.cash_handovers
        .where('clinic_id')
        .equals(clinicId)
        .filter((h) => h.received_at >= startIso && h.received_at <= endIso)
        .toArray(),
      db.dispenses
        .where('clinic_id')
        .equals(clinicId)
        .filter((d) => d.created_at >= startIso && d.created_at <= endIso)
        .toArray(),
      db.pharmacy_shifts
        .where('closed_at')
        .between(startIso, endIso, true, true)
        .filter((s) => s.clinic_id === clinicId)
        .toArray(),
      db.stock_documents
        .where('clinic_id')
        .equals(clinicId)
        .filter(
          (d) =>
            d.doc_date === dayKey ||
            (d.created_at >= startIso && d.created_at <= endIso),
        )
        .toArray(),
      db.stock_requests.where('clinic_id').equals(clinicId).toArray(),
      db.payments
        .where('clinic_id')
        .equals(clinicId)
        .filter((p) => p.closing_id === null)
        .toArray(),
      db.visit_totals.toArray(),
    ])

    const staffById = new Map(staffList.map((s) => [s.id, s.full_name]))
    const staffName = (id: string) => staffById.get(id) ?? '—'
    const visitMap = new Map(visits.map((v) => [v.id, v]))

    // Cashier totals reuse computeDayMoneyReport so numbers always match Reports > Money.
    const dayMoney = computeDayMoneyReport({
      dayKey,
      billItems: billItemsAll.map((b) => ({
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
        visits.map((v) => [v.id, v.discharged_at ?? null]),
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
        billItemsAll.map((b) => [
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

    const openShiftByKey = new Map<string, { staffId: string; since: string }>()
    for (const p of openPayments) {
      const k = `${p.created_by}:${p.device_id}`
      const prev = openShiftByKey.get(k)
      if (!prev || p.created_at < prev.since) {
        openShiftByKey.set(k, { staffId: p.created_by, since: p.created_at })
      }
    }

    const waitingPaymentBills = visitTotals.filter((vt) => {
      const v = visitMap.get(vt.visit_id)
      if (!v || v.clinic_id !== clinicId) return false
      return vt.balance > 0
    }).length

    const waitingDrugsBills = visitTotals.filter((vt) => {
      const v = visitMap.get(vt.visit_id)
      if (!v || v.clinic_id !== clinicId) return false
      return (vt.drugs_to_give ?? 0) > 0
    }).length

    const cashierActions: LiveActionItem[] = []
    for (const p of paymentsToday) {
      const v = visitMap.get(p.visit_id)
      cashierActions.push({
        id: `pay:${p.id}`,
        place: 'cashier',
        kind: p.kind,
        at: p.created_at,
        staffId: p.created_by,
        staffName: staffName(p.created_by),
        summary: `${p.kind} · ${p.method} · ${p.receipt_number}`,
        amount: p.amount,
        linkTo: v ? `cashier/bill/${v.id}` : undefined,
      })
    }
    for (const c of closingsToday) {
      cashierActions.push({
        id: `close:${c.id}`,
        place: 'cashier',
        kind: 'closing',
        at: c.closed_at,
        staffId: c.cashier_id,
        staffName: staffName(c.cashier_id),
        summary: 'cash.close',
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
        summary: 'cash.receive',
        amount: h.amount_received,
        linkTo: 'reports/closings',
      })
    }
    for (const b of billItemsAll) {
      if (
        b.cancelled_at &&
        b.cancelled_at >= startIso &&
        b.cancelled_at <= endIso
      ) {
        cashierActions.push({
          id: `cancel:${b.id}`,
          place: 'cashier',
          kind: 'cancel',
          at: b.cancelled_at,
          staffId: b.cancelled_by ?? b.created_by,
          staffName: staffName(b.cancelled_by ?? b.created_by),
          summary: `${b.name}${b.cancel_reason ? ` · ${b.cancel_reason}` : ''}`,
          linkTo: `cashier/bill/${b.visit_id}`,
        })
      }
    }
    cashierActions.sort((a, b) => b.at.localeCompare(a.at))

    const pharmacyActions: LiveActionItem[] = []
    for (const d of dispensesToday) {
      pharmacyActions.push({
        id: `disp:${d.id}`,
        place: 'pharmacy',
        kind: d.kind,
        at: d.created_at,
        staffId: d.created_by,
        staffName: staffName(d.created_by),
        summary: d.kind,
        quantity: Math.abs(d.quantity),
        linkTo: `pharmacy/dispense/${d.visit_id}`,
      })
    }
    for (const ps of pharmShiftsToday) {
      pharmacyActions.push({
        id: `pshift:${ps.id}`,
        place: 'pharmacy',
        kind: 'pharmacy_shift',
        at: ps.closed_at,
        staffId: ps.pharmacist_id,
        staffName: staffName(ps.pharmacist_id),
        summary: 'pharmacy.close_shift',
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
      storeActions.push({
        id: `sdoc:${d.id}`,
        place: 'store',
        kind: d.kind,
        at: d.created_at,
        staffId: d.created_by,
        staffName: staffName(d.created_by),
        summary: [d.kind, d.supplier || d.department, d.taken_by]
          .filter(Boolean)
          .join(' · '),
        linkTo:
          d.kind === 'delivery' || d.kind === 'fix_delivery'
            ? `stock/deliveries/${d.id}`
            : undefined,
      })
    }
    for (const r of stockRequests) {
      if (r.created_at >= startIso && r.created_at <= endIso) {
        storeActions.push({
          id: `sreq:${r.id}`,
          place: 'store',
          kind: 'request',
          at: r.created_at,
          staffId: r.created_by,
          staffName: staffName(r.created_by),
          summary: `stock.request · ${r.status}`,
        })
      }
    }
    storeActions.sort((a, b) => b.at.localeCompare(a.at))

    const openRequestsCount = stockRequests.filter(
      (r) => r.status === 'open',
    ).length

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
      cashier: {
        receivedByMethod,
        refundedByMethod,
        waitingBillsCount: waitingPaymentBills,
        openShifts: Array.from(openShiftByKey.values()).map((s) => ({
          ...s,
          name: staffName(s.staffId),
        })),
        people: buildPeopleStatus(cashierActions, nowMs),
        actions: cashierActions,
      },
      pharmacy: {
        dispensedTodayCount: dispensesToday.filter((d) => d.kind === 'dispense')
          .length,
        waitingBillsCount: waitingDrugsBills,
        openRequestsCount,
        people: buildPeopleStatus(pharmacyActions, nowMs),
        actions: pharmacyActions,
      },
      store: {
        deliveriesTodayCount,
        sendOutsTodayCount,
        openRequestsCount,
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
