import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/shared/EmptyState'
import { ListPage } from '@/components/shared/ListPage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { useI18nNamespaces } from '@/i18n'

export function AdmittedPage() {
  const i18nReady = useI18nNamespaces(['patients'])
  if (!i18nReady) {
    return <LoadingRows rows={4} />
  }
  return <AdmittedPageContent />
}

function AdmittedPageContent() {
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
