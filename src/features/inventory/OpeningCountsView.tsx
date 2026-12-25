import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { ListPage } from '@/components/shared/ListPage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { SearchBox } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { useHospitalRecord } from '@/db/hospital'
import { todayIsoDateInTimeZone } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeBatchId,
  formatExpiryMonthYear,
  parseExpiryMonthYear,
} from '@/rules/stock'
import { recordStockOpeningOp } from '@/sync/stockApply'

interface RowInputState {
  store: string
  pharmacy: string
  expiry: string
  batch: string
  error?: string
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
  const [inputs, setInputs] = useState<Record<string, RowInputState>>({})
  const { submitting, runLocked } = useSubmitLock()

  const data = useLiveQuery(async () => {
    if (!normalizedCode) return null
    const db = getHospitalDb(normalizedCode)
    const [products, units, batches, docs, movs] = await Promise.all([
      db.products.toArray(),
      db.product_units.toArray(),
      db.batches.toArray(),
      db.stock_documents.toArray(),
      db.stock_movements.toArray(),
    ])
    const openingDocIds = new Set(
      docs.filter((d) => d.kind === 'opening').map((d) => d.id),
    )
    const openedByProduct = new Map<
      string,
      { batch: string; expiry: string; store: number; pharmacy: number }[]
    >()
    const batchById = new Map(batches.map((b) => [b.id, b]))
    const byProdBatch = new Map<
      string,
      { productId: string; batch: string; expiry: string; store: number; pharmacy: number }
    >()
    for (const m of movs) {
      if (m.kind !== 'opening' || !m.document_id || !openingDocIds.has(m.document_id)) {
        continue
      }
      const b = batchById.get(m.batch_id)
      const key = `${m.product_id}:${m.batch_id}`
      const cur = byProdBatch.get(key) ?? {
        productId: m.product_id,
        batch: b?.batch_number ?? '',
        expiry: b?.expiry_date ? formatExpiryMonthYear(b.expiry_date) : '',
        store: 0,
        pharmacy: 0,
      }
      if (m.location === 'store') cur.store += m.quantity
      else cur.pharmacy += m.quantity
      byProdBatch.set(key, cur)
    }
    for (const entry of byProdBatch.values()) {
      const list = openedByProduct.get(entry.productId) ?? []
      list.push(entry)
      openedByProduct.set(entry.productId, list)
    }

    const smallestPriceByProd = new Map<string, number | null>()
    for (const u of units) {
      if (u.active && u.size === 1) {
        smallestPriceByProd.set(u.product_id, u.selling_price)
      }
    }

    return products
      .filter((p) => p.active)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((product) => ({
        product,
        price: smallestPriceByProd.get(product.id) ?? null,
        opened: openedByProduct.get(product.id) ?? [],
      }))
  }, [normalizedCode])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!data) return []
    if (!q) return data
    return data.filter((r) =>
      `${r.product.name} ${r.product.strength ?? ''}`
        .toLowerCase()
        .includes(q),
    )
  }, [data, query])

  if (!data) {
    return <LoadingRows rows={6} />
  }

  const updateRow = (productId: string, patch: Partial<RowInputState>) => {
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

  const saveRow = (productId: string) => {
    if (!clinicId) return
    const st = inputs[productId] ?? {
      store: '',
      pharmacy: '',
      expiry: '',
      batch: '',
    }
    const storeQty = Math.trunc(Number(st.store.replace(/\D+/g, '') || '0'))
    const pharmacyQty = Math.trunc(
      Number(st.pharmacy.replace(/\D+/g, '') || '0'),
    )
    if (storeQty <= 0 && pharmacyQty <= 0) {
      updateRow(productId, { error: t('inventory:prices.countNeeded') })
      return
    }
    const parsedExp = parseExpiryMonthYear(st.expiry)
    if (!parsedExp.ok) {
      updateRow(productId, { error: t('inventory:prices.expiryNeeded') })
      return
    }
    updateRow(productId, { error: undefined })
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

    void runLocked(async () => {
      await recordStockOpeningOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        payload: {
          document_id: crypto.randomUUID(),
          product_id: productId,
          batch_id: batchId,
          batch_number: batchNum,
          expiry_date: parsedExp.isoDate,
          doc_date: todayIsoDateInTimeZone(new Date(), timeZone),
          quantities,
        },
      })
      updateRow(productId, {
        store: '',
        pharmacy: '',
        expiry: '',
        batch: '',
        error: undefined,
      })
    })
  }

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
      }
    >
      <SectionCard>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left text-ink-quiet">
                <th className="p-2">{t('inventory:prices.columns.drug')}</th>
                <th className="p-2 text-right">
                  {t('inventory:prices.columns.price')}
                </th>
                <th className="p-2 text-right">
                  {t('inventory:prices.columns.inStore')}
                </th>
                <th className="p-2 text-right">
                  {t('inventory:prices.columns.inPharmacy')}
                </th>
                <th className="p-2">
                  {t('inventory:prices.columns.expiry')}
                </th>
                <th className="p-2">
                  {t('inventory:prices.columns.batch')}
                </th>
                <th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const st = inputs[row.product.id] ?? {
                  store: '',
                  pharmacy: '',
                  expiry: '',
                  batch: '',
                }
                const savedFirst = row.opened[0]
                return (
                  <tr
                    key={row.product.id}
                    className="border-b border-line align-middle"
                  >
                    <td className="p-2">
                      <div className="font-semibold text-ink">
                        {row.product.name}
                      </div>
                      {row.product.strength ? (
                        <HelpText>{row.product.strength}</HelpText>
                      ) : null}
                      {st.error ? (
                        <div className="text-xs text-bad">{st.error}</div>
                      ) : null}
                    </td>
                    <td className="p-2 text-right tabular-nums">
                      {row.price === null ? (
                        <HelpText>—</HelpText>
                      ) : (
                        <Money
                          amount={row.price}
                          currency={currency}
                          locale={lang}
                        />
                      )}
                    </td>
                    {savedFirst ? (
                      <>
                        <td className="p-2 text-right tabular-nums text-ink">
                          {savedFirst.store}
                        </td>
                        <td className="p-2 text-right tabular-nums text-ink">
                          {savedFirst.pharmacy}
                        </td>
                        <td className="p-2 tabular-nums text-ink-soft">
                          {savedFirst.expiry}
                        </td>
                        <td className="p-2 tabular-nums text-ink-soft">
                          {savedFirst.batch || '—'}
                        </td>
                        <td className="p-2 text-right">
                          <Status
                            tone="ok"
                            label={t('inventory:prices.saved')}
                          />
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="p-2 text-right">
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`${row.product.name} ${t('inventory:prices.columns.inStore')}`}
                            value={st.store}
                            onChange={(e) =>
                              updateRow(row.product.id, {
                                store: e.target.value.replace(/\D+/g, ''),
                              })
                            }
                            className="h-control-sm w-20 rounded-md border border-control bg-surface px-2 text-right tabular-nums text-ink"
                          />
                        </td>
                        <td className="p-2 text-right">
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`${row.product.name} ${t('inventory:prices.columns.inPharmacy')}`}
                            value={st.pharmacy}
                            onChange={(e) =>
                              updateRow(row.product.id, {
                                pharmacy: e.target.value.replace(/\D+/g, ''),
                              })
                            }
                            className="h-control-sm w-20 rounded-md border border-control bg-surface px-2 text-right tabular-nums text-ink"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            placeholder="MM/YYYY"
                            aria-label={`${row.product.name} ${t('inventory:prices.columns.expiry')}`}
                            value={st.expiry}
                            onChange={(e) =>
                              updateRow(row.product.id, {
                                expiry: e.target.value,
                              })
                            }
                            className="h-control-sm w-24 rounded-md border border-control bg-surface px-2 tabular-nums text-ink"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            aria-label={`${row.product.name} ${t('inventory:prices.columns.batch')}`}
                            value={st.batch}
                            onChange={(e) =>
                              updateRow(row.product.id, {
                                batch: e.target.value,
                              })
                            }
                            className="h-control-sm w-24 rounded-md border border-control bg-surface px-2 text-ink"
                          />
                        </td>
                        <td className="p-2 text-right">
                          <Button
                            type="button"
                            variant="other"
                            size="sm"
                            disabled={submitting}
                            onClick={() => saveRow(row.product.id)}
                          >
                            {t('inventory:prices.saveRow')}
                          </Button>
                        </td>
                      </>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </ListPage>
  )
}
