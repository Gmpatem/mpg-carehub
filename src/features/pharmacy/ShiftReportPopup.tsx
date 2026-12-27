import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PharmacyShiftPaper } from '@/components/shared/paper/PharmacyShiftPaper'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { PharmacyShiftReportPopup } from '@/components/shared/PharmacyShiftReportPopup'
import type { ClinicRecord } from '@/db/types'
import { usePharmacyShiftLines } from '@/i18n/usePharmacyShiftLines'
import type { ShiftProductRow } from '@/rules/dispense'

export interface ShiftReport {
  pharmacistName: string
  deviceLabel: string
  periodFrom: string | null
  /** Missing while the shift is still open: then this is a preview. */
  closedAt: string | null
  rows: readonly ShiftProductRow[]
  note: string
}

/** The report of one shift; a closed one can also be printed. */
export function ShiftReportPopup({
  report,
  clinic,
  onClose,
}: {
  report: ShiftReport
  clinic: ClinicRecord
  onClose: () => void
}) {
  const { t } = useTranslation(['pharmacy', 'common'])
  const lines = usePharmacyShiftLines(clinic.time_zone ?? null)
  const [printKey, setPrintKey] = useState<number | null>(null)
  const [openedAt] = useState(() => new Date().toISOString())
  const period = lines.periodOf(report.periodFrom, report.closedAt ?? openedAt)
  const labels = {
    product: t('pharmacy:shift.colProduct'),
    given: t('pharmacy:shift.colGiven'),
    returned: t('pharmacy:shift.colReturned'),
    removed: t('pharmacy:shift.colRemoved'),
    reason: t('pharmacy:shift.colReason'),
    note: t('pharmacy:shift.handoverNote'),
  }

  return (
    <>
      <PharmacyShiftReportPopup
        subtitle={[report.pharmacistName, report.deviceLabel, period]
          .filter(Boolean)
          .join(' · ')}
        labels={{
          ...labels,
          title: t(
            report.closedAt
              ? 'pharmacy:shift.reportTitle'
              : 'pharmacy:shift.previewTitle',
          ),
          noNote: t('pharmacy:shift.noNote'),
          empty: t('pharmacy:shift.reportEmpty'),
          foot: t('pharmacy:shift.reportAuto'),
          print: t('pharmacy:shift.printSummary'),
          done: t('pharmacy:shift.done'),
          close: t('common:actions.close'),
        }}
        rows={lines.reportRows(report.rows)}
        note={report.note}
        onPrint={report.closedAt ? () => setPrintKey(Date.now()) : undefined}
        onClose={onClose}
      />
      {printKey ? (
        <PrintPortal
          triggerKey={printKey}
          onAfterPrint={() => setPrintKey(null)}
        >
          <PharmacyShiftPaper
            hospitalName={clinic.name}
            isTestData={clinic.is_sample}
            testLabel={t('common:shell.testDataLabel')}
            title={t('pharmacy:shift.paperTitle')}
            pharmacistName={report.pharmacistName}
            computerLabel={report.deviceLabel || undefined}
            periodLabel={period}
            labels={labels}
            rows={report.rows.map((r) => ({
              ...r,
              reasons: [lines.reasonOf(r.reasons)],
            }))}
            note={report.note}
          />
        </PrintPortal>
      ) : null}
    </>
  )
}
