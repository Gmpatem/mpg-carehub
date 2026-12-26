import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { formatMoney } from '@/lib/money'

export interface PaperHeaderInfo {
  hospitalName: string
  address?: string | null
  phone?: string | null
  footer?: string | null
  isTestData?: boolean
  isCopy?: boolean
}

export interface PaperBillLine {
  id: string
  name: string
  unitLabel: string
  unitSize?: number
  quantity: number
  unitPrice: number | null
  amount: number | null
  cancelled?: boolean
  isRoom?: boolean
  isProduct?: boolean
}

function formatPaperUnitSuffix(line: PaperBillLine): string {
  if (line.isRoom || !line.isProduct) return ''
  const unit = line.unitLabel.trim()
  const size = line.unitSize ?? 1
  if (size > 1) {
    return /\d/.test(unit) ? ` (${unit})` : ` (${unit} ${size})`
  }
  if (!unit || /^(piece|pièce|unit|unité)$/i.test(unit)) return ''
  return ` (${unit})`
}

export interface ReceiptPaperProps {
  header: PaperHeaderInfo
  title: string
  receiptNumber?: string
  originalReceiptNumber?: string
  visitNumber?: string
  patientLabel?: string
  patientNumber?: string | null
  dateLabel: string
  cashierName: string
  currency: string
  methodLabel?: string
  reference?: string | null
  reason?: string | null
  amountLabel?: string
  amount?: number
  paidBefore?: number
  total?: number
  paid?: number
  balance?: number
  isRefundSlip?: boolean
  isClosingSummary?: boolean
  items?: readonly PaperBillLine[]
  notFinalNote?: boolean
  closingRows?: ReadonlyArray<{
    methodLabel: string
    received: number
    refunds: number
    expected: number
    paymentCount?: number
    refundCount?: number
  }>
  correctionsRows?: ReadonlyArray<{
    methodLabel: string
    amount: number
  }>
  /** All methods together, refunds taken off. */
  netCollections?: number
  countedCash?: number
  expectedCash?: number
  difference?: number
  note?: string | null
  computerLabel?: string
  periodLabel?: string
  showHandoverLines?: boolean
  receivedByName?: string | null
  receivedAtLabel?: string | null
  receivedAmount?: number | null
}

export function ReceiptPaper({
  header,
  title,
  receiptNumber,
  originalReceiptNumber,
  visitNumber,
  patientLabel,
  patientNumber,
  dateLabel,
  cashierName,
  currency,
  methodLabel,
  reference,
  reason,
  amountLabel,
  amount,
  paidBefore,
  total,
  paid,
  balance,
  isRefundSlip,
  isClosingSummary,
  items,
  notFinalNote,
  closingRows,
  correctionsRows,
  netCollections,
  countedCash,
  expectedCash,
  difference,
  note,
  computerLabel,
  periodLabel,
  showHandoverLines,
  receivedByName,
  receivedAtLabel,
  receivedAmount,
}: ReceiptPaperProps) {
  const { t, i18n } = useTranslation('cashier')
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const fmt = (v: number) => formatMoney(v, currency, lang)
  const isShortCopy = Boolean(
    header.isCopy && !isClosingSummary && !isRefundSlip && !items,
  )

  // Money handed over, without the payments of the shift.
  const isHandoverSlip = Boolean(
    isClosingSummary && !closingRows && typeof receivedAmount === 'number',
  )

  return (
    <div className="paper-receipt" data-testid="paper-receipt">
      {header.isTestData ? (
        <div className="paper-receipt-banner">{t('paper.testData')}</div>
      ) : null}
      <div className="paper-receipt-center">
        <div className="font-bold">{header.hospitalName}</div>
        {header.address ? <div>{header.address}</div> : null}
        {header.phone ? <div>{header.phone}</div> : null}
      </div>
      <hr className="paper-receipt-rule" />
      <div
        className={cn(
          'paper-receipt-center font-semibold',
          isClosingSummary && 'uppercase',
        )}
      >
        {receiptNumber && !isClosingSummary && !isRefundSlip
          ? `${title} ${receiptNumber}`
          : receiptNumber && isRefundSlip
            ? `${title} ${receiptNumber}`
            : title}
      </div>
      {header.isCopy ? (
        <div className="paper-receipt-banner">{t('paper.copy')}</div>
      ) : null}
      {notFinalNote ? (
        <div className="paper-receipt-center font-semibold">
          {t('paper.notFinalBill')}
        </div>
      ) : null}
      <hr className="paper-receipt-rule" />
      <div className="space-y-0.5">
        {isClosingSummary ? (
          <>
            <div className="paper-receipt-row">
              <span>{t('paper.cashier')}</span>
              <span>{cashierName}</span>
            </div>
            {computerLabel ? (
              <div className="paper-receipt-row">
                <span>{t('paper.computer')}</span>
                <span>{computerLabel}</span>
              </div>
            ) : null}
            <div className="paper-receipt-row">
              <span>{t('paper.closed')}</span>
              <span>{dateLabel}</span>
            </div>
            {periodLabel ? (
              <div className="paper-receipt-row">
                <span>{t('paper.period')}</span>
                <span>{periodLabel}</span>
              </div>
            ) : null}
          </>
        ) : isShortCopy ? (
          <>
            {patientLabel ? (
              <div className="paper-receipt-row">
                <span>{t('paper.patient')}</span>
                <span>{patientLabel}</span>
              </div>
            ) : null}
            <div className="paper-receipt-row">
              <span>{t('paper.date')}</span>
              <span>{dateLabel}</span>
            </div>
          </>
        ) : (
          <>
            {isRefundSlip && originalReceiptNumber ? (
              <div className="paper-receipt-row">
                <span>{t('paper.receipt')}</span>
                <span className="font-semibold">{originalReceiptNumber}</span>
              </div>
            ) : null}
            {patientLabel ? (
              <div className="paper-receipt-row">
                <span>{t('paper.patient')}</span>
                <span>{patientLabel}</span>
              </div>
            ) : null}
            {!isRefundSlip && patientNumber ? (
              <div className="paper-receipt-row">
                <span>{t('paper.patientNumber')}</span>
                <span>{patientNumber}</span>
              </div>
            ) : null}
            {!isRefundSlip && visitNumber ? (
              <div className="paper-receipt-row">
                <span>{t('paper.visit')}</span>
                <span>{visitNumber}</span>
              </div>
            ) : null}
            <div className="paper-receipt-row">
              <span>{t('paper.date')}</span>
              <span>{dateLabel}</span>
            </div>
            <div className="paper-receipt-row">
              <span>{t('paper.cashier')}</span>
              <span>{cashierName}</span>
            </div>
          </>
        )}
      </div>

      {!isShortCopy && items && items.length > 0 ? (
        <>
          <hr className="paper-receipt-rule" />
          <table className="paper-receipt-items">
            <thead>
              <tr>
                <th>{t('columns.item')}</th>
                <th className="paper-num">{t('columns.qty')}</th>
                <th className="paper-num">{t('columns.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((line) => (
                <tr key={line.id}>
                  <td>
                    {line.name}
                    {formatPaperUnitSuffix(line)}
                    {!line.isRoom && line.quantity > 1
                      ? ` × ${line.quantity}`
                      : ''}
                    {line.cancelled ? ` (${t('status.cancelled')})` : ''}
                  </td>
                  <td className="paper-num">{line.quantity}</td>
                  <td className="paper-num">
                    {line.amount === null
                      ? t('status.price_needed')
                      : fmt(line.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      {typeof amount === 'number' ? (
        <>
          <hr className="paper-receipt-rule" />
          {isRefundSlip ? (
            <div className="paper-receipt-total">
              <span>
                {methodLabel
                  ? t('paper.givenBack', { method: methodLabel })
                  : (amountLabel ?? t('paper.paid'))}
              </span>
              <span>{fmt(amount)}</span>
            </div>
          ) : (
            <>
              {!isShortCopy && typeof total === 'number' ? (
                <div className="paper-receipt-row">
                  <span>{t('paper.total')}</span>
                  <span>{fmt(total)}</span>
                </div>
              ) : null}
              {!isShortCopy && typeof paidBefore === 'number' ? (
                <div className="paper-receipt-row">
                  <span>{t('paper.paidBefore')}</span>
                  <span>{fmt(paidBefore)}</span>
                </div>
              ) : null}
              <div className="paper-receipt-total">
                <span>
                  {methodLabel
                    ? t('paper.paidNow', { method: methodLabel })
                    : (amountLabel ?? t('paper.paid'))}
                </span>
                <span>{fmt(amount)}</span>
              </div>
              {typeof paid === 'number' ? (
                <div className="paper-receipt-row">
                  <span>{t('paper.totalPaid')}</span>
                  <span>{fmt(paid)}</span>
                </div>
              ) : null}
              {typeof balance === 'number' ? (
                <div className="paper-receipt-total">
                  <span>
                    {balance < 0
                      ? notFinalNote
                        ? t('paper.leftFromDeposit')
                        : t('paper.credit')
                      : t('paper.balance')}
                  </span>
                  <span>
                    {formatMoney(Math.abs(balance), currency, lang, true)}
                  </span>
                </div>
              ) : null}
            </>
          )}
        </>
      ) : null}

      {reference ? (
        <div className="paper-receipt-row">
          <span>{t('paper.reference')}</span>
          <span>{reference}</span>
        </div>
      ) : null}
      {reason ? (
        <div className="paper-receipt-row">
          <span>{t('paper.reason')}</span>
          <span>{reason}</span>
        </div>
      ) : null}
      {isRefundSlip ? (
        <>
          <hr className="paper-receipt-rule" />
          <div className="paper-receipt-row">
            <span>{t('paper.signature')}</span>
            <span />
          </div>
        </>
      ) : null}

      {typeof amount !== 'number' &&
      (typeof total === 'number' || typeof balance === 'number') ? (
        <>
          <hr className="paper-receipt-rule" />
          {typeof total === 'number' ? (
            <div className="paper-receipt-row">
              <span>{t('paper.total')}</span>
              <span>{fmt(total)}</span>
            </div>
          ) : null}
          {typeof paid === 'number' ? (
            <div className="paper-receipt-row">
              <span>{t('paper.paid')}</span>
              <span>{fmt(paid)}</span>
            </div>
          ) : null}
          {typeof balance === 'number' ? (
            <div className="paper-receipt-total">
              <span>
                {balance < 0
                  ? notFinalNote
                    ? t('paper.leftFromDeposit')
                    : t('paper.credit')
                  : t('paper.balance')}
              </span>
              <span>{fmt(Math.abs(balance))}</span>
            </div>
          ) : null}
        </>
      ) : null}

      {closingRows && closingRows.length > 0 ? (
        <>
          <hr className="paper-receipt-rule" />
          <table className="paper-receipt-items">
            <thead>
              <tr>
                <th>
                  {t(
                    closingRows[0].paymentCount !== undefined
                      ? 'paper.methodCounts'
                      : 'columns.method',
                  )}
                </th>
                <th className="paper-num">{t('columns.received')}</th>
                <th className="paper-num">{t('columns.refunds')}</th>
                <th className="paper-num">{t('paper.net')}</th>
              </tr>
            </thead>
            <tbody>
              {closingRows.map((row) => (
                <tr key={row.methodLabel}>
                  <td>
                    {row.methodLabel}
                    {row.paymentCount !== undefined
                      ? ` (${row.paymentCount} / ${row.refundCount ?? 0})`
                      : ''}
                  </td>
                  <td className="paper-num">{fmt(row.received)}</td>
                  <td className="paper-num">{fmt(row.refunds)}</td>
                  <td className="paper-num">{fmt(row.expected)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <hr className="paper-receipt-rule" />
          {netCollections !== undefined ? (
            <div className="paper-receipt-row">
              <span>{t('paper.netCollections')}</span>
              <span>{fmt(netCollections)}</span>
            </div>
          ) : null}
          {typeof expectedCash === 'number' ? (
            <div className="paper-receipt-row">
              <span>{t('paper.expectedCash')}</span>
              <span>{fmt(expectedCash)}</span>
            </div>
          ) : null}
          {typeof countedCash === 'number' ? (
            <div className="paper-receipt-row">
              <span>{t('paper.countedCash')}</span>
              <span>{fmt(countedCash)}</span>
            </div>
          ) : null}
          {typeof difference === 'number' ? (
            <div className="paper-receipt-total">
              <span>{t('paper.difference')}</span>
              <span>{fmt(difference)}</span>
            </div>
          ) : null}
        </>
      ) : null}

      {isHandoverSlip ? (
        <>
          <hr className="paper-receipt-rule" />
          <div className="paper-receipt-row">
            <span>{t('paper.cashierCounted')}</span>
            <span>{fmt(countedCash ?? 0)}</span>
          </div>
          <div className="paper-receipt-row">
            <span>{t('paper.amountReceived')}</span>
            <span>{fmt(receivedAmount ?? 0)}</span>
          </div>
          <div className="paper-receipt-total">
            <span>{t('paper.handoverDifference')}</span>
            <span>{fmt(difference ?? 0)}</span>
          </div>
        </>
      ) : null}

      {correctionsRows && correctionsRows.length > 0 ? (
        <>
          <hr className="paper-receipt-rule" />
          <div className="font-semibold">{t('paper.correctionsEarlier')}</div>
          {correctionsRows.map((row) => (
            <div key={row.methodLabel} className="paper-receipt-row">
              <span>{row.methodLabel}</span>
              <span>{fmt(row.amount)}</span>
            </div>
          ))}
        </>
      ) : null}

      {note ? (
        <>
          <hr className="paper-receipt-rule" />
          {isHandoverSlip ? <div>{t('paper.reason')}</div> : null}
          <div>{note}</div>
        </>
      ) : null}

      {isClosingSummary && (showHandoverLines || receivedByName) ? (
        <>
          <hr className="paper-receipt-rule" />
          <div className="space-y-2">
            {!isHandoverSlip && typeof receivedAmount === 'number' ? (
              <div className="paper-receipt-row">
                <span>{t('paper.amountReceived')}</span>
                <span>{fmt(receivedAmount)}</span>
              </div>
            ) : null}
            {receivedAtLabel ? (
              <div className="paper-receipt-row">
                <span>{t('paper.receivedAt')}</span>
                <span>{receivedAtLabel}</span>
              </div>
            ) : null}
            <div>
              <div>{t('paper.handedOverBy')}</div>
              <div className="mt-3 border-b border-ink">
                {cashierName || ' '}
              </div>
            </div>
            <div>
              <div>{t('paper.receivedBy')}</div>
              <div className="mt-3 border-b border-ink">
                {receivedByName || ' '}
              </div>
            </div>
          </div>
        </>
      ) : null}

      <hr className="paper-receipt-rule" />
      <div className="paper-receipt-center">
        <div>{header.footer || t('paper.thankYou')}</div>
      </div>
    </div>
  )
}
