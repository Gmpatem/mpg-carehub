import { useTranslation } from 'react-i18next'
import { ToneArea } from '@/components/shared/ToneArea'
import { WsText } from '@/components/shared/WorkspaceParts'

/** Families share a phone: a remark, never a question. */
export function SharedPhoneRemark() {
  const { t } = useTranslation('patients')
  return (
    <ToneArea tone="main" compact>
      <WsText weight="bold" tone="main" className="block">
        {t('patients:sharedPhoneRemark')}
      </WsText>
      <WsText tone="main">{t('patients:sharedPhoneHint')}</WsText>
    </ToneArea>
  )
}
