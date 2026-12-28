import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { Choice } from '@/components/shared/Choice'
import { CountIsLowerDialog } from '@/components/shared/CountIsLowerDialog'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { InlineSelect } from '@/components/shared/InlineControls'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { OfficeFigures } from '@/components/shared/OfficeFigures'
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
import { exportReportToExcel } from '@/lib/exportExcel'
import { formatDate, formatInteger, todayIsoDateInTimeZone } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  formatBoxesAndPieces,
  formatExpiryMonthYear,
  type StockLocation,
  type StockRemovalReason,
} from '@/rules/stock'
import { roleAllowsAction } from '@/rules/permissions'
import { enqueueAndApplyOp } from '@/sync/localApply'
import { recordStockRemoveOp } from '@/sync/stockApply'

export function ProductStockView() {
  const { code = '', productId = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['inventory', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const outletCtx = useOutletContext<{
    activeStaffId?: string
    activeStaffName?: string
    activeStaffUsername?: string
    activeStaffRoles?: string[]
    activeDeviceId?: string
  }>()
  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null

  const [fallbackStaffId, setFallbackStaffId] = useState('')
  const [fallbackRoles, setFallbackRoles] = useState<string[]>([])
  const [product, setProduct] = useState<ProductRecord | null>(null)
  const [movLimit, setMovLimit] = useState(50)
  const [kindFilter, setKindFilter] = useState('')
  const [personFilter, setPersonFilter] = useState('')
  const [removeTarget, setRemoveTarget] = useState<ProductBatchRow | null>(null)
  const [removeLoc, setRemoveLoc] = useState<StockLocation>('store')
  const [removeQtyStr, setRemoveQtyStr] = useState('')
  const [removeReason, setRemoveReason] = useState<StockRemovalReason | ''>('')
  const [removeNote, setRemoveNote] = useState('')
  const [removeError, setRemoveError] = useState('')
  const [countLowerOpen, setCountLowerOpen] = useState(false)
  const [addBarcodeOpen, setAddBarcodeOpen] = useState(false)
  const [newBarcodeCode, setNewBarcodeCode] = useState('')
  const [newBarcodeUnitId, setNewBarcodeUnitId] = useState('')
  const [barcodeError, setBarcodeError] = useState('')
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
      if (s) {
        setFallbackStaffId(s.staff_id)
        setFallbackRoles(s.roles)
      }
    })
    return () => {
      cancelled = true
    }
  }, [normalizedCode, productId, outletCtx?.activeStaffId])

  const staffId = outletCtx?.activeStaffId || fallbackStaffId
  const activeRoles = outletCtx?.activeStaffRoles ?? fallbackRoles
  const isOffice =
    activeRoles.includes('accountant') || activeRoles.includes('admin')
  const StockSection = isOffice ? OfficeSection : SectionCard
  const canEditProduct = roleAllowsAction(activeRoles, 'product.save')
  const detail = useProductStockDetail(normalizedCode, productId, movLimit)

  const totalStore = (detail?.batches ?? []).reduce((s, b) => s + b.storeQty, 0)
  const totalPharmacy = (detail?.batches ?? []).reduce(
    (s, b) => s + b.pharmacyQty,
    0,
  )
  const packUnit = useMemo(() => {
    const units = detail?.units ?? []
    const multi = units.filter((u) => u.size > 1)
    if (multi.length === 0) return null
    return multi[multi.length - 1]
  }, [detail?.units])
  const formatStockQty = (qty: number) =>
    packUnit && packUnit.size > 1
      ? formatBoxesAndPieces(qty, packUnit.size, {
          box: t('inventory:units.box'),
          boxes: t('inventory:units.boxes'),
        })
      : formatInteger(qty, lang)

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
          <BodyText numeric>{formatStockQty(row.storeQty)}</BodyText>
        ),
      },
      {
        key: 'pharmacy',
        header: t('inventory:product.pharmacy'),
        align: 'right',
        render: (row) => (
          <BodyText numeric>{formatStockQty(row.pharmacyQty)}</BodyText>
        ),
      },
      {
        key: 'actions',
        header: '',
        align: 'right',
        render: (row) =>
          row.batch.is_not_known ? (
            canRemoveStock ? (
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
            ) : null
          ) : canRemoveStock ? (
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
          ) : null,
      },
    ],
    [t, currency, lang, navigate, normalizedCode],
  )

  const canRemoveStock =
    activeRoles.length === 0 || roleAllowsAction(activeRoles, 'stock.remove')
  const canSendOutStock =
    activeRoles.length === 0 || roleAllowsAction(activeRoles, 'stock.transfer')
  const canAccessStockArea =
    activeRoles.length === 0 ||
    roleAllowsAction(activeRoles, 'stock.transfer') ||
    roleAllowsAction(activeRoles, 'stock.receive')
  const backTargetPath = canAccessStockArea ? 'stock' : 'reports/stock'
  const canAddBarcode =
    activeRoles.length === 0 || roleAllowsAction(activeRoles, 'barcode.link')

  const movementRows = useMemo(() => {
    const raw = detail?.movements ?? []
    const out: Array<{
      id: string
      kind: string
      createdAt: string
      typedLateDate: string | null
      what: string
      note: string
      storeDelta: number | null
      pharmacyDelta: number | null
      leftAfter: number
      whoId: string
      who: string
    }> = []
    const seenTransferKeys = new Map<string, number>()

    let runningStore = (detail?.batches ?? []).reduce(
      (s, b) => s + b.storeQty,
      0,
    )
    let runningPharm = (detail?.batches ?? []).reduce(
      (s, b) => s + b.pharmacyQty,
      0,
    )

    for (const m of raw) {
      if (m.kind === 'transfer' && m.document_id) {
        const key = `${m.document_id}:${m.product_id}:${m.batch_id}`
        const existingIdx = seenTransferKeys.get(key)
        if (existingIdx !== undefined) {
          const cur = out[existingIdx]
          if (m.location === 'store') {
            cur.storeDelta = (cur.storeDelta ?? 0) + m.quantity
            runningStore -= m.quantity
          } else {
            cur.pharmacyDelta = (cur.pharmacyDelta ?? 0) + m.quantity
            runningPharm -= m.quantity
          }
          continue
        }
        seenTransferKeys.set(key, out.length)
      }

      const leftAfter = runningStore + runningPharm
      if (m.location === 'store') runningStore -= m.quantity
      else runningPharm -= m.quantity

      const doc = m.document_id ? detail?.docById.get(m.document_id) : null
      let typedLateDate: string | null = null
      if (doc?.doc_date && m.created_at) {
        const docMs = Date.parse(`${doc.doc_date}T00:00:00Z`)
        const savedDay = m.created_at.slice(0, 10)
        const savedMs = Date.parse(`${savedDay}T00:00:00Z`)
        if (
          Number.isFinite(docMs) &&
          Number.isFinite(savedMs) &&
          savedMs - docMs > 24 * 60 * 60 * 1000
        ) {
          typedLateDate = formatDate(m.created_at, lang, timeZone)
        }
      }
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
      out.push({
        id: m.id,
        kind: m.kind,
        createdAt: m.created_at,
        typedLateDate,
        what,
        note: [
          batchLabel,
          doc?.supplier,
          doc?.taken_by,
          m.note ?? doc?.note,
          costInfo,
        ]
          .filter(Boolean)
          .join(' · '),
        storeDelta: m.location === 'store' ? m.quantity : null,
        pharmacyDelta: m.location === 'pharmacy' ? m.quantity : null,
        leftAfter,
        whoId: m.created_by,
        who: detail?.staffNames[m.created_by] ?? '—',
      })
    }
    return out
  }, [detail, t, currency, lang, timeZone])

  const filteredMovementRows = useMemo(() => {
    return movementRows.filter((r) => {
      if (kindFilter && r.kind !== kindFilter) return false
      if (personFilter && r.whoId !== personFilter) return false
      return true
    })
  }, [movementRows, kindFilter, personFilter])

  const movColumns = useMemo<
    readonly DataTableColumn<(typeof movementRows)[number]>[]
  >(
    () => [
      {
        key: 'date',
        header: t('inventory:product.colDate'),
        render: (r) => (
          <div className="flex flex-col gap-0.5">
            <BodyText tone="quiet" numeric>
              {formatDate(r.createdAt, lang, timeZone)}
            </BodyText>
            {r.typedLateDate ? (
              <HelpText>
                {t('inventory:product.typedOn', { date: r.typedLateDate })}
              </HelpText>
            ) : null}
          </div>
        ),
      },
      {
        key: 'what',
        header: t('inventory:product.colWhat'),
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
        key: 'leftAfter',
        header: t('inventory:product.colLeftAfter'),
        align: 'right',
        render: (r) => (
          <BodyText weight="semibold" numeric>
            {formatInteger(r.leftAfter, lang)}
          </BodyText>
        ),
      },
      {
        key: 'who',
        header: t('inventory:product.colWho'),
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
      const keepNotice =
        removeReason === 'damaged' || removeReason === 'expired'
          ? ` ${t('inventory:remove.keepBoxesNotice')}`
          : ''
      setRemoveTarget(null)
      appFeedback.showToast({
        message: `${t('inventory:remove.doneToast', {
          qty,
          name: product.name,
        })}${keepNotice}`,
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
      (removeReason === 'lost' ||
        removeReason === 'damaged' ||
        removeReason === 'other' ||
        removeReason === 'sent_back_to_supplier') &&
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
        headerActions={
          isOffice ? (
            <>
              <Button
                variant="link"
                onClick={() =>
                  navigate(hospitalPath(normalizedCode, backTargetPath))
                }
              >
                {t('inventory:product.backToStock')}
              </Button>
              {canEditProduct ? (
                <Button
                  variant="other"
                  onClick={() =>
                    navigate(
                      hospitalPath(
                        normalizedCode,
                        `settings/products/${product.id}`,
                      ),
                    )
                  }
                >
                  {t('inventory:product.editProduct')}
                </Button>
              ) : null}
            </>
          ) : undefined
        }
        panel={
          isOffice ? null : (
            <SidePanel
              title={t('inventory:title')}
              facts={[
                {
                  label: t('inventory:product.store'),
                  value: formatStockQty(totalStore),
                },
                {
                  label: t('inventory:product.pharmacy'),
                  value: formatStockQty(totalPharmacy),
                },
                {
                  label: t('inventory:product.lowBelow'),
                  value: formatInteger(product.low_stock_level, lang),
                },
              ]}
              actions={
                <div className="flex flex-col gap-2">
                  {canSendOutStock ? (
                    <Button
                      type="button"
                      variant="main"
                      onClick={() =>
                        navigate(hospitalPath(normalizedCode, 'stock/send-out'))
                      }
                    >
                      {t('inventory:sendOutStock')}
                    </Button>
                  ) : null}
                  {canEditProduct ? (
                    <Button
                      type="button"
                      variant="other"
                      onClick={() =>
                        navigate(
                          hospitalPath(
                            normalizedCode,
                            `settings/products/${product.id}`,
                          ),
                        )
                      }
                    >
                      {t('inventory:product.editProduct')}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="other"
                    shortcut="Esc"
                    onClick={() =>
                      navigate(hospitalPath(normalizedCode, backTargetPath))
                    }
                  >
                    {t('inventory:product.backToStock')}
                  </Button>
                </div>
              }
            />
          )
        }
      >
        <div className="flex flex-col gap-4">
          {isOffice ? (
            <OfficeFigures
              items={[
                {
                  id: 'store',
                  label: t('inventory:product.store'),
                  value: formatStockQty(totalStore),
                },
                {
                  id: 'pharmacy',
                  label: t('inventory:product.pharmacy'),
                  value: formatStockQty(totalPharmacy),
                },
                {
                  id: 'low',
                  label: t('inventory:product.lowBelow'),
                  value: formatInteger(product.low_stock_level, lang),
                },
              ]}
            />
          ) : null}
          <StockSection
            {...(isOffice ? { card: true } : {})}
            title={t('inventory:product.batchesHeading')}
          >
            {batchTableRows.length === 0 ? (
              <EmptyState
                title={t('inventory:product.noBatches')}
                body={t('inventory:emptyBody')}
              />
            ) : (
              <DataTable
                office={isOffice}
                mobileCards
                columns={batchColumns}
                rows={batchTableRows}
              />
            )}
          </StockSection>

          {!isOffice ? (
            <>
              <StockSection
                {...(isOffice ? { card: true } : {})}
                title={t('inventory:product.packsHeading')}
              >
                <div className="flex flex-col gap-2">
                  {detail.units.map((u) => {
                    const label =
                      u.size > 1 && !/\d/.test(u.name)
                        ? `${u.name} (${u.size})`
                        : u.name
                    const unitBarcodes = detail.barcodes
                      .filter((b) => b.unit_id === u.id)
                      .map((b) => b.code)
                    return (
                      <div
                        key={u.id}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <BodyText>{label}</BodyText>
                        <HelpText>
                          {unitBarcodes.length > 0
                            ? unitBarcodes.join(', ')
                            : t('inventory:product.noBarcode')}
                        </HelpText>
                      </div>
                    )
                  })}
                  {canAddBarcode ? (
                    <div>
                      <Button
                        type="button"
                        variant="other"
                        size="sm"
                        onClick={() => {
                          setNewBarcodeCode('')
                          setNewBarcodeUnitId(detail.units[0]?.id ?? '')
                          setBarcodeError('')
                          setAddBarcodeOpen(true)
                        }}
                      >
                        {t('inventory:product.addBarcode')}
                      </Button>
                    </div>
                  ) : null}
                </div>
              </StockSection>
            </>
          ) : null}
          <StockSection
            {...(isOffice ? { card: true } : {})}
            title={t('inventory:product.movementsHeading')}
          >
            {movementRows.length === 0 ? (
              <HelpText>{t('inventory:product.noMovements')}</HelpText>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <InlineSelect
                      ariaLabel={t('inventory:product.filterKind')}
                      value={kindFilter}
                      onChange={setKindFilter}
                      options={[
                        { value: '', label: t('inventory:product.filterAll') },
                        ...Array.from(
                          new Set(movementRows.map((r) => r.kind)),
                        ).map((k) => ({
                          value: k,
                          label: t(`inventory:product.moveKinds.${k}`, {
                            department: '',
                            reason: '',
                            defaultValue: k,
                          })
                            .replace(/\s*\(\s*\)\s*$/, '')
                            .trim(),
                        })),
                      ]}
                    />
                    <InlineSelect
                      ariaLabel={t('inventory:product.filterPerson')}
                      value={personFilter}
                      onChange={setPersonFilter}
                      options={[
                        { value: '', label: t('inventory:product.filterAll') },
                        ...Array.from(
                          new Map(
                            movementRows.map((r) => [r.whoId, r.who]),
                          ).entries(),
                        ).map(([id, name]) => ({
                          value: id,
                          label: name,
                        })),
                      ]}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    onClick={() => {
                      void exportReportToExcel(
                        `product-history-${product.name.toLowerCase().replace(/\s+/g, '-')}.xlsx`,
                        [
                          {
                            sheetName: t('inventory:product.movementsHeading'),
                            title: product.name,
                            periodLabel: '',
                            hospitalName: clinic?.name ?? '',
                            columns: [
                              {
                                header: t('inventory:product.colDate'),
                                width: 16,
                              },
                              {
                                header: t('inventory:product.colWhat'),
                                width: 32,
                              },
                              {
                                header: t('inventory:product.store'),
                                width: 12,
                                format: '#,##0',
                              },
                              {
                                header: t('inventory:product.pharmacy'),
                                width: 12,
                                format: '#,##0',
                              },
                              {
                                header: t('inventory:product.colLeftAfter'),
                                width: 14,
                                format: '#,##0',
                              },
                              {
                                header: t('inventory:product.colWho'),
                                width: 20,
                              },
                            ],
                            rows: filteredMovementRows.map((r) => [
                              formatDate(r.createdAt, lang, timeZone),
                              r.note ? `${r.what} — ${r.note}` : r.what,
                              r.storeDelta ?? '',
                              r.pharmacyDelta ?? '',
                              r.leftAfter,
                              r.who,
                            ]),
                          },
                        ],
                      )
                    }}
                  >
                    {t('inventory:product.exportExcel')}
                  </Button>
                </div>
                <DataTable
                  office={isOffice}
                  mobileCards
                  columns={movColumns}
                  rows={filteredMovementRows}
                />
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
          </StockSection>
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
                      label: t(
                        'inventory:remove.reasons.sent_back_to_supplier',
                      ),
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
                    : removeReason === 'lost' ||
                        removeReason === 'damaged' ||
                        removeReason === 'other'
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

      <Dialog open={addBarcodeOpen} onOpenChange={setAddBarcodeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('inventory:product.addBarcode')}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <Field
              label={t('inventory:unknownBarcode.barcodeLabel')}
              value={newBarcodeCode}
              onChange={(v) => {
                setNewBarcodeCode(v)
                setBarcodeError('')
              }}
              autoFocus
            />
            <div className="flex flex-col gap-1.5">
              <HelpText>{t('inventory:unknownBarcode.packLabel')}</HelpText>
              <Choice
                ariaLabel={t('inventory:unknownBarcode.packLabel')}
                value={newBarcodeUnitId}
                onChange={setNewBarcodeUnitId}
                options={detail.units.map((u) => ({
                  value: u.id,
                  label:
                    u.size > 1 && !/\d/.test(u.name)
                      ? `${u.name} (${u.size})`
                      : u.name,
                }))}
              />
            </div>
            {barcodeError ? (
              <ToneText tone="bad" size="base">
                {barcodeError}
              </ToneText>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setAddBarcodeOpen(false)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="main"
              disabled={submitting}
              onClick={() => {
                const clean = newBarcodeCode.trim()
                if (!clean || !newBarcodeUnitId || !clinicId) {
                  setBarcodeError(t('inventory:receive.needed'))
                  return
                }
                void runLocked(async () => {
                  await enqueueAndApplyOp(normalizedCode, {
                    type: 'barcode.link',
                    clinicId,
                    deviceId: outletCtx?.activeDeviceId,
                    maker: {
                      staffId,
                      fullName: outletCtx?.activeStaffName ?? 'Staff',
                      username: outletCtx?.activeStaffUsername ?? 'staff',
                    },
                    expectNewRecord: true,
                    payload: {
                      id: crypto.randomUUID(),
                      product_id: product.id,
                      unit_id: newBarcodeUnitId,
                      code: clean,
                      active: true,
                    },
                  })
                  setAddBarcodeOpen(false)
                })
              }}
            >
              {t('inventory:unknownBarcode.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
