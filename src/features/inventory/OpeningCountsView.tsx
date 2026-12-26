import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import {
  CameraScanButton,
  CameraScannerPanel,
} from '@/components/shared/CameraScannerPanel'
import { Choice } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { InlineTextInput } from '@/components/shared/InlineControls'
import { ListPage } from '@/components/shared/ListPage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { SearchBox } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { useHospitalRecord } from '@/db/hospital'
import {
  findProductUnitByBarcodeForStock,
  useOpeningCountsData,
  type OpeningCountRowData,
} from '@/db/stock'
import { useCameraLabels } from '@/features/inventory/useCameraLabels'
import { todayIsoDateInTimeZone } from '@/lib/format'
import { registerScannerClaim, submitExternalScan } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { computeBatchId, parseExpiryMonthYear } from '@/rules/stock'
import { recordStockOpeningOp } from '@/sync/stockApply'

type CountFilter = 'all' | 'needed'

interface ExtraDraftRow {
  rowKey: string
  productId: string
  store: string
  pharmacy: string
  expiry: string
  batch: string
  error?: string
}

interface MainDraftState {
  store: string
  pharmacy: string
  expiry: string
  batch: string
  error?: string
}

interface DisplayRow {
  id: string
  isExtra: boolean
  extraRowKey?: string
  isSaved: boolean
  savedBatch?: {
    batch: string
    expiry: string
    store: number
    pharmacy: number
  }
  data: OpeningCountRowData
}

export function OpeningCountsView() {
  const { code = '' } = useParams()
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
  const [filter, setFilter] = useState<CountFilter>('all')
  const [inputs, setInputs] = useState<Record<string, MainDraftState>>({})
  const [extraRows, setExtraRows] = useState<ExtraDraftRow[]>([])
  const [docIdsByProduct, setDocIdsByProduct] = useState<
    Record<string, string>
  >({})
  const { submitting, runLocked } = useSubmitLock()
  const cameraLabels = useCameraLabels()
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraProductId, setCameraProductId] = useState<string | null>(null)
  const [cameraNotFoundCode, setCameraNotFoundCode] = useState<string | null>(
    null,
  )
  const cameraOpenRef = useRef(false)
  useEffect(() => {
    cameraOpenRef.current = cameraOpen
  }, [cameraOpen])

  const data = useOpeningCountsData(normalizedCode)

  useEffect(() => {
    if (!clinicId) return
    return registerScannerClaim({
      onScan: (event) => {
        if (!event.ok) return
        void findProductUnitByBarcodeForStock(normalizedCode, event.code).then(
          (hit) => {
            if (!hit) {
              if (cameraOpenRef.current) {
                setCameraNotFoundCode(event.code)
                setCameraProductId(null)
              }
              appFeedback.showScan({
                kind: 'bad',
                title: t('inventory:camera.scanNotFound', {
                  code: event.code,
                }),
              })
              return
            }
            setQuery(hit.product.name)
            if (cameraOpenRef.current) {
              setCameraNotFoundCode(null)
              setCameraProductId(hit.product.id)
            }
            appFeedback.showScan({
              kind: 'ok',
              title: [hit.product.name, hit.product.strength]
                .filter(Boolean)
                .join(' '),
            })
          },
        )
      },
    })
  }, [clinicId, normalizedCode, t])

  const needCountTotal = useMemo(
    () => (data ?? []).filter((r) => r.needsCount).length,
    [data],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!data) return []
    return data.filter((r) => {
      if (filter === 'needed' && !r.needsCount) return false
      if (!q) return true
      return `${r.product.name} ${r.product.strength ?? ''}`
        .toLowerCase()
        .includes(q)
    })
  }, [data, filter, query])

  if (!data) {
    return <LoadingRows rows={6} />
  }

  const updateRow = (productId: string, patch: Partial<MainDraftState>) => {
    setInputs((prev) => ({
      ...prev,
      [productId]: {
        store: prev[productId]?.store ?? '',
        pharmacy: prev[productId]?.pharmacy ?? '',
        expiry: prev[productId]?.expiry ?? '',
        batch: prev[productId]?.batch ?? '',
        ...patch,
      },
    }))
  }

  const updateExtra = (rowKey: string, patch: Partial<ExtraDraftRow>) => {
    setExtraRows((prev) =>
      prev.map((r) => (r.rowKey === rowKey ? { ...r, ...patch } : r)),
    )
  }

  const addExpiryRow = (productId: string) => {
    setExtraRows((prev) => [
      ...prev,
      {
        rowKey: crypto.randomUUID(),
        productId,
        store: '',
        pharmacy: '',
        expiry: '',
        batch: '',
      },
    ])
  }

  const removeExtraRow = (rowKey: string) => {
    setExtraRows((prev) => prev.filter((r) => r.rowKey !== rowKey))
  }

  const resolveDocId = (rowData: OpeningCountRowData): string => {
    if (rowData.openingDocId) return rowData.openingDocId
    const existing = docIdsByProduct[rowData.product.id]
    if (existing) return existing
    const created = crypto.randomUUID()
    setDocIdsByProduct((prev) => ({ ...prev, [rowData.product.id]: created }))
    return created
  }

  const saveDraft = (
    rowData: OpeningCountRowData,
    st: { store: string; pharmacy: string; expiry: string; batch: string },
    setErr: (msg: string | undefined) => void,
    onDone: () => void,
  ) => {
    if (!clinicId) return
    const storeQty = rowData.hasStoreMovements
      ? 0
      : Math.trunc(Number(st.store.replace(/\D+/g, '') || '0'))
    const pharmacyQty = rowData.hasPharmacyMovements
      ? 0
      : Math.trunc(Number(st.pharmacy.replace(/\D+/g, '') || '0'))
    if (storeQty <= 0 && pharmacyQty <= 0) {
      setErr(t('inventory:prices.countNeeded'))
      return
    }
    const parsedExp = parseExpiryMonthYear(st.expiry)
    if (!parsedExp.ok) {
      setErr(t('inventory:prices.expiryNeeded'))
      return
    }
    setErr(undefined)
    const productId = rowData.product.id
    const batchNum = st.batch.trim().toUpperCase() || null
    const batchId = computeBatchId(
      clinicId,
      productId,
      batchNum,
      parsedExp.isoDate,
      false,
    )
    const quantities: {
      location: 'store' | 'pharmacy'
      movement_id: string
      quantity: number
    }[] = []
    if (storeQty > 0) {
      quantities.push({
        location: 'store',
        movement_id: crypto.randomUUID(),
        quantity: storeQty,
      })
    }
    if (pharmacyQty > 0) {
      quantities.push({
        location: 'pharmacy',
        movement_id: crypto.randomUUID(),
        quantity: pharmacyQty,
      })
    }

    const docId = resolveDocId(rowData)
    void runLocked(async () => {
      await recordStockOpeningOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        payload: {
          document_id: docId,
          product_id: productId,
          batch_id: batchId,
          batch_number: batchNum,
          expiry_date: parsedExp.isoDate,
          doc_date: todayIsoDateInTimeZone(new Date(), timeZone),
          quantities,
        },
      })
      onDone()
    })
  }

  const tableRows: DisplayRow[] = []
  for (const rowData of filtered) {
    const hasAnyMovement =
      rowData.hasStoreMovements || rowData.hasPharmacyMovements
    const firstOpened = rowData.opened[0]

    tableRows.push({
      id: rowData.product.id,
      isExtra: false,
      isSaved: hasAnyMovement,
      savedBatch: firstOpened,
      data: rowData,
    })

    for (const extraBatch of rowData.opened.slice(1)) {
      tableRows.push({
        id: `${rowData.product.id}:b:${extraBatch.batchId}`,
        isExtra: true,
        isSaved: true,
        savedBatch: extraBatch,
        data: rowData,
      })
    }

    for (const ext of extraRows.filter(
      (e) => e.productId === rowData.product.id,
    )) {
      tableRows.push({
        id: `${rowData.product.id}:e:${ext.rowKey}`,
        isExtra: true,
        extraRowKey: ext.rowKey,
        isSaved: false,
        data: rowData,
      })
    }
  }

  const columns: DataTableColumn<DisplayRow>[] = [
    {
      key: 'drug',
      header: t('inventory:prices.columns.drug'),
      render: (row) => {
        if (row.isExtra) {
          const ext = row.extraRowKey
            ? extraRows.find((e) => e.rowKey === row.extraRowKey)
            : undefined
          return ext?.error ? <ToneText tone="bad">{ext.error}</ToneText> : null
        }
        const st = inputs[row.data.product.id]
        return (
          <div className="flex flex-col gap-0.5">
            <BodyText weight="semibold">{row.data.product.name}</BodyText>
            {row.data.product.strength ? (
              <HelpText>{row.data.product.strength}</HelpText>
            ) : null}
            {st?.error ? <ToneText tone="bad">{st.error}</ToneText> : null}
          </div>
        )
      },
    },
    {
      key: 'price',
      header: t('inventory:prices.columns.price'),
      align: 'right',
      render: (row) => {
        if (row.isExtra) return null
        return row.data.price === null ? (
          <HelpText>{t('inventory:prices.notSet')}</HelpText>
        ) : (
          <Money amount={row.data.price} currency={currency} locale={lang} />
        )
      },
    },
    {
      key: 'packOf',
      header: t('inventory:prices.columns.packOf'),
      align: 'right',
      render: (row) => {
        if (row.isExtra) return null
        return row.data.packSize ? (
          <BodyText numeric>{row.data.packSize}</BodyText>
        ) : (
          <HelpText>—</HelpText>
        )
      },
    },
    {
      key: 'store',
      header: t('inventory:prices.columns.inStore'),
      align: 'right',
      render: (row) => {
        if (row.isSaved) {
          const val = row.savedBatch
            ? row.savedBatch.store
            : row.isExtra
              ? 0
              : row.data.storeQty
          return <BodyText numeric>{val}</BodyText>
        }
        if (row.data.hasStoreMovements) {
          return <BodyText numeric>{row.data.storeQty}</BodyText>
        }
        const ext = row.extraRowKey
          ? extraRows.find((e) => e.rowKey === row.extraRowKey)
          : undefined
        const st = ext ?? inputs[row.data.product.id]
        return (
          <InlineTextInput
            inputMode="numeric"
            align="right"
            ariaLabel={`${row.data.product.name} ${t('inventory:prices.columns.inStore')}`}
            value={st?.store ?? ''}
            onChange={(v) => {
              const clean = v.replace(/\D+/g, '')
              if (row.extraRowKey) {
                updateExtra(row.extraRowKey, { store: clean })
              } else {
                updateRow(row.data.product.id, { store: clean })
              }
            }}
          />
        )
      },
    },
    {
      key: 'pharmacy',
      header: t('inventory:prices.columns.inPharmacy'),
      align: 'right',
      render: (row) => {
        if (row.isSaved) {
          const val = row.savedBatch
            ? row.savedBatch.pharmacy
            : row.isExtra
              ? 0
              : row.data.pharmacyQty
          return <BodyText numeric>{val}</BodyText>
        }
        if (row.data.hasPharmacyMovements) {
          return <BodyText numeric>{row.data.pharmacyQty}</BodyText>
        }
        const ext = row.extraRowKey
          ? extraRows.find((e) => e.rowKey === row.extraRowKey)
          : undefined
        const st = ext ?? inputs[row.data.product.id]
        return (
          <InlineTextInput
            inputMode="numeric"
            align="right"
            ariaLabel={`${row.data.product.name} ${t('inventory:prices.columns.inPharmacy')}`}
            value={st?.pharmacy ?? ''}
            onChange={(v) => {
              const clean = v.replace(/\D+/g, '')
              if (row.extraRowKey) {
                updateExtra(row.extraRowKey, { pharmacy: clean })
              } else {
                updateRow(row.data.product.id, { pharmacy: clean })
              }
            }}
          />
        )
      },
    },
    {
      key: 'expiry',
      header: t('inventory:prices.columns.expiry'),
      render: (row) => {
        if (row.isSaved) {
          return (
            <BodyText tone="quiet" numeric>
              {row.savedBatch?.expiry || '—'}
            </BodyText>
          )
        }
        const ext = row.extraRowKey
          ? extraRows.find((e) => e.rowKey === row.extraRowKey)
          : undefined
        const st = ext ?? inputs[row.data.product.id]
        return (
          <InlineTextInput
            width="md"
            placeholder={t('inventory:expiryPlaceholder')}
            ariaLabel={`${row.data.product.name} ${t('inventory:prices.columns.expiry')}`}
            value={st?.expiry ?? ''}
            onChange={(v) => {
              if (row.extraRowKey) updateExtra(row.extraRowKey, { expiry: v })
              else updateRow(row.data.product.id, { expiry: v })
            }}
          />
        )
      },
    },
    {
      key: 'batch',
      header: t('inventory:prices.columns.batch'),
      render: (row) => {
        if (row.isSaved) {
          return (
            <BodyText tone="quiet">{row.savedBatch?.batch || '—'}</BodyText>
          )
        }
        const ext = row.extraRowKey
          ? extraRows.find((e) => e.rowKey === row.extraRowKey)
          : undefined
        const st = ext ?? inputs[row.data.product.id]
        return (
          <InlineTextInput
            width="md"
            ariaLabel={`${row.data.product.name} ${t('inventory:prices.columns.batch')}`}
            value={st?.batch ?? ''}
            onChange={(v) => {
              if (row.extraRowKey) updateExtra(row.extraRowKey, { batch: v })
              else updateRow(row.data.product.id, { batch: v })
            }}
          />
        )
      },
    },
    {
      key: 'status',
      header: '',
      align: 'right',
      render: (row) => {
        if (row.isSaved) {
          return <Status tone="ok" label={t('inventory:prices.saved')} />
        }
        const ext = row.extraRowKey
          ? extraRows.find((e) => e.rowKey === row.extraRowKey)
          : undefined
        const st = ext ?? inputs[row.data.product.id]
        const hasQty = Boolean(st?.store || st?.pharmacy)
        if (hasQty && !st?.expiry?.trim()) {
          return (
            <Status tone="warn" label={t('inventory:prices.expiryNeeded')} />
          )
        }
        return <Status tone="warn" label={t('inventory:prices.countNeeded')} />
      },
    },
    {
      key: 'action',
      header: '',
      align: 'right',
      render: (row) => {
        const allowAddExpiry =
          !row.isExtra &&
          (!row.data.hasStoreMovements ||
            !row.data.hasPharmacyMovements ||
            Boolean(row.data.openingDocId))
        return (
          <div className="flex items-center justify-end gap-2">
            {!row.isSaved ? (
              <Button
                type="button"
                variant="other"
                size="sm"
                disabled={submitting}
                onClick={() => {
                  const ext = row.extraRowKey
                    ? extraRows.find((e) => e.rowKey === row.extraRowKey)
                    : undefined
                  const st = ext ??
                    inputs[row.data.product.id] ?? {
                      store: '',
                      pharmacy: '',
                      expiry: '',
                      batch: '',
                    }
                  saveDraft(
                    row.data,
                    st,
                    (msg) => {
                      if (row.extraRowKey) {
                        updateExtra(row.extraRowKey, { error: msg })
                      } else {
                        updateRow(row.data.product.id, { error: msg })
                      }
                    },
                    () => {
                      if (row.extraRowKey) {
                        removeExtraRow(row.extraRowKey)
                      } else {
                        updateRow(row.data.product.id, {
                          store: '',
                          pharmacy: '',
                          expiry: '',
                          batch: '',
                          error: undefined,
                        })
                      }
                    },
                  )
                }}
              >
                {t('inventory:prices.saveRow')}
              </Button>
            ) : null}
            {row.extraRowKey ? (
              <Button
                type="button"
                variant="other"
                size="sm"
                onClick={() => removeExtraRow(row.extraRowKey!)}
              >
                {t('inventory:prices.removeRow')}
              </Button>
            ) : allowAddExpiry ? (
              <Button
                type="button"
                variant="other"
                size="sm"
                onClick={() => addExpiryRow(row.data.product.id)}
              >
                {t('inventory:prices.addExpiry')}
              </Button>
            ) : null}
          </div>
        )
      },
    },
  ]

  return (
    <ListPage
      title={t('inventory:prices.title')}
      subtitle={t('inventory:prices.subtitle')}
      action={
        <Button
          type="button"
          variant="other"
          onClick={() => navigate(hospitalPath(normalizedCode, 'stock'))}
        >
          {t('inventory:prices.backToStock')}
        </Button>
      }
      controls={
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-64 flex-1">
              <SearchBox
                label={t('inventory:searchLabel')}
                placeholder={t('inventory:searchPlaceholder')}
                value={query}
                onChange={setQuery}
                results={[]}
                onSelect={() => undefined}
                emptyText={t('inventory:emptyTitle')}
                clearOnSelect={false}
              />
            </div>
            <CameraScanButton
              label={t('inventory:camera.button')}
              onClick={() => {
                setCameraOpen((prev) => !prev)
                setCameraProductId(null)
                setCameraNotFoundCode(null)
              }}
            />
            <Choice<CountFilter>
              ariaLabel={t('inventory:prices.title')}
              options={[
                {
                  value: 'all',
                  label: t('inventory:prices.filterAll', {
                    count: data.length,
                  }),
                },
                {
                  value: 'needed',
                  label: t('inventory:prices.filterNeeded', {
                    count: needCountTotal,
                  }),
                },
              ]}
              value={filter}
              onChange={setFilter}
            />
          </div>
          <CameraScannerPanel
            open={cameraOpen}
            paused={Boolean(cameraProductId || cameraNotFoundCode)}
            onDetected={(raw) => {
              submitExternalScan(raw)
            }}
            onClose={() => {
              setCameraOpen(false)
              setCameraProductId(null)
              setCameraNotFoundCode(null)
            }}
            onNextBox={() => {
              setCameraProductId(null)
              setCameraNotFoundCode(null)
            }}
            onDone={() => {
              setCameraOpen(false)
              setCameraProductId(null)
              setCameraNotFoundCode(null)
            }}
            labels={cameraLabels}
            result={
              cameraNotFoundCode ? (
                <Notice
                  tone="warn"
                  title={t('inventory:camera.scanNotFound', {
                    code: cameraNotFoundCode,
                  })}
                />
              ) : cameraProductId ? (
                (() => {
                  const row = data.find((r) => r.product.id === cameraProductId)
                  if (!row) return null
                  const st = inputs[row.product.id] ?? {
                    store: '',
                    pharmacy: '',
                    expiry: '',
                    batch: '',
                  }
                  return (
                    <div className="flex flex-col gap-2">
                      <BodyText weight="semibold">
                        {[row.product.name, row.product.strength]
                          .filter(Boolean)
                          .join(' ')}
                      </BodyText>
                      <div className="flex flex-wrap items-center gap-2">
                        {!row.hasStoreMovements ? (
                          <InlineTextInput
                            width="sm"
                            inputMode="numeric"
                            placeholder={t('inventory:product.store')}
                            ariaLabel={`${row.product.name} ${t('inventory:product.store')}`}
                            value={st.store}
                            onChange={(v) =>
                              updateRow(row.product.id, {
                                store: v.replace(/\D+/g, ''),
                              })
                            }
                          />
                        ) : null}
                        {!row.hasPharmacyMovements ? (
                          <InlineTextInput
                            width="sm"
                            inputMode="numeric"
                            placeholder={t('inventory:product.pharmacy')}
                            ariaLabel={`${row.product.name} ${t('inventory:product.pharmacy')}`}
                            value={st.pharmacy}
                            onChange={(v) =>
                              updateRow(row.product.id, {
                                pharmacy: v.replace(/\D+/g, ''),
                              })
                            }
                          />
                        ) : null}
                        <InlineTextInput
                          width="md"
                          placeholder={t('inventory:expiryPlaceholder')}
                          ariaLabel={`${row.product.name} ${t('inventory:receive.columns.expiry')}`}
                          value={st.expiry}
                          onChange={(v) =>
                            updateRow(row.product.id, { expiry: v })
                          }
                        />
                        <InlineTextInput
                          width="md"
                          placeholder={t('inventory:receive.columns.batch')}
                          ariaLabel={`${row.product.name} ${t('inventory:receive.columns.batch')}`}
                          value={st.batch}
                          onChange={(v) =>
                            updateRow(row.product.id, { batch: v })
                          }
                        />
                      </div>
                    </div>
                  )
                })()
              ) : null
            }
          />
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <BodyText weight="semibold">
          {needCountTotal > 0
            ? t('inventory:prices.stillNeedCount', { count: needCountTotal })
            : t('inventory:prices.allCounted')}
        </BodyText>
        <SectionCard>
          <DataTable mobileCards columns={columns} rows={tableRows} />
        </SectionCard>
      </div>
    </ListPage>
  )
}
