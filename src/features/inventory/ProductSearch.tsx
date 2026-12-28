import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WsSearchInput } from '@/components/shared/WorkspaceParts'
import {
  useProductCatalogSearch,
  type StockCatalogProductOption,
} from '@/db/stock'
import { productName } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import { formatInteger } from '@/lib/format'

/** Search field of the store pop-ups: a name, or a barcode from the scanner. */
export function ProductSearch({
  store,
  label,
  placeholder,
  autoFocus = false,
  onQuery,
  onPick,
}: {
  store: Store
  label: string
  placeholder: string
  autoFocus?: boolean
  /** What is typed, for the name of a new product. */
  onQuery?: (query: string) => void
  onPick: (option: StockCatalogProductOption) => void
}) {
  const { t } = useTranslation('inventory')
  const [query, setQuery] = useState('')
  const { items, resolvedQuery } = useProductCatalogSearch(
    store.hospitalCode,
    query,
    { limit: 12 },
  )
  const change = (next: string) => {
    setQuery(next)
    onQuery?.(next)
  }
  return (
    <WsSearchInput
      size="card"
      className="w-full md:w-half-field"
      value={query}
      ariaLabel={label}
      placeholder={placeholder}
      autoFocus={autoFocus}
      clearLabel={t('inventory:search.clear')}
      onChange={change}
      onClear={() => change('')}
      resultsQuery={resolvedQuery}
      emptyText={t('inventory:list.emptyTitle')}
      results={items.map((option) => ({
        key: option.product.id,
        label: productName(option.product),
        meta: t('inventory:search.inStock', {
          store: formatInteger(option.storeQty, store.lang),
          pharmacy: formatInteger(option.pharmacyQty, store.lang),
        }),
      }))}
      onSelectResult={(id) => {
        const option = items.find((i) => i.product.id === id)
        if (!option) return
        change('')
        onPick(option)
      }}
    />
  )
}
