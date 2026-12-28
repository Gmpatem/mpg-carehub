import { useState } from 'react'
import { useCashRecordData } from '@/db/reports'
import type { ClinicRecord } from '@/db/types'
import { CashReceivedPopup } from '@/features/reports/CashReceivedPopup'
import { ReceiveCashPopup } from '@/features/reports/ReceiveCashPopup'

/** Selection is ids only. The closing and its append-only receipt history stay in Dexie. */
export function CashReceiptDialogs({
  hospitalCode,
  clinic,
  closingId,
  correction,
  staffId,
  deviceId,
  onClose,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  closingId: string
  correction: boolean
  staffId: string
  deviceId?: string
  onClose: () => void
}) {
  const data = useCashRecordData(hospitalCode, closingId)
  const [receivedId, setReceivedId] = useState<string | null>(null)
  if (!data) return null
  const received = receivedId
    ? data.handovers.find((h) => h.id === receivedId)
    : null
  if (receivedId)
    return received ? (
      <CashReceivedPopup
        clinic={clinic}
        closing={data.closing}
        handover={received}
        cashierName={data.cashierName}
        computerLabel={data.computerLabel}
        receiverName={data.receiverNames.get(received.received_by) ?? '\u2014'}
        onClose={onClose}
      />
    ) : null
  return (
    <ReceiveCashPopup
      hospitalCode={hospitalCode}
      clinicId={clinic.id}
      currency={clinic.currency}
      timeZone={clinic.time_zone}
      staffId={staffId}
      deviceId={deviceId}
      closing={data.closing}
      correctsHandoverId={correction ? (data.effective?.id ?? null) : null}
      previousAmount={correction ? data.effective?.amount_received : undefined}
      cashierName={data.cashierName}
      computerLabel={data.computerLabel}
      onClose={onClose}
      onReceived={(handover) => setReceivedId(handover.id)}
    />
  )
}
