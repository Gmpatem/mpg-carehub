import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useParams } from 'react-router'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { isPopupOpen } from '@/components/shared/Popup'
import { Workspace, WorkspacePanel } from '@/components/shared/Workspace'
import { WsText } from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { useHospitalRecord } from '@/db/hospital'
import { useDrugStock } from '@/db/pharmacy'
import type { ClinicRecord } from '@/db/types'
import { useActiveStaff } from '@/db/useActiveStaff'
import {
  draftFromOption,
  showScannedDraft,
  type DrugDraft,
} from '@/features/pharmacy/drugDrafts'
import { LinkBarcodePopup } from '@/features/pharmacy/LinkBarcodePopup'
import { NewListPatient } from '@/features/pharmacy/NewListPatient'
import type { PatientTools } from '@/features/pharmacy/patientTools'
import { ProductBrowser } from '@/features/pharmacy/ProductBrowser'
import { SelectedDrugs } from '@/features/pharmacy/SelectedDrugs'
import { useNewList } from '@/features/pharmacy/useNewList'
import { useProductScan } from '@/features/pharmacy/useProductScan'
import { useAppHeader } from '@/lib/appHeaderContext'
import { todayIsoDateInTimeZone } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { registerScannerClaim } from '@/lib/scanner'
import { addPick, picksTotal, smallestOfPick } from '@/rules/dispense'
import {
  computeNotKnownBatchId,
  formatBoxesAndPieces,
  formatExpiryMonthYear,
  selectBatchesForOutflow,
} from '@/rules/stock'

/** New list: from the paper of a patient to a bill the cashier can see. */
export function NewListPage({ patients }: { patients: PatientTools }) {
  const { code = '' } = useParams()
  const hospitalCode = normalizeHospitalCode(code)
  const clinic = useHospitalRecord(hospitalCode)
  const { staffId, roles, deviceId } = useActiveStaff(hospitalCode)
  if (!clinic || !staffId) return <LoadingRows rows={6} />
  return (
    <NewListContent
      hospitalCode={hospitalCode}
      clinic={clinic}
      staffId={staffId}
      roles={roles}
      deviceId={deviceId}
      patients={patients}
    />
  )
}

function NewListContent({
  patients,
  ...actor
}: {
  hospitalCode: string
  clinic: ClinicRecord
  staffId: string
  roles: readonly string[]
  deviceId?: string
  patients: PatientTools
}) {
  const { hospitalCode, clinic, staffId, deviceId } = actor
  const { t, i18n } = useTranslation(['pharmacy', 'common'])
  const navigate = useNavigate()
  const location = useLocation()
  const { setHeader } = useAppHeader()
  const list = useNewList(actor)
  const { draft, latest, change } = list
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null)
  const noteOf = useStockNote(hospitalCode, clinic, draft.drugs)
  const title = t('pharmacy:newList.title')
  const setDrugs = (drugs: DrugDraft[]) => change((d) => ({ ...d, drugs }))

  useEffect(() => {
    setHeader({ title, flush: true })
  }, [setHeader, title])

  const { onScan, readCode } = useProductScan({
    hospitalCode,
    clinicId: clinic.id,
    onFound: (drug) => {
      const { picks, pick, raised } = addPick(latest.current.drugs, drug)
      setDrugs(picks)
      showScannedDraft(t, pick, raised)
    },
    onUnknown: setUnknownBarcode,
  })
  const pressPayment = () => {
    if (list.canTakePayment && !list.giveNow) list.finish(true)
  }
  const now = useRef({ onScan, readCode, pressPayment })
  useEffect(() => {
    now.current = { onScan, readCode, pressPayment }
  })
  useEffect(
    () =>
      registerScannerClaim({
        onScan: (ev) => {
          if (!isPopupOpen()) now.current.onScan(ev)
        },
      }),
    [],
  )
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isPopupOpen()) return
      if (e.key === 'F4') {
        e.preventDefault()
        now.current.pressPayment()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // A scan on Waiting for drugs opened this page: its product comes first.
  const firstCode = (location.state as { scannedBarcode?: string } | null)
    ?.scannedBarcode
  const firstDone = useRef('')
  useEffect(() => {
    if (!firstCode || firstDone.current === firstCode) return
    firstDone.current = firstCode
    void now.current.readCode(firstCode)
  }, [firstCode])

  const chosenIds = useMemo(
    () => new Set(draft.drugs.map((d) => d.productId)),
    [draft.drugs],
  )
  const leave = () => void navigate(hospitalPath(hospitalCode, 'pharmacy'))
  const total = formatMoney(
    picksTotal(draft.drugs),
    clinic.currency,
    i18n.language,
    true,
  )

  return (
    <>
      <Workspace
        ariaLabel={title}
        cardClassName="flex-col overflow-y-auto md:flex-row md:overflow-hidden"
      >
        <WorkspacePanel
          className="shrink-0 overflow-visible md:min-w-0 md:flex-1 md:shrink md:overflow-hidden"
          bodyClassName="p-5"
          dividerRight
          ariaLabel={t('pharmacy:addDrugs.colProduct')}
        >
          <div className="flex flex-col gap-4">
            <ProductBrowser
              hospitalCode={hospitalCode}
              currency={clinic.currency}
              chosenIds={chosenIds}
              onToggle={(option) => {
                if (chosenIds.has(option.product.id)) {
                  setDrugs(
                    draft.drugs.filter(
                      (d) => d.productId !== option.product.id,
                    ),
                  )
                  return
                }
                const drug = draftFromOption(option)
                if (drug) setDrugs([...draft.drugs, drug])
              }}
            />
          </div>
        </WorkspacePanel>
        <WorkspacePanel
          className="shrink-0 overflow-visible md:w-drug-list md:overflow-hidden"
          bodyClassName="p-5"
          footClassName="flex flex-col gap-3 px-5 py-4"
          ariaLabel={t('pharmacy:addDrugs.selected')}
          foot={
            <>
              <div className="flex items-baseline justify-between gap-3">
                <WsText tone="quiet">{t('pharmacy:newList.total')}</WsText>
                <WsText size="sum" weight="bold" numeric>
                  {total}
                </WsText>
              </div>
              {list.giveNow ? (
                <Button
                  type="button"
                  variant="main"
                  size="lg"
                  disabled={!list.complete}
                  onClick={() => list.finish(false)}
                >
                  {t('pharmacy:newList.openInDispense')}
                </Button>
              ) : (
                <>
                  {list.canTakePayment ? (
                    <Button
                      type="button"
                      variant="main"
                      size="lg"
                      shortcut="F4"
                      disabled={!list.complete}
                      loading={list.submitting}
                      onClick={() => list.finish(true)}
                    >
                      {t('pharmacy:newList.takePayment')}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant={list.canTakePayment ? 'other' : 'main'}
                    size="lg"
                    disabled={!list.complete || list.walkInOffline}
                    loading={list.submitting}
                    onClick={() => list.finish(false)}
                  >
                    {t('pharmacy:newList.sendToCashier')}
                  </Button>
                </>
              )}
              <Button
                type="button"
                variant="other"
                onClick={() => {
                  list.discard()
                  leave()
                }}
              >
                {t('common:actions.cancel')}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-5">
            <NewListPatient
              hospitalCode={hospitalCode}
              clinic={clinic}
              staffId={staffId}
              deviceId={deviceId}
              list={list}
              patients={patients}
            />
            <div className="flex flex-col gap-3">
              <SelectedDrugs
                drugs={draft.drugs}
                currency={clinic.currency}
                noteOf={noteOf}
                onChange={setDrugs}
              />
            </div>
            {list.unpriced && !list.giveNow ? (
              <WsNoteBar tone="warn" icon="alert-triangle" live>
                {t('pharmacy:newList.unpricedNotice')}
              </WsNoteBar>
            ) : null}
          </div>
        </WorkspacePanel>
      </Workspace>
      {unknownBarcode ? (
        <LinkBarcodePopup
          hospitalCode={hospitalCode}
          clinicId={clinic.id}
          staffId={staffId}
          deviceId={deviceId}
          barcode={unknownBarcode}
          onClose={() => setUnknownBarcode(null)}
          onLinked={(barcode) => void readCode(barcode)}
        />
      ) : null}
    </>
  )
}

/** Which batch to take from the shelf, or that there is not enough. */
function useStockNote(
  hospitalCode: string,
  clinic: ClinicRecord,
  drugs: readonly DrugDraft[],
) {
  const { t } = useTranslation(['pharmacy'])
  const stock = useDrugStock(
    hospitalCode,
    drugs.map((d) => d.productId),
  )
  const todayIso = todayIsoDateInTimeZone(new Date(), clinic.time_zone ?? null)
  return (drug: DrugDraft): { text: string; tone: 'quiet' | 'warn' } | null => {
    const held = stock?.get(drug.productId)
    if (!held) return null
    const wanted = smallestOfPick(drug)
    if (wanted > held.quantity) {
      return {
        tone: 'warn',
        text: t('pharmacy:newList.overStockWarn', {
          stock: formatBoxesAndPieces(held.quantity, held.packSize, {
            box: t('pharmacy:units.box'),
            boxes: t('pharmacy:units.boxes'),
          }),
        }),
      }
    }
    const { noneInDate, allocations } = selectBatchesForOutflow(
      held.batches,
      wanted,
      todayIso,
      computeNotKnownBatchId(clinic.id, drug.productId),
    )
    const first = allocations[0]
    if (noneInDate) {
      return { tone: 'warn', text: t('pharmacy:newList.noneInDate') }
    }
    if (!first || first.is_not_known) return null
    return {
      tone: 'quiet',
      text: first.expiry_date
        ? t('pharmacy:newList.takeBatch', {
            batch: first.batch_number ?? '—',
            expiry: formatExpiryMonthYear(first.expiry_date),
          })
        : t('pharmacy:newList.takeBatchNoExpiry', {
            batch: first.batch_number ?? '—',
          }),
    }
  }
}
