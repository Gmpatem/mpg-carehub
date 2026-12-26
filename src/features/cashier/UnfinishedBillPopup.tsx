import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import { ActionLink, WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { UnfinishedBillDraftInfo } from '@/db/billDrafts'
import { DiscardDraftPopup } from '@/features/cashier/DiscardDraftPopup'
import { formatMoney } from '@/lib/money'

export interface UnfinishedBillPopupProps {
  draft: UnfinishedBillDraftInfo
  currency: string
  onClose: () => void
  onContinue: () => void
  onStartAnother: () => void
  onDiscard: () => void
}

export function UnfinishedBillPopup({
  draft,
  currency,
  onClose,
  onContinue,
  onStartAnother,
  onDiscard,
}: UnfinishedBillPopupProps) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const [askDiscard, setAskDiscard] = useState(false)

  return (
    <>
      <Popup
        open
        size="md"
        title={t('cashier:ws.unfinishedTitle')}
        subtitle={t('cashier:ws.unfinishedSubtitle')}
        closeLabel={t('common:actions.close')}
        onClose={onClose}
      >
        <div className="flex flex-col gap-3">
          <ToneArea tone="main">
            <div className="flex flex-col gap-1.5">
              <WsText size="item" weight="bold">
                {draft.label ||
                  (draft.isWalkIn
                    ? t('cashier:status.walk_in')
                    : t('cashier:newBill'))}
              </WsText>
              <WsText tone="quiet">
                {t('cashier:ws.itemsCount', { count: draft.itemCount })} ·{' '}
                {t('cashier:ws.savedLocally')}
              </WsText>
              <WsText size="sum" weight="bold" tone="main" numeric>
                {formatMoney(draft.total, currency, i18n.language, true)}
              </WsText>
            </div>
          </ToneArea>
          <Button
            type="button"
            variant="main"
            size="lg"
            onClick={onContinue}
            className="mt-4 w-full"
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
          <ActionLink
            tone="danger"
            className="mt-2 self-start"
            onClick={() => setAskDiscard(true)}
          >
            {t('cashier:ws.discardDraft')}
          </ActionLink>
        </div>
      </Popup>
      {askDiscard ? (
        <DiscardDraftPopup
          onClose={() => setAskDiscard(false)}
          onDiscard={onDiscard}
        />
      ) : null}
    </>
  )
}
