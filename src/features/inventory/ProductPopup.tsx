import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CardBar,
  CardFigures,
  CardFoot,
  CardTable,
  CardTitle,
  CellName,
  WsCard,
} from '@/components/shared/CardParts'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Popup } from '@/components/shared/Popup'
import { Status, type StatusTone } from '@/components/shared/Status'
import {
  ActionLink,
  SharedIcon,
  UnderlineTabs,
  WsEmptyState,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { useProductStockDetail, type ProductBatchRow } from '@/db/stock'
import { useProduct } from '@/db/stockDesk'
import { LinkBarcodePopup } from '@/features/inventory/LinkBarcodePopup'
import { ProductMovements } from '@/features/inventory/ProductMovements'
import { RemoveStockPopup } from '@/features/inventory/RemoveStockPopup'
import {
  capital,
  countWords,
  productName,
} from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import { formatExpiryInWords, formatInteger } from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { unitForCount } from '@/rules/dispense'
import { formatBoxesAndPieces } from '@/rules/stock'
import { batchState, type BatchState } from '@/rules/stockDesk'

type Tab = 'batches' | 'movements' | 'units'

const BATCH_TONE: Record<BatchState, StatusTone> = {
  usable: 'ok',
  expiring: 'warn',
  expired: 'bad',
  empty: 'neutral',
  not_known: 'warn',
}

/** One product: its batches, everything that moved, and its barcodes. */
export function ProductPopup({
  store,
  productId,
  onSendOut,
  onCount,
  onEdit,
  onClose,
}: {
  store: Store
  productId: string
  onSendOut: () => void
  onCount: () => void
  onEdit: () => void
  onClose: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const { hospitalCode, lang } = store
  const product = useProduct(hospitalCode, productId)
  const detail = useProductStockDetail(hospitalCode, productId, Infinity)
  const [tab, setTab] = useState<Tab>('batches')
  const [removing, setRemoving] = useState<ProductBatchRow | null>(null)
  const [linking, setLinking] = useState(false)

  if (!product || !detail) {
    return (
      <Popup
        open
        roomy
        size="stock"
        title={t('inventory:product.subtitle')}
        closeLabel={t('common:actions.close')}
        onClose={onClose}
      >
        {product === null ? (
          <WsEmptyState icon="package" title={t('inventory:list.emptyTitle')} />
        ) : (
          <LoadingRows rows={4} />
        )}
      </Popup>
    )
  }

  if (removing) {
    return (
      <RemoveStockPopup
        store={store}
        product={product}
        units={detail.units}
        batches={detail.batches}
        firstBatchId={removing.batch.id}
        onClose={() => setRemoving(null)}
      />
    )
  }
  if (linking) {
    return (
      <LinkBarcodePopup
        store={store}
        product={product}
        units={detail.units}
        onClose={() => setLinking(false)}
      />
    )
  }

  const total = (place: 'storeQty' | 'pharmacyQty') =>
    detail.batches.reduce((sum, b) => sum + b[place], 0)
  const now = { store: total('storeQty'), pharmacy: total('pharmacyQty') }
  const pack = detail.units.findLast((u) => u.size > 1)
  const placeLabel = (place: 'store' | 'pharmacy') => {
    const words = t(`inventory:places.${place}`)
    return pack && now[place] >= pack.size
      ? `${words} · ${formatBoxesAndPieces(now[place], pack.size, {
          box: unitForCount(pack.name, 1, lang),
          boxes: unitForCount(pack.name, 2, lang),
        })}`
      : words
  }
  const batches = [
    ...detail.batches.filter((b) => b.storeQty !== 0 || b.pharmacyQty !== 0),
    ...detail.batches.filter((b) => b.storeQty === 0 && b.pharmacyQty === 0),
  ]

  return (
    <Popup
      open
      roomy
      size="stock"
      title={productName(product)}
      subtitle={t('inventory:product.subtitle')}
      headerAside={
        product.active ? undefined : (
          <Status tone="neutral" label={t('inventory:status.stopped')} />
        )
      }
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <WsText size="item" tone="quiet">
            {[
              capital(product.form || product.smallest_unit_name),
              capital(product.category),
              product.low_stock_level > 0
                ? t('inventory:product.lowBelow', {
                    count: countWords(
                      product.low_stock_level,
                      product.smallest_unit_name,
                      lang,
                    ),
                  })
                : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </WsText>
          {store.may('product.save') ? (
            <ActionLink onClick={onEdit}>
              {t('inventory:product.edit')}
            </ActionLink>
          ) : null}
        </span>
      }
      footer={
        <Button
          type="button"
          variant={tab === 'batches' ? 'main' : 'other'}
          onClick={onClose}
        >
          {t('common:actions.close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <CardFigures
          figures={(['store', 'pharmacy'] as const).map((place) => ({
            key: place,
            label: placeLabel(place),
            value: countWords(now[place], product.smallest_unit_name, lang),
          }))}
          action={
            store.may('stock.transfer') ? (
              <Button type="button" variant="other" onClick={onSendOut}>
                <SharedIcon name="upload" />
                {t('inventory:sendOut.button')}
              </Button>
            ) : undefined
          }
        />
        <UnderlineTabs<Tab>
          page
          ariaLabel={t('inventory:product.subtitle')}
          value={tab}
          options={[
            { value: 'batches', label: t('inventory:product.batches') },
            { value: 'movements', label: t('inventory:product.movements') },
            { value: 'units', label: t('inventory:product.units') },
          ]}
          onChange={setTab}
        />
        {tab === 'batches' ? (
          <WsCard label={t('inventory:product.batches')}>
            {batches.length === 0 ? (
              <WsEmptyState
                icon="package"
                title={t('inventory:product.noBatches')}
                body={t('inventory:product.noBatchesBody')}
              />
            ) : (
              <>
                <CardTable
                  rows={batches}
                  rowKey={(row) => row.batch.id}
                  columns={[
                    {
                      key: 'batch',
                      label: t('inventory:columns.batch'),
                      width: 20,
                      render: ({ batch }) => (
                        <CellName
                          name={
                            batch.is_not_known
                              ? t('inventory:batchNotKnown')
                              : batch.batch_number ||
                                t('inventory:noBatchNumber')
                          }
                          detail={
                            batch.unit_cost !== null && batch.cost_unit_name
                              ? t('inventory:product.costFor', {
                                  amount: formatMoney(
                                    batch.unit_cost,
                                    store.currency,
                                    lang,
                                    true,
                                  ),
                                  unit: batch.cost_unit_name,
                                })
                              : undefined
                          }
                        />
                      ),
                    },
                    {
                      key: 'expiry',
                      label: t('inventory:columns.expiry'),
                      width: 18,
                      render: ({ batch }) =>
                        batch.expiry_date
                          ? formatExpiryInWords(batch.expiry_date, lang)
                          : '—',
                    },
                    {
                      key: 'store',
                      label: t('inventory:places.store'),
                      width: 14,
                      render: (row) => formatInteger(row.storeQty, lang),
                    },
                    {
                      key: 'pharmacy',
                      label: t('inventory:places.pharmacy'),
                      width: 14,
                      render: (row) => formatInteger(row.pharmacyQty, lang),
                    },
                    {
                      key: 'status',
                      label: t('inventory:columns.status'),
                      width: 16,
                      render: (row) => {
                        const state = batchState({
                          isNotKnown: Boolean(row.batch.is_not_known),
                          expiryDate: row.batch.expiry_date ?? null,
                          quantity: Math.max(row.storeQty, row.pharmacyQty),
                          todayIso: store.today,
                          expiryWarningDays: store.expiryWarningDays,
                        })
                        return (
                          <Status
                            tone={BATCH_TONE[state]}
                            label={t(`inventory:batchState.${state}`)}
                          />
                        )
                      },
                    },
                    {
                      key: 'action',
                      label: '',
                      render: (row) =>
                        row.batch.is_not_known ? (
                          store.may('stock.count') &&
                          store.may('stock.transfer') ? (
                            <Button
                              type="button"
                              variant="other"
                              size="sm"
                              onClick={onCount}
                            >
                              {t('inventory:count.title')}
                            </Button>
                          ) : null
                        ) : store.may('stock.remove') &&
                          row.storeQty + row.pharmacyQty !== 0 ? (
                          <Button
                            type="button"
                            variant="other"
                            size="sm"
                            onClick={() => setRemoving(row)}
                          >
                            {t('inventory:remove.button')}
                          </Button>
                        ) : null,
                    },
                  ]}
                />
                <CardFoot>
                  {t('inventory:product.batchCount', {
                    count: batches.length,
                    unit: unitForCount(product.smallest_unit_name, 2, lang),
                  })}
                </CardFoot>
              </>
            )}
          </WsCard>
        ) : tab === 'movements' ? (
          <ProductMovements
            store={store}
            product={product}
            detail={detail}
            now={now}
          />
        ) : (
          <WsCard label={t('inventory:product.units')}>
            <CardBar>
              <CardTitle title={t('inventory:product.units')} />
              {store.may('barcode.link') ? (
                <Button
                  type="button"
                  variant="main"
                  onClick={() => setLinking(true)}
                >
                  <SharedIcon name="plus" />
                  {t('inventory:barcode.link')}
                </Button>
              ) : null}
            </CardBar>
            <CardTable
              rows={detail.units}
              rowKey={(unit) => unit.id}
              columns={[
                {
                  key: 'unit',
                  label: t('inventory:columns.unit'),
                  width: 30,
                  render: (unit) => <CellName name={capital(unit.name)} />,
                },
                {
                  key: 'size',
                  label: t('inventory:barcode.conversion'),
                  width: 32,
                  render: (unit) =>
                    countWords(unit.size, product.smallest_unit_name, lang),
                },
                {
                  key: 'barcode',
                  label: t('inventory:barcode.barcode'),
                  full: true,
                  render: (unit) =>
                    detail.barcodes
                      .filter((b) => b.unit_id === unit.id)
                      .map((b) => b.code)
                      .join(', ') || '—',
                },
              ]}
            />
          </WsCard>
        )}
      </div>
    </Popup>
  )
}
