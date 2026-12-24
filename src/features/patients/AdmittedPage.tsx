import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/shared/EmptyState'
import { ListPage } from '@/components/shared/ListPage'

export function AdmittedPage() {
  const { t } = useTranslation('patients')
  return (
    <ListPage title={t('admittedTitle')}>
      <EmptyState
        title={t('admittedEmptyTitle')}
        body={t('admittedEmptyBody')}
      />
    </ListPage>
  )
}
