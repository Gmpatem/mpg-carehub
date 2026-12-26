import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import {
  SharedIcon,
  SubHeading,
  WsChoiceCard,
  WsSearchInput,
  WsText,
  WsRule,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import {
  searchPatientsForAdmission,
  type AdmissionCandidate,
} from '@/db/admissionCandidates'
import { formatMoney } from '@/lib/money'
import { usePatientLines } from '@/i18n/usePatientLines'

export interface AdmitSelectPatientPopupProps {
  hospitalCode: string
  currency: string
  timeZone: string | null
  onClose: () => void
  onSelectVisit: (visitId: string) => void
  onOpenPatients: () => void
}

export function AdmitSelectPatientPopup({
  hospitalCode,
  currency,
  timeZone,
  onClose,
  onSelectVisit,
  onOpenPatients,
}: AdmitSelectPatientPopupProps) {
  const { t, i18n } = useTranslation(['patients', 'common'])
  const { nameOf, numberSexAgeLine } = usePatientLines(timeZone)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{
    query: string
    rows: AdmissionCandidate[]
  } | null>(null)
  const [chosenId, setChosenId] = useState('')

  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      void searchPatientsForAdmission(hospitalCode, query, timeZone).then(
        (rows) => {
          if (!cancelled) setFound({ query, rows })
        },
      )
    }, 80)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [hospitalCode, query, timeZone])

  const rows = found?.rows ?? []
  const settled = found?.query === query
  // One hit is the patient, as long as the search is not empty.
  const chosen =
    rows.find((r) => r.visit?.id === chosenId) ??
    (query.trim() && rows.length === 1 && rows[0]!.visit ? rows[0]! : null)

  const continueWithChosen = () => {
    if (settled && chosen?.visit) onSelectVisit(chosen.visit.id)
  }

  const note = (row: AdmissionCandidate) =>
    row.visit
      ? t('patients:admittedWs.openBillNumber', {
          number: row.visit.visit_number,
        })
      : row.admitted
        ? t('patients:admittedWs.alreadyAdmitted')
        : t('patients:admittedWs.noOpenBill')

  return (
    <Popup
      open
      size="select"
      title={t('patients:admittedWs.admitPatient')}
      subtitle={t('patients:admittedWs.selectPatientSub')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footer={
        <Button type="button" variant="other" onClick={onClose}>
          {t('common:actions.cancel')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <WsSearchInput
          value={query}
          ariaLabel={t('patients:findPatientLabel')}
          placeholder={t('patients:findPatientPlaceholder')}
          clearLabel={t('common:actions.close')}
          autoFocus
          active
          onChange={(next) => {
            setQuery(next)
            setChosenId('')
          }}
          onClear={() => {
            setQuery('')
            setChosenId('')
          }}
          onEnter={continueWithChosen}
        />

        {settled && query.trim() && rows.length === 0 ? (
          <WsText tone="quiet">{t('patients:nobodyMatches')}</WsText>
        ) : (
          <div
            role="group"
            aria-label={t('patients:title')}
            className="flex max-h-72 flex-col gap-2 overflow-y-auto"
          >
            {rows.map((row) => {
              const selected = chosen?.patient.id === row.patient.id
              return (
                <WsChoiceCard
                  key={row.patient.id}
                  selected={selected}
                  disabled={!row.visit}
                  onClick={() => setChosenId(row.visit?.id ?? '')}
                >
                  <div className="flex w-full items-center justify-between gap-3">
                    <WsText size="item" weight="bold">
                      {nameOf(row.patient)}
                    </WsText>
                    {selected ? <SharedIcon name="check" tone="main" /> : null}
                  </div>
                  <WsText tone="quiet" numeric>
                    {numberSexAgeLine(row.patient)}
                  </WsText>
                  <div className="mt-1 flex w-full items-center justify-between gap-3">
                    <WsText
                      weight={row.visit ? 'bold' : 'normal'}
                      tone={row.visit ? 'main' : 'quiet'}
                      numeric
                    >
                      {note(row)}
                    </WsText>
                    {row.visit && row.balance > 0 ? (
                      <WsText weight="bold" tone="debt" numeric>
                        {t('patients:admittedWs.amountDue', {
                          amount: formatMoney(
                            row.balance,
                            currency,
                            i18n.language,
                            true,
                          ),
                        })}
                      </WsText>
                    ) : null}
                  </div>
                </WsChoiceCard>
              )
            })}
          </div>
        )}

        <Button
          type="button"
          variant="main"
          size="lg"
          className="w-full"
          disabled={!settled || !chosen}
          onClick={continueWithChosen}
        >
          {t('patients:admittedWs.continueToRoom')}
        </Button>

        <WsRule />
        <div className="flex flex-col items-start gap-2">
          <SubHeading>{t('patients:admittedWs.noOpenBillTitle')}</SubHeading>
          <WsText tone="quiet">
            {t('patients:admittedWs.noOpenBillHint')}
          </WsText>
          <Button type="button" variant="other" onClick={onOpenPatients}>
            <SharedIcon name="users" />
            {t('patients:admittedWs.openPatients')}
          </Button>
        </div>
      </div>
    </Popup>
  )
}
