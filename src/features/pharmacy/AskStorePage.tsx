import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Workspace, WorkspacePanel } from '@/components/shared/Workspace'
import {
  SubHeading,
  WsDividerList,
  WsEmptyBox,
  WsEmptyState,
  WsFieldLabel,
  WsIconButton,
  WsInlineQty,
  WsSearchInput,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
  WsTextarea,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import { useAskStoreProducts, type AskStoreProductOption } from '@/db/stock'
import { useActiveStaff } from '@/db/useActiveStaff'
import { productLabel } from '@/features/pharmacy/drugDrafts'
import { useAppHeader } from '@/lib/appHeaderContext'
import { formatInteger } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { requestStockOp } from '@/sync/stockApply'

const DRAFT_SCREEN = 'pharmacy.ask_store'
const SHOWN = 60

interface AskLine {
  productId: string
  name: string
  unitName: string
  quantity: number
}

/** Asking the store for products; nothing in the stock changes yet. */
export function AskStorePage() {
  const { code = '' } = useParams()
  const hospitalCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['pharmacy', 'common'])
  const lang = i18n.language
  const navigate = useNavigate()
  const { setHeader } = useAppHeader()
  const clinic = useHospitalRecord(hospitalCode)
  const { staffId, deviceId } = useActiveStaff(hospitalCode)
  const [query, setQuery] = useState('')
  const [lines, setLines] = useState<AskLine[]>([])
  const [note, setNote] = useState('')
  const { submitting, runLocked } = useSubmitLock()
  const { items, loading } = useAskStoreProducts(hospitalCode, query)
  const title = t('pharmacy:askStore.title')

  useEffect(() => {
    setHeader({ title, flush: true })
  }, [setHeader, title])

  useEffect(() => {
    if (!staffId) return
    let cancelled = false
    void readPersonDraft(hospitalCode, staffId, DRAFT_SCREEN).then((found) => {
      if (cancelled || !found) return
      if (Array.isArray(found.data.lines)) {
        setLines(found.data.lines as AskLine[])
      }
      if (typeof found.data.note === 'string') setNote(found.data.note)
    })
    return () => {
      cancelled = true
    }
  }, [hospitalCode, staffId])

  const keep = (nextLines: AskLine[], nextNote: string) => {
    setLines(nextLines)
    setNote(nextNote)
    void (nextLines.length === 0 && !nextNote.trim()
      ? clearPersonDraft(hospitalCode, staffId, DRAFT_SCREEN)
      : savePersonDraft(hospitalCode, staffId, DRAFT_SCREEN, {
          lines: nextLines,
          note: nextNote,
        }))
  }
  const quantityOf = (productId: string) =>
    lines.find((l) => l.productId === productId)?.quantity ?? 0
  const ask = (option: AskStoreProductOption, quantity: number) => {
    const line: AskLine = {
      productId: option.product.id,
      name: productLabel(option.product),
      unitName: option.product.smallest_unit_name,
      quantity,
    }
    keep(
      quantity <= 0
        ? lines.filter((l) => l.productId !== line.productId)
        : quantityOf(line.productId) > 0
          ? lines.map((l) => (l.productId === line.productId ? line : l))
          : [...lines, line],
      note,
    )
  }
  const leave = () => void navigate(hospitalPath(hospitalCode, 'pharmacy'))

  const send = () =>
    void runLocked(async () => {
      if (!clinic || lines.length === 0) return
      await requestStockOp({
        hospitalCode,
        clinicId: clinic.id,
        staffId,
        deviceId,
        clearDraftScreen: DRAFT_SCREEN,
        payload: {
          id: crypto.randomUUID(),
          lines: lines.map((l) => ({
            product_id: l.productId,
            quantity: l.quantity,
          })),
          note: note.trim() || null,
        },
      })
      appFeedback.showToast({
        message: t('pharmacy:askStore.sentToast', { count: lines.length }),
      })
      leave()
    })

  return (
    <Workspace
      ariaLabel={title}
      cardClassName="flex-col overflow-y-auto md:flex-row md:overflow-hidden"
    >
      <WorkspacePanel
        className="shrink-0 overflow-visible md:min-w-0 md:flex-1 md:shrink md:overflow-hidden"
        bodyClassName="p-5"
        dividerRight
      >
        <div className="flex flex-col gap-4">
          <WsSearchInput
            autoFocus
            value={query}
            ariaLabel={t('pharmacy:askStore.searchLabel')}
            placeholder={t('pharmacy:askStore.searchPlaceholder')}
            clearLabel={t('common:actions.close')}
            onChange={setQuery}
            onClear={() => setQuery('')}
          />
          <WsText tone="quiet">{t('pharmacy:askStore.subtitle')}</WsText>
          {loading ? (
            <LoadingRows rows={6} />
          ) : items.length === 0 ? (
            <WsEmptyState
              icon="search"
              title={t('pharmacy:newList.emptySearch')}
            />
          ) : (
            <WsTable
              columns={[
                {
                  key: 'product',
                  label: t('pharmacy:askStore.columns.product'),
                },
                {
                  key: 'pharmacy',
                  label: t('pharmacy:askStore.columns.inPharmacy'),
                  align: 'right',
                  share: 'sixth',
                },
                {
                  key: 'store',
                  label: t('pharmacy:askStore.columns.inStore'),
                  align: 'right',
                  share: 'sixth',
                },
                {
                  key: 'ask',
                  label: t('pharmacy:askStore.columns.askQty'),
                  align: 'right',
                  share: 'quarter',
                },
              ]}
            >
              {items.slice(0, SHOWN).map((option) => {
                const name = productLabel(option.product)
                const quantity = quantityOf(option.id)
                return (
                  <WsTableRow
                    key={option.id}
                    fresh={quantity > 0}
                    controls
                    tall
                  >
                    <WsTableCell first>
                      <div className="flex flex-col gap-1">
                        <WsText weight="bold">{name}</WsText>
                        <WsText
                          size="label"
                          tone={option.outInPharmacyInStore ? 'warn' : 'quiet'}
                        >
                          {option.outInPharmacyInStore
                            ? t('pharmacy:askStore.outInPharmacy')
                            : option.product.smallest_unit_name}
                        </WsText>
                      </div>
                    </WsTableCell>
                    <WsTableCell align="right">
                      <WsText numeric>
                        {formatInteger(option.pharmacyQty, lang)}
                      </WsText>
                    </WsTableCell>
                    <WsTableCell align="right">
                      <WsText numeric>
                        {formatInteger(option.storeQty, lang)}
                      </WsText>
                    </WsTableCell>
                    <WsTableCell align="right" last>
                      <WsInlineQty
                        wide
                        min={0}
                        value={quantity}
                        label={`${name} ${t('pharmacy:askStore.columns.askQty')}`}
                        decreaseLabel={t('pharmacy:dispense.fewer', { name })}
                        increaseLabel={t('pharmacy:dispense.more', { name })}
                        onChange={(next) => ask(option, next)}
                      />
                    </WsTableCell>
                  </WsTableRow>
                )
              })}
            </WsTable>
          )}
          {items.length > SHOWN ? (
            <WsText size="label" tone="quiet">
              {t('pharmacy:addDrugs.showingFirst', {
                shown: SHOWN,
                total: formatInteger(items.length, lang),
              })}
            </WsText>
          ) : null}
        </div>
      </WorkspacePanel>
      <WorkspacePanel
        className="shrink-0 overflow-visible md:w-drug-list md:overflow-hidden"
        bodyClassName="p-5"
        footClassName="flex flex-col gap-3 px-5 py-4"
        foot={
          <>
            <WsText size="label" tone="quiet">
              {t('pharmacy:askStore.draftHint')}
            </WsText>
            <Button
              type="button"
              variant="main"
              size="lg"
              loading={submitting}
              disabled={lines.length === 0}
              onClick={send}
            >
              {t('pharmacy:askStore.send')}
            </Button>
            <Button type="button" variant="other" onClick={leave}>
              {t('pharmacy:queue.backToList')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between gap-3">
            <SubHeading size="section">
              {t('pharmacy:askStore.summaryTitle')}
            </SubHeading>
            <WsText tone="quiet">
              {t('pharmacy:addDrugs.itemCount', { count: lines.length })}
            </WsText>
          </div>
          {lines.length === 0 ? (
            <WsEmptyBox>{t('pharmacy:askStore.emptySelected')}</WsEmptyBox>
          ) : (
            <WsDividerList>
              {lines.map((line) => (
                <div
                  key={line.productId}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <WsText size="item" weight="bold">
                      {line.name}
                    </WsText>
                    <WsText tone="quiet" numeric>
                      {formatInteger(line.quantity, lang)} {line.unitName}
                    </WsText>
                  </div>
                  <WsIconButton
                    icon="x"
                    size="xs"
                    bordered={false}
                    ariaLabel={t('pharmacy:addDrugs.remove', {
                      name: line.name,
                    })}
                    onClick={() =>
                      keep(
                        lines.filter((l) => l.productId !== line.productId),
                        note,
                      )
                    }
                  />
                </div>
              ))}
            </WsDividerList>
          )}
          <div className="flex flex-col gap-1.5">
            <WsFieldLabel>{t('pharmacy:askStore.noteOptional')}</WsFieldLabel>
            <WsTextarea
              rows={3}
              maxLength={240}
              ariaLabel={t('pharmacy:askStore.noteOptional')}
              value={note}
              onChange={(next) => keep(lines, next)}
            />
          </div>
        </div>
      </WorkspacePanel>
    </Workspace>
  )
}
