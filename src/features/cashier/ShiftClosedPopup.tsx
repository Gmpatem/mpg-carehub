import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ShiftSteps } from '@/components/shared/ShiftSteps'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  IconCircleBadge,
  SharedIcon,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { receiverInSentence, shiftSteps } from '@/features/cashier/closeShift'
import { formatMoney } from '@/lib/money'

/** Opens once, right after a shift was closed. */
export function ShiftClosedPopup({
  subtitle,
  countedCash,
  currency,
  hasHandover,
  receiver,
  online,
  onPrintAgain,
  onClose,
  onBackToCashier,
}: {
  subtitle: string
  countedCash: number
  currency: string
  hasHandover: boolean
  receiver: string | null | undefined
  online: boolean
  onPrintAgain: () => void
  onClose: () => void
  onBackToCashier: () => void
}) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const person = receiverInSentence(t, receiver)
  const tone = online ? 'ok' : 'warn'

  return (
    <Popup
      open
      size="closed"
      title={t('cashier:closeWs.shiftClosed')}
      subtitle={subtitle}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={
        <Button type="button" variant="other" onClick={onPrintAgain}>
          <SharedIcon name="printer" />
          <span>{t('cashier:closeDay.printAgain')}</span>
        </Button>
      }
      footer={
        <Button type="button" variant="main" onClick={onBackToCashier}>
          {t('cashier:closeDay.backToCashier')}
        </Button>
      }
    >
      <div className="flex flex-col gap-6">
        <ToneArea tone={tone}>
          <div className="flex items-center gap-3.5">
            <IconCircleBadge
              large
              tone={tone}
              icon={online ? 'check' : 'clock'}
            />
            <div className="min-w-0">
              <WsText
                size="section"
                weight="bold"
                tone={tone}
                className="block"
              >
                {t(
                  !online
                    ? 'cashier:closeWs.savedLocally'
                    : hasHandover
                      ? 'cashier:closeWs.handoverInitiated'
                      : 'cashier:closeWs.reportSaved',
                )}
              </WsText>
              <WsText tone={tone}>
                {!online
                  ? t('cashier:closeWs.savedLocallyBody')
                  : hasHandover
                    ? t('cashier:closeWs.awaitingReceipt', { receiver: person })
                    : t('cashier:closeWs.reportSavedBody')}
              </WsText>
            </div>
          </div>
        </ToneArea>
        {hasHandover ? (
          <>
            <ShiftSteps steps={shiftSteps(t, false)} />
            <ToneArea tone="main" label={t('cashier:closeWs.physicalCash')}>
              <WsText size="cash" weight="bold" tone="main" numeric>
                {formatMoney(countedCash, currency, i18n.language, true)}
              </WsText>
            </ToneArea>
            <div className="flex flex-col gap-1.5">
              <WsText size="item">
                {t('cashier:closeWs.bringMoney', { receiver: person })}
              </WsText>
              <WsText tone="quiet">{t('cashier:closeWs.onlyReceiver')}</WsText>
            </div>
          </>
        ) : null}
      </div>
    </Popup>
  )
}
