export interface PharmacyShiftPaperRow {
  id: string
  name: string
  givenOut: number
  takenBack: number
  removed: number
  unitName: string
  reasons: readonly string[]
}

export interface PharmacyShiftPaperProps {
  hospitalName: string
  isTestData?: boolean
  testLabel?: string
  title: string
  pharmacistName: string
  computerLabel?: string
  periodLabel: string
  labels: {
    product: string
    given: string
    returned: string
    removed: string
    reason: string
    note: string
  }
  rows: readonly PharmacyShiftPaperRow[]
  note?: string | null
}

export function PharmacyShiftPaper({
  hospitalName,
  isTestData,
  testLabel,
  title,
  pharmacistName,
  computerLabel,
  periodLabel,
  labels,
  rows,
  note,
}: PharmacyShiftPaperProps) {
  return (
    <div className="p-6 text-sm text-ink">
      <div className="text-base font-semibold">{hospitalName}</div>
      {isTestData && testLabel ? (
        <div className="mt-1 text-xs font-medium">{testLabel}</div>
      ) : null}
      <div className="mt-1 font-medium">{title}</div>
      <div className="mt-1 text-xs">
        {pharmacistName}
        {computerLabel ? ` · ${computerLabel}` : ''}
      </div>
      <div className="mt-1 text-xs">{periodLabel}</div>
      <table className="mt-3 w-full border-collapse text-xs">
        <thead>
          <tr className="border-b border-line text-left">
            <th className="py-1 pr-2">{labels.product}</th>
            <th className="py-1 pr-2 text-right">{labels.given}</th>
            <th className="py-1 pr-2 text-right">{labels.returned}</th>
            <th className="py-1 pr-2 text-right">{labels.removed}</th>
            <th className="py-1">{labels.reason}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-line">
              <td className="py-1 pr-2">{row.name}</td>
              <td className="py-1 pr-2 text-right">
                {row.givenOut} {row.unitName}
              </td>
              <td className="py-1 pr-2 text-right">
                {row.takenBack} {row.unitName}
              </td>
              <td className="py-1 pr-2 text-right">
                {row.removed} {row.unitName}
              </td>
              <td className="py-1">{row.reasons.join(', ') || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {note ? (
        <div className="mt-3 text-xs">
          <strong>{labels.note}:</strong> {note}
        </div>
      ) : null}
    </div>
  )
}
