import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { Status } from '@/components/shared/Status'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  WsRule,
  WsSplitPopupBody,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import {
  draftFromOption,
  showScannedDraft,
  type DrugDraft,
} from '@/features/pharmacy/drugDrafts'
import { LinkBarcodePopup } from '@/features/pharmacy/LinkBarcodePopup'
import { ProductBrowser } from '@/features/pharmacy/ProductBrowser'
import { SelectedDrugs } from '@/features/pharmacy/SelectedDrugs'
import { useProductScan } from '@/features/pharmacy/useProductScan'
import type { WaitingStatus } from '@/features/pharmacy/waitingStatus'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { addPick, picksTotal } from '@/rules/dispense'

export interface AddDrugsPopupProps {
  hospitalCode: string
  clinicId: string
  visitId: string
  currency: string
  staffId: string
  deviceId?: string
  /** Who gets the drugs, in one line. */
  subtitle: string
  status: WaitingStatus
  /**
   * 'bill' puts the drugs on the bill of a patient who pays first; 'dispense'
   * only prepares them for an admitted or emergency patient.
   */
  target: 'bill' | 'dispense'
  onAdd: (drugs: DrugDraft[]) => Promise<void> | void
  onClose: () => void
}

/** One pop-up to add drugs for every patient. It never takes from the stock. */
export function AddDrugsPopup({
  hospitalCode,
  clinicId,
  visitId,
  currency,
  staffId,
  deviceId,
  subtitle,
  status,
  target,
  onAdd,
  onClose,
}: AddDrugsPopupProps) {
  const { t, i18n } = useTranslation(['pharmacy', 'common'])
  const [drugs, setDrugs] = useState<DrugDraft[]>([])
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null)
  const { submitting, runLocked } = useSubmitLock()
  const screen = `add-drugs:${visitId}`

  useEffect(() => {
    let cancelled = false
    void readPersonDraft(hospitalCode, staffId, screen).then((found) => {
      if (!cancelled && Array.isArray(found?.data.drugs)) {
        setDrugs(found.data.drugs as DrugDraft[])
      }
    })
    return () => {
      cancelled = true
    }
  }, [hospitalCode, staffId, screen])

  /** Two quick scans come in before the page is drawn again. */
  const latest = useRef(drugs)
  useEffect(() => {
    latest.current = drugs
  }, [drugs])
  const change = (next: DrugDraft[]) => {
    latest.current = next
    setDrugs(next)
    void (next.length === 0
      ? clearPersonDraft(hospitalCode, staffId, screen)
      : savePersonDraft(hospitalCode, staffId, screen, { drugs: next }))
  }

  const { onScan, readCode } = useProductScan({
    hospitalCode,
    clinicId,
    onFound: (drug) => {
      const { picks, pick, raised } = addPick(latest.current, drug)
      change(picks)
      showScannedDraft(t, pick, raised)
    },
    onUnknown: setUnknownBarcode,
  })

  const chosenIds = useMemo(
    () => new Set(drugs.map((d) => d.productId)),
    [drugs],
  )
  const unpriced = drugs.filter((d) => d.unitPrice === null)
  const blockedByPrice = target === 'bill' && unpriced.length > 0

  const save = () =>
    void runLocked(async () => {
      await onAdd(drugs)
      await clearPersonDraft(hospitalCode, staffId, screen)
      onClose()
    })

  return (
    <>
      <Popup
        open
        size="drugs"
        bodyScroll={false}
        title={t('pharmacy:addDrugs.title')}
        subtitle={
          <span className="flex min-w-0 items-center gap-4">
            <span className="min-w-0 truncate">{subtitle}</span>
            <Status
              tone={status.tone === 'info' ? 'neutral' : status.tone}
              label={status.label}
            />
          </span>
        }
        closeLabel={t('common:actions.close')}
        onClose={onClose}
        onScan={onScan}
        footerStart={
          <WsText tone="quiet">{t('pharmacy:addDrugs.noStockNow')}</WsText>
        }
        footer={
          <>
            <Button
              type="button"
              variant="other"
              onClick={() => {
                change([])
                onClose()
              }}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="main"
              loading={submitting}
              disabled={drugs.length === 0 || blockedByPrice}
              onClick={save}
              className="min-w-58"
            >
              {t(
                target === 'bill'
                  ? 'pharmacy:addDrugs.addToBill'
                  : 'pharmacy:addDrugs.addToDispense',
              )}
            </Button>
          </>
        }
      >
        <WsSplitPopupBody
          layout="drugs"
          left={
            <ProductBrowser
              hospitalCode={hospitalCode}
              currency={currency}
              chosenIds={chosenIds}
              onToggle={(option) => {
                if (chosenIds.has(option.product.id)) {
                  change(drugs.filter((d) => d.productId !== option.product.id))
                  return
                }
                const drug = draftFromOption(option)
                if (drug) change([...drugs, drug])
              }}
            />
          }
          right={
            <>
              <SelectedDrugs
                drugs={drugs}
                currency={currency}
                onChange={change}
              />
              {drugs.length > 0 ? (
                <>
                  <WsRule />
                  <div className="flex items-baseline justify-between gap-3">
                    <WsText tone="quiet">
                      {t('pharmacy:addDrugs.addedAmount')}
                    </WsText>
                    <WsText size="sum" weight="bold" numeric>
                      {formatMoney(
                        picksTotal(drugs),
                        currency,
                        i18n.language,
                        true,
                      )}
                    </WsText>
                  </div>
                  {blockedByPrice ? (
                    <ToneArea tone="warn" compact>
                      <WsText tone="warn">
                        {t('pharmacy:addDrugs.unpricedBill', {
                          names: unpriced.map((d) => d.name).join(', '),
                        })}
                      </WsText>
                    </ToneArea>
                  ) : (
                    <WsNoteBar tone="main" icon="package">
                      {t(
                        target === 'bill'
                          ? 'pharmacy:addDrugs.toBillNote'
                          : 'pharmacy:addDrugs.toDraftNote',
                      )}
                    </WsNoteBar>
                  )}
                </>
              ) : null}
            </>
          }
        />
      </Popup>
      {unknownBarcode ? (
        <LinkBarcodePopup
          hospitalCode={hospitalCode}
          clinicId={clinicId}
          staffId={staffId}
          deviceId={deviceId}
          barcode={unknownBarcode}
          onClose={() => setUnknownBarcode(null)}
          onLinked={(code) => void readCode(code)}
        />
      ) : null}
    </>
  )
}
