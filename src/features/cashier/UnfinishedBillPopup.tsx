import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import { WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { UnfinishedBillDraftInfo } from '@/db/cashier'

export interface UnfinishedBillPopupProps {
  draft: UnfinishedBillDraftInfo | null
  onClose: () => void
  onContinue: () => void
  onStartAnother: () => void
}

export function UnfinishedBillPopup({
  draft,
  onClose,
  onContinue,
  onStartAnother,
}: UnfinishedBillPopupProps) {
  const { t } = useTranslation(['cashier', 'common'])

  return (
    <Popup
      open={draft !== null}
      size="md"
      title={t('cashier:ws.unfinishedTitle')}
      subtitle={t('cashier:ws.unfinishedSubtitle')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
    >
      <div className="flex flex-col gap-3">
        {draft ? (
          <ToneArea tone="main">
            <div className="flex flex-col gap-0.5">
              <WsText size="item" weight="semibold">
                {draft.isWalkIn
                  ? draft.label || t('cashier:status.walk_in')
                  : draft.label || t('cashier:newBill')}
              </WsText>
              <WsText size="label" tone="quiet">
                {t('cashier:ws.itemsCount', { count: draft.itemCount })} ·{' '}
                {t('cashier:ws.draftSavedLocally')}
              </WsText>
            </div>
          </ToneArea>
        ) : null}

        <Button
          type="button"
          variant="main"
          size="lg"
          onClick={onContinue}
          className="w-full"
        >
          {t('cashier:ws.continueBill')}
        </Button>

        <Button
          type="button"
          variant="other"
          size="lg"
          onClick={onStartAnother}
          className="w-full"
        >
          {t('cashier:ws.startAnotherBill')}
        </Button>

        <WsText size="label" tone="danger">
          {t('cashier:ws.discardHint')}
        </WsText>
      </div>
    </Popup>
  )
}
