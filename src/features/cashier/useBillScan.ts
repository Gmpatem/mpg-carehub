import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import {
  findProductOptionByBarcode,
  type CatalogBillItemOption,
} from '@/db/cashier'
import type { ScanEvent } from '@/lib/scanner'

/** A scan inside a bill pop-up adds the product and says what happened. */
export function useBillScan({
  hospitalCode,
  clinicId,
  ready,
  onAdd,
}: {
  hospitalCode: string
  clinicId: string
  /** False while nobody is chosen: then a scan has nowhere to go. */
  ready: boolean
  onAdd: (opt: CatalogBillItemOption) => boolean
}) {
  const { t } = useTranslation('cashier')
  return (event: ScanEvent) => {
    if (!event.ok) return
    if (!ready) {
      appFeedback.showScan({
        kind: 'warn',
        title: t('cashier:ws.selectPatientToStart'),
      })
      return
    }
    void findProductOptionByBarcode(hospitalCode, clinicId, event.code).then(
      (opt) => {
        if (!opt) {
          appFeedback.showScan({
            kind: 'bad',
            title: t('cashier:scan.unknownBarcode', { code: event.code }),
          })
        } else if (onAdd(opt)) {
          appFeedback.showScan({
            kind: 'ok',
            title: t('cashier:scan.addedProduct', { name: opt.displayLabel }),
          })
        }
      },
    )
  }
}
