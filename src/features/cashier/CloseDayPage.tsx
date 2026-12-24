import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/shared/EmptyState'
import { ListPage } from '@/components/shared/ListPage'

export function CloseDayPage() {
  const { t } = useTranslation('cashier')
  return (
    <ListPage title={t('closeDayTitle')}>
      <EmptyState
        title={t('closeDayEmptyTitle')}
        body={t('closeDayEmptyBody')}
      />
    </ListPage>
  )
}
