import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { Segment } from '@/components/shared/Segment'
import {
  WsField,
  WsFieldBox,
  WsInlineQty,
  WsSummaryRow,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { GivenOutRow } from '@/features/pharmacy/GivenOutTable'

export interface TakeBackAnswer {
  quantity: number
  reason: string
  reusable: boolean
}

/** Drugs that come back: how many, why, and whether they can be used again. */
export function TakeBackPopup({
  row,
  submitting,
  onConfirm,
  onClose,
}: {
  row: GivenOutRow
  submitting: boolean
  onConfirm: (answer: TakeBackAnswer) => void
  onClose: () => void
}) {
  const { t } = useTranslation(['pharmacy', 'common'])
  const formId = useId()
  const [quantity, setQuantity] = useState(1)
  const [reason, setReason] = useState('')
  const [reusable, setReusable] = useState<'yes' | 'no'>('yes')
  const [error, setError] = useState('')

  return (
    <Popup
      open
      title={t('pharmacy:returnDialog.title', { name: row.name })}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="main"
            loading={submitting}
          >
            {t('pharmacy:returnDialog.confirm', { count: quantity })}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (!reason.trim()) {
            setError(t('pharmacy:returnDialog.errorReason'))
            return
          }
          onConfirm({
            quantity,
            reason: reason.trim(),
            reusable: reusable === 'yes',
          })
        }}
      >
        <WsSummaryRow
          label={t('pharmacy:returnDialog.givenOut')}
          value={row.maxReturn}
        />
        <WsFieldBox label={t('pharmacy:returnDialog.qtyLabel')}>
          <WsInlineQty
            wide
            value={quantity}
            max={row.maxReturn}
            label={t('pharmacy:returnDialog.qtyLabel')}
            decreaseLabel={t('common:actions.decreaseQuantity')}
            increaseLabel={t('common:actions.increaseQuantity')}
            onChange={setQuantity}
          />
        </WsFieldBox>
        <WsField
          label={t('pharmacy:returnDialog.reasonLabel')}
          placeholder={t('pharmacy:returnDialog.reasonPlaceholder')}
          value={reason}
          maxLength={240}
          required
          autoFocus
          error={error || undefined}
          onChange={(value) => {
            setError('')
            setReason(value)
          }}
        />
        <WsFieldBox label={t('pharmacy:returnDialog.reusableLabel')}>
          <Segment<'yes' | 'no'>
            kind="choice"
            ariaLabel={t('pharmacy:returnDialog.reusableLabel')}
            value={reusable}
            onChange={setReusable}
            options={[
              { value: 'yes', label: t('pharmacy:returnDialog.yes') },
              { value: 'no', label: t('pharmacy:returnDialog.no') },
            ]}
          />
        </WsFieldBox>
        <WsText tone="quiet">
          {reusable === 'yes'
            ? t('pharmacy:returnDialog.reusableYesHint', { batch: row.batch })
            : t('pharmacy:returnDialog.reusableNoHint')}
        </WsText>
      </form>
    </Popup>
  )
}
