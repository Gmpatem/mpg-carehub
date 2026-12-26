import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutletContext, useParams } from 'react-router'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { SectionCard } from '@/components/shared/SectionCard'
import { BodyText, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { normalizeHospitalCode } from '@/config/hospital'
import { useHospitalRecord } from '@/db/hospital'
import { useI18nNamespaces } from '@/i18n'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import { formatTime } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  listTestPhoneWaitingRequests,
  sendTestPhoneAnswer,
  startSyncPollTimer,
  type TestPhoneWaitingRequest,
} from '@/sync/mobileMoney'

export function TestPhonePage() {
  const ready = useI18nNamespaces(['cashier'])
  if (!ready) return <LoadingRows rows={4} />
  return <TestPhoneContent />
}

function TestPhoneContent() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['cashier'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const outletCtx = useOutletContext<{
    activeStaffId?: string
    activeStaffRoles?: string[]
  }>()
  const clinic = useHospitalRecord(normalizedCode)
  const staffId = outletCtx?.activeStaffId ?? ''
  const [hospitalName, setHospitalName] = useState(clinic?.name ?? '')
  const [requests, setRequests] = useState<TestPhoneWaitingRequest[]>([])
  const [loaded, setLoaded] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [confirmedNote, setConfirmedNote] = useState(false)
  const { submitting, runLocked } = useSubmitLock()

  const load = useCallback(async () => {
    if (!staffId || !clinic?.is_sample) {
      setUnavailable(true)
      setLoaded(true)
      return
    }
    const res = await listTestPhoneWaitingRequests({
      hospitalCode: normalizedCode,
      staffId,
    })
    if (!res) {
      setUnavailable(true)
    } else {
      setHospitalName(res.hospitalName || clinic.name)
      setRequests(res.requests)
      setUnavailable(false)
    }
    setLoaded(true)
  }, [normalizedCode, staffId, clinic?.is_sample, clinic?.name])

  useEffect(() => {
    void load()
    return startSyncPollTimer(3000, () => {
      void load()
    })
  }, [load])

  const answer = (
    requestId: string,
    choice: 'paid' | 'refused' | 'not_enough_money',
  ) => {
    if (!staffId) return
    void runLocked(async () => {
      await sendTestPhoneAnswer({
        hospitalCode: normalizedCode,
        staffId,
        requestId,
        answer: choice,
      })
      if (choice === 'paid') setConfirmedNote(true)
      await load()
    })
  }

  if (!loaded) return <LoadingRows rows={4} />

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4">
      <Notice tone="warn" title={t('cashier:bill.testPhone.banner')} />
      {confirmedNote ? (
        <Notice tone="ok" title={t('cashier:bill.testPhone.pinNote')} />
      ) : null}
      {unavailable ? (
        <Notice tone="info" title={t('cashier:bill.testPhone.unavailable')} />
      ) : requests.length === 0 ? (
        <SectionCard>
          <HelpText>{t('cashier:bill.testPhone.empty')}</HelpText>
        </SectionCard>
      ) : (
        requests.map((r) => (
          <SectionCard key={r.id}>
            <div className="flex flex-col gap-3">
              <BodyText weight="semibold">
                {t('cashier:bill.testPhone.prompt', {
                  hospital: hospitalName,
                  visit: r.visit_number,
                })}
              </BodyText>
              <div className="flex items-center justify-between">
                <Money
                  amount={r.amount}
                  currency={clinic?.currency ?? 'XAF'}
                  locale={lang}
                  showCurrency
                  size="total"
                />
                <HelpText>
                  {paymentMethodLabel(t, r.method)} ·{' '}
                  {formatTime(r.asked_at, lang, clinic?.time_zone)}
                </HelpText>
              </div>
              <HelpText>{r.phone}</HelpText>
              <HelpText>{t('cashier:bill.testPhone.pinNote')}</HelpText>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="main"
                  disabled={submitting}
                  onClick={() => answer(r.id, 'paid')}
                >
                  {t('cashier:bill.testPhone.confirm')}
                </Button>
                <Button
                  type="button"
                  variant="other"
                  disabled={submitting}
                  onClick={() => answer(r.id, 'refused')}
                >
                  {t('cashier:bill.testPhone.refuse')}
                </Button>
                <Button
                  type="button"
                  variant="other"
                  disabled={submitting}
                  onClick={() => answer(r.id, 'not_enough_money')}
                >
                  {t('cashier:bill.testPhone.notEnough')}
                </Button>
              </div>
            </div>
          </SectionCard>
        ))
      )}
    </div>
  )
}
