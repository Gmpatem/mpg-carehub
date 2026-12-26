import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { Choice } from '@/components/shared/Choice'
import { CountIsLowerDialog } from '@/components/shared/CountIsLowerDialog'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel } from '@/components/shared/SidePanel'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { useHospitalRecord } from '@/db/hospital'
import { useProductStockDetail, type ProductBatchRow } from '@/db/stock'
import type { ProductRecord } from '@/db/types'
import { formatDate, formatInteger, todayIsoDateInTimeZone } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  formatExpiryMonthYear,
  type StockLocation,
  type StockRemovalReason,
} from '@/rules/stock'
import { recordStockRemoveOp } from '@/sync/stockApply'

export function ProductStockView() {
  const { code = '', productId = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['inventory', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const outletCtx = useOutletContext<{
    activeStaffId?: string
    activeDeviceId?: string
  }>()
  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null

  const [fallbackStaffId, setFallbackStaffId] = useState('')
  const [product, setProduct] = useState<ProductRecord | null>(null)
  const [movLimit, setMovLimit] = useState(50)
  const [removeTarget, setRemoveTarget] = useState<ProductBatchRow | null>(null)
  const [removeLoc, setRemoveLoc] = useState<StockLocation>('store')
  const [removeQtyStr, setRemoveQtyStr] = useState('')
  const [removeReason, setRemoveReason] = useState<StockRemovalReason | ''>('')
  const [removeNote, setRemoveNote] = useState('')
  const [removeError, setRemoveError] = useState('')
  const [countLowerOpen, setCountLowerOpen] = useState(false)
  const { submitting, runLocked } = useSubmitLock()

  useEffect(() => {
    if (!normalizedCode || !productId) return
    let cancelled = false
    const db = getHospitalDb(normalizedCode)
    void Promise.all([
      db.products.get(productId),
      outletCtx?.activeStaffId
        ? Promise.resolve(null)
        : db.local_staff_auth.toCollection().first(),
    ]).then(([p, s]) => {
      if (cancelled) return
      setProduct(p ?? null)
      if (s) setFallbackStaffId(s.staff_id)
    })
    return () => {
      cancelled = true
    }
  }, [normalizedCode, productId, outletCtx?.activeStaffId])

  const staffId = outletCtx?.activeStaffId || fallbackStaffId
  const detail = useProductStockDetail(normalizedCode, productId, movLimit)

  const totalStore = (detail?.batches ?? []).reduce((s, b) => s + b.storeQty, 0)
  const totalPharmacy = (detail?.batches ?? []).reduce(
    (s, b) => s + b.pharmacyQty,
    0,
  )

  const batchColumns = useMemo<
    readonly DataTableColumn<ProductBatchRow & { id: string }>[]
  >(
    () => [
      {
        key: 'batch',
        header: t('inventory:product.batch'),
        render: (row) => (
          <div className="flex flex-col gap-0.5">
            <BodyText weight="semibold">
              {row.batch.is_not_known
                ? t('inventory:product.notKnown')
                : row.batch.batch_number || '—'}
            </BodyText>
            {row.batch.unit_cost !== null && row.batch.cost_unit_name ? (
              <HelpText>
                {t('inventory:product.costPerUnit', {
                  amount: formatMoney(
                    row.batch.unit_cost,
                    currency,
                    lang,
                    true,
                  ),
                  unit: row.batch.cost_unit_name,
                })}
              </HelpText>
            ) : null}
          </div>
        ),
      },
      {
        key: 'expiry',
        header: t('inventory:product.expiry'),
        render: (row) => (
          <BodyText tone="quiet" numeric>
            {row.batch.expiry_date
              ? formatExpiryMonthYear(row.batch.expiry_date)
              : '—'}
          </BodyText>
        ),
      },
      {
        key: 'store',
        header: t('inventory:product.store'),
        align: 'right',
        render: (row) => (
          <BodyText numeric>{formatInteger(row.storeQty, lang)}</BodyText>
        ),
      },
      {
        key: 'pharmacy',
        header: t('inventory:product.pharmacy'),
        align: 'right',
        render: (row) => (
          <BodyText numeric>{formatInteger(row.pharmacyQty, lang)}</BodyText>
        ),
      },
      {
        key: 'actions',
        header: '',
        align: 'right',
        render: (row) =>
          row.batch.is_not_known ? (
            <Button
              type="button"
              variant="other"
              size="sm"
              onClick={() =>
                navigate(hospitalPath(normalizedCode, 'stock/count'))
              }
            >
              {t('inventory:product.putRightWithCount')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="other"
              size="sm"
              onClick={() => {
                setRemoveTarget(row)
                setRemoveLoc(row.storeQty > 0 ? 'store' : 'pharmacy')
                setRemoveQtyStr('')
                setRemoveReason('')
                setRemoveNote('')
                setRemoveError('')
              }}
            >
              {t('inventory:product.removeFromStock')}
            </Button>
          ),
      },
    ],
    [t, currency, lang, navigate, normalizedCode],
  )

  const movementRows = useMemo(
    () =>
      (detail?.movements ?? []).map((m) => {
        const doc = m.document_id ? detail?.docById.get(m.document_id) : null
        let what = m.kind as string
        if (m.kind === 'delivery') {
          what = doc?.supplier_invoice
            ? `${t('inventory:product.moveKinds.delivery')}, ${doc.supplier_invoice}`
            : t('inventory:product.moveKinds.delivery')
        } else if (m.kind === 'given') {
          const dept = doc?.department ?? m.department ?? 'other'
          what = t('inventory:product.moveKinds.given', {
            department: t(`inventory:departments.${dept}`),
          })
        } else if (m.kind === 'removed') {
          const r = doc?.reason ?? m.reason ?? 'other'
          what = t('inventory:product.moveKinds.removed', {
            reason: t(`inventory:remove.reasons.${r}`),
          })
        } else if (
          m.kind === 'transfer' ||
          m.kind === 'dispense' ||
          m.kind === 'return' ||
          m.kind === 'count' ||
          m.kind === 'opening' ||
          m.kind === 'fix_delivery'
        ) {
          what = t(`inventory:product.moveKinds.${m.kind}`)
        }
        const costInfo =
          m.kind === 'delivery' &&
          m.unit_cost !== null &&
          m.unit_cost !== undefined &&
          m.cost_unit_name
            ? t('inventory:product.costPerUnit', {
                amount: formatMoney(m.unit_cost, currency, lang, true),
                unit: m.cost_unit_name,
              })
            : null
        const batchRec = detail?.batchById.get(m.batch_id)
        const batchLabel = batchRec
          ? batchRec.is_not_known
            ? t('inventory:product.notKnown')
            : batchRec.batch_number
          : null
        return {
          id: m.id,
          createdAt: m.created_at,
          what,
          note: [batchLabel, doc?.supplier, m.note ?? doc?.note, costInfo]
            .filter(Boolean)
            .join(' · '),
          storeDelta: m.location === 'store' ? m.quantity : null,
          pharmacyDelta: m.location === 'pharmacy' ? m.quantity : null,
          who: detail?.staffNames[m.created_by] ?? '—',
        }
      }),
    [detail, t, currency, lang],
  )

  const movColumns = useMemo<
    readonly DataTableColumn<(typeof movementRows)[number]>[]
  >(
    () => [
      {
        key: 'date',
        header: 'Date',
        render: (r) => (
          <BodyText tone="quiet" numeric>
            {formatDate(r.createdAt, lang, timeZone)}
          </BodyText>
        ),
      },
      {
        key: 'what',
        header: 'What',
        render: (r) => (
          <div className="flex flex-col gap-0.5">
            <BodyText>{r.what}</BodyText>
            {r.note ? <HelpText>{r.note}</HelpText> : null}
          </div>
        ),
      },
      {
        key: 'store',
        header: t('inventory:product.store'),
        align: 'right',
        render: (r) => (
          <BodyText numeric>
            {r.storeDelta === null
              ? ''
              : `${r.storeDelta > 0 ? '+' : ''}${formatInteger(r.storeDelta, lang)}`}
          </BodyText>
        ),
      },
      {
        key: 'pharmacy',
        header: t('inventory:product.pharmacy'),
        align: 'right',
        render: (r) => (
          <BodyText numeric>
            {r.pharmacyDelta === null
              ? ''
              : `${r.pharmacyDelta > 0 ? '+' : ''}${formatInteger(r.pharmacyDelta, lang)}`}
          </BodyText>
        ),
      },
      {
        key: 'who',
        header: 'Who',
        hideOnCompact: true,
        render: (r) => <BodyText tone="quiet">{r.who}</BodyText>,
      },
    ],
    [t, lang, timeZone],
  )

  if (!detail || !product) {
    return <LoadingRows rows={6} />
  }

  const executeRemove = () => {
    if (!removeTarget || !clinicId || !removeReason) return
    const qty = Math.trunc(Number(removeQtyStr.replace(/\D+/g, '')))
    if (qty <= 0) return
    void runLocked(async () => {
      await recordStockRemoveOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        payload: {
          document_id: crypto.randomUUID(),
          movement_id: crypto.randomUUID(),
          product_id: productId,
          batch_id: removeTarget.batch.id,
          location: removeLoc,
          quantity: qty,
          reason: removeReason,
          note: removeNote.trim() || null,
          doc_date: todayIsoDateInTimeZone(new Date(), timeZone),
        },
      })
      setCountLowerOpen(false)
      setRemoveTarget(null)
      appFeedback.showToast({
        message: t('inventory:remove.doneToast', {
          qty,
          name: product.name,
        }),
      })
    })
  }

  const handleRemoveSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!removeTarget) return
    const qty = Math.trunc(Number(removeQtyStr.replace(/\D+/g, '')))
    if (!Number.isFinite(qty) || qty <= 0) {
      setRemoveError(t('inventory:remove.errorQty'))
      return
    }
    if (!removeReason) {
      setRemoveError(t('inventory:remove.errorReason'))
      return
    }
    if (
      (removeReason === 'other' || removeReason === 'sent_back_to_supplier') &&
      !removeNote.trim()
    ) {
      setRemoveError(
        removeReason === 'sent_back_to_supplier'
          ? t('inventory:remove.errorSupplier')
          : t('inventory:remove.errorNote'),
      )
      return
    }
    setRemoveError('')
    const avail =
      removeLoc === 'store' ? removeTarget.storeQty : removeTarget.pharmacyQty
    if (qty > avail) {
      setCountLowerOpen(true)
      return
    }
    executeRemove()
  }

  const batchTableRows = detail.batches.map((b) => ({
    ...b,
    id: b.batch.id,
  }))
  const parsedRemoveQty = Math.trunc(Number(removeQtyStr.replace(/\D+/g, '')))
  const removeAvail = removeTarget
    ? removeLoc === 'store'
      ? removeTarget.storeQty
      : removeTarget.pharmacyQty
    : 0

  return (
    <>
      <WorkPage
        title={[product.name, product.strength].filter(Boolean).join(' ')}
        subtitle={product.smallest_unit_name}
        panel={
          <SidePanel
            title={t('inventory:title')}
            facts={[
              {
                label: t('inventory:product.store'),
                value: formatInteger(totalStore, lang),
              },
              {
                label: t('inventory:product.pharmacy'),
                value: formatInteger(totalPharmacy, lang),
              },
            ]}
            actions={
              <div className="flex flex-col gap-2">
                <Button
                  type="button"
                  variant="main"
                  onClick={() =>
                    navigate(hospitalPath(normalizedCode, 'stock/send-out'))
                  }
                >
                  {t('inventory:sendOutStock')}
                </Button>
                <Button
                  type="button"
                  variant="other"
                  shortcut="Esc"
                  onClick={() =>
                    navigate(hospitalPath(normalizedCode, 'stock'))
                  }
                >
                  {t('inventory:product.backToStock')}
                </Button>
              </div>
            }
          />
        }
      >
        <div className="flex flex-col gap-4">
          <SectionCard title={t('inventory:product.batchesHeading')}>
            {batchTableRows.length === 0 ? (
              <EmptyState
                title={t('inventory:product.noBatches')}
                body={t('inventory:emptyBody')}
              />
            ) : (
              <DataTable columns={batchColumns} rows={batchTableRows} />
            )}
          </SectionCard>

          <SectionCard title={t('inventory:product.movementsHeading')}>
            {movementRows.length === 0 ? (
              <HelpText>{t('inventory:product.noMovements')}</HelpText>
            ) : (
              <div className="flex flex-col gap-3">
                <DataTable columns={movColumns} rows={movementRows} />
                {detail.totalMovements > movLimit ? (
                  <Button
                    type="button"
                    variant="other"
                    onClick={() => setMovLimit((n) => n + 50)}
                  >
                    {t('inventory:product.showMoreMovements')}
                  </Button>
                ) : null}
              </div>
            )}
          </SectionCard>
        </div>
      </WorkPage>

      <Dialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('inventory:remove.title')}</DialogTitle>
          </DialogHeader>
          {removeTarget ? (
            <form className="flex flex-col gap-4" onSubmit={handleRemoveSubmit}>
              <BodyText weight="semibold">
                {product.name} ·{' '}
                {removeTarget.batch.batch_number ||
                  t('inventory:product.notKnown')}
              </BodyText>

              <div className="flex flex-col gap-1.5">
                <HelpText>{t('inventory:remove.fromLabel')}</HelpText>
                <Choice
                  ariaLabel={t('inventory:remove.fromLabel')}
                  value={removeLoc}
                  onChange={(v) => setRemoveLoc(v as StockLocation)}
                  options={[
                    {
                      value: 'store',
                      label: `${t('inventory:remove.mainStore')}, ${removeTarget.storeQty}`,
                    },
                    {
                      value: 'pharmacy',
                      label: `${t('inventory:remove.pharmacy')}, ${removeTarget.pharmacyQty}`,
                    },
                  ]}
                />
              </div>

              <Field
                label={t('inventory:remove.quantityLabel')}
                value={removeQtyStr}
                onChange={(v) => setRemoveQtyStr(v.replace(/\D+/g, ''))}
                autoFocus
              />

              <div className="flex flex-col gap-1.5">
                <HelpText>{t('inventory:remove.reasonLabel')}</HelpText>
                <Choice
                  ariaLabel={t('inventory:remove.reasonLabel')}
                  value={removeReason}
                  onChange={(v) => setRemoveReason(v as StockRemovalReason)}
                  options={[
                    {
                      value: 'expired',
                      label: t('inventory:remove.reasons.expired'),
                    },
                    {
                      value: 'damaged',
                      label: t('inventory:remove.reasons.damaged'),
                    },
                    {
                      value: 'lost',
                      label: t('inventory:remove.reasons.lost'),
                    },
                    {
                      value: 'sent_back_to_supplier',
                      label: t('inventory:remove.reasons.sent_back_to_supplier'),
                    },
                    {
                      value: 'other',
                      label: t('inventory:remove.reasons.other'),
                    },
                  ]}
                />
              </div>

              <Field
                label={
                  removeReason === 'sent_back_to_supplier'
                    ? t('inventory:remove.supplierLabel')
                    : removeReason === 'other'
                      ? t('inventory:remove.noteRequired')
                      : t('inventory:remove.noteOptional')
                }
                value={removeNote}
                onChange={setRemoveNote}
                maxLength={240}
              />

              {removeError ? (
                <ToneText tone="bad" size="base">
                  {removeError}
                </ToneText>
              ) : null}

              <DialogFooter>
                <Button
                  type="button"
                  variant="other"
                  onClick={() => setRemoveTarget(null)}
                >
                  {t('common:actions.cancel')}
                </Button>
                <Button type="submit" variant="danger" disabled={submitting}>
                  {t('inventory:remove.confirm')}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <CountIsLowerDialog
        open={countLowerOpen}
        onOpenChange={setCountLowerOpen}
        title={t('inventory:countLower.title')}
        lines={[
          t('inventory:countLower.line', {
            name: product.name,
            available: removeAvail,
            typed: parsedRemoveQty || 0,
          }),
        ]}
        body={t('inventory:remove.countLowerBody')}
        goBackLabel={t('inventory:countLower.goBack')}
        continueLabel={t('inventory:countLower.continue')}
        danger
        onContinue={() => executeRemove()}
      />
    </>
  )
}
