import { useTranslation } from 'react-i18next'
import {
  ReceiptPaper,
  type PaperBillLine,
} from '@/components/shared/paper/ReceiptPaper'
import type { PrintBillSnapshot } from '@/db/cashier'
import type { ClinicRecord } from '@/db/types'
import { formatDate, formatDateTime } from '@/lib/format'

/** The bill printed at discharge, with the nights and dates of each bed. */
export function FinalBillPaper({
  clinic,
  snapshot,
  staffName,
}: {
  clinic: ClinicRecord
  snapshot: PrintBillSnapshot
  staffName: string
}) {
  const { t, i18n } = useTranslation(['cashier', 'patients'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const timeZone = clinic.time_zone
  const { visit, patient, roomLines, billItems, totals } = snapshot
  const leftAt = visit.discharged_at ?? visit.opened_at

  const roomName = (item: (typeof billItems)[number]): string => {
    const sameRoom = roomLines.filter(
      (l) => l.room_service_id === item.service_id,
    )
    const line =
      sameRoom.find(
        (l) =>
          l.quantity === item.quantity &&
          [l.room_name, l.bed_label].filter(Boolean).join(', ') === item.name,
      ) ??
      sameRoom.find((l) => l.quantity === item.quantity) ??
      sameRoom[0]
    if (!line) return item.name
    const units = t(
      line.unit_name === 'night' ? 'cashier:bill.nights' : 'cashier:bill.days',
      { count: item.quantity },
    )
    const range = t('cashier:paper.dateRange', {
      start: formatDate(line.started_at, lang, timeZone),
      end: formatDate(line.ended_at ?? item.given_at ?? leftAt, lang, timeZone),
    })
    return `${item.name} — ${units} (${range})`
  }

  return (
    <ReceiptPaper
      header={{
        hospitalName: clinic.name,
        address: clinic.address,
        phone: clinic.phone,
        footer: clinic.receipt_footer,
        isTestData: clinic.is_sample,
      }}
      title={t('cashier:paper.billTitle')}
      visitNumber={visit.visit_number}
      patientLabel={
        patient?.is_unknown_patient
          ? t('patients:unknownPatient')
          : patient?.full_name || visit.visit_number
      }
      patientNumber={patient?.patient_number ?? null}
      dateLabel={formatDateTime(leftAt, lang, timeZone)}
      cashierName={staffName}
      currency={clinic.currency}
      items={billItems
        .filter((i) => !i.cancelled_at)
        .map((i): PaperBillLine => ({
          id: i.id,
          name: i.kind === 'room' ? roomName(i) : i.name,
          quantity: i.quantity,
          unitLabel: i.unit_name,
          unitSize: i.unit_size,
          unitPrice: i.unit_price,
          amount: i.amount,
          cancelled: false,
          isRoom: i.kind === 'room',
          isProduct: i.kind === 'product',
        }))}
      total={totals.total}
      paid={totals.paid}
      balance={totals.balance}
    />
  )
}
