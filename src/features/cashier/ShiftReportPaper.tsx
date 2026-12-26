import { useTranslation } from 'react-i18next'
import { ReceiptPaper } from '@/components/shared/paper/ReceiptPaper'
import type { ClinicRecord } from '@/db/types'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import type { ShiftPrintJob } from '@/features/cashier/closeShift'
import { formatDateTime } from '@/lib/format'
import { shiftTotals } from '@/rules/cashier'

export function ShiftReportPaper({
  job,
  clinic,
  cashierName,
  currency,
  showHandoverLines,
}: {
  job: ShiftPrintJob
  clinic: ClinicRecord
  cashierName: string
  currency: string
  showHandoverLines: boolean
}) {
  const { t, i18n } = useTranslation('cashier')
  const { closing, periodFrom } = job
  const at = (iso: string) =>
    formatDateTime(iso, i18n.language, clinic.time_zone)

  return (
    <ReceiptPaper
      header={{
        hospitalName: clinic.name,
        address: clinic.address,
        phone: clinic.phone,
        footer: clinic.receipt_footer,
        isTestData: clinic.is_sample,
      }}
      title={t('cashier:paper.closingTitle')}
      isClosingSummary
      dateLabel={at(closing.closed_at)}
      cashierName={cashierName}
      computerLabel={job.deviceLabel}
      periodLabel={
        periodFrom
          ? t('cashier:closeDay.periodLabel', {
              from: at(periodFrom),
              to: at(closing.closed_at),
            })
          : undefined
      }
      currency={currency}
      closingRows={job.rows.map(({ method, ...row }) => ({
        ...row,
        methodLabel: paymentMethodLabel(t, method),
      }))}
      netCollections={shiftTotals(job.rows).net}
      correctionsRows={Object.entries(closing.corrections_by_method ?? {}).map(
        ([method, amount]) => ({
          methodLabel: paymentMethodLabel(t, method),
          amount,
        }),
      )}
      expectedCash={closing.expected_by_method.cash ?? 0}
      countedCash={closing.counted_cash}
      difference={closing.difference}
      note={closing.note}
      showHandoverLines={showHandoverLines}
    />
  )
}
