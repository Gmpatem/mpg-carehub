import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTable } from '@/components/shared/DataTable'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { Notice } from '@/components/shared/Notice'
import { Popup } from '@/components/shared/Popup'
import { BodyText, HelpText } from '@/components/shared/Text'
import { ToneArea } from '@/components/shared/ToneArea'
import { Button } from '@/components/ui/button'
import type { ClinicRecord, PriceListRecord } from '@/db/types'
import { formatDateTime } from '@/lib/format'
import { cashReceiverText } from '@/lib/cashReceiverText'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  confirmPriceListOp,
  refusePriceListOp,
} from '@/sync/officeDecisionsOps'

/** One focused review, using the existing office-decision ops and synchronous submission lock. */
export function PriceApprovalPopup({
  hospitalCode,
  clinic,
  staffId,
  list,
  enteredBy,
  onClose,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  staffId: string
  list: PriceListRecord
  enteredBy: string
  onClose: () => void
}) {
  const { t, i18n } = useTranslation(['home', 'common', 'settings'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const { submitting, runLocked } = useSubmitLock()
  const [refusing, setRefusing] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState(false)
  const canDecide = list.status === 'waiting' && list.entered_by !== staffId
  const decide = (refuse: boolean) => {
    if (!canDecide || (refuse && !reason.trim())) return
    void runLocked(async () => {
      setError(false)
      try {
        const params = {
          hospitalCode,
          clinicId: clinic.id,
          staffId,
          priceListId: list.id,
        }
        if (refuse)
          await refusePriceListOp({ ...params, reason: reason.trim() })
        else await confirmPriceListOp(params)
        appFeedback.showToast({
          tone: 'ok',
          message: t(refuse ? 'home:pricesRefused' : 'home:pricesConfirmed'),
        })
        onClose()
      } catch {
        setError(true)
      }
    })
  }
  return (
    <Popup
      open
      title={t(
        list.kind === 'cash_receiver'
          ? 'settings:priceLists.cashReceiverTitle'
          : 'home:approval.title',
      )}
      subtitle={t('home:approval.enteredBy', {
        name: enteredBy,
        when: formatDateTime(list.entered_at, lang, clinic.time_zone),
      })}
      size="report"
      closeLabel={t('common:actions.close')}
      onClose={() => {
        if (!submitting) onClose()
      }}
      footerStart={<HelpText>{t('home:approval.reviewHint')}</HelpText>}
      footer={
        refusing ? (
          <>
            <Button
              variant="other"
              disabled={submitting}
              onClick={() => setRefusing(false)}
            >
              {t('common:shell.goBack')}
            </Button>
            <Button
              variant="main"
              loading={submitting}
              disabled={!canDecide || !reason.trim()}
              onClick={() => decide(true)}
            >
              {t('home:approval.refuse')}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="other"
              disabled={submitting || !canDecide}
              onClick={() => setRefusing(true)}
            >
              {t('home:approval.refuse')}
            </Button>
            <Button
              variant="main"
              loading={submitting}
              disabled={!canDecide}
              onClick={() => decide(false)}
            >
              {t(
                list.kind === 'cash_receiver'
                  ? 'settings:priceLists.confirm'
                  : 'home:approval.confirm',
              )}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-6">
        <DataTable
          office
          rows={list.items.map((item, i) => ({
            ...item,
            id: `${list.id}:${i}`,
          }))}
          columns={[
            {
              key: 'item',
              header: t('home:approval.item'),
              render: (row) => (
                <div>
                  <BodyText weight="semibold">
                    {row.target_type === 'cash_receiver'
                      ? t('settings:priceLists.cashReceiverTitle')
                      : (row.name ?? t('home:dashboard.catalogue'))}
                  </BodyText>
                  {row.new_size != null && row.new_size !== row.old_size ? (
                    <HelpText>
                      {t('home:approval.packChange', {
                        from: row.old_size,
                        to: row.new_size,
                      })}
                    </HelpText>
                  ) : null}
                </div>
              ),
            },
            {
              key: 'current',
              header: t(
                list.kind === 'cash_receiver'
                  ? 'settings:director.current'
                  : 'home:approval.current',
              ),
              align: 'right',
              render: (row) =>
                row.target_type === 'cash_receiver'
                  ? cashReceiverText(t, row.old_value)
                  : row.old_price == null
                    ? '—'
                    : formatMoney(row.old_price, clinic.currency, lang, true),
            },
            {
              key: 'proposed',
              header: t(
                list.kind === 'cash_receiver'
                  ? 'settings:director.proposed'
                  : 'home:approval.proposed',
              ),
              align: 'right',
              render: (row) => (
                <BodyText weight="bold">
                  {row.target_type === 'cash_receiver'
                    ? cashReceiverText(t, row.new_value)
                    : row.new_price == null
                      ? '—'
                      : formatMoney(row.new_price, clinic.currency, lang, true)}
                </BodyText>
              ),
            },
          ]}
        />
        <ToneArea>
          <HelpText>{t('home:approval.explanation')}</HelpText>
        </ToneArea>
        {refusing ? (
          <Field
            label={t('home:approval.reason')}
            value={reason}
            onChange={setReason}
            disabled={submitting}
            autoFocus
          />
        ) : null}
        {error ? (
          <Notice
            tone="bad"
            title={t('home:approval.failed')}
            body={t('home:approval.tryAgain')}
          />
        ) : null}
      </div>
    </Popup>
  )
}
