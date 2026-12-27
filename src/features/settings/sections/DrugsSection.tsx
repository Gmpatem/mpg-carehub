import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutletContext, useParams } from 'react-router'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { BodyText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { normalizeHospitalCode } from '@/config/hospital'
import { useHospitalCatalog } from '@/db/catalog'
import { useHospitalRecord } from '@/db/hospital'
import type { ProductRecord, ProductUnitRecord } from '@/db/types'
import { saveProductOp } from '@/features/settings/catalogHelpers'
import { AddDrugDialog } from '@/features/settings/components/AddDrugDialog'
import { useSettingsSectionContext } from '@/features/settings/settingsContext'
import { uuidV5 } from '@/lib/uuidV5'
import {
  formatFormDisplay,
  matchesDrugSearch,
  normalizeSearchText,
  smallestUnitForForm,
} from '@/rules/drugs'

interface CommonDrugItem {
  key: string
  en: string
  fr: string
  strength: string
  form: string
  category: string
  source: string
}

type DrugsFilter = 'all' | 'chosen'

interface DrugListRow {
  id: string
  key: string | null
  displayName: string
  en: string
  fr: string
  strength: string
  form: string
  category: string
  checked: boolean
  existingProduct: ProductRecord | null
}

export default function DrugsSection() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t } = useTranslation(['settings', 'common'])
  const outletCtx = useOutletContext<{ activeStaffId?: string } | undefined>()
  const { setHeaderAction } = useSettingsSectionContext()
  const clinic = useHospitalRecord(normalizedCode)
  const catalog = useHospitalCatalog(normalizedCode)

  const [commonDrugs, setCommonDrugs] = useState<CommonDrugItem[] | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<DrugsFilter>('all')
  const [addOpen, setAddOpen] = useState(false)
  const [inStockAlert, setInStockAlert] = useState<{
    name: string
    totalStock: number
  } | null>(null)

  useEffect(() => {
    let cancelled = false
    void import('@/lib/common-drugs.json').then((mod) => {
      if (!cancelled) {
        const parsed = mod.default as { drugs: CommonDrugItem[] }
        setCommonDrugs(parsed.drugs)
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    setHeaderAction(
      <Button type="button" variant="main" onClick={() => setAddOpen(true)}>
        {t('settings:drugs.addDrug')}
      </Button>,
    )
    return () => {
      setHeaderAction(null)
    }
  }, [setHeaderAction, t])

  const defaultLang = clinic?.default_language === 'fr' ? 'fr' : 'en'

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

  const stockTotalByProduct = useMemo(() => {
    const map = new Map<string, number>()
    for (const s of catalog?.stockLevels ?? []) {
      map.set(s.product_id, (map.get(s.product_id) ?? 0) + s.quantity)
    }
    return map
  }, [catalog?.stockLevels])

  const handleToggleDrug = useCallback(
    (row: DrugListRow) => {
      if (!clinic) return
      const existing = productsById.get(row.id)
      const currentlyActive = Boolean(existing?.active)
      const existingUnits = unitsByProduct.get(row.id) ?? []

      if (currentlyActive) {
        const stockTotal = stockTotalByProduct.get(row.id) ?? 0
        if (stockTotal > 0) {
          setInStockAlert({
            name: `${row.displayName}${row.strength ? ` ${row.strength}` : ''}`,
            totalStock: stockTotal,
          })
          return
        }
      }

      const unit1Id = row.key
        ? uuidV5(clinic.id, `${row.key}:unit1`)
        : crypto.randomUUID()
      const smallestCode = smallestUnitForForm(row.form)

      const unitsPayload =
        existingUnits.length > 0
          ? existingUnits.map((u) => ({
              id: u.id,
              name: u.name,
              size: u.size,
              selling_price: u.selling_price,
              active: u.active,
            }))
          : [
              {
                id: unit1Id,
                name: smallestCode,
                size: 1,
                selling_price: null,
                active: true,
              },
            ]

      void saveProductOp({
        hospitalCode: normalizedCode,
        clinicId: clinic.id,
        staffId: outletCtx?.activeStaffId,
        payload: {
          id: row.id,
          name: existing?.name ?? row.displayName,
          strength: existing?.strength ?? (row.strength || null),
          form: existing?.form ?? (row.form || null),
          category: existing?.category ?? row.category,
          smallest_unit_name: existing?.smallest_unit_name ?? smallestCode,
          low_stock_level: existing?.low_stock_level ?? 0,
          active: !currentlyActive,
          units: unitsPayload,
        },
      })
    },
    [
      clinic,
      productsById,
      unitsByProduct,
      stockTotalByProduct,
      normalizedCode,
      outletCtx?.activeStaffId,
    ],
  )

  const chosenCount = useMemo(
    () => (catalog?.products ?? []).filter((p) => p.active).length,
    [catalog?.products],
  )

  const rows: DrugListRow[] = useMemo(() => {
    if (!clinic || !commonDrugs) return []
    const whoIds = new Set<string>()
    const allItems: DrugListRow[] = commonDrugs.map((d) => {
      const id = uuidV5(clinic.id, d.key)
      whoIds.add(id)
      const existing = productsById.get(id) ?? null
      const preferredName = defaultLang === 'fr' ? d.fr : d.en
      return {
        id,
        key: d.key,
        displayName: existing?.name ?? preferredName,
        en: d.en,
        fr: d.fr,
        strength: existing?.strength ?? d.strength,
        form: existing?.form ?? d.form,
        category: d.category,
        checked: Boolean(existing?.active),
        existingProduct: existing,
      }
    })

    for (const p of catalog?.products ?? []) {
      if (whoIds.has(p.id)) continue
      allItems.push({
        id: p.id,
        key: null,
        displayName: p.name,
        en: p.name,
        fr: p.name,
        strength: p.strength ?? '',
        form: p.form ?? '',
        category: p.category,
        checked: p.active,
        existingProduct: p,
      })
    }

    return allItems.filter((item) => {
      if (filter === 'chosen' && !item.checked) return false
      if (!search.trim()) return true
      if (matchesDrugSearch(item, search)) return true
      return normalizeSearchText(item.displayName).includes(
        normalizeSearchText(search),
      )
    })
  }, [
    clinic,
    commonDrugs,
    productsById,
    defaultLang,
    catalog?.products,
    filter,
    search,
  ])

  const translateForm = useCallback(
    (codeVal: string) =>
      t(`settings:forms.${codeVal}`, { defaultValue: '' }) || undefined,
    [t],
  )

  const columns: DataTableColumn<DrugListRow>[] = useMemo(
    () => [
      {
        key: 'pick',
        header: '',
        render: (row) => (
          <Checkbox
            checked={row.checked}
            aria-label={t('settings:drugs.tickAria', {
              name: `${row.displayName}${row.strength ? ` ${row.strength}` : ''}`,
            })}
            onCheckedChange={() => handleToggleDrug(row)}
          />
        ),
      },
      {
        key: 'drug',
        header: t('settings:drugs.colDrug'),
        render: (row) => row.displayName,
      },
      {
        key: 'strength',
        header: t('settings:drugs.colStrength'),
        render: (row) => row.strength || '—',
      },
      {
        key: 'form',
        header: t('settings:drugs.colForm'),
        render: (row) => formatFormDisplay(row.form, translateForm) || '—',
      },
    ],
    [handleToggleDrug, t, translateForm],
  )

  if (!clinic || !catalog || !commonDrugs) {
    return <LoadingRows rows={6} />
  }

  const filterOptions: ChoiceOption<DrugsFilter>[] = [
    { value: 'all', label: t('settings:drugs.filterAll') },
    {
      value: 'chosen',
      label: t('settings:drugs.filterChosen', { count: chosenCount }),
    },
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 flex-1">
          <Field
            label={t('settings:drugs.searchLabel')}
            placeholder={t('settings:drugs.searchPlaceholder')}
            value={search}
            onChange={setSearch}
            autoFocus
          />
        </div>
        <Choice<DrugsFilter>
          ariaLabel={t('settings:tabs.drugs')}
          options={filterOptions}
          value={filter}
          onChange={setFilter}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <DataTable
          office
          columns={columns}
          rows={rows}
          pageSize={100}
          showMoreLabel={t('common:actions.showMore')}
          empty={
            <EmptyState
              title={t('settings:drugs.emptyTitle')}
              body={t('settings:drugs.emptyBody')}
            />
          }
        />
      </div>

      <AddDrugDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        hospitalCode={normalizedCode}
        clinicId={clinic.id}
        staffId={outletCtx?.activeStaffId}
      />

      <Dialog
        open={inStockAlert !== null}
        onOpenChange={(open) => {
          if (!open) setInStockAlert(null)
        }}
      >
        <DialogContent office closeLabel={t('common:actions.closeDialog')}>
          {inStockAlert ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  {t('settings:drugs.inStockTitle', {
                    name: inStockAlert.name,
                  })}
                </DialogTitle>
              </DialogHeader>
              <BodyText>
                {t('settings:drugs.inStockBody', {
                  count: inStockAlert.totalStock,
                })}
              </BodyText>
              <DialogFooter>
                <Button
                  type="button"
                  variant="main"
                  onClick={() => setInStockAlert(null)}
                >
                  {t('common:actions.close')}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
