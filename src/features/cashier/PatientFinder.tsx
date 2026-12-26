import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  WsButtonSurface,
  WsDividerList,
  WsSearchInput,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { usePatientChoices } from '@/db/patients'
import type { PatientRecord } from '@/db/types'
import { usePatientLines } from '@/i18n/usePatientLines'
import { formatMoney } from '@/lib/money'

export interface PatientFinderProps {
  hospitalCode: string
  timeZone: string | null
  currency: string
  excludeId?: string | null
  /** Marks the chosen one while the list stays open. */
  selectedId?: string
  limit?: number
  /** Money owed belongs to a bill, not to finding out who somebody is. */
  showDebt?: boolean
  onPick: (patient: PatientRecord) => void
}

/** Search box and results to pick a patient inside a pop-up. */
export function PatientFinder({
  hospitalCode,
  timeZone,
  currency,
  excludeId,
  selectedId,
  limit = 6,
  showDebt = true,
  onPick,
}: PatientFinderProps) {
  const { t, i18n } = useTranslation(['cashier', 'patients'])
  const { numberSexAgeLine } = usePatientLines(timeZone)
  const [query, setQuery] = useState('')
  const { choices, resolvedQuery } = usePatientChoices(
    hospitalCode,
    query,
    limit,
    excludeId,
  )

  return (
    <>
      <WsSearchInput
        size="large"
        active
        autoFocus
        value={query}
        ariaLabel={t('cashier:bill.searchPatientPlaceholder')}
        placeholder={t('cashier:bill.searchPatientPlaceholder')}
        clearLabel={t('cashier:ws.clearSearch')}
        onChange={setQuery}
        onClear={() => setQuery('')}
        resultsQuery={resolvedQuery === query.trim() ? query : ''}
        onEnter={() => {
          if (choices?.[0]) onPick(choices[0].patient)
        }}
      />
      {choices && choices.length === 0 && query.trim() ? (
        <WsText tone="quiet">{t('patients:nobodyMatches')}</WsText>
      ) : (
        <WsDividerList>
          {(choices ?? []).map(({ patient, balance }) => (
            <WsButtonSurface
              key={patient.id}
              pressed={selectedId ? selectedId === patient.id : undefined}
              onClick={() => onPick(patient)}
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-baseline justify-between gap-2">
                  <WsText weight="bold" truncate>
                    {patient.full_name}
                  </WsText>
                  {showDebt ? (
                    <WsText
                      size="label"
                      tone={balance > 0 ? 'warn' : 'quiet'}
                      numeric
                    >
                      {balance > 0
                        ? t('cashier:ws.owesAmount', {
                            amount: formatMoney(
                              balance,
                              currency,
                              i18n.language,
                              false,
                            ),
                          })
                        : t('cashier:ws.noDebt')}
                    </WsText>
                  ) : null}
                </span>
                <WsText size="label" tone="quiet" truncate>
                  {numberSexAgeLine(patient)}
                </WsText>
              </span>
            </WsButtonSurface>
          ))}
        </WsDividerList>
      )}
    </>
  )
}
