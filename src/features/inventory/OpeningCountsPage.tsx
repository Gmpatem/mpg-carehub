import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import {
  CardBar,
  CardFoot,
  CardPage,
  CardPageHead,
  CardTable,
  CellError,
  CellName,
  FilterPills,
  WsCard,
} from '@/components/shared/CardParts'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { isPopupOpen } from '@/components/shared/Popup'
import { Status } from '@/components/shared/Status'
import {
  SharedIcon,
  WsEmptyState,
  WsIconButton,
  WsSearchInput,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import { hospitalPath } from '@/config/hospital'
import { useOpeningCountsData, type OpeningCountRowData } from '@/db/stock'
import {
  CameraArea,
  CameraButton,
  useCamera,
} from '@/features/inventory/CameraArea'
import { expiryText, productName } from '@/features/inventory/stockWords'
import {
  useOpeningRows,
  type OpeningRow,
} from '@/features/inventory/useOpeningRows'
import { useStockScan } from '@/features/inventory/useStockScan'
import { useStore } from '@/features/inventory/useStore'
import { useAppHeader } from '@/lib/appHeaderContext'
import { formatInteger } from '@/lib/format'
import { registerScannerClaim } from '@/lib/scanner'
import { matchesAllWords } from '@/rules/patients'

type Filter = 'count' | 'expiry' | 'all'
const STEP = 50

/** First counts of a new hospital: each row is saved by itself. */
export function OpeningCountsPage() {
  const { t } = useTranslation(['inventory', 'common'])
  const navigate = useNavigate()
  const { setHeader } = useAppHeader()
  const store = useStore()
  const { hospitalCode, lang } = store
  const data = useOpeningCountsData(hospitalCode)
  const opening = useOpeningRows(store)
  const camera = useCamera()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('count')
  const [limit, setLimit] = useState(STEP)
  const focusRef = useRef<string | null>(null)

  useEffect(() => {
    setHeader({ title: t('inventory:opening.title'), flush: true })
  }, [setHeader, t])

  const onScan = useStockScan({
    store,
    onFound: (hit) => {
      setQuery(productName(hit.product))
      setFilter('all')
      focusRef.current = hit.product.id
      camera.show({ rowId: hit.product.id })
    },
    onUnknown: (box) =>
      camera.show({
        message: t('inventory:scan.unknown', { code: box.code }),
        tone: 'warn',
      }),
  })
  const scanRef = useRef(onScan)
  useEffect(() => {
    scanRef.current = onScan
  })
  useEffect(
    () =>
      registerScannerClaim({
        onScan: (event) => {
          if (!isPopupOpen()) scanRef.current(event)
        },
      }),
    [],
  )

  const go = (path: string) => void navigate(hospitalPath(hospitalCode, path))

  if (!store.clinicId || !data) return <LoadingRows rows={8} />

  const needCount = data.filter((r) => r.needsCount).length
  const needExpiry = data.filter((r) => r.needsExpiry).length
  const found = data.filter(
    (r) =>
      (filter === 'all' ||
        (filter === 'expiry'
          ? r.needsExpiry
          : r.needsCount || opening.touched(r.product.id))) &&
      matchesAllWords(productName(r.product), query),
  )
  const visible = found.slice(0, limit)
  // A further expiry goes to the product somebody typed in last.
  const open = visible.filter((r) => !(r.storeClosed && r.pharmacyClosed))
  const extraFor =
    open.find((r) => r.product.id === opening.lastProductId) ?? open[0]
  const mayAdd = filter !== 'expiry' && extraFor !== undefined

  const field = (
    row: OpeningRow,
    name: 'store' | 'pharmacy' | 'batch' | 'expiry',
    label: string,
  ) => {
    const { draft, data: product } = row
    if (!draft) return null
    const closed =
      name === 'store'
        ? product.storeClosed
        : name === 'pharmacy' && product.pharmacyClosed
    if (closed) {
      return formatInteger(
        name === 'store' ? product.storeQty : product.pharmacyQty,
        lang,
      )
    }
    const digits = name === 'store' || name === 'pharmacy'
    return (
      <WsTextInput
        row
        digitsOnly={digits}
        grouped={digits}
        maxLength={name === 'expiry' ? 7 : name === 'batch' ? 60 : 8}
        placeholder={
          name === 'expiry' ? t('inventory:expiryPlaceholder') : undefined
        }
        ariaLabel={`${productName(product.product)} ${label}`}
        inputRef={(el) => {
          if (
            !el ||
            name !== 'store' ||
            focusRef.current !== product.product.id
          ) {
            return
          }
          focusRef.current = null
          el.focus()
        }}
        invalid={
          row.error === (digits ? 'count' : name) ||
          (row.error === 'saved' && name === 'batch')
        }
        value={draft[name]}
        onChange={(value) =>
          opening.type(row, {
            [name]: name === 'expiry' ? expiryText(value, draft.expiry) : value,
          })
        }
      />
    )
  }

  const table = (products: readonly OpeningCountRowData[]) => (
    <CardTable
      fields
      rows={opening.rowsOf(products)}
      rowKey={(row) => row.key}
      columns={[
        {
          key: 'product',
          label: t('inventory:columns.product'),
          width: 24,
          render: (row) => (
            <>
              <CellName name={productName(row.data.product)} />
              <CellError>
                {row.error ? t(`inventory:opening.errors.${row.error}`) : null}
              </CellError>
            </>
          ),
        },
        {
          key: 'price',
          label: t('inventory:opening.price', { currency: store.currency }),
          width: 13,
          render: (row) =>
            row.data.price === null ? (
              <WsText tone="quiet">{t('inventory:opening.noPrice')}</WsText>
            ) : (
              formatInteger(row.data.price, lang)
            ),
        },
        {
          key: 'pack',
          label: t('inventory:opening.packOf'),
          width: 8,
          render: (row) => formatInteger(row.data.packSize ?? 1, lang),
        },
        {
          key: 'store',
          label: t('inventory:places.store'),
          width: 11,
          render: (row) =>
            field(row, 'store', t('inventory:places.store')) ??
            formatInteger(row.saved?.store ?? row.data.storeQty, lang),
        },
        {
          key: 'pharmacy',
          label: t('inventory:places.pharmacy'),
          width: 11,
          render: (row) =>
            field(row, 'pharmacy', t('inventory:places.pharmacy')) ??
            formatInteger(row.saved?.pharmacy ?? row.data.pharmacyQty, lang),
        },
        {
          key: 'batch',
          label: t('inventory:columns.batch'),
          width: 13,
          render: (row) =>
            field(row, 'batch', t('inventory:columns.batch')) ??
            (row.saved?.batch || '—'),
        },
        {
          key: 'expiry',
          label: t('inventory:columns.expiry'),
          width: 11,
          render: (row) =>
            field(row, 'expiry', t('inventory:columns.expiry')) ??
            (row.saved?.expiry || '—'),
        },
        {
          key: 'save',
          label: '',
          render: (row) =>
            row.draft ? (
              <span className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="main"
                  size="sm"
                  disabled={opening.submitting}
                  aria-label={`${t('common:actions.save')} ${productName(row.data.product)}`}
                  onClick={() => opening.save(row)}
                >
                  {t('common:actions.save')}
                </Button>
                {row.isExtra ? (
                  <WsIconButton
                    icon="x"
                    bordered={false}
                    ariaLabel={t('inventory:removeRow', {
                      name: productName(row.data.product),
                    })}
                    onClick={() => opening.removeExtra(row.key)}
                  />
                ) : null}
              </span>
            ) : row.data.needsExpiry ? (
              <Button
                type="button"
                variant="other"
                size="sm"
                onClick={() => go('stock/count')}
              >
                {t('inventory:opening.countIt')}
              </Button>
            ) : (
              <Status tone="ok" label={t('inventory:opening.saved')} />
            ),
        },
      ]}
    />
  )

  return (
    <CardPage wideEdges>
      <CardPageHead
        backLabel={t('inventory:backToStock')}
        onBack={() => go('stock')}
      >
        <Status
          tone={needCount > 0 ? 'warn' : 'ok'}
          label={
            needCount > 0
              ? t('inventory:opening.needed', { count: needCount })
              : t('inventory:opening.allDone')
          }
        />
      </CardPageHead>
      <WsNoteBar tone="main" icon="package" plain>
        {t('inventory:opening.hint')}
      </WsNoteBar>
      <CameraArea camera={camera}>
        {(productId) => table(data.filter((r) => r.product.id === productId))}
      </CameraArea>
      {camera.sight && 'rowId' in camera.sight ? null : (
        <WsCard label={t('inventory:opening.title')}>
          <CardBar>
            <div className="flex w-full min-w-0 items-center gap-2.5 md:w-auto">
              <WsSearchInput
                size="card"
                className="min-w-0 flex-1 md:w-card-search md:flex-none"
                value={query}
                ariaLabel={t('inventory:search.stock')}
                placeholder={t('inventory:search.stock')}
                clearLabel={t('inventory:search.clear')}
                onChange={(next) => {
                  setQuery(next)
                  setLimit(STEP)
                }}
                onClear={() => setQuery('')}
              />
              <CameraButton camera={camera} />
            </div>
            <FilterPills<Filter>
              ariaLabel={t('inventory:columns.status')}
              value={filter}
              options={[
                { value: 'count', label: t('inventory:opening.needsCount') },
                {
                  value: 'expiry',
                  label: t('inventory:opening.needsExpiry'),
                  count: needExpiry || undefined,
                },
                { value: 'all', label: t('inventory:filters.all') },
              ]}
              onChange={(next) => {
                setFilter(next)
                setLimit(STEP)
              }}
            />
          </CardBar>
          {found.length === 0 ? (
            <WsEmptyState
              icon="check"
              title={
                query
                  ? t('inventory:list.emptyTitle')
                  : t('inventory:opening.allDone')
              }
            />
          ) : (
            table(visible)
          )}
          {found.length > 0 ? (
            <CardFoot
              end={
                <>
                  {found.length > limit ? (
                    <Button
                      type="button"
                      variant="other"
                      size="sm"
                      onClick={() => setLimit(limit + STEP)}
                    >
                      {t('inventory:list.more')}
                    </Button>
                  ) : null}
                  {mayAdd ? (
                    <Button
                      type="button"
                      variant="other"
                      size="sm"
                      onClick={() => opening.addExtra(extraFor.product.id)}
                    >
                      <SharedIcon name="plus" />
                      {t('inventory:opening.addRow')}
                    </Button>
                  ) : null}
                </>
              }
            >
              {t(
                filter === 'expiry'
                  ? 'inventory:opening.expiryHint'
                  : 'inventory:opening.moreRows',
              )}
            </CardFoot>
          ) : null}
        </WsCard>
      )}
    </CardPage>
  )
}
