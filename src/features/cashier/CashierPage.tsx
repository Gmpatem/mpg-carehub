import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/shared/EmptyState'
import { ListPage } from '@/components/shared/ListPage'

export function CashierPage() {
  const { t } = useTranslation('cashier')
  return (
    <ListPage title={t('title')}>
      <EmptyState title={t('emptyTitle')} body={t('emptyBody')} />
    </ListPage>
  )
}
