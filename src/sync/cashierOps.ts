import { getHospitalDb } from '@/db/database'
import type { CashClosingRecord, PaymentRecord } from '@/db/types'
import {
  enqueueAndApplyOp,
  enqueueBillItemsAndPaymentAtomic,
  type OpMakerInfo,
} from '@/sync/localApply'
import { getHospitalSyncEngine } from '@/sync/receiver'

async function resolveMaker(
  hospitalCode: string,
  preferredStaffId?: string,
  provided?: OpMakerInfo,
): Promise<OpMakerInfo> {
  if (provided) return provided
  const db = getHospitalDb(hospitalCode)
  const staffRec = preferredStaffId
    ? await db.local_staff_auth.get(preferredStaffId)
    : await db.local_staff_auth.toCollection().first()
  return {
    staffId: staffRec?.staff_id ?? preferredStaffId ?? 'local-staff',
    fullName: staffRec?.full_name ?? 'Cashier',
    username: staffRec?.username ?? 'cashier',
  }
}

export async function openVisitOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  maker?: OpMakerInfo
  deviceId?: string
  patientId: string | null
  isWalkIn?: boolean
  buyerName?: string | null
  isEmergency?: boolean
  items?: Array<Record<string, unknown>>
}): Promise<{ visitId: string; visitNumber: string }> {
  const maker = await resolveMaker(
    params.hospitalCode,
    params.staffId,
    params.maker,
  )
  const visitId = crypto.randomUUID()
  const nowIso = new Date().toISOString()
  const op = await enqueueAndApplyOp(params.hospitalCode, {
    type: 'visit.open',
    clinicId: params.clinicId,
    deviceId: params.deviceId,
    maker,
    payload: {
      id: visitId,
      patient_id: params.isWalkIn ? null : params.patientId,
      opened_at: nowIso,
      is_walk_in: Boolean(params.isWalkIn),
      buyer_name: params.isWalkIn ? params.buyerName?.trim() || null : null,
      is_emergency: Boolean(params.isEmergency),
      items: params.items ?? [],
    },
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
  return {
    visitId,
    visitNumber: String(op.payload.visit_number ?? ''),
  }
}

export async function moveVisitOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  maker?: OpMakerInfo
  deviceId?: string
  visitId: string
  targetPatientId: string
}): Promise<void> {
  const maker = await resolveMaker(
    params.hospitalCode,
    params.staffId,
    params.maker,
  )
  await enqueueAndApplyOp(params.hospitalCode, {
    type: 'visit.move',
    clinicId: params.clinicId,
    deviceId: params.deviceId,
    maker,
    payload: {
      visit_id: params.visitId,
      target_patient_id: params.targetPatientId,
    },
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
}

export async function addBillItemsOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  maker?: OpMakerInfo
  deviceId?: string
  visitId: string
  items: Array<Record<string, unknown>>
  clearDraftScreen?: string
  pendingVisit?: {
    patient_id: string | null
    is_walk_in: boolean
    buyer_name: string | null
    is_emergency: boolean
    opened_at?: string
  }
}): Promise<void> {
  if (params.items.length === 0) return
  const maker = await resolveMaker(
    params.hospitalCode,
    params.staffId,
    params.maker,
  )
  await enqueueBillItemsAndPaymentAtomic(params.hospitalCode, {
    clinicId: params.clinicId,
    visitId: params.visitId,
    deviceId: params.deviceId,
    maker,
    items: params.items,
    clearDraftScreen: params.clearDraftScreen,
    pendingVisit: params.pendingVisit,
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
}

export async function cancelBillItemOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  maker?: OpMakerInfo
  deviceId?: string
  billItemId: string
  reason: string
}): Promise<void> {
  const maker = await resolveMaker(
    params.hospitalCode,
    params.staffId,
    params.maker,
  )
  await enqueueAndApplyOp(params.hospitalCode, {
    type: 'bill.cancel_item',
    clinicId: params.clinicId,
    deviceId: params.deviceId,
    maker,
    payload: {
      bill_item_id: params.billItemId,
      reason: params.reason.trim(),
    },
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
}

export async function setBillItemPriceOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  maker?: OpMakerInfo
  deviceId?: string
  billItemId: string
  unitPrice: number
}): Promise<void> {
  const maker = await resolveMaker(
    params.hospitalCode,
    params.staffId,
    params.maker,
  )
  await enqueueAndApplyOp(params.hospitalCode, {
    type: 'bill.set_price',
    clinicId: params.clinicId,
    deviceId: params.deviceId,
    maker,
    payload: {
      bill_item_id: params.billItemId,
      unit_price: params.unitPrice,
    },
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
}

export async function saveDraftAndRecordPaymentOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  maker?: OpMakerInfo
  deviceId?: string
  visitId: string
  draftItems: Array<Record<string, unknown>>
  payment: {
    kind: 'payment' | 'deposit'
    method: string
    amount: number
    reference?: string | null
    takenAt?: string
  }
  clearDraftScreen?: string
  pendingVisit?: {
    patient_id: string | null
    is_walk_in: boolean
    buyer_name: string | null
    is_emergency: boolean
    opened_at?: string
  }
}): Promise<{ payment: PaymentRecord }> {
  const maker = await resolveMaker(
    params.hospitalCode,
    params.staffId,
    params.maker,
  )
  const res = await enqueueBillItemsAndPaymentAtomic(params.hospitalCode, {
    clinicId: params.clinicId,
    visitId: params.visitId,
    deviceId: params.deviceId,
    maker,
    items: params.draftItems,
    payment: {
      kind: params.payment.kind,
      method: params.payment.method,
      amount: params.payment.amount,
      reference: params.payment.reference ?? null,
      taken_at: params.payment.takenAt,
    },
    clearDraftScreen: params.clearDraftScreen,
    pendingVisit: params.pendingVisit,
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
  if (!res.paymentRecord) {
    throw new Error('payment_not_created')
  }
  return { payment: res.paymentRecord }
}

export async function refundPaymentOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  maker?: OpMakerInfo
  deviceId?: string
  visitId: string
  correctsPaymentId: string
  method: string
  amount: number
  reason: string
}): Promise<{ refund: PaymentRecord }> {
  const maker = await resolveMaker(
    params.hospitalCode,
    params.staffId,
    params.maker,
  )
  const id = crypto.randomUUID()
  const nowIso = new Date().toISOString()
  await enqueueAndApplyOp(params.hospitalCode, {
    type: 'payment.refund',
    clinicId: params.clinicId,
    deviceId: params.deviceId,
    maker,
    payload: {
      id,
      visit_id: params.visitId,
      corrects_payment_id: params.correctsPaymentId,
      method: params.method,
      amount: params.amount,
      reason: params.reason.trim(),
      taken_at: nowIso,
    },
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
  const saved = await getHospitalDb(params.hospitalCode).payments.get(id)
  if (!saved) throw new Error('refund_not_created')
  return { refund: saved }
}

export async function correctPaymentOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  maker?: OpMakerInfo
  deviceId?: string
  visitId: string
  correctsPaymentId: string
  newMethod: string
  newAmount: number
  newReference?: string | null
  reason: string
}): Promise<{
  correction: PaymentRecord
  replacement: PaymentRecord | null
}> {
  const maker = await resolveMaker(
    params.hospitalCode,
    params.staffId,
    params.maker,
  )
  const corrId = crypto.randomUUID()
  const newId = params.newAmount > 0 ? crypto.randomUUID() : null
  await enqueueAndApplyOp(params.hospitalCode, {
    type: 'payment.correct',
    clinicId: params.clinicId,
    deviceId: params.deviceId,
    maker,
    payload: {
      visit_id: params.visitId,
      corrects_payment_id: params.correctsPaymentId,
      correction_payment_id: corrId,
      new_payment_id: newId,
      new_method: params.newAmount > 0 ? params.newMethod : '',
      new_amount: params.newAmount,
      new_reference: params.newReference?.trim() || null,
      reason: params.reason.trim(),
    },
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
  const db = getHospitalDb(params.hospitalCode)
  const [correction, replacement] = await Promise.all([
    db.payments.get(corrId),
    newId ? db.payments.get(newId) : Promise.resolve(undefined),
  ])
  if (!correction) throw new Error('correction_not_created')
  return { correction, replacement: replacement ?? null }
}

export async function closeCashDayOp(params: {
  hospitalCode: string
  clinicId: string
  staffId?: string
  maker?: OpMakerInfo
  deviceId?: string
  countedCash: number
  note: string | null
  paymentIds: string[]
}): Promise<{ closing: CashClosingRecord }> {
  const maker = await resolveMaker(
    params.hospitalCode,
    params.staffId,
    params.maker,
  )
  const id = crypto.randomUUID()
  const nowIso = new Date().toISOString()
  await enqueueAndApplyOp(params.hospitalCode, {
    type: 'cash.close',
    clinicId: params.clinicId,
    deviceId: params.deviceId,
    maker,
    payload: {
      id,
      closed_at: nowIso,
      counted_cash: params.countedCash,
      note: params.note?.trim() || null,
      payment_ids: params.paymentIds,
    },
  })
  getHospitalSyncEngine(params.hospitalCode).requestSaveSync()
  const saved = await getHospitalDb(params.hospitalCode).cash_closings.get(id)
  if (!saved) throw new Error('closing_not_created')
  return { closing: saved }
}
