import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CameraScannerPanel,
  isCameraInterfaceAvailable,
} from '@/components/shared/CameraScannerPanel'
import { LoadingRows } from '@/components/shared/LoadingRows'
import {
  SharedIcon,
  WsEmptyState,
  WsPlainSelect,
  WsSearchInput,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import {
  WsAddButton,
  WsCheckbox,
  WsNoteBar,
} from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import { useProductBrowse } from '@/db/pharmacy'
import type { StockCatalogProductOption } from '@/db/stock'
import { productLabel } from '@/features/pharmacy/drugDrafts'
import { useCameraLabels } from '@/i18n/useCameraLabels'
import { formatInteger } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { submitExternalScan } from '@/lib/scanner'
import { resolveUnitSellingPrice } from '@/rules/stock'

const SHOWN = 60
const ALL = 'all'

/** The shelf of the pharmacy: search, scan or look through it, then press plus. */
export function ProductBrowser({
  hospitalCode,
  currency,
  chosenIds,
  onToggle,
}: {
  hospitalCode: string
  currency: string
  chosenIds: ReadonlySet<string>
  onToggle: (option: StockCatalogProductOption) => void
}) {
  const { t, i18n } = useTranslation(['pharmacy', 'common'])
  const lang = i18n.language
  const cameraLabels = useCameraLabels()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState(ALL)
  const [onlyInPharmacy, setOnlyInPharmacy] = useState(true)
  const [scanning, setScanning] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const result = useProductBrowse(hospitalCode, query, {
    category: category === ALL ? '' : category,
    onlyInPharmacy,
    limit: SHOWN,
  })
  const items = result?.items ?? []
  const total = result?.total ?? 0

  useEffect(() => {
    searchRef.current?.focus()
  }, [])

  const categoryLabel = (value: string) =>
    t(`pharmacy:addDrugs.categories.${value.toLowerCase()}`, {
      defaultValue: value.charAt(0).toUpperCase() + value.slice(1),
    })

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <WsSearchInput
          ref={searchRef}
          value={query}
          placeholder={t('pharmacy:addDrugs.search')}
          ariaLabel={t('pharmacy:addDrugs.search')}
          clearLabel={t('common:actions.close')}
          resultsQuery={result?.resolvedQuery}
          onChange={setQuery}
          onClear={() => setQuery('')}
          onEnter={() => {
            const first = items[0]
            if (query.trim() && first && !chosenIds.has(first.product.id)) {
              onToggle(first)
            }
          }}
          className="min-w-52 flex-1"
        />
        <Button
          type="button"
          variant="other"
          aria-pressed={scanning}
          onClick={() => setScanning((on) => !on)}
        >
          <SharedIcon name="barcode" />
          <span>{t('pharmacy:addDrugs.scanButton')}</span>
        </Button>
      </div>
      {scanning ? (
        <>
          <WsNoteBar tone="main" icon="barcode">
            {t('pharmacy:addDrugs.scanHint')}
          </WsNoteBar>
          {isCameraInterfaceAvailable() ? (
            <CameraScannerPanel
              open
              paused={false}
              labels={cameraLabels}
              onDetected={(raw) => void submitExternalScan(raw)}
              onClose={() => setScanning(false)}
            />
          ) : null}
        </>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="w-64 max-w-full">
          <WsPlainSelect
            boxed
            ariaLabel={t('pharmacy:addDrugs.category')}
            value={category}
            options={[
              { value: ALL, label: t('pharmacy:addDrugs.allCategories') },
              ...(result?.categories ?? []).map((value) => ({
                value,
                label: categoryLabel(value),
              })),
            ]}
            onChange={setCategory}
          />
        </div>
        <WsCheckbox
          label={t('pharmacy:addDrugs.onlyAvailable')}
          checked={onlyInPharmacy}
          onChange={setOnlyInPharmacy}
        />
      </div>

      {result === undefined ? (
        <LoadingRows rows={6} />
      ) : items.length === 0 ? (
        <WsEmptyState
          icon="search"
          title={t('pharmacy:addDrugs.noMatch')}
          action={
            onlyInPharmacy ? (
              <Button
                type="button"
                variant="other"
                onClick={() => setOnlyInPharmacy(false)}
              >
                {t('pharmacy:addDrugs.showUnavailable')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <WsTable
          columns={[
            { key: 'product', label: t('pharmacy:addDrugs.colProduct') },
            {
              key: 'stock',
              label: t('pharmacy:addDrugs.colInStock'),
              align: 'right',
              share: 'sixth',
            },
            {
              key: 'price',
              label: t('pharmacy:addDrugs.colPrice'),
              align: 'right',
              share: 'fifth',
            },
            { key: 'add', label: '', share: 'eighth' },
          ]}
        >
          {items.map((option) => {
            const { product } = option
            const name = productLabel(product)
            const unit = option.smallestUnit
            const price = unit
              ? resolveUnitSellingPrice(option.units, unit.id).price
              : null
            const added = chosenIds.has(product.id)
            return (
              <WsTableRow key={product.id} fresh={added} controls tall>
                <WsTableCell first>
                  <div className="flex min-w-0 flex-col gap-1">
                    <WsText weight="bold">{name}</WsText>
                    <WsText size="label" tone="quiet">
                      {[
                        categoryLabel(product.category),
                        product.form || product.smallest_unit_name,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </WsText>
                  </div>
                </WsTableCell>
                <WsTableCell align="right">
                  <WsText
                    tone={option.pharmacyQty > 0 ? 'ink' : 'warn'}
                    numeric
                  >
                    {formatInteger(option.pharmacyQty, lang)}
                  </WsText>
                </WsTableCell>
                <WsTableCell align="right">
                  {price === null ? (
                    <WsText tone="warn">
                      {t('pharmacy:newList.priceNeeded')}
                    </WsText>
                  ) : (
                    <WsText weight="bold" numeric>
                      {formatMoney(price, currency, lang)}
                    </WsText>
                  )}
                </WsTableCell>
                <WsTableCell align="right" last>
                  <WsAddButton
                    label={t('pharmacy:addDrugs.add', { name })}
                    added={added}
                    onClick={() => onToggle(option)}
                  />
                </WsTableCell>
              </WsTableRow>
            )
          })}
        </WsTable>
      )}
      {items.length > 0 ? (
        <WsText size="label" tone="quiet">
          {total > items.length
            ? t('pharmacy:addDrugs.showingFirst', {
                shown: items.length,
                total: formatInteger(total, lang),
              })
            : query.trim()
              ? t('pharmacy:addDrugs.matching', { count: total })
              : t(
                  onlyInPharmacy
                    ? 'pharmacy:addDrugs.showingAll'
                    : 'pharmacy:addDrugs.showingEvery',
                  { currency },
                )}
        </WsText>
      ) : null}
    </>
  )
}
