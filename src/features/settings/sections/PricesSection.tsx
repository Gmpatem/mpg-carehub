import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useNavigate,
  useOutletContext,
  useParams,
  useSearchParams,
} from 'react-router'
import { Segment } from '@/components/shared/Segment'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { EmptyState } from '@/components/shared/EmptyState'
import {
  EntryTable,
  type EntryTableColumn,
  type EntryTableRowState,
} from '@/components/shared/EntryTable'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { roleAllowsAction } from '@/rules/permissions'
import { useLocalStaffRoles } from '@/db/authStore'
import { useHospitalCatalog } from '@/db/catalog'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import { useWaitingPrices } from '@/db/officeDecisions'
import type { ProductRecord, ProductUnitRecord } from '@/db/types'
import {
  findPrimaryUnits,
  saveProductOp,
} from '@/features/settings/catalogHelpers'
import { AddDrugDialog } from '@/features/settings/components/AddDrugDialog'
import { PriceListsPanel } from '@/features/settings/components/PriceListsPanel'
import { useSettingsSectionContext } from '@/features/settings/settingsContext'
import { formatInteger } from '@/lib/format'
import { uuidV5 } from '@/lib/uuidV5'
import {
  formatFormDisplay,
  hasActiveUnitPrice,
  normalizeSearchText,
  smallestUnitForForm,
} from '@/rules/drugs'
import type { ProductSavePayload } from '@/sync/ops/product.save'
import { useSyncSnapshot } from '@/sync/receiver'

type PricesFilter = 'all' | 'price_needed'

interface PriceRowDraft {
  productId: string
  priceRaw: string
  packOfRaw: string
  priceError?: string
  packError?: string
}

interface PriceEntryRow {
  id: string
  name: string
  subtitle: string
  priceRaw: string
  packOfRaw: string
  priceError?: string
  packError?: string
  isDirty: boolean
  isPending: boolean
  isRejected: boolean
  isWaitingSecondYes: boolean
  priceNeeded: boolean
}

const MAX_PRICE = 99_999_999

const DRAFT_SCREEN = 'settings.prices'

export default function PricesSection() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['settings', 'common'])
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const outletCtx = useOutletContext<
    { activeStaffId?: string; activeStaffRoles?: readonly string[] } | undefined
  >()
  const localRoles = useLocalStaffRoles(
    normalizedCode,
    outletCtx?.activeStaffId,
    outletCtx?.activeStaffRoles === undefined,
  )
  const activeRoles = outletCtx?.activeStaffRoles ?? localRoles ?? []
  const { setHeaderAction } = useSettingsSectionContext()
  const clinic = useHospitalRecord(normalizedCode)
  const catalog = useHospitalCatalog(normalizedCode)
  const syncSnap = useSyncSnapshot(normalizedCode)

  const waitingPriceByUnitId = useWaitingPrices(
    normalizedCode,
    clinic?.id ?? '',
  )

  const [fallbackStaffId, setFallbackStaffId] = useState('')
  const staffId = outletCtx?.activeStaffId || fallbackStaffId
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<PricesFilter>(() =>
    searchParams.get('filter') === 'price_needed' ? 'price_needed' : 'all',
  )
  const [addOpen, setAddOpen] = useState(false)
  const [officeTab, setOfficeTab] = useState<'catalogue' | 'lists'>('catalogue')
  const [enterListOpen, setEnterListOpen] = useState(false)
  const director = activeRoles.includes('admin')
  const [drafts, setDrafts] = useState<Record<string, PriceRowDraft>>({})
  const [draftLoadedForStaff, setDraftLoadedForStaff] = useState('')
  const lastCommittedSigRef = useRef<Map<string, string>>(new Map())
  const rowVersionRef = useRef<Map<string, number>>(new Map())

  useEffect(() => {
    setHeaderAction(
      <Button
        type="button"
        variant="main"
        onClick={() =>
          director && officeTab === 'lists'
            ? setEnterListOpen(true)
            : setAddOpen(true)
        }
      >
        {t(
          director && officeTab === 'lists'
            ? 'settings:priceLists.enterNew'
            : 'settings:drugs.addDrug',
        )}
      </Button>,
    )
    return () => {
      setHeaderAction(null)
    }
  }, [setHeaderAction, t, director, officeTab])

  useEffect(() => {
    if (outletCtx?.activeStaffId || !normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .local_staff_auth.toCollection()
      .first()
      .then((staff) => {
        if (!cancelled && staff) {
          setFallbackStaffId(staff.staff_id)
        }
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])

  useEffect(() => {
    if (!staffId || draftLoadedForStaff === staffId || !normalizedCode) return
    let cancelled = false
    void readPersonDraft(normalizedCode, staffId, DRAFT_SCREEN).then((d) => {
      if (cancelled) return
      setDraftLoadedForStaff(staffId)
      const savedMap = d?.data?.rows as
        Record<string, PriceRowDraft> | undefined
      if (savedMap && typeof savedMap === 'object') {
        const currentDrafts = latestRef.current.drafts
        const merged: Record<string, PriceRowDraft> = { ...currentDrafts }
        let added = false
        for (const [k, row] of Object.entries(savedMap)) {
          if (!(k in merged) && (rowVersionRef.current.get(k) ?? 0) === 0) {
            merged[k] = row
            added = true
          }
        }
        if (added) {
          latestRef.current.drafts = merged
          setDrafts(merged)
        }
      }
    })
    return () => {
      cancelled = true
    }
  }, [staffId, draftLoadedForStaff, normalizedCode])

  const persistDraftsMap = useCallback(
    (nextMap: Record<string, PriceRowDraft>) => {
      if (!staffId || !normalizedCode) return
      const entries = Object.values(nextMap)
      if (entries.length === 0) {
        void clearPersonDraft(normalizedCode, staffId, DRAFT_SCREEN)
      } else {
        void savePersonDraft(normalizedCode, staffId, DRAFT_SCREEN, {
          rows: nextMap,
        })
      }
    },
    [staffId, normalizedCode],
  )

  const productsById = useMemo(() => {
    const map = new Map<string, ProductRecord>()
    for (const p of catalog?.products ?? []) {
      map.set(p.id, p)
    }
    return map
  }, [catalog?.products])

  const unitsByProduct = useMemo(() => {
    const map = new Map<string, ProductUnitRecord[]>()
    for (const u of catalog?.units ?? []) {
      const list = map.get(u.product_id) ?? []
      list.push(u)
      map.set(u.product_id, list)
    }
    return map
  }, [catalog?.units])

  const latestRef = useRef({
    drafts,
    productsById,
    unitsByProduct,
    clinic,
    staffId,
    normalizedCode,
    t,
    persistDraftsMap,
  })
  useEffect(() => {
    latestRef.current = {
      drafts: latestRef.current.drafts,
      productsById,
      unitsByProduct,
      clinic,
      staffId,
      normalizedCode,
      t,
      persistDraftsMap,
    }
  })

  const updateRowDraft = useCallback(
    (productId: string, patch: Partial<PriceRowDraft>) => {
      lastCommittedSigRef.current.delete(productId)
      rowVersionRef.current.set(
        productId,
        (rowVersionRef.current.get(productId) ?? 0) + 1,
      )
      const prev = latestRef.current.drafts
      const units = latestRef.current.unitsByProduct.get(productId) ?? []
      const { smallestUnit, packUnit } = findPrimaryUnits(units)
      const base: PriceRowDraft = prev[productId] ?? {
        productId,
        priceRaw:
          smallestUnit &&
          smallestUnit.active &&
          smallestUnit.selling_price !== null
            ? String(smallestUnit.selling_price)
            : '',
        packOfRaw: packUnit && packUnit.active ? String(packUnit.size) : '',
      }
      const nextMap = {
        ...prev,
        [productId]: { ...base, ...patch },
      }
      latestRef.current.drafts = nextMap
      latestRef.current.persistDraftsMap(nextMap)
      setDrafts(nextMap)
    },
    [],
  )

  const onPriceChange = useCallback(
    (rowId: string, nextValue: string) => {
      updateRowDraft(rowId, { priceRaw: nextValue, priceError: undefined })
    },
    [updateRowDraft],
  )

  const onPackOfChange = useCallback(
    (rowId: string, nextValue: string) => {
      updateRowDraft(rowId, { packOfRaw: nextValue, packError: undefined })
    },
    [updateRowDraft],
  )

  const commitRow = useCallback(
    (productId: string): void | 'error' => {
      const {
        drafts: curDrafts,
        productsById: curProds,
        unitsByProduct: curUnitsMap,
        clinic: curClinic,
        staffId: curStaffId,
        normalizedCode: curCode,
        persistDraftsMap: persistFn,
      } = latestRef.current

      if (!curClinic) return
      const product = curProds.get(productId)
      const draft = curDrafts[productId]
      if (!product || !draft) return

      const units = curUnitsMap.get(productId) ?? []
      const { smallestUnit, packUnit } = findPrimaryUnits(units)

      const cleanPrice = draft.priceRaw
        .replace(/\s+/g, '')
        .replace(/,/g, '')
        .trim()
      const cleanPack = draft.packOfRaw
        .replace(/\s+/g, '')
        .replace(/,/g, '')
        .trim()

      let nextPrice: number | null = null
      if (cleanPrice !== '') {
        if (!/^\d+$/.test(cleanPrice)) {
          updateRowDraft(productId, {
            priceError: 'settings:prices.invalidNumberError',
          })
          return 'error'
        }
        nextPrice = Number(cleanPrice)
        if (!Number.isSafeInteger(nextPrice) || nextPrice > MAX_PRICE) {
          updateRowDraft(productId, {
            priceError: 'settings:services.priceTooLargeError',
          })
          return 'error'
        }
      }

      let nextPackSize: number | null = null
      if (cleanPack !== '') {
        if (!/^\d+$/.test(cleanPack) || Number(cleanPack) < 1) {
          updateRowDraft(productId, {
            packError: 'settings:prices.invalidPackSizeError',
          })
          return 'error'
        }
        const n = Number(cleanPack)
        nextPackSize = n === 1 ? null : n
      }

      const prevPrice =
        smallestUnit &&
        smallestUnit.active &&
        smallestUnit.selling_price !== null
          ? smallestUnit.selling_price
          : null
      const prevPack = packUnit && packUnit.active ? packUnit.size : null

      if (nextPrice === prevPrice && nextPackSize === prevPack) {
        const next = { ...latestRef.current.drafts }
        delete next[productId]
        latestRef.current.drafts = next
        persistFn(next)
        setDrafts(next)
        return
      }

      const sig = `${nextPrice ?? 'null'}|${nextPackSize ?? 'null'}`
      if (lastCommittedSigRef.current.get(productId) === sig) {
        return
      }
      lastCommittedSigRef.current.set(productId, sig)

      const nextUnits: ProductSavePayload['units'] = []

      if (smallestUnit) {
        nextUnits.push({
          id: smallestUnit.id,
          name: smallestUnit.name,
          size: 1,
          selling_price: nextPrice,
          active:
            smallestUnit.active || nextPrice !== null || nextPackSize === null,
        })
      } else if (nextPrice !== null || nextPackSize === null) {
        nextUnits.push({
          id: uuidV5(curClinic.id, `${product.id}:unit1`),
          name:
            product.smallest_unit_name ||
            smallestUnitForForm(product.form ?? 'piece'),
          size: 1,
          selling_price: nextPrice,
          active: true,
        })
      }

      if (packUnit) {
        if (nextPackSize !== null) {
          nextUnits.push({
            id: packUnit.id,
            name: packUnit.name,
            size: nextPackSize,
            selling_price: packUnit.selling_price,
            active: true,
          })
        } else {
          // Keep existing unit ID inactive so linked barcodes stay intact
          nextUnits.push({
            id: packUnit.id,
            name: packUnit.name,
            size: packUnit.size,
            selling_price: packUnit.selling_price,
            active: false,
          })
        }
      } else if (nextPackSize !== null) {
        nextUnits.push({
          id: uuidV5(curClinic.id, `${product.id}:pack`),
          name: 'pack',
          size: nextPackSize,
          selling_price: null,
          active: true,
        })
      }

      for (const extra of units) {
        if (extra.id !== smallestUnit?.id && extra.id !== packUnit?.id) {
          nextUnits.push({
            id: extra.id,
            name: extra.name,
            size: extra.size,
            selling_price: extra.selling_price,
            active: extra.active,
          })
        }
      }

      const committedVersion = rowVersionRef.current.get(productId) ?? 0
      void saveProductOp({
        hospitalCode: curCode,
        clinicId: curClinic.id,
        staffId: curStaffId,
        clearDraftRow: curStaffId
          ? { screen: DRAFT_SCREEN, rowId: productId }
          : undefined,
        payload: {
          id: product.id,
          name: product.name,
          strength: product.strength,
          form: product.form,
          category: product.category,
          smallest_unit_name: product.smallest_unit_name,
          low_stock_level: product.low_stock_level,
          active: product.active,
          units: nextUnits,
        },
      })
        .then(() => {
          if (
            (rowVersionRef.current.get(productId) ?? 0) !== committedVersion
          ) {
            return
          }
          const curDrafts = latestRef.current.drafts
          if (!(productId in curDrafts)) return
          const next = { ...curDrafts }
          delete next[productId]
          latestRef.current.drafts = next
          setDrafts(next)
        })
        .catch(() => {
          lastCommittedSigRef.current.delete(productId)
        })
    },
    [updateRowDraft],
  )

  const handleOpenProduct = useCallback(
    (productId: string) => {
      void navigate(
        hospitalPath(normalizedCode, `settings/products/${productId}`),
      )
    },
    [navigate, normalizedCode],
  )

  const translateForm = useCallback(
    (codeVal: string) =>
      t(`settings:forms.${codeVal}`, { defaultValue: '' }) || undefined,
    [t],
  )

  const activeProducts = useMemo(
    () => (catalog?.products ?? []).filter((p) => p.active),
    [catalog],
  )
  const pendingProductIds = useMemo(
    () => catalog?.pendingProductIds ?? new Set<string>(),
    [catalog],
  )
  const rejectedProductIds = useMemo(
    () => catalog?.rejectedProductIds ?? new Set<string>(),
    [catalog],
  )

  const priceNeededCount = useMemo(
    () =>
      activeProducts.filter(
        (p) => !hasActiveUnitPrice(unitsByProduct.get(p.id) ?? []),
      ).length,
    [activeProducts, unitsByProduct],
  )

  const rows: PriceEntryRow[] = useMemo(() => {
    const query = normalizeSearchText(search)
    return activeProducts
      .filter((p) => {
        const pUnits = unitsByProduct.get(p.id) ?? []
        const needsPrice = !hasActiveUnitPrice(pUnits)
        if (filter === 'price_needed' && !needsPrice) return false
        if (!query) return true
        return normalizeSearchText(`${p.name} ${p.strength ?? ''}`).includes(
          query,
        )
      })
      .map((p): PriceEntryRow => {
        const pUnits = unitsByProduct.get(p.id) ?? []
        const { smallestUnit, packUnit } = findPrimaryUnits(pUnits)
        const d = drafts[p.id]
        const formLabel = formatFormDisplay(p.form, translateForm).toLowerCase()
        const subtitle = [p.strength ?? '', formLabel].filter(Boolean).join(' ')

        const waitingNewPrice = smallestUnit
          ? waitingPriceByUnitId.get(smallestUnit.id)
          : undefined
        const isWaitingSecondYes = waitingNewPrice !== undefined

        return {
          id: p.id,
          name: p.name,
          subtitle,
          priceRaw:
            d?.priceRaw ??
            (isWaitingSecondYes
              ? String(waitingNewPrice)
              : smallestUnit &&
                  smallestUnit.active &&
                  smallestUnit.selling_price !== null
                ? String(smallestUnit.selling_price)
                : ''),
          packOfRaw:
            d?.packOfRaw ??
            (packUnit && packUnit.active ? String(packUnit.size) : ''),
          priceError: d?.priceError,
          packError: d?.packError,
          isDirty: Boolean(d),
          isPending: pendingProductIds.has(p.id),
          isRejected: rejectedProductIds.has(p.id),
          isWaitingSecondYes,
          priceNeeded: !hasActiveUnitPrice(pUnits) && !isWaitingSecondYes,
        }
      })
  }, [
    search,
    filter,
    activeProducts,
    unitsByProduct,
    drafts,
    translateForm,
    pendingProductIds,
    rejectedProductIds,
    waitingPriceByUnitId,
  ])

  const getDrugName = useCallback((r: PriceEntryRow) => r.name, [])
  const getDrugSub = useCallback((r: PriceEntryRow) => r.subtitle, [])
  const getPriceVal = useCallback((r: PriceEntryRow) => r.priceRaw, [])
  const getPriceErr = useCallback(
    (r: PriceEntryRow) =>
      r.priceError
        ? t(r.priceError, { defaultValue: r.priceError })
        : undefined,
    [t],
  )
  const getPackVal = useCallback((r: PriceEntryRow) => r.packOfRaw, [])
  const getPackErr = useCallback(
    (r: PriceEntryRow) =>
      r.packError ? t(r.packError, { defaultValue: r.packError }) : undefined,
    [t],
  )
  const formatNumberDisplay = useCallback(
    (raw: string) => {
      const clean = raw.replace(/\s+/g, '').replace(/,/g, '').trim()
      if (!/^\d+$/.test(clean) || clean.length > 8) return raw
      return formatInteger(Number(clean), i18n.language)
    },
    [i18n.language],
  )

  const columns: EntryTableColumn<PriceEntryRow>[] = useMemo(
    () => [
      {
        key: 'drug',
        header: t('settings:prices.colDrug'),
        kind: 'display-link',
        getValue: getDrugName,
        getSubtitle: getDrugSub,
        onLinkClick: handleOpenProduct,
      },
      {
        key: 'price',
        header: t('settings:prices.colPrice'),
        align: 'right',
        inputMode: 'numeric',
        getValue: getPriceVal,
        displayValue: formatNumberDisplay,
        getError: getPriceErr,
        onChange: onPriceChange,
        onCommitRow: commitRow,
      },
      {
        key: 'pack',
        header: t('settings:prices.colPackOf'),
        align: 'right',
        inputMode: 'numeric',
        getValue: getPackVal,
        displayValue: formatNumberDisplay,
        getError: getPackErr,
        onChange: onPackOfChange,
        onCommitRow: commitRow,
      },
    ],
    [
      t,
      getDrugName,
      getDrugSub,
      handleOpenProduct,
      getPriceVal,
      formatNumberDisplay,
      getPriceErr,
      onPriceChange,
      commitRow,
      getPackVal,
      getPackErr,
      onPackOfChange,
    ],
  )

  const getRowState = useCallback(
    (row: PriceEntryRow): EntryTableRowState => {
      if (row.priceError || row.packError || row.isDirty) {
        return { status: 'new' }
      }
      if (row.isRejected) {
        return {
          status: 'rejected',
          statusLabel: t('common:shell.needsAttentionTitle'),
        }
      }
      if (row.isWaitingSecondYes) {
        return {
          status: 'pending',
          statusLabel: t('settings:priceLists.waitingSecondYes'),
        }
      }
      if (row.priceNeeded) {
        return {
          status: 'warn',
          statusLabel: t('settings:services.statusPriceNeeded'),
        }
      }
      if (row.isPending && !syncSnap.online) {
        return {
          status: 'pending',
          statusLabel: t('settings:services.statusWaiting'),
        }
      }
      return {
        status: 'saved',
        statusLabel: t('settings:services.statusSaved'),
      }
    },
    [syncSnap.online, t],
  )

  if (!clinic || !catalog) {
    return <LoadingRows rows={6} />
  }

  const filterOptions: ChoiceOption<PricesFilter>[] = [
    {
      value: 'all',
      label: t('settings:prices.filterAll', { count: activeProducts.length }),
    },
    {
      value: 'price_needed',
      label: t('settings:prices.filterPriceNeeded', {
        count: priceNeededCount,
      }),
    },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {director ? (
        <Segment
          appearance="underline"
          ariaLabel={t('settings:tabs.prices')}
          value={officeTab}
          onChange={setOfficeTab}
          options={[
            { value: 'catalogue', label: t('settings:director.catalogue') },
            { value: 'lists', label: t('settings:priceLists.heading') },
          ]}
        />
      ) : null}
      {!director || officeTab === 'lists' ? (
        <PriceListsPanel
          hospitalCode={normalizedCode}
          clinicId={clinic.id}
          currency={clinic.currency}
          timeZone={clinic.time_zone}
          activeStaffId={staffId}
          activeRoles={activeRoles}
          entryOpen={director ? enterListOpen : undefined}
          onEntryClose={() => setEnterListOpen(false)}
        />
      ) : null}
      {!director || officeTab === 'catalogue' ? (
        <>
          <div className="flex shrink-0 flex-wrap items-end justify-between gap-3">
            <div className="min-w-0 flex-1">
              <Field
                label={t('settings:prices.searchLabel')}
                placeholder={t('settings:prices.searchPlaceholder')}
                value={search}
                onChange={setSearch}
                autoFocus
              />
            </div>
            <Choice<PricesFilter>
              ariaLabel={t('settings:tabs.prices')}
              options={filterOptions}
              value={filter}
              onChange={setFilter}
            />
            {roleAllowsAction(activeRoles, 'stock.opening') ? (
              <Button
                type="button"
                variant="other"
                onClick={() =>
                  navigate(hospitalPath(normalizedCode, 'stock/prices'))
                }
              >
                {t('inventory:enterCounts', { defaultValue: 'Enter counts' })}
              </Button>
            ) : null}
          </div>

          <div className="flex shrink-0 flex-col gap-0.5">
            {priceNeededCount > 0 ? (
              <BodyText weight="bold">
                {t('settings:prices.priceNeededSummary', {
                  count: priceNeededCount,
                })}
              </BodyText>
            ) : null}
            <HelpText>
              {t('settings:prices.tableHelp', { currency: clinic.currency })}
            </HelpText>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {rows.length === 0 ? (
              <EmptyState
                title={t('settings:prices.emptyTitle')}
                body={t('settings:prices.emptyBody')}
              />
            ) : (
              <EntryTable
                office
                columns={columns}
                rows={rows}
                getRowState={getRowState}
                statusHeader={t('settings:prices.colStatus')}
                showMoreLabel={t('common:actions.showMore')}
              />
            )}
          </div>
        </>
      ) : null}
      <AddDrugDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        hospitalCode={normalizedCode}
        clinicId={clinic.id}
        staffId={outletCtx?.activeStaffId}
      />
    </div>
  )
}
