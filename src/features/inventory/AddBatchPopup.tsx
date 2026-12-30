import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import {
  SharedIcon,
  WsField,
  WsFieldBox,
  WsSearchInput,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { useProductCatalogSearch } from '@/db/stock'
import {
  digitsOf,
  expiryText,
  productDetail,
  productName,
} from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import type { AddedBatch } from '@/features/inventory/useStockCount'
import { useStockScan } from '@/features/inventory/useStockScan'
import { unitForCount } from '@/rules/dispense'
import {
  computeBatchId,
  formatExpiryMonthYear,
  parseExpiryMonthYear,
} from '@/rules/stock'

interface Chosen {
  productId: string
  name: string
  unitName: string
}

/** A box on the shelf with a batch that the system does not know yet. */
export function AddBatchPopup({
  store,
  product,
  onAdd,
  onClose,
}: {
  store: Store
  product?: Chosen
  onAdd: (batch: AddedBatch, countedStr: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const [chosen, setChosen] = useState(product)
  const [query, setQuery] = useState(product?.name ?? '')
  const [number, setNumber] = useState('')
  const [expiry, setExpiry] = useState('')
  const [counted, setCounted] = useState('')
  const [checked, setChecked] = useState(false)
  const { items, resolvedQuery } = useProductCatalogSearch(
    store.hospitalCode,
    chosen ? '' : query,
    { limit: 12 },
  )
  const onScan = useStockScan({
    store,
    onFound: ({ product: found }, box) => {
      const name = productName(found)
      setChosen({
        productId: found.id,
        name,
        unitName: found.smallest_unit_name,
      })
      setQuery(name)
      if (box.batchNumber) setNumber(box.batchNumber)
      if (box.expiryDate) setExpiry(formatExpiryMonthYear(box.expiryDate))
    },
  })

  const parsed = parseExpiryMonthYear(expiry)
  const errors = {
    product: !chosen ? t('inventory:count.errorProduct') : undefined,
    number: !number.trim() ? t('inventory:count.errorBatch') : undefined,
    expiry: !parsed.ok ? t('inventory:errorExpiry') : undefined,
    counted: !counted ? t('inventory:count.errorCount') : undefined,
  }
  const shown: Partial<typeof errors> = checked ? errors : {}

  const add = () => {
    setChecked(true)
    if (!chosen || errors.number || !parsed.ok || errors.counted) return
    const batchNumber = number.trim().toUpperCase()
    onAdd(
      {
        batchId: computeBatchId(
          store.clinicId,
          chosen.productId,
          batchNumber,
          parsed.isoDate,
        ),
        productId: chosen.productId,
        productName: chosen.name,
        unitName: chosen.unitName,
        batchNumber,
        expiryDate: parsed.isoDate,
      },
      String(digitsOf(counted)),
    )
  }

  return (
    <Popup
      open
      roomy
      size="batch"
      title={t('inventory:count.addTitle')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      onScan={onScan}
      footerStart={
        <WsText size="item" tone="quiet">
          {t('inventory:count.addHint')}
        </WsText>
      }
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="button" variant="main" onClick={add}>
            <SharedIcon name="plus" />
            {t('inventory:count.addBatch')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <WsFieldBox
          flat
          label={t('inventory:columns.product')}
          error={shown.product}
        >
          <WsSearchInput
            size="field"
            autoFocus={!product}
            value={query}
            ariaLabel={t('inventory:columns.product')}
            placeholder={t('inventory:search.placeholder')}
            onChange={(next) => {
              setQuery(next)
              setChosen(undefined)
            }}
            resultsQuery={resolvedQuery}
            emptyText={t('inventory:list.emptyTitle')}
            results={
              chosen
                ? undefined
                : items.map((option) => ({
                    key: option.product.id,
                    label: productName(option.product),
                    meta: productDetail(option.product),
                  }))
            }
            onSelectResult={(id) => {
              const found = items.find((i) => i.product.id === id)?.product
              if (!found) return
              const name = productName(found)
              setChosen({
                productId: found.id,
                name,
                unitName: found.smallest_unit_name,
              })
              setQuery(name)
            }}
          />
        </WsFieldBox>
        <div className="grid grid-cols-1 gap-x-2.5 gap-y-4 sm:grid-cols-2">
          <WsField
            flat
            autoFocus={Boolean(product)}
            label={t('inventory:count.batchNumber')}
            value={number}
            maxLength={60}
            error={shown.number}
            onChange={setNumber}
          />
          <WsField
            flat
            label={t('inventory:columns.expiryTyped')}
            placeholder={t('inventory:expiryPlaceholder')}
            value={expiry}
            maxLength={7}
            error={shown.expiry}
            onChange={(next) => setExpiry(expiryText(next, expiry))}
          />
        </div>
        <WsField
          flat
          digitsOnly
          grouped
          label={t('inventory:count.physical')}
          placeholder={
            chosen ? unitForCount(chosen.unitName, 2, store.lang) : undefined
          }
          value={counted}
          maxLength={8}
          error={shown.counted}
          onChange={setCounted}
        />
      </div>
    </Popup>
  )
}
