import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MethodTiles } from '@/components/shared/MethodTiles'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  ActionLink,
  SharedIcon,
  WsFieldLabel,
  WsMoneyInput,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { PaymentRequestRecord } from '@/db/types'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import {
  PaymentPanelFrame,
  type PaymentPanelFrameProps,
} from '@/features/cashier/PaymentPanelFrame'
import { formatMoney } from '@/lib/money'
import { paymentRequestAge, planPayment } from '@/rules/cashier'

export interface PaymentFormActions {
  onSave: (input: {
    amount: number
    method: string
    reference: string | null
    changeGiven: number | null
  }) => Promise<void>
  onSendRequest: (input: {
    method: string
    amount: number
    phone: string
    confirmReplace: boolean
  }) => Promise<{ ok: boolean; error?: string }>
  onCheckRequest: () => void
  onPayLater: () => void
  onReturnToAdmitted?: () => void
}

export interface PaymentFormProps
  extends PaymentPanelFrameProps, PaymentFormActions {
  currency: string
  clinicMethods: readonly string[]
  /** Methods that can send a request to a phone. */
  requestMethods: readonly string[]
  isOnline: boolean
  isSample: boolean
  patientPhone: string | null
  balance: number
  isWalkIn: boolean
  isEmergency: boolean
  /** In a bed: may pay ahead, the rest stays as a deposit. */
  isAdmitted: boolean
  /** Opened to take a deposit. */
  depositMode: boolean
  /** Still open at the phone although nobody waits for it here. */
  waitingRequest: PaymentRequestRecord | null
  latestRequest: PaymentRequestRecord | null
  checkingRequest: boolean
  submitting: boolean
  cashInputRef: React.RefObject<HTMLInputElement | null>
}

const digitsToNumber = (digits: string): number | null =>
  digits.trim() ? Number(digits) : null

/** Amount, method and cash for the chosen bill. Nothing is saved by itself. */
export function PaymentForm({
  currency,
  clinicMethods,
  requestMethods,
  isOnline,
  isSample,
  patientPhone,
  balance,
  isWalkIn,
  isEmergency,
  isAdmitted,
  depositMode,
  waitingRequest,
  latestRequest,
  checkingRequest,
  submitting,
  cashInputRef,
  onSave,
  onSendRequest,
  onCheckRequest,
  onPayLater,
  onReturnToAdmitted,
  ...frame
}: PaymentFormProps) {
  const { t, i18n } = useTranslation(['cashier', 'patients'])
  const lang = i18n.language
  const due = Math.max(0, balance)
  const deposit = depositMode || (isAdmitted && due === 0)

  const [method, setMethod] = useState(clinicMethods[0] ?? 'cash')
  const [ownAmount, setOwnAmount] = useState(false)
  const [amountDigits, setAmountDigits] = useState<string | null>(null)
  const [cashDigits, setCashDigits] = useState('')
  const [phone, setPhone] = useState<string | null>(null)
  const [reference, setReference] = useState('')
  const [byHand, setByHand] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Balance the typed numbers belong to; empty until something is typed. */
  const [typedFor, setTypedFor] = useState<number | null>(null)

  const withAmount = !isWalkIn && (deposit || ownAmount)
  const amountText = amountDigits ?? (due > 0 ? String(due) : '')
  const phoneText = phone ?? patientPhone ?? ''
  const plan = planPayment({
    balance: due,
    typedAmount: withAmount ? (digitsToNumber(amountText) ?? 0) : null,
    cashReceived: method === 'cash' ? digitsToNumber(cashDigits) : null,
    mayPayAhead: isAdmitted,
  })
  const balanceMoved = typedFor !== null && typedFor !== due

  const canRequest = requestMethods.includes(method) && !isEmergency
  const requesting = canRequest && isOnline && !byHand
  const age = waitingRequest
    ? paymentRequestAge(waitingRequest.asked_at, new Date())
    : null
  const ready = !submitting && !balanceMoved && plan.problem === null
  const canTakeCash = ready && plan.change !== null && plan.change >= 0

  const fmt = (value: number) => formatMoney(value, currency, lang, true)
  const plain = (value: number) => formatMoney(value, currency, lang, false)

  const typed = () => {
    setError(null)
    setTypedFor((prev) => prev ?? due)
  }
  const chooseMethod = (next: string) => {
    setMethod(next)
    setByHand(false)
    setError(null)
  }

  const takeCash = () => {
    if (!canTakeCash) return
    void onSave({
      amount: plan.amount,
      method: 'cash',
      reference: null,
      changeGiven: plan.change,
    })
  }
  const recordByHand = () => {
    if (!ready) return
    void onSave({
      amount: plan.amount,
      method,
      reference: reference.trim() || null,
      changeGiven: null,
    })
  }
  const sendRequest = () => {
    if (!ready || (age && !age.mayReplace)) return
    if (!phoneText.trim()) {
      setError(t('cashier:ws.phoneMissing'))
      return
    }
    setError(null)
    void onSendRequest({
      method,
      amount: plan.amount,
      phone: phoneText.trim(),
      confirmReplace: Boolean(age?.mayReplace),
    }).then((result) => {
      if (!result.ok) {
        setError(
          result.error ?? t('cashier:bill.mobileMoney.errors.request_failed'),
        )
      }
    })
  }

  const answer =
    latestRequest &&
    latestRequest.state !== 'waiting' &&
    latestRequest.state !== 'paid'
      ? latestRequest.state === 'refused'
        ? t('cashier:bill.mobileMoney.answerRefused')
        : latestRequest.state === 'no_answer'
          ? t('cashier:bill.mobileMoney.answerNoAnswer')
          : latestRequest.reason === 'not_enough_money'
            ? t('cashier:bill.mobileMoney.answerNotEnough')
            : latestRequest.reason === 'no_account'
              ? t('cashier:bill.mobileMoney.answerNoAccount')
              : t('cashier:bill.mobileMoney.answerNotPossible')
      : null

  const mainButton =
    method === 'cash' ? (
      <Button
        type="button"
        variant="main"
        size="lg"
        shortcut={t('cashier:ws.enterKey')}
        loading={submitting}
        disabled={!canTakeCash}
        onClick={takeCash}
        className="w-full"
      >
        <SharedIcon name="check" className="mr-auto ml-5" />
        <span>
          {t(
            deposit
              ? 'cashier:ws.recordDepositAndPrint'
              : 'cashier:ws.takePaymentAndPrint',
          )}
        </span>
      </Button>
    ) : requesting ? (
      <Button
        type="button"
        variant="main"
        size="lg"
        loading={submitting}
        disabled={!ready || Boolean(age && !age.mayReplace)}
        onClick={sendRequest}
        className="w-full"
      >
        {t('cashier:bill.mobileMoney.sendRequest')}
      </Button>
    ) : (
      <Button
        type="button"
        variant="main"
        size="lg"
        loading={submitting}
        disabled={!ready}
        onClick={recordByHand}
        className="w-full"
      >
        {t('cashier:ws.recordVerifiedPayment')}
      </Button>
    )

  const secondAction = onReturnToAdmitted ? (
    <ActionLink onClick={onReturnToAdmitted}>
      {t('cashier:ws.returnToAdmittedList')}
    </ActionLink>
  ) : ownAmount ? (
    <ActionLink
      onClick={() => {
        setOwnAmount(false)
        setAmountDigits(null)
      }}
    >
      {t('cashier:ws.returnToFullPayment')}
    </ActionLink>
  ) : method !== 'cash' ? (
    <ActionLink onClick={() => chooseMethod('cash')}>
      {t('cashier:ws.switchToCash')}
    </ActionLink>
  ) : !isWalkIn ? (
    <Button type="button" variant="ghost" size="sm" onClick={onPayLater}>
      <SharedIcon name="clock" />
      <span>{t('cashier:ws.payLater')}</span>
    </Button>
  ) : null

  return (
    <PaymentPanelFrame
      {...frame}
      title={deposit ? t('cashier:ws.receiveDeposit') : undefined}
      foot={
        <>
          {mainButton}
          {secondAction}
        </>
      }
    >
      {isEmergency ? (
        <ToneArea tone="warn" compact>
          <WsText size="label" weight="medium" tone="warn">
            {t('cashier:bill.emergencyCheckReminder')}
          </WsText>
        </ToneArea>
      ) : null}

      {balanceMoved ? (
        <ToneArea tone="warn" compact>
          <div className="flex flex-col items-start gap-1">
            <WsText weight="semibold" tone="warn">
              {t('cashier:payment.remoteBalanceChanged', { balance: fmt(due) })}
            </WsText>
            <WsText size="label" tone="warn">
              {t('cashier:payment.remoteBalanceKept')}
            </WsText>
            <Button
              type="button"
              variant="other"
              size="sm"
              onClick={() => {
                setTypedFor(due)
                setAmountDigits(null)
              }}
            >
              {t('cashier:payment.useNewBalance')}
            </Button>
          </div>
        </ToneArea>
      ) : null}

      {waitingRequest ? (
        <ToneArea tone="warn" compact>
          <div className="flex flex-col items-start gap-1">
            <WsText size="label" tone="warn">
              {t('cashier:bill.mobileMoney.stoppedWaiting')}
            </WsText>
            <WsText size="label" weight="semibold" tone="warn">
              {t(
                method === 'cash'
                  ? 'cashier:bill.mobileMoney.cashWhileWaiting'
                  : age?.mayReplace
                    ? 'cashier:bill.mobileMoney.confirmReplace'
                    : 'cashier:bill.mobileMoney.alreadyWaiting10m',
                { amount: fmt(waitingRequest.amount) },
              )}
            </WsText>
            <Button
              type="button"
              variant="other"
              size="sm"
              loading={checkingRequest}
              onClick={onCheckRequest}
            >
              {t('cashier:bill.mobileMoney.checkAgain')}
            </Button>
          </div>
        </ToneArea>
      ) : answer ? (
        <ToneArea tone="warn" compact>
          <WsText size="label" weight="semibold" tone="warn">
            {answer}
          </WsText>
        </ToneArea>
      ) : null}

      <ToneArea
        tone="main"
        label={
          ownAmount
            ? t('cashier:ws.outstandingBalance')
            : deposit
              ? t('patients:admittedWs.currentBalance')
              : t('cashier:ws.amountDue')
        }
      >
        <div className="flex items-baseline gap-4">
          <WsText size="amount" weight="bold" tone="main" numeric>
            {plain(due)}
          </WsText>
          <WsText size="item" weight="semibold" tone="quiet">
            {currency}
          </WsText>
        </div>
      </ToneArea>

      {withAmount ? (
        <div className="flex flex-col gap-1.5">
          <WsFieldLabel>
            {t(
              deposit
                ? 'cashier:ws.depositAmount'
                : 'cashier:ws.amountToPayNow',
            )}
          </WsFieldLabel>
          <WsMoneyInput
            ariaLabel={t(
              deposit
                ? 'cashier:ws.depositAmount'
                : 'cashier:ws.amountToPayNow',
            )}
            value={amountText}
            suffix={currency}
            size="item"
            autoFocus
            onChange={(digits) => {
              typed()
              setAmountDigits(digits)
            }}
          />
          {plan.problem === 'above_balance' ? (
            <WsText size="label" weight="bold" tone="bad">
              {t('cashier:payment.errorExceedsBalance', { balance: fmt(due) })}
            </WsText>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-3">
        <WsFieldLabel>{t('cashier:payment.methodLabel')}</WsFieldLabel>
        <MethodTiles
          ariaLabel={t('cashier:payment.methodLabel')}
          value={method}
          onChange={chooseMethod}
          options={clinicMethods.map((m) => ({
            value: m,
            label: paymentMethodLabel(t, m),
            icon:
              method === 'cash' && !withAmount ? (
                <SharedIcon name={m === 'cash' ? 'banknote' : 'smartphone'} />
              ) : undefined,
          }))}
        />
      </div>

      {error ? (
        <ToneArea tone="bad" compact>
          <WsText size="label" weight="medium" tone="bad">
            {error}
          </WsText>
        </ToneArea>
      ) : null}

      {method === 'cash' ? (
        <>
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <WsFieldLabel>{t('cashier:ws.cashReceived')}</WsFieldLabel>
              <ActionLink
                size="label"
                onClick={() => {
                  typed()
                  setCashDigits(String(plan.amount))
                  cashInputRef.current?.focus()
                }}
              >
                {t('cashier:ws.useExactAmount')}
              </ActionLink>
            </div>
            <WsMoneyInput
              ref={cashInputRef}
              ariaLabel={t('cashier:ws.cashReceived')}
              value={cashDigits}
              suffix={currency}
              onChange={(digits) => {
                typed()
                setCashDigits(digits)
              }}
              onEnter={takeCash}
            />
          </div>
          {plan.change !== null ? (
            <ToneArea
              tone={plan.change >= 0 ? 'ok' : 'warn'}
              compact
              label={t(
                plan.change >= 0
                  ? 'cashier:ws.changeToGive'
                  : 'cashier:ws.stillShort',
              )}
            >
              <div className="flex items-baseline justify-between gap-2">
                <WsText
                  size="cash"
                  weight="bold"
                  tone={plan.change >= 0 ? 'ok' : 'warn'}
                  numeric
                >
                  {plain(Math.abs(plan.change))}
                </WsText>
                <WsText
                  weight="semibold"
                  tone={plan.change >= 0 ? 'ok' : 'warn'}
                >
                  {currency}
                </WsText>
              </div>
            </ToneArea>
          ) : null}
        </>
      ) : requesting ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <WsFieldLabel>
              {t('cashier:bill.mobileMoney.phoneLabel')}
            </WsFieldLabel>
            <WsTextInput
              type="tel"
              ariaLabel={t('cashier:bill.mobileMoney.phoneLabel')}
              value={phoneText}
              focusedBorder
              onChange={(value) => {
                setPhone(value)
                setError(null)
              }}
            />
            <WsText size="label" tone="quiet">
              {t('cashier:ws.useDifferentNumber')}
            </WsText>
          </div>
          <ActionLink onClick={() => setByHand(true)} className="self-start">
            {t('cashier:ws.alreadyPaidRecordRef')}
          </ActionLink>
          {isSample ? (
            <WsText size="label" weight="semibold" tone="warn">
              {t('cashier:bill.mobileMoney.testNotice')}
            </WsText>
          ) : null}
        </div>
      ) : (
        <>
          {canRequest ? (
            <ToneArea tone="warn">
              <div className="flex flex-col items-start gap-1.5">
                <WsText weight="bold" tone="warn">
                  {t('cashier:ws.noActivePaymentRequest')}
                </WsText>
                {isOnline ? (
                  <ActionLink onClick={() => setByHand(false)}>
                    {t('cashier:bill.mobileMoney.sendRequest')}
                  </ActionLink>
                ) : (
                  <WsText tone="warn">{t('cashier:ws.reconnectToSend')}</WsText>
                )}
              </div>
            </ToneArea>
          ) : null}
          <div className="flex flex-col gap-1.5">
            {canRequest ? (
              <WsFieldLabel>
                {t('cashier:ws.alreadyPaidExternally')}
              </WsFieldLabel>
            ) : null}
            <WsFieldLabel>{t('cashier:ws.transactionReference')}</WsFieldLabel>
            <WsTextInput
              ariaLabel={t('cashier:ws.transactionReference')}
              value={reference}
              maxLength={120}
              placeholder={t('cashier:ws.referencePlaceholder')}
              onChange={setReference}
            />
          </div>
        </>
      )}

      {withAmount && plan.problem === null ? (
        <div className="flex flex-col gap-1.5">
          <WsText tone="quiet">
            {t(
              plan.balanceAfter < 0
                ? 'cashier:ws.depositCreditAfter'
                : 'cashier:ws.remainingAfterPayment',
            )}
          </WsText>
          <WsText size="sum" weight="bold" numeric>
            {fmt(Math.abs(plan.balanceAfter))}
          </WsText>
        </div>
      ) : !withAmount && !isWalkIn && method === 'cash' ? (
        <ActionLink onClick={() => setOwnAmount(true)} className="self-start">
          <span className="flex items-center gap-2">
            <SharedIcon name="plus" />
            {t('cashier:ws.partialPayment')}
          </span>
        </ActionLink>
      ) : null}
    </PaymentPanelFrame>
  )
}
