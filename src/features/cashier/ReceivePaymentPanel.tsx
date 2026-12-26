import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MethodTiles } from '@/components/shared/MethodTiles'
import { ToneArea } from '@/components/shared/ToneArea'
import { WorkspacePanel } from '@/components/shared/Workspace'
import {
  ActionLink,
  IconCircleBadge,
  PanelTitle,
  SharedIcon,
  WsFieldLabel,
  WsMoneyInput,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { PaymentRecord, PaymentRequestRecord } from '@/db/types'
import { paymentMethodLabel } from '@/features/cashier/cashierFormat'
import { formatMoney } from '@/lib/money'
import { computeChangeDue } from '@/rules/cashier'

export interface ReceivePaymentSavedState {
  payment: PaymentRecord
  changeGiven: number | null
  printFailed: boolean
  isCopy?: boolean
}

export interface ReceivePaymentPanelProps {
  visitId: string
  currency: string
  lang: 'en' | 'fr'
  clinicMethods: readonly string[]
  requestMethods: readonly string[]
  isOnline: boolean
  isSample: boolean
  patientPhone?: string | null
  amountDue: number
  missingPriceCount: number
  isWalkIn: boolean
  isEmergency: boolean
  isAdmitted: boolean
  depositMode?: boolean
  waitingRequest: PaymentRequestRecord | null
  latestRequest: PaymentRequestRecord | null
  stoppedWaitingIds: readonly string[]
  checkingReq: boolean
  savedState: ReceivePaymentSavedState | null
  nextBillName: string | null
  canDispenseNow: boolean
  submitting: boolean
  cashInputRef: React.RefObject<HTMLInputElement | null>
  onSavePayment: (input: {
    amount: number
    method: string
    reference: string | null
    changeGiven: number | null
  }) => Promise<void>
  onSendMobileRequest: (input: {
    method: string
    amount: number
    phone: string
    confirmReplace: boolean
  }) => Promise<{ ok: boolean; error?: string }>
  onCheckRequest: (reqId: string) => Promise<void>
  onStopWaiting: (reqId: string) => Promise<void>
  onPrintReceiptAgain: () => void
  onNextBill: () => void
  onTakeRest: () => void
  onDispenseNow: () => void
  onPayLater: () => void
  onBackToQueue: () => void
  /** Optional header back button (used on tablet 900-1099 "Back to queue" and phone "Back to bill"). */
  headerBackLabel?: string
  onHeaderBack?: () => void
  onReturnToAdmitted?: () => void
  className?: string
}

export function ReceivePaymentPanel({
  visitId,
  currency,
  lang,
  clinicMethods,
  requestMethods,
  isOnline,
  isSample,
  patientPhone,
  amountDue,
  missingPriceCount,
  isWalkIn,
  isEmergency,
  isAdmitted,
  depositMode = false,
  waitingRequest,
  latestRequest,
  stoppedWaitingIds,
  checkingReq,
  savedState,
  nextBillName,
  canDispenseNow,
  submitting,
  cashInputRef,
  onSavePayment,
  onSendMobileRequest,
  onCheckRequest,
  onStopWaiting,
  onPrintReceiptAgain,
  onNextBill,
  onTakeRest,
  onDispenseNow,
  onPayLater,
  onBackToQueue,
  headerBackLabel,
  onHeaderBack,
  onReturnToAdmitted,
  className,
}: ReceivePaymentPanelProps) {
  const { t } = useTranslation(['cashier'])
  const effectiveDue = Math.max(0, amountDue)
  const initialBalanceRef = useRef(effectiveDue)
  const prevVisitRef = useRef(visitId)

  const [method, setMethod] = useState<string>(clinicMethods[0] ?? 'cash')
  const [partialMode, setPartialMode] = useState(false)
  const [partialAmountStr, setPartialAmountStr] = useState('')
  const [depositAmountStr, setDepositAmountStr] = useState(
    depositMode ? String(effectiveDue) : '',
  )
  const [cashReceivedStr, setCashReceivedStr] = useState('')
  const [phoneStr, setPhoneStr] = useState(patientPhone ?? '')
  const [reference, setReference] = useState('')
  const [manualMode, setManualMode] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const savedAtMsRef = useRef<number>(0)

  useEffect(() => {
    if (prevVisitRef.current === visitId) return
    prevVisitRef.current = visitId
    initialBalanceRef.current = Math.max(0, amountDue)
    setMethod(clinicMethods[0] ?? 'cash')
    setPartialMode(false)
    setPartialAmountStr('')
    setDepositAmountStr(depositMode ? String(Math.max(0, amountDue)) : '')
    setCashReceivedStr('')
    setPhoneStr(patientPhone ?? '')
    setReference('')
    setManualMode(false)
    setError(null)
  }, [visitId, amountDue, clinicMethods, patientPhone, depositMode])

  // Keep the baseline balance synced while nothing is typed yet so initial async
  // Dexie loads (0 -> real bill balance) never trigger a false remote-change lock.
  useEffect(() => {
    if (
      !savedState &&
      cashReceivedStr.trim().length === 0 &&
      partialAmountStr.trim().length === 0
    ) {
      initialBalanceRef.current = effectiveDue
    }
  }, [effectiveDue, cashReceivedStr, partialAmountStr, savedState])

  useEffect(() => {
    if (savedState) {
      savedAtMsRef.current = Date.now()
    }
  }, [savedState])

  useEffect(() => {
    if (!savedState) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat) return
      if (Date.now() - savedAtMsRef.current < 350) return
      const target = e.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'BUTTON'].includes(target.tagName)) {
        return
      }
      e.preventDefault()
      if (nextBillName) onNextBill()
      else onBackToQueue()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [savedState, nextBillName, onNextBill, onBackToQueue])

  const fmt = (v: number) => formatMoney(v, currency, lang, true)
  const fmtPlain = (v: number) => formatMoney(v, currency, lang, false)

  const hasRemoteChange =
    !depositMode &&
    !savedState &&
    (cashReceivedStr.trim().length > 0 || partialAmountStr.trim().length > 0) &&
    effectiveDue !== initialBalanceRef.current

  const targetAmount = useMemo(() => {
    if (depositMode) {
      const parsed = Number(depositAmountStr.replace(/[^\d]/g, ''))
      return depositAmountStr.trim() && Number.isFinite(parsed) ? parsed : 0
    }
    if (isWalkIn || !partialMode) return effectiveDue
    const parsed = Number(partialAmountStr.replace(/[^\d]/g, ''))
    return partialAmountStr.trim() && Number.isFinite(parsed) ? parsed : 0
  }, [
    depositMode,
    depositAmountStr,
    isWalkIn,
    partialMode,
    partialAmountStr,
    effectiveDue,
  ])

  const parsedCash = Number(cashReceivedStr.replace(/[^\d]/g, ''))
  const hasCashInput =
    cashReceivedStr.trim().length > 0 && Number.isFinite(parsedCash)
  const changeDue = hasCashInput
    ? computeChangeDue(targetAmount, parsedCash)
    : null
  const remainingAfterPartial = Math.max(0, effectiveDue - targetAmount)
  const depositCreditAfter =
    depositMode && targetAmount > effectiveDue ? targetAmount - effectiveDue : 0

  const isRequestMethod =
    requestMethods.includes(method) && !manualMode && !isEmergency

  const isWaitingActive = Boolean(
    waitingRequest && !stoppedWaitingIds.includes(waitingRequest.id),
  )

  const waitingAgeMs = waitingRequest
    ? Date.now() - Date.parse(waitingRequest.asked_at)
    : 0
  const waitingUnder10m = Boolean(
    waitingRequest && waitingAgeMs < 10 * 60 * 1000,
  )
  const waitingOver10m = Boolean(
    waitingRequest && waitingAgeMs >= 10 * 60 * 1000,
  )

  const canSubmitCash =
    !hasRemoteChange &&
    missingPriceCount === 0 &&
    targetAmount > 0 &&
    (depositMode || targetAmount <= effectiveDue) &&
    hasCashInput &&
    parsedCash >= targetAmount

  const handleCashSubmit = () => {
    if (!canSubmitCash || submitting) return
    setError(null)
    void onSavePayment({
      amount: targetAmount,
      method: 'cash',
      reference: null,
      changeGiven: computeChangeDue(targetAmount, parsedCash),
    })
  }

  const handleManualMobileSubmit = () => {
    if (
      hasRemoteChange ||
      missingPriceCount > 0 ||
      targetAmount <= 0 ||
      (!depositMode && targetAmount > effectiveDue) ||
      submitting
    ) {
      return
    }
    setError(null)
    void onSavePayment({
      amount: targetAmount,
      method,
      reference: reference.trim() || null,
      changeGiven: null,
    })
  }

  const handleSendRequest = () => {
    if (
      hasRemoteChange ||
      missingPriceCount > 0 ||
      targetAmount <= 0 ||
      waitingUnder10m ||
      submitting
    ) {
      return
    }
    if (!phoneStr.trim()) {
      setError(t('cashier:bill.mobileMoney.phoneLabel'))
      return
    }
    setError(null)
    void onSendMobileRequest({
      method,
      amount: targetAmount,
      phone: phoneStr.trim(),
      confirmReplace: waitingOver10m,
    }).then((res) => {
      if (!res.ok) setError(res.error ?? t('cashier:payment.errorMethod'))
    })
  }

  const panelClass = className
  const headerNode = (
    <div className="flex items-center justify-between gap-2">
      <PanelTitle>
        {depositMode
          ? t('cashier:ws.receiveDeposit')
          : t('cashier:ws.receivePayment')}
      </PanelTitle>
      {headerBackLabel && onHeaderBack ? (
        <ActionLink onClick={onHeaderBack}>{headerBackLabel}</ActionLink>
      ) : null}
    </div>
  )

  if (savedState) {
    const pay = savedState.payment
    const remaining = Math.max(0, effectiveDue)
    return (
      <WorkspacePanel
        slot="ws-pay"
        ariaLabel={t('cashier:ws.receivePayment')}
        className={panelClass}
        head={headerNode}
        bodyClassName="flex flex-col gap-3 p-4"
        footClassName="flex flex-col gap-2 p-4"
        foot={
          <>
            {remaining > 0 ? (
              <Button
                type="button"
                variant="main"
                size="lg"
                onClick={onTakeRest}
              >
                {t('cashier:bill.mobileMoney.takeTheRest')}
              </Button>
            ) : nextBillName ? (
              <Button
                type="button"
                variant="main"
                size="lg"
                shortcut={t('cashier:ws.enterKey')}
                onClick={onNextBill}
                className="w-full max-w-full overflow-hidden px-4"
              >
                <span className="min-w-0 truncate">
                  {t('cashier:ws.nextBillNamed', { name: nextBillName })}
                </span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="main"
                size="lg"
                onClick={onBackToQueue}
              >
                {t('cashier:ws.nextBill')}
              </Button>
            )}
            {canDispenseNow ? (
              <Button type="button" variant="other" onClick={onDispenseNow}>
                {t('cashier:payment.dispenseNow')}
              </Button>
            ) : null}
            {onReturnToAdmitted ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onReturnToAdmitted}
              >
                {t('cashier:ws.returnToAdmittedList')}
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onBackToQueue}
              >
                {t('cashier:ws.backToQueue')}
              </Button>
            )}
          </>
        }
      >
        <ToneArea tone="ok">
          <div className="flex items-start gap-2.5">
            <IconCircleBadge tone="ok" icon="check" />
            <div className="min-w-0 flex-1 flex flex-col">
              <WsText size="item" weight="semibold">
                {t('cashier:ws.paymentSaved')}
              </WsText>
              <WsText size="label" tone="quiet">
                {t('cashier:payment.receiptLabel', {
                  number: pay.receipt_number,
                })}
              </WsText>
            </div>
          </div>
          <div className="mt-2">
            <WsText size="cash" weight="bold" tone="ok" numeric>
              {fmt(pay.amount)}
            </WsText>
          </div>
          <WsText size="label" tone="quiet">
            {paymentMethodLabel(t, pay.method)} ·{' '}
            {remaining === 0
              ? t('cashier:ws.paidInFull')
              : `${t('cashier:ws.balanceRemaining')}: ${fmt(remaining)}`}
          </WsText>
        </ToneArea>

        {savedState.changeGiven !== null && savedState.changeGiven > 0 ? (
          <ToneArea tone="ok" label={t('cashier:ws.changeToGive')}>
            <div className="flex items-baseline justify-between gap-2">
              <WsText size="cash" weight="bold" tone="ok" numeric>
                {fmtPlain(savedState.changeGiven)}
              </WsText>
              <WsText tone="quiet">{currency}</WsText>
            </div>
          </ToneArea>
        ) : null}

        {savedState.printFailed ? (
          <ToneArea tone="warn">
            <div className="flex flex-col gap-0.5">
              <WsText size="item" weight="semibold" tone="warn">
                {t('cashier:ws.printerNeedsAttention')}
              </WsText>
              <WsText size="label" tone="warn">
                {t('cashier:ws.printerRetryNote')}
              </WsText>
            </div>
          </ToneArea>
        ) : null}

        <Button
          type="button"
          variant="other"
          onClick={onPrintReceiptAgain}
          className="w-full"
        >
          <SharedIcon name="printer" />
          <span>
            {savedState.printFailed
              ? t('cashier:ws.retryReceipt')
              : t('cashier:ws.printReceiptAgain')}
          </span>
        </Button>

        {!savedState.printFailed ? (
          <WsText size="label" tone="quiet" center>
            {t('cashier:ws.printRetryNote')}
          </WsText>
        ) : null}
      </WorkspacePanel>
    )
  }

  if (isWaitingActive && waitingRequest) {
    return (
      <WorkspacePanel
        slot="ws-pay"
        ariaLabel={t('cashier:ws.receivePayment')}
        className={panelClass}
        head={headerNode}
        bodyClassName="flex flex-col gap-3 p-4"
        footClassName="flex flex-col items-center gap-2 p-4"
        foot={
          <>
            <Button
              type="button"
              variant="main"
              size="lg"
              onClick={onBackToQueue}
              className="w-full"
            >
              {t('cashier:ws.backToQueue')}
            </Button>
            <WsText size="label" tone="quiet">
              {t('cashier:ws.requestPendingNoReceipt')}
            </WsText>
          </>
        }
      >
        <ToneArea tone="main" label={t('cashier:ws.requestedAmount')}>
          <WsText size="amount" weight="bold" tone="main" numeric>
            {fmt(waitingRequest.amount)}
          </WsText>
        </ToneArea>

        <ToneArea tone="warn">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <SharedIcon name="clock" />
              <WsText size="item" weight="semibold" tone="warn">
                {t('cashier:ws.waitingForPhoneApproval')}
              </WsText>
            </div>
            <WsText>
              {paymentMethodLabel(t, waitingRequest.method)} ·{' '}
              {waitingRequest.phone_masked}
            </WsText>
            <WsText size="label" weight="semibold" tone="warn">
              {t('cashier:ws.notYetPaid')}
            </WsText>
          </div>
        </ToneArea>

        <WsText tone="quiet">{t('cashier:ws.requestRemainsVisible')}</WsText>

        <Button
          type="button"
          variant="other"
          loading={checkingReq}
          onClick={() => void onCheckRequest(waitingRequest.id)}
          className="w-full"
        >
          {t('cashier:ws.checkStatus')}
        </Button>

        <ActionLink
          tone="danger"
          onClick={() => void onStopWaiting(waitingRequest.id)}
          className="self-center"
        >
          {t('cashier:bill.mobileMoney.stopWaiting')}
        </ActionLink>
      </WorkspacePanel>
    )
  }

  if (missingPriceCount > 0) {
    return (
      <WorkspacePanel
        slot="ws-pay"
        ariaLabel={t('cashier:ws.receivePayment')}
        className={panelClass}
        head={headerNode}
        bodyClassName="flex flex-col gap-3 p-4"
      >
        <ToneArea tone="warn">
          <div className="flex items-start gap-2">
            <SharedIcon name="alert-triangle" />
            <div className="flex flex-col gap-1">
              <WsText size="item" weight="semibold" tone="warn">
                {t('cashier:status.price_needed')}
              </WsText>
              <WsText tone="warn">{t('cashier:queue.priceMissingHelp')}</WsText>
            </div>
          </div>
        </ToneArea>
      </WorkspacePanel>
    )
  }

  if (effectiveDue <= 0 && !depositMode && !isAdmitted) {
    return (
      <WorkspacePanel
        slot="ws-pay"
        ariaLabel={t('cashier:ws.receivePayment')}
        className={panelClass}
        head={headerNode}
        bodyClassName="flex flex-col gap-3 p-4"
        footClassName="flex flex-col gap-2 p-4"
        foot={
          nextBillName ? (
            <Button
              type="button"
              variant="main"
              size="lg"
              onClick={onNextBill}
              className="w-full max-w-full overflow-hidden px-4"
            >
              <span className="min-w-0 truncate">
                {t('cashier:ws.nextBillNamed', { name: nextBillName })}
              </span>
            </Button>
          ) : (
            <Button type="button" variant="other" onClick={onBackToQueue}>
              {t('cashier:ws.backToQueue')}
            </Button>
          )
        }
      >
        <ToneArea tone="ok" label={t('cashier:status.paid')}>
          <div className="flex flex-col gap-1">
            <WsText size="cash" weight="bold" tone="ok" numeric>
              {fmt(0)}
            </WsText>
            <WsText size="label" tone="quiet">
              {t('cashier:queue.paidHelp')}
            </WsText>
          </div>
        </ToneArea>
      </WorkspacePanel>
    )
  }

  return (
    <WorkspacePanel
      slot="ws-pay"
      ariaLabel={t('cashier:ws.receivePayment')}
      className={panelClass}
      head={headerNode}
      bodyClassName="flex flex-col gap-3 p-4"
      footClassName="flex flex-col gap-2 px-4 py-3"
      foot={
        <>
          {isRequestMethod && isOnline ? (
            <Button
              type="button"
              variant="main"
              size="lg"
              loading={submitting}
              disabled={hasRemoteChange || waitingUnder10m || targetAmount <= 0}
              onClick={handleSendRequest}
              className="w-full"
            >
              {t('cashier:bill.mobileMoney.sendRequest')}
            </Button>
          ) : method === 'cash' ? (
            <Button
              type="button"
              variant="main"
              size="lg"
              shortcut={t('cashier:ws.enterKey')}
              loading={submitting}
              disabled={!canSubmitCash}
              onClick={handleCashSubmit}
              className="w-full"
            >
              <SharedIcon name="check" />
              <span>{t('cashier:ws.takePaymentAndPrint')}</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="main"
              size="lg"
              loading={submitting}
              disabled={
                hasRemoteChange ||
                targetAmount <= 0 ||
                (!depositMode && targetAmount > effectiveDue)
              }
              onClick={handleManualMobileSubmit}
              className="w-full"
            >
              {t('cashier:ws.recordVerifiedPayment')}
            </Button>
          )}

          {depositMode && onReturnToAdmitted ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onReturnToAdmitted}
              className="w-full"
            >
              {t('cashier:ws.returnToAdmittedList')}
            </Button>
          ) : partialMode ? (
            <ActionLink
              onClick={() => {
                setPartialMode(false)
                setPartialAmountStr('')
              }}
              className="self-center"
            >
              {t('cashier:ws.returnToFullPayment')}
            </ActionLink>
          ) : !isWalkIn ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onPayLater}
              className="w-full"
            >
              <SharedIcon name="clock" />
              <span>{t('cashier:ws.payLater')}</span>
            </Button>
          ) : null}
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

      {hasRemoteChange ? (
        <ToneArea tone="warn" compact>
          <div className="flex flex-col gap-1">
            <WsText weight="semibold" tone="warn">
              {t('cashier:payment.remoteBalanceChanged', {
                balance: fmt(effectiveDue),
              })}
            </WsText>
            <WsText size="label" tone="warn">
              {t('cashier:payment.remoteBalanceKept')}
            </WsText>
            <div>
              <Button
                type="button"
                variant="other"
                size="sm"
                onClick={() => {
                  initialBalanceRef.current = effectiveDue
                  setPartialAmountStr('')
                  setError(null)
                }}
              >
                {t('cashier:payment.useNewBalance')}
              </Button>
            </div>
          </div>
        </ToneArea>
      ) : null}

      {latestRequest &&
      latestRequest.state !== 'waiting' &&
      latestRequest.state !== 'paid' ? (
        <ToneArea tone="warn" compact>
          <WsText size="label" tone="warn">
            {latestRequest.state === 'refused'
              ? t('cashier:bill.mobileMoney.answerRefused')
              : latestRequest.reason === 'not_enough_money'
                ? t('cashier:bill.mobileMoney.answerNotEnough')
                : t('cashier:bill.mobileMoney.answerNotPossible')}
          </WsText>
        </ToneArea>
      ) : null}

      <ToneArea
        tone="main"
        label={
          partialMode
            ? t('cashier:ws.outstandingBalance')
            : t('cashier:ws.amountDue')
        }
      >
        <div className="flex items-baseline gap-2">
          <WsText size="amount" weight="bold" tone="main" numeric>
            {fmtPlain(effectiveDue)}
          </WsText>
          <WsText tone="quiet">{currency}</WsText>
        </div>
      </ToneArea>

      {depositMode ? (
        <div className="flex flex-col gap-1">
          <WsFieldLabel>{t('cashier:ws.depositAmount')}</WsFieldLabel>
          <WsMoneyInput
            ariaLabel={t('cashier:ws.depositAmount')}
            value={depositAmountStr}
            suffix={currency}
            selectOnFocus
            onChange={setDepositAmountStr}
          />
          {depositCreditAfter > 0 ? (
            <ToneArea
              tone="ok"
              compact
              label={t('cashier:ws.depositCreditAfter')}
            >
              <WsText size="item" weight="bold" tone="ok" numeric>
                {fmt(depositCreditAfter)}
              </WsText>
            </ToneArea>
          ) : null}
        </div>
      ) : partialMode && !isWalkIn ? (
        <div className="flex flex-col gap-1">
          <WsFieldLabel>{t('cashier:ws.amountToPayNow')}</WsFieldLabel>
          <WsMoneyInput
            ariaLabel={t('cashier:ws.amountToPayNow')}
            value={partialAmountStr}
            suffix={currency}
            size="item"
            autoFocus
            onChange={setPartialAmountStr}
          />
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <WsFieldLabel>{t('cashier:payment.methodLabel')}</WsFieldLabel>
        <MethodTiles
          ariaLabel={t('cashier:payment.methodLabel')}
          value={method}
          onChange={(val) => {
            setMethod(val)
            setManualMode(false)
            setError(null)
          }}
          options={clinicMethods.map((m) => ({
            value: m,
            label: paymentMethodLabel(t, m),
            icon: (
              <SharedIcon name={m === 'cash' ? 'banknote' : 'smartphone'} />
            ),
          }))}
        />
      </div>

      {waitingRequest && method === 'cash' ? (
        <ToneArea tone="warn" compact>
          <WsText size="label" tone="warn">
            {t('cashier:bill.mobileMoney.cashWhileWaiting', {
              amount: fmt(waitingRequest.amount),
            })}
          </WsText>
        </ToneArea>
      ) : null}

      {error ? (
        <ToneArea tone="bad" compact>
          <WsText size="label" weight="medium" tone="bad">
            {error}
          </WsText>
        </ToneArea>
      ) : null}

      {method === 'cash' ? (
        <>
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <WsFieldLabel>{t('cashier:ws.cashReceived')}</WsFieldLabel>
              <ActionLink
                size="label"
                onClick={() => {
                  setCashReceivedStr(String(targetAmount))
                  cashInputRef.current?.focus()
                }}
              >
                {t('cashier:ws.useExactAmount')}
              </ActionLink>
            </div>
            <WsMoneyInput
              ref={cashInputRef}
              ariaLabel={t('cashier:ws.cashReceived')}
              value={cashReceivedStr}
              suffix={currency}
              onChange={(digits) => {
                setCashReceivedStr(digits)
                setError(null)
              }}
              onEnter={handleCashSubmit}
            />
          </div>

          {changeDue !== null ? (
            changeDue >= 0 ? (
              <ToneArea tone="ok" compact label={t('cashier:ws.changeToGive')}>
                <div className="flex items-baseline justify-between gap-2">
                  <WsText size="cash" weight="bold" tone="ok" numeric>
                    {fmtPlain(changeDue)}
                  </WsText>
                  <WsText tone="quiet">{currency}</WsText>
                </div>
              </ToneArea>
            ) : (
              <ToneArea tone="warn" compact label={t('cashier:ws.stillShort')}>
                <WsText size="cash" weight="bold" tone="warn" numeric>
                  {fmt(Math.abs(changeDue))}
                </WsText>
              </ToneArea>
            )
          ) : null}

          {partialMode && !isWalkIn ? (
            <div className="flex items-center justify-between">
              <WsText tone="quiet">
                {t('cashier:ws.remainingAfterPayment')}
              </WsText>
              <WsText weight="semibold" numeric>
                {fmt(remainingAfterPartial)}
              </WsText>
            </div>
          ) : !isWalkIn && !depositMode ? (
            <ActionLink
              onClick={() => {
                setPartialMode(true)
                setPartialAmountStr(String(Math.max(0, effectiveDue)))
              }}
              className="self-start"
            >
              {t('cashier:ws.partialPayment')}
            </ActionLink>
          ) : null}
        </>
      ) : isRequestMethod && !isOnline ? (
        <div className="flex flex-col gap-3">
          <ToneArea tone="warn" compact>
            <div className="flex flex-col gap-0.5">
              <WsText weight="semibold" tone="warn">
                {t('cashier:ws.noActivePaymentRequest')}
              </WsText>
              <WsText size="label" tone="warn">
                {t('cashier:ws.reconnectToSend')}
              </WsText>
            </div>
          </ToneArea>
          <div className="flex flex-col gap-1">
            <WsFieldLabel>{t('cashier:ws.transactionReference')}</WsFieldLabel>
            <WsTextInput
              ariaLabel={t('cashier:ws.transactionReference')}
              value={reference}
              maxLength={120}
              placeholder={t('cashier:ws.referencePlaceholder')}
              onChange={setReference}
            />
          </div>
          <Button
            type="button"
            variant="other"
            onClick={() => {
              setMethod('cash')
              setError(null)
            }}
            className="w-full"
          >
            {t('cashier:ws.switchToCash')}
          </Button>
        </div>
      ) : isRequestMethod ? (
        <div className="flex flex-col gap-2">
          {isSample ? (
            <ToneArea tone="warn" compact>
              <WsText size="label" weight="medium" tone="warn">
                {t('cashier:bill.mobileMoney.testNotice')}
              </WsText>
            </ToneArea>
          ) : null}
          {waitingOver10m ? (
            <ToneArea tone="warn" compact>
              <WsText size="label" tone="warn">
                {t('cashier:bill.mobileMoney.confirmReplace')}
              </WsText>
            </ToneArea>
          ) : null}
          <div className="flex flex-col gap-1">
            <WsFieldLabel>
              {t('cashier:bill.mobileMoney.phoneLabel')}
            </WsFieldLabel>
            <WsTextInput
              type="tel"
              ariaLabel={t('cashier:bill.mobileMoney.phoneLabel')}
              value={phoneStr}
              focusedBorder
              onChange={(val) => {
                setPhoneStr(val)
                setError(null)
              }}
            />
            <WsText size="label" tone="quiet">
              {t('cashier:ws.useDifferentNumber')}
            </WsText>
          </div>
          <ActionLink
            onClick={() => setManualMode(true)}
            className="self-start"
          >
            {t('cashier:ws.alreadyPaidRecordRef')}
          </ActionLink>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <WsFieldLabel>{t('cashier:ws.transactionReference')}</WsFieldLabel>
          <WsTextInput
            ariaLabel={t('cashier:ws.transactionReference')}
            value={reference}
            maxLength={120}
            placeholder={t('cashier:ws.referencePlaceholder')}
            onChange={setReference}
          />
        </div>
      )}
    </WorkspacePanel>
  )
}
