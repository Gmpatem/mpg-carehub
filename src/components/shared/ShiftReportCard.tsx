import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { Money } from '@/components/shared/Money'
import { BodyText, HelpText } from '@/components/shared/Text'

export interface ShiftReportMethodRow {
  id: string
  methodLabel: string
  paymentCount: number
  received: number
  refundCount: number
  refunds: number
  expected: number
}

export interface ShiftReportCorrectionRow {
  id: string
  methodLabel: string
  amount: number
}

export interface ShiftReportTxRow {
  id: string
  timeLabel: string
  receiptNumber: string
  methodLabel: string
  amount: number
}

export interface ShiftReportLabels {
  cashier: string
  computer: string
  period: string
  method: string
  paymentsCount: string
  received: string
  refundsCount: string
  refunds: string
  expected: string
  correctionsTitle: string
  expectedCash: string
  countedCash: string
  difference: string
  note: string
  transactionsTitle: string
  time: string
  receipt: string
  amount: string
  noTransactions: string
}

export function ShiftReportCard({
  cashierName,
  computerLabel,
  periodLabel,
  methods,
  corrections,
  expectedCash,
  countedCash,
  difference,
  note,
  transactions,
  currency,
  locale,
  labels,
}: {
  cashierName: string
  computerLabel: string
  periodLabel: string
  methods: readonly ShiftReportMethodRow[]
  corrections: readonly ShiftReportCorrectionRow[]
  expectedCash: number
  countedCash: number
  difference: number
  note?: string | null
  transactions: readonly ShiftReportTxRow[]
  currency: string
  locale: 'en' | 'fr'
  labels: ShiftReportLabels
}) {
  const methodCols: readonly DataTableColumn<ShiftReportMethodRow>[] = [
    {
      key: 'method',
      header: labels.method,
      render: (r) => <BodyText weight="semibold">{r.methodLabel}</BodyText>,
    },
    {
      key: 'pCount',
      header: labels.paymentsCount,
      align: 'right',
      render: (r) => <BodyText numeric>{r.paymentCount}</BodyText>,
    },
    {
      key: 'received',
      header: labels.received,
      align: 'right',
      render: (r) => (
        <Money amount={r.received} currency={currency} locale={locale} />
      ),
    },
    {
      key: 'rCount',
      header: labels.refundsCount,
      align: 'right',
      render: (r) => <BodyText numeric>{r.refundCount}</BodyText>,
    },
    {
      key: 'refunds',
      header: labels.refunds,
      align: 'right',
      render: (r) => (
        <Money amount={r.refunds} currency={currency} locale={locale} />
      ),
    },
    {
      key: 'expected',
      header: labels.expected,
      align: 'right',
      render: (r) => (
        <Money amount={r.expected} currency={currency} locale={locale} />
      ),
    },
  ]

  const txCols: readonly DataTableColumn<ShiftReportTxRow>[] = [
    { key: 'time', header: labels.time, render: (r) => r.timeLabel },
    {
      key: 'receipt',
      header: labels.receipt,
      render: (r) => <BodyText numeric>{r.receiptNumber}</BodyText>,
    },
    { key: 'method', header: labels.method, render: (r) => r.methodLabel },
    {
      key: 'amount',
      header: labels.amount,
      align: 'right',
      render: (r) => (
        <Money amount={r.amount} currency={currency} locale={locale} />
      ),
    },
  ]

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div>
          <HelpText>{labels.cashier}</HelpText>
          <BodyText weight="semibold">{cashierName}</BodyText>
        </div>
        <div>
          <HelpText>{labels.computer}</HelpText>
          <BodyText weight="semibold">{computerLabel}</BodyText>
        </div>
        <div>
          <HelpText>{labels.period}</HelpText>
          <BodyText numeric>{periodLabel}</BodyText>
        </div>
      </div>

      <DataTable compact columns={methodCols} rows={methods} />

      {corrections.length > 0 ? (
        <div className="flex flex-col gap-1">
          <BodyText weight="semibold">{labels.correctionsTitle}</BodyText>
          {corrections.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-2">
              <HelpText>{c.methodLabel}</HelpText>
              <Money amount={c.amount} currency={currency} locale={locale} />
            </div>
          ))}
        </div>
      ) : null}

      <div className="grid grid-cols-3 gap-2">
        <div>
          <HelpText>{labels.expectedCash}</HelpText>
          <BodyText weight="semibold" numeric>
            <Money
              amount={expectedCash}
              currency={currency}
              locale={locale}
              showCurrency
            />
          </BodyText>
        </div>
        <div>
          <HelpText>{labels.countedCash}</HelpText>
          <BodyText weight="semibold" numeric>
            <Money
              amount={countedCash}
              currency={currency}
              locale={locale}
              showCurrency
            />
          </BodyText>
        </div>
        <div>
          <HelpText>{labels.difference}</HelpText>
          <BodyText weight="semibold" numeric>
            <Money
              amount={difference}
              currency={currency}
              locale={locale}
              showCurrency
            />
          </BodyText>
        </div>
      </div>

      {note ? (
        <div>
          <HelpText>{labels.note}</HelpText>
          <BodyText>{note}</BodyText>
        </div>
      ) : null}

      <div className="flex flex-col gap-1">
        <BodyText weight="semibold">{labels.transactionsTitle}</BodyText>
        {transactions.length === 0 ? (
          <HelpText>{labels.noTransactions}</HelpText>
        ) : (
          <DataTable compact columns={txCols} rows={transactions} />
        )}
      </div>
    </div>
  )
}
