import { useTranslation } from 'react-i18next'
import {
  ReceiptPaper,
  type PaperBillLine,
} from '@/components/shared/paper/ReceiptPaper'
import type { PrintBillSnapshot } from '@/db/cashier'
import type { ClinicRecord, PaymentRecord } from '@/db/types'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import { useRoomLineName } from '@/features/cashier/useRoomLineName'
import { formatDate, formatDateTime } from '@/lib/format'

export type BillPrintJob =
  | {
      kind: 'payment'
      payment: PaymentRecord
      snapshot: PrintBillSnapshot
      isCopy: boolean
      key: number
      output?: 'print' | 'download' | 'both'
    }
  /** The bill as it stands. */
  | { kind: 'bill'; snapshot: PrintBillSnapshot; key: number }
  /** The bill at discharge: dated on that moment, without cancelled rows. */
  | { kind: 'final'; snapshot: PrintBillSnapshot; key: number }

/** Every paper that belongs to one bill: receipt, slip, bill, final bill. */
export function BillPaper({
  job,
  clinic,
  staffName,
}: {
  job: BillPrintJob
  clinic: ClinicRecord
  staffName: string
}) {
  const { t, i18n } = useTranslation('cashier')
  const lang = i18n.language
  const timeZone = clinic.time_zone
  const { nameOfStay, nameOfItem } = useRoomLineName(timeZone)
  const { visit, patient, billItems, roomLines, payments, totals, staffNames } =
    job.snapshot
  const inBed = Boolean(visit.admitted_at && !visit.discharged_at)

  const items: PaperBillLine[] = [
    ...billItems
      .filter((item) => job.kind === 'bill' || !item.cancelled_at)
      .map((item) => ({
        id: item.id,
        name: nameOfItem(item, roomLines),
        unitLabel: item.unit_name,
        unitSize: item.unit_size,
        quantity: item.quantity,
        unitPrice: item.unit_price,
        amount: item.amount,
        cancelled: Boolean(item.cancelled_at),
        isRoom: item.kind === 'room',
        isProduct: item.kind === 'product',
      })),
    ...(inBed ? roomLines : []).map((line) => ({
      id: `room-so-far:${line.bed_stay_id}`,
      name: nameOfStay(line),
      unitLabel: line.unit_name,
      quantity: line.quantity,
      unitPrice: line.unit_price,
      amount: line.amount,
      cancelled: false,
      isRoom: true,
    })),
  ]

  const shared = {
    header: {
      hospitalName: clinic.name,
      address: clinic.address,
      phone: clinic.phone,
      footer: clinic.receipt_footer,
      isTestData: clinic.is_sample,
      isCopy: job.kind === 'payment' && job.isCopy,
    },
    visitNumber: visit.visit_number,
    patientLabel: visit.is_walk_in
      ? visit.buyer_name?.trim() || t('cashier:status.walk_in')
      : patient?.is_unknown_patient
        ? t('cashier:newPatient.unknownPatient')
        : (patient?.full_name ?? visit.visit_number),
    patientNumber: patient?.patient_number ?? null,
    currency: clinic.currency,
    notFinalNote: inBed,
  }

  if (job.kind !== 'payment') {
    const leftAt = visit.discharged_at ?? visit.opened_at
    return (
      <ReceiptPaper
        {...shared}
        title={t('cashier:paper.billTitle')}
        dateLabel={
          job.kind === 'final'
            ? formatDateTime(leftAt, lang, timeZone)
            : formatDate(visit.opened_at, lang, timeZone)
        }
        cashierName={staffName}
        items={items}
        total={totals.total}
        paid={totals.paid}
        balance={totals.balance}
      />
    )
  }

  const pay = job.payment
  const at = payments.findIndex((p) => p.id === pay.id)
  const paidUpToNow =
    at >= 0
      ? payments.slice(0, at + 1).reduce((sum, p) => sum + p.amount, 0)
      : totals.paid
  const isMoneyIn = pay.kind === 'payment' || pay.kind === 'deposit'
  return (
    <ReceiptPaper
      {...shared}
      title={
        pay.kind === 'refund'
          ? t('cashier:paper.refundTitle')
          : pay.kind === 'correction'
            ? t('cashier:paper.correctionTitle')
            : t('cashier:paper.receiptTitle')
      }
      receiptNumber={pay.receipt_number}
      originalReceiptNumber={
        payments.find((p) => p.id === pay.corrects_payment_id)?.receipt_number
      }
      dateLabel={formatDateTime(pay.taken_at, lang, timeZone)}
      cashierName={staffNames[pay.created_by] ?? staffName}
      methodLabel={paymentMethodLabel(t, pay.method)}
      reference={pay.reference}
      reason={pay.reason}
      amount={pay.amount}
      paidBefore={isMoneyIn ? paidUpToNow - pay.amount : totals.paid}
      isRefundSlip={pay.kind === 'refund'}
      items={isMoneyIn && !job.isCopy ? items : undefined}
      total={totals.total}
      paid={paidUpToNow}
      balance={totals.total - paidUpToNow}
    />
  )
}
