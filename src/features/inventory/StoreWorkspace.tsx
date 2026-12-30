import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { CardPage } from '@/components/shared/CardParts'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { SharedIcon, UnderlineTabs } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { hospitalPath } from '@/config/hospital'
import { useStockRequests } from '@/db/stock'
import { DeliveriesTab } from '@/features/inventory/DeliveriesTab'
import { DeliveryPopup } from '@/features/inventory/DeliveryPopup'
import { ProductPopup } from '@/features/inventory/ProductPopup'
import { ReceivePopup } from '@/features/inventory/ReceivePopup'
import { RequestsTab } from '@/features/inventory/RequestsTab'
import { SendOutPopup } from '@/features/inventory/SendOutPopup'
import { StockTab } from '@/features/inventory/StockTab'
import { StoreNotices } from '@/features/inventory/StoreNotices'
import { useStore } from '@/features/inventory/useStore'
import { useAppHeader } from '@/lib/appHeaderContext'

type Tab = 'stock' | 'requests' | 'deliveries'

const TAB_PATH: Record<Tab, string> = {
  stock: 'stock',
  requests: 'stock/requests',
  deliveries: 'stock/deliveries',
}

/** What a pop-up knows about the page it was opened from. */
export interface StoreRouteState {
  from?: Tab
  requestId?: string
  productId?: string
}

/**
 * The page of the store: three tabs, and a pop-up for each piece of work. The
 * address names the pop-up, so the back button closes it.
 */
export function StoreWorkspace() {
  const { '*': rest = '' } = useParams()
  const { t } = useTranslation(['inventory', 'common'])
  const navigate = useNavigate()
  const { pathname, state } = useLocation()
  const { setHeader } = useAppHeader()
  const store = useStore()
  const { hospitalCode, clinicId } = store
  const requests = useStockRequests(hospitalCode, { openOnly: true })

  const routeState = (state ?? {}) as StoreRouteState
  const [page = '', id = ''] = rest.split('/').filter(Boolean)
  const popup =
    page === 'receive' || page === 'send-out'
      ? page
      : id && (page === 'product' || page === 'deliveries')
        ? page
        : null
  const tab: Tab =
    page === 'requests' || page === 'deliveries'
      ? page
      : page === 'receive' || page === 'send-out' || page === 'product'
        ? (routeState.from ?? 'stock')
        : 'stock'

  // Someone from Reports may look at a product or a delivery, not work here.
  const works = store.may('stock.receive') || store.may('stock.transfer')

  const go = (path: string, next?: StoreRouteState) =>
    void navigate(hospitalPath(hospitalCode, path), { state: next })
  const close = () => go(works ? TAB_PATH[tab] : 'reports/stock')

  useEffect(() => {
    const open = (path: string) =>
      void navigate(hospitalPath(hospitalCode, path), { state: { from: tab } })
    setHeader({
      title: t('inventory:title'),
      flush: true,
      actions: works ? (
        <>
          <Button
            type="button"
            variant="other"
            onClick={() => open('stock/count')}
          >
            <SharedIcon name="count" />
            <span>{t('inventory:count.title')}</span>
          </Button>
          <Button
            type="button"
            variant="other"
            onClick={() => open('stock/send-out')}
          >
            <SharedIcon name="upload" />
            <span>{t('inventory:sendOut.button')}</span>
          </Button>
          {tab === 'deliveries' ? null : (
            <Button
              type="button"
              variant="main"
              onClick={() => open('stock/receive')}
            >
              <SharedIcon name="download" />
              <span>{t('inventory:receive.title')}</span>
            </Button>
          )}
        </>
      ) : null,
    })
  }, [setHeader, t, navigate, hospitalCode, tab, works, pathname])

  if (
    page &&
    !['requests', 'deliveries', 'receive', 'send-out', 'product'].includes(page)
  ) {
    return <Navigate to={hospitalPath(hospitalCode, 'stock')} replace />
  }
  if (!clinicId) return <LoadingRows rows={6} />

  return (
    <CardPage>
      {works ? (
        <>
          <UnderlineTabs
            page
            ariaLabel={t('inventory:title')}
            value={tab}
            options={[
              { value: 'stock', label: t('inventory:tabs.stock') },
              {
                value: 'requests',
                label: t('inventory:tabs.requests'),
                badge: requests.length,
              },
              { value: 'deliveries', label: t('inventory:tabs.deliveries') },
            ]}
            onChange={(next) => go(TAB_PATH[next])}
          />
          {popup ? null : <StoreNotices store={store} onOpen={go} />}
          {tab === 'stock' ? (
            <StockTab
              store={store}
              onOpen={(productId) => go(`stock/product/${productId}`)}
            />
          ) : tab === 'requests' ? (
            <RequestsTab
              store={store}
              requests={requests}
              onPrepare={(requestId) =>
                go('stock/send-out', { from: 'requests', requestId })
              }
            />
          ) : (
            <DeliveriesTab
              store={store}
              onOpen={(documentId) => go(`stock/deliveries/${documentId}`)}
              onReceive={() => go('stock/receive', { from: 'deliveries' })}
            />
          )}
        </>
      ) : null}

      {popup === 'receive' && works ? (
        <ReceivePopup store={store} onClose={close} />
      ) : null}
      {popup === 'send-out' && works ? (
        <SendOutPopup
          key={`${routeState.requestId ?? ''}:${routeState.productId ?? ''}`}
          store={store}
          requestId={routeState.requestId}
          productId={routeState.productId}
          onClose={close}
        />
      ) : null}
      {popup === 'product' ? (
        <ProductPopup
          key={id}
          store={store}
          productId={id}
          onSendOut={() => go('stock/send-out', { from: tab, productId: id })}
          onCount={() => go('stock/count')}
          onEdit={() => go(`settings/prices/${id}`)}
          onClose={close}
        />
      ) : null}
      {popup === 'deliveries' ? (
        <DeliveryPopup key={id} store={store} documentId={id} onClose={close} />
      ) : null}
    </CardPage>
  )
}
