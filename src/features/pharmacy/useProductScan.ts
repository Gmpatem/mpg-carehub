import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { findProductOptionForPharmacyByBarcode } from '@/db/stock'
import { draftFromOption, type DrugDraft } from '@/features/pharmacy/drugDrafts'
import type { ScanEvent } from '@/lib/scanner'

/** Turns a scan into a drug to add, or says why it is none. */
export function useProductScan({
  hospitalCode,
  clinicId,
  onFound,
  onUnknown,
}: {
  hospitalCode: string
  clinicId: string
  onFound: (drug: DrugDraft) => void
  /** A code no product has: it can be linked to one. */
  onUnknown: (barcode: string) => void
}) {
  const { t } = useTranslation(['pharmacy'])
  const readCode = async (barcode: string) => {
    const found = await findProductOptionForPharmacyByBarcode(
      hospitalCode,
      clinicId,
      barcode,
    )
    const drug = found && draftFromOption(found.option, found.scannedUnitId)
    if (drug) {
      onFound(drug)
      return
    }
    appFeedback.showScan({
      kind: 'bad',
      title: t('pharmacy:newList.scanUnknown', { code: barcode }),
    })
    onUnknown(barcode)
  }
  return {
    readCode,
    onScan: (event: ScanEvent) => {
      if (event.ok) {
        void readCode(event.code)
        return
      }
      appFeedback.showScan({
        kind: 'bad',
        title: t('pharmacy:dispense.scanBadCode'),
      })
    },
  }
}
