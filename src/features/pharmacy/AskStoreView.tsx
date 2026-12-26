import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { RemoveRowButton } from '@/components/shared/InlineControls'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Quantity } from '@/components/shared/Quantity'
import { SearchBox } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel } from '@/components/shared/SidePanel'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText } from '@/components/shared/Text'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import { useAskStoreProducts, type AskStoreProductOption } from '@/db/stock'
import { formatInteger } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { requestStockOp } from '@/sync/stockApply'

const DRAFT_SCREEN = 'pharmacy.ask_store'

interface AskLineDraft {
  productId: string
  name: string
  unitName: string
  quantity: number
  storeQty: number
  pharmacyQty: number
}

export function AskStoreView() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['pharmacy', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const outletCtx = useOutletContext<{
    activeStaffId?: string
    activeDeviceId?: string
  }>()
  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''

  const [fallbackStaffId, setFallbackStaffId] = useState('')
  useEffect(() => {
    if (outletCtx?.activeStaffId || !normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .local_staff_auth.toCollection()
      .first()
      .then((s) => {
        if (!cancelled && s) setFallbackStaffId(s.staff_id)
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])
  const staffId = outletCtx?.activeStaffId || fallbackStaffId

  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [selectedLines, setSelectedLines] = useState<AskLineDraft[]>([])
  const { submitting, runLocked } = useSubmitLock()

  const { items, loading } = useAskStoreProducts(normalizedCode, query)

  const draftLoadedRef = useRef('')
  useEffect(() => {
    if (!staffId || draftLoadedRef.current === staffId) return
    draftLoadedRef.current = staffId
    void readPersonDraft(normalizedCode, staffId, DRAFT_SCREEN).then((d) => {
      if (!d) return
      if (typeof d.data.note === 'string') setNote(d.data.note)
      if (Array.isArray(d.data.lines)) {
        const loaded = d.data.lines as AskLineDraft[]
        setSelectedLines(loaded)
        const qmap: Record<string, number> = {}
        for (const l of loaded) qmap[l.productId] = l.quantity
        setQuantities(qmap)
      }
    })
  }, [normalizedCode, staffId])

  const persistDraft = useCallback(
    (nextLines: AskLineDraft[], nextNote: string) => {
      if (!staffId) return
      if (nextLines.length === 0 && !nextNote.trim()) {
        void clearPersonDraft(normalizedCode, staffId, DRAFT_SCREEN)
      } else {
        void savePersonDraft(normalizedCode, staffId, DRAFT_SCREEN, {
          lines: nextLines,
          note: nextNote,
        })
      }
    },
    [normalizedCode, staffId],
  )

  const setQtyForProduct = useCallback(
    (opt: AskStoreProductOption, nextQty: number) => {
      const clamped = Math.max(0, Math.floor(nextQty))
      setQuantities((prev) => ({ ...prev, [opt.product.id]: clamped }))
      setSelectedLines((prev) => {
        const idx = prev.findIndex((l) => l.productId === opt.product.id)
        let next: AskLineDraft[]
        if (clamped <= 0) {
          next = idx >= 0 ? prev.filter((_, i) => i !== idx) : prev
        } else {
          const entry: AskLineDraft = {
            productId: opt.product.id,
            name: [opt.product.name, opt.product.strength]
              .filter(Boolean)
              .join(' '),
            unitName: opt.product.smallest_unit_name,
            quantity: clamped,
            storeQty: opt.storeQty,
            pharmacyQty: opt.pharmacyQty,
          }
          next =
            idx >= 0
              ? prev.map((x, i) => (i === idx ? entry : x))
              : [...prev, entry]
        }
        persistDraft(next, note)
        return next
      })
    },
    [note, persistDraft],
  )

  const removeLine = useCallback(
    (productId: string) => {
      setQuantities((prev) => {
        const copy = { ...prev }
        delete copy[productId]
        return copy
      })
      setSelectedLines((prev) => {
        const next = prev.filter((l) => l.productId !== productId)
        persistDraft(next, note)
        return next
      })
    },
    [note, persistDraft],
  )

  const handleSend = () => {
    if (!clinicId || selectedLines.length === 0 || submitting) return
    void runLocked(async () => {
      await requestStockOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        clearDraftScreen: DRAFT_SCREEN,
        payload: {
          id: crypto.randomUUID(),
          lines: selectedLines.map((l) => ({
            product_id: l.productId,
            quantity: l.quantity,
          })),
          note: note.trim() || null,
        },
      })
      appFeedback.showToast({
        message: t('pharmacy:askStore.sentToast', {
          count: selectedLines.length,
        }),
      })
      navigate(hospitalPath(normalizedCode, 'pharmacy'))
    })
  }

  const columns = useMemo<readonly DataTableColumn<AskStoreProductOption>[]>(
    () => [
      {
        key: 'product',
        header: t('pharmacy:askStore.columns.product'),
        render: (row) => (
          <div className="flex flex-wrap items-center gap-2">
            <BodyText weight="semibold">
              {[row.product.name, row.product.strength]
                .filter(Boolean)
                .join(' ')}
            </BodyText>
            {row.outInPharmacyInStore ? (
              <Status
                tone="warn"
                label={t('pharmacy:askStore.outInPharmacy')}
              />
            ) : null}
          </div>
        ),
      },
      {
        key: 'pharmacy',
        header: t('pharmacy:askStore.columns.inPharmacy'),
        align: 'right',
        render: (row) => (
          <BodyText numeric>{formatInteger(row.pharmacyQty, lang)}</BodyText>
        ),
      },
      {
        key: 'store',
        header: t('pharmacy:askStore.columns.inStore'),
        align: 'right',
        render: (row) => (
          <BodyText numeric>{formatInteger(row.storeQty, lang)}</BodyText>
        ),
      },
      {
        key: 'qty',
        header: t('pharmacy:askStore.columns.askQty'),
        align: 'right',
        render: (row) => (
          <Quantity
            value={quantities[row.product.id] ?? 0}
            min={0}
            decreaseLabel="−"
            increaseLabel="+"
            inputLabel={`${row.product.name} ${t('pharmacy:askStore.columns.askQty')}`}
            onChange={(nextQty) => setQtyForProduct(row, nextQty)}
          />
        ),
      },
    ],
    [t, lang, quantities, setQtyForProduct],
  )

  return (
    <WorkPage
      title={t('pharmacy:askStore.title')}
      subtitle={t('pharmacy:askStore.subtitle')}
      controls={
        <SearchBox
          label={t('pharmacy:askStore.searchLabel')}
          placeholder={t('pharmacy:askStore.searchPlaceholder')}
          value={query}
          onChange={setQuery}
          results={[]}
          onSelect={() => {}}
          emptyText={t('pharmacy:newList.emptySearch')}
          clearOnSelect={false}
          visibleLabel
        />
      }
      panel={
        <SidePanel
          title={t('pharmacy:askStore.summaryTitle')}
          facts={[
            {
              label: t('pharmacy:askStore.productsCount'),
              value: String(selectedLines.length),
            },
          ]}
          actions={
            <div className="flex flex-col gap-2">
              <Button
                type="button"
                variant="main"
                size="lg"
                disabled={submitting || selectedLines.length === 0}
                onClick={handleSend}
              >
                {t('pharmacy:askStore.send')}
              </Button>
              <Button
                type="button"
                variant="other"
                shortcut="Esc"
                onClick={() =>
                  navigate(hospitalPath(normalizedCode, 'pharmacy'))
                }
              >
                {t('pharmacy:dispense.backToList')}
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-3">
            {selectedLines.length === 0 ? (
              <HelpText>{t('pharmacy:askStore.emptySelected')}</HelpText>
            ) : (
              <div className="flex flex-col gap-1.5">
                {selectedLines.map((l) => (
                  <div
                    key={l.productId}
                    className="flex items-center justify-between gap-2"
                  >
                    <BodyText>
                      {l.name} — {formatInteger(l.quantity, lang)} {l.unitName}
                    </BodyText>
                    <RemoveRowButton
                      ariaLabel={t('common:actions.cancel')}
                      onClick={() => removeLine(l.productId)}
                    />
                  </div>
                ))}
              </div>
            )}
            <Field
              label={t('pharmacy:askStore.noteOptional')}
              value={note}
              onChange={(val) => {
                setNote(val)
                persistDraft(selectedLines, val)
              }}
              maxLength={240}
            />
            <HelpText>{t('pharmacy:askStore.draftHint')}</HelpText>
          </div>
        </SidePanel>
      }
    >
      <SectionCard>
        {loading ? (
          <LoadingRows rows={6} />
        ) : items.length === 0 ? (
          <EmptyState
            title={t('pharmacy:newList.emptySearch')}
            body={t('pharmacy:askStore.subtitle')}
          />
        ) : (
          <DataTable mobileCards columns={columns} rows={items} pageSize={50} />
        )}
      </SectionCard>
    </WorkPage>
  )
}
