import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Choice } from '@/components/shared/Choice'
import { Quantity } from '@/components/shared/Quantity'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import { Field } from '@/components/shared/Field'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { formatExpiryMonthYear } from '@/rules/stock'

export function TakeBackDialog({
  open,
  onOpenChange,
  drugName,
  givenOutQty,
  unitLabel,
  batchLabel,
  submitting,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  drugName: string
  givenOutQty: number
  unitLabel: string
  batchLabel: string
  submitting: boolean
  onConfirm: (data: {
    quantity: number
    reason: string
    reusable: boolean
  }) => void
}) {
  const { t } = useTranslation(['pharmacy', 'common'])
  const [qty, setQty] = useState(1)
  const [reason, setReason] = useState('')
  const [reusableChoice, setReusableChoice] = useState<'yes' | 'no' | ''>('yes')
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setQty(1)
      setReason('')
      setReusableChoice('yes')
      setError('')
    }
  }, [open, givenOutQty])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (qty < 1 || qty > givenOutQty) {
      setError(t('pharmacy:returnDialog.errorQty', { max: givenOutQty }))
      return
    }
    if (!reason.trim()) {
      setError(t('pharmacy:returnDialog.errorReason'))
      return
    }
    if (reusableChoice !== 'yes' && reusableChoice !== 'no') {
      setError(t('pharmacy:returnDialog.errorReusable'))
      return
    }
    setError('')
    onConfirm({
      quantity: qty,
      reason: reason.trim(),
      reusable: reusableChoice === 'yes',
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('pharmacy:returnDialog.title', { name: drugName })}
          </DialogTitle>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
          <div className="flex items-center justify-between gap-4">
            <HelpText>{t('pharmacy:returnDialog.givenOut')}</HelpText>
            <BodyText weight="semibold" numeric>
              {givenOutQty} {unitLabel}
            </BodyText>
          </div>

          <div className="flex flex-col gap-1.5">
            <HelpText>{t('pharmacy:returnDialog.qtyLabel')}</HelpText>
            <Quantity
              value={qty}
              min={1}
              onChange={(next) => setQty(Math.min(givenOutQty, next))}
              decreaseLabel="−"
              increaseLabel="+"
              inputLabel={t('pharmacy:returnDialog.qtyLabel')}
            />
          </div>

          <Field
            label={t('pharmacy:returnDialog.reasonLabel')}
            placeholder={t('pharmacy:returnDialog.reasonPlaceholder')}
            value={reason}
            onChange={setReason}
            maxLength={240}
            autoFocus
          />

          <div className="flex flex-col gap-1.5">
            <HelpText>{t('pharmacy:returnDialog.reusableLabel')}</HelpText>
            <Choice
              ariaLabel={t('pharmacy:returnDialog.reusableLabel')}
              value={reusableChoice}
              onChange={(v) => setReusableChoice(v as 'yes' | 'no')}
              options={[
                { value: 'yes', label: t('pharmacy:returnDialog.yes') },
                { value: 'no', label: t('pharmacy:returnDialog.no') },
              ]}
            />
            {reusableChoice === 'yes' ? (
              <HelpText>
                {t('pharmacy:returnDialog.reusableYesHint', {
                  batch: batchLabel || formatExpiryMonthYear(null),
                })}
              </HelpText>
            ) : reusableChoice === 'no' ? (
              <HelpText>{t('pharmacy:returnDialog.reusableNoHint')}</HelpText>
            ) : null}
          </div>

          {error ? (
            <ToneText tone="bad" size="base">
              {error}
            </ToneText>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => onOpenChange(false)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="submit"
              variant="main"
              disabled={submitting}
              shortcut="Enter"
            >
              {t('pharmacy:returnDialog.confirm', { count: qty })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
