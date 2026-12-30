import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import {
  CardPage,
  CardPageHead,
  StepTrail,
} from '@/components/shared/CardParts'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { isPopupOpen } from '@/components/shared/Popup'
import { SharedIcon, WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { hospitalPath } from '@/config/hospital'
import { CountCompare } from '@/features/inventory/CountCompare'
import { CountEntry } from '@/features/inventory/CountEntry'
import { useCamera } from '@/features/inventory/CameraArea'
import { productName } from '@/features/inventory/stockWords'
import { useStockCount } from '@/features/inventory/useStockCount'
import { useStockScan } from '@/features/inventory/useStockScan'
import { useStore } from '@/features/inventory/useStore'
import { useAppHeader } from '@/lib/appHeaderContext'
import { registerScannerClaim } from '@/lib/scanner'
import { useSyncSnapshot } from '@/sync/receiver'

/** Count stock: type what stands on the shelf, then compare and save. */
export function CountPage() {
  const { t } = useTranslation(['inventory', 'common'])
  const navigate = useNavigate()
  const { setHeader } = useAppHeader()
  const store = useStore()
  const count = useStockCount(store)
  const camera = useCamera()
  const sync = useSyncSnapshot(store.hospitalCode)
  const [query, setQuery] = useState('')
  /** Product whose first empty field takes the cursor after a scan. */
  const focusRef = useRef<string | null>(null)
  const { compared } = count
  const ready = navigator.onLine && (sync.waitingCount ?? 0) === 0

  useEffect(() => {
    setHeader({ title: t('inventory:count.title'), flush: true })
  }, [setHeader, t])

  const onScan = useStockScan({
    store,
    onFound: (hit, box) => {
      const inProduct = count.rows.filter((r) => r.productId === hit.product.id)
      const row =
        inProduct.find(
          (r) =>
            box.batchNumber &&
            r.batchNumber?.toUpperCase() ===
              box.batchNumber.trim().toUpperCase(),
        ) ?? inProduct[0]
      setQuery(productName(hit.product))
      focusRef.current = row?.batchId ?? null
      camera.show({ rowId: hit.product.id })
    },
    onUnknown: (box) =>
      camera.show({
        message: t('inventory:scan.unknown', { code: box.code }),
        tone: 'warn',
      }),
  })
  const scanRef = useRef(onScan)
  useEffect(() => {
    scanRef.current = onScan
  })
  useEffect(() => {
    if (compared) return
    return registerScannerClaim({
      onScan: (event) => {
        if (!isPopupOpen()) scanRef.current(event)
      },
    })
  }, [compared])

  const leave = () =>
    void navigate(
      hospitalPath(
        store.hospitalCode,
        store.may('stock.receive') || store.may('stock.transfer')
          ? 'stock'
          : 'reports/stock',
      ),
    )

  if (!store.clinicId || count.loading) return <LoadingRows rows={8} />

  const missing = count.checked && count.summary.reasonsMissing > 0

  return (
    <CardPage
      wideEdges
      footer={
        compared ? (
          <>
            <WsText
              size="item"
              tone={missing ? 'bad' : ready ? 'quiet' : 'warn'}
            >
              {t(
                missing
                  ? 'inventory:count.reasonsMissing'
                  : ready
                    ? 'inventory:count.ready'
                    : 'inventory:count.offline',
              )}
            </WsText>
            <div className="ml-auto flex flex-wrap items-center gap-2.5">
              <Button type="button" variant="other" onClick={count.edit}>
                {t('inventory:count.edit')}
              </Button>
              <Button
                type="button"
                variant="main"
                loading={count.submitting}
                disabled={!ready}
                onClick={() => count.save(leave)}
              >
                <SharedIcon name="check" />
                {t('inventory:count.save')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <WsText size="item" tone="quiet">
              {t('inventory:count.onlyChecked')}
            </WsText>
            <div className="ml-auto flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                variant="other"
                onClick={() => {
                  count.discard()
                  leave()
                }}
              >
                {t('common:actions.cancel')}
              </Button>
              <Button
                type="button"
                variant="main"
                disabled={count.counted.length === 0}
                onClick={() => {
                  camera.close()
                  count.compare()
                }}
              >
                <SharedIcon name="arrow-right" />
                {t('inventory:count.compare')}
              </Button>
            </div>
          </>
        )
      }
    >
      <CardPageHead backLabel={t('inventory:backToStock')} onBack={leave}>
        <StepTrail
          steps={[
            t('inventory:count.stepCount'),
            t('inventory:count.stepCompare'),
          ]}
          current={compared ? 1 : 0}
        />
      </CardPageHead>
      {compared ? (
        <CountCompare store={store} count={count} />
      ) : (
        <CountEntry
          store={store}
          count={count}
          camera={camera}
          query={query}
          onQuery={setQuery}
          focusRef={focusRef}
        />
      )}
    </CardPage>
  )
}
