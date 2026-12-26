import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { Field } from '@/components/shared/Field'
import { FieldGroup } from '@/components/shared/FieldGroup'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import {
  dateTimeInputPartsInTimeZone,
  localHospitalDateTimeToIso,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { computeChangeDue } from '@/rules/cashier'
import type { PaymentRequestRecord } from '@/db/types'

export interface TakePaymentDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  currency: string
  timeZone?: string | null
  clinicMethods: readonly string[]
  requestMethods?: readonly string[]
  isOnline?: boolean
  isSample?: boolean
  patientPhone?: string | null
  waitingRequest?: PaymentRequestRecord | null
  amountDue: number
  isWalkIn: boolean
  isEmergency: boolean
  isAdmitted?: boolean
  onSavePayment: (input: {
    amount: number
    method: string
    reference: string | null
    takenAtIso: string
  }) => Promise<void>
  onSendMobileRequest?: (input: {
    method: string
    amount: number
    phone: string
    confirmReplace: boolean
  }) => Promise<{ ok: boolean; error?: string }>
  onOpenWaitingRequest?: () => void
}

export function TakePaymentDialog({
  open,
  onOpenChange,
  currency,
  timeZone,
  clinicMethods,
  requestMethods = [],
  isOnline = true,
  isSample = false,
  patientPhone,
  waitingRequest,
  amountDue,
  isWalkIn,
  isEmergency,
  isAdmitted = false,
  onSavePayment,
  onSendMobileRequest,
  onOpenWaitingRequest,
}: TakePaymentDialogProps) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const initialDue = Math.max(0, amountDue)
  const initialBalanceRef = useRef(initialDue)
  const [amountStr, setAmountStr] = useState(String(initialDue))
  const [method, setMethod] = useState(clinicMethods[0] ?? 'cash')
  const [phoneStr, setPhoneStr] = useState(patientPhone ?? '')
  const [manualMode, setManualMode] = useState(false)
  const [cashGivenStr, setCashGivenStr] = useState('')
  const [reference, setReference] = useState('')
  const [takenEarlier, setTakenEarlier] = useState(false)
  const initialParts = useMemo(
    () => dateTimeInputPartsInTimeZone(new Date(), timeZone),
    [timeZone],
  )
  const [takenDateOverride, setTakenDateOverride] = useState<string | null>(
    null,
  )
  const [takenTimeOverride, setTakenTimeOverride] = useState<string | null>(
    null,
  )
  const takenDate = takenDateOverride ?? initialParts.date
  const takenTime = takenTimeOverride ?? initialParts.time
  const [error, setError] = useState<string | undefined>(undefined)
  const { submitting, runLocked } = useSubmitLock()

  const fmt = (v: number) => formatMoney(v, currency, lang, true)
  const effectiveDue = Math.max(0, amountDue)
  const balanceChangedRemotely = effectiveDue !== initialBalanceRef.current

  const parsedAmount = isWalkIn
    ? effectiveDue
    : Number(amountStr.replace(/[^\d]/g, ''))
  const validAmount = isWalkIn
    ? effectiveDue
    : amountStr.trim() !== '' && Number.isFinite(parsedAmount)
      ? parsedAmount
      : 0
  const parsedCashGiven = Number(cashGivenStr.replace(/[^\d]/g, ''))
  const hasCashGiven =
    cashGivenStr.trim().length > 0 && Number.isFinite(parsedCashGiven)
  const changeDue = hasCashGiven
    ? computeChangeDue(validAmount, parsedCashGiven)
    : null

  const methodOptions = useMemo<ChoiceOption<string>[]>(
    () =>
      clinicMethods.map((m) => ({
        value: m,
        label: paymentMethodLabel(t, m),
      })),
    [clinicMethods, t],
  )

  const isRequestMethod =
    Boolean(onSendMobileRequest) &&
    requestMethods.includes(method) &&
    !manualMode
  const waitingAgeMs = waitingRequest
    ? Date.now() - Date.parse(waitingRequest.asked_at)
    : 0
  const waitingUnder10m = Boolean(
    waitingRequest &&
    waitingRequest.state === 'waiting' &&
    waitingAgeMs < 10 * 60 * 1000,
  )
  const waitingOver10m = Boolean(
    waitingRequest &&
    waitingRequest.state === 'waiting' &&
    waitingAgeMs >= 10 * 60 * 1000,
  )

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!clinicMethods.includes(method)) {
      setError(t('cashier:payment.errorMethod'))
      return
    }
    if (validAmount <= 0) {
      setError(t('cashier:payment.errorAmountPositive'))
      return
    }
    if (isWalkIn && validAmount < effectiveDue) {
      setError(t('cashier:payment.errorWalkInFull'))
      return
    }
    if (!isWalkIn && !isAdmitted && validAmount > effectiveDue) {
      setError(
        t('cashier:payment.errorExceedsBalance', {
          balance: fmt(effectiveDue),
        }),
      )
      return
    }
    if (isRequestMethod && isOnline && onSendMobileRequest) {
      if (waitingUnder10m) return
      if (!phoneStr.trim()) {
        setError(t('cashier:bill.mobileMoney.phoneLabel'))
        return
      }
      setError(undefined)
      void runLocked(async () => {
        const res = await onSendMobileRequest({
          method,
          amount: validAmount,
          phone: phoneStr.trim(),
          confirmReplace: waitingOver10m,
        })
        if (!res.ok) {
          setError(res.error ?? 'request_failed')
        }
      })
      return
    }
    if (method === 'cash' && hasCashGiven && parsedCashGiven < validAmount) {
      setError(
        t('cashier:payment.errorCashTooLow', {
          missing: fmt(validAmount - parsedCashGiven),
        }),
      )
      return
    }
    let takenAtIso = new Date().toISOString()
    if (takenEarlier) {
      const converted = localHospitalDateTimeToIso(
        takenDate,
        takenTime,
        timeZone,
      )
      if (!converted) {
        setError(t('cashier:payment.errorDate'))
        return
      }
      takenAtIso = converted
    }

    setError(undefined)
    void runLocked(async () => {
      await onSavePayment({
        amount: validAmount,
        method,
        reference: method === 'cash' ? null : reference.trim() || null,
        takenAtIso,
      })
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('cashier:payment.title')}</DialogTitle>
          {isWalkIn ? (
            <DialogDescription>
              {t('cashier:payment.walkInFullRequired')}
            </DialogDescription>
          ) : null}
        </DialogHeader>

        <form
          onSubmit={handleSubmit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.repeat) {
              e.preventDefault()
              e.stopPropagation()
            }
          }}
          className="flex flex-col gap-4"
        >
          {isEmergency ? (
            <Notice
              tone="warn"
              title={t('cashier:bill.emergencyCheckReminder')}
            />
          ) : null}
          {balanceChangedRemotely ? (
            <Notice
              tone="warn"
              title={t('cashier:payment.remoteBalanceChanged', {
                balance: fmt(effectiveDue),
              })}
              body={t('cashier:payment.remoteBalanceKept')}
              action={
                <Button
                  type="button"
                  variant="other"
                  size="sm"
                  onClick={() => {
                    initialBalanceRef.current = effectiveDue
                    setAmountStr(String(effectiveDue))
                    setError(undefined)
                  }}
                >
                  {t('cashier:payment.useNewBalance')}
                </Button>
              }
            />
          ) : null}
          {error ? <Notice tone="bad" title={error} /> : null}

          <Field
            label={t('cashier:payment.amountLabel')}
            type="number-formatted"
            autoFocus={!isWalkIn}
            disabled={isWalkIn}
            value={isWalkIn ? String(effectiveDue) : amountStr}
            onChange={(val) => {
              if (isWalkIn) return
              setAmountStr(val)
              if (error) setError(undefined)
            }}
          />

          <FieldGroup label={t('cashier:payment.methodLabel')}>
            <Choice
              ariaLabel={t('cashier:payment.methodLabel')}
              options={methodOptions}
              value={method}
              onChange={(val) => {
                setMethod(val)
                if (error) setError(undefined)
              }}
            />
          </FieldGroup>

          {waitingRequest &&
          waitingRequest.state === 'waiting' &&
          method === 'cash' ? (
            <Notice
              tone="warn"
              title={t('cashier:bill.mobileMoney.cashWhileWaiting', {
                amount: fmt(waitingRequest.amount),
              })}
            />
          ) : null}

          {isRequestMethod ? (
            !isOnline ? (
              <div className="flex flex-col gap-2">
                <Notice
                  tone="warn"
                  title={t('cashier:bill.mobileMoney.noInternet')}
                />
                <Field
                  label={t('cashier:payment.referenceLabel')}
                  placeholder={t('cashier:payment.referencePlaceholder')}
                  maxLength={120}
                  value={reference}
                  onChange={setReference}
                />
              </div>
            ) : waitingUnder10m && waitingRequest ? (
              <Notice
                tone="info"
                title={t('cashier:bill.mobileMoney.alreadyWaiting10m', {
                  amount: fmt(waitingRequest.amount),
                })}
                action={
                  onOpenWaitingRequest ? (
                    <Button
                      type="button"
                      variant="other"
                      size="sm"
                      onClick={onOpenWaitingRequest}
                    >
                      {t('cashier:bill.mobileMoney.openRequest')}
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="flex flex-col gap-2">
                {isSample ? (
                  <Notice
                    tone="warn"
                    title={t('cashier:bill.mobileMoney.testNotice')}
                  />
                ) : null}
                {waitingOver10m ? (
                  <Notice
                    tone="warn"
                    title={t('cashier:bill.mobileMoney.confirmReplace')}
                  />
                ) : null}
                <Field
                  label={t('cashier:bill.mobileMoney.phoneLabel')}
                  type="tel"
                  value={phoneStr}
                  onChange={setPhoneStr}
                />
                <div>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    onClick={() => setManualMode(true)}
                  >
                    {t('cashier:bill.mobileMoney.typeByHand')}
                  </Button>
                </div>
              </div>
            )
          ) : method === 'cash' ? (
            <div className="flex flex-col gap-2">
              <Field
                label={t('cashier:payment.cashGivenLabel')}
                type="number-formatted"
                autoFocus={isWalkIn}
                value={cashGivenStr}
                onChange={(val) => {
                  setCashGivenStr(val)
                  if (error) setError(undefined)
                }}
              />
              {changeDue !== null ? (
                <div className="flex items-center justify-between">
                  <HelpText>
                    {changeDue >= 0
                      ? t('cashier:payment.changeDue')
                      : t('cashier:payment.stillShort')}
                  </HelpText>
                  <Money
                    amount={Math.abs(changeDue)}
                    currency={currency}
                    locale={lang}
                    showCurrency
                    size="total"
                  />
                </div>
              ) : null}
            </div>
          ) : (
            <Field
              label={t('cashier:payment.referenceLabel')}
              placeholder={t('cashier:payment.referencePlaceholder')}
              maxLength={120}
              value={reference}
              onChange={setReference}
            />
          )}

          {!takenEarlier ? (
            <div>
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={() => setTakenEarlier(true)}
              >
                {t('cashier:payment.takenEarlierToggle')}
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Field
                label={t('cashier:payment.takenOnDateLabel')}
                type="date"
                value={takenDate}
                onChange={setTakenDateOverride}
              />
              <Field
                label={t('cashier:payment.takenOnTimeLabel')}
                type="time"
                value={takenTime}
                onChange={setTakenTimeOverride}
              />
            </div>
          )}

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
              loading={submitting}
              disabled={isRequestMethod && isOnline && waitingUnder10m}
              loadingLabel={t('cashier:payment.saving')}
            >
              {isRequestMethod && isOnline
                ? t('cashier:bill.mobileMoney.sendRequest')
                : t('cashier:payment.saveAndPrint')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
