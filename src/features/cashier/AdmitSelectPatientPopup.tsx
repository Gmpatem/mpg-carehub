import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { RowList, RowListItem } from '@/components/shared/RowList'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  ActionLink,
  WsEmptyBox,
  WsSearchInput,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { findLatestOpenVisitForPatient } from '@/db/cashier'
import { searchPatients } from '@/db/patients'
import type { PatientRecord } from '@/db/types'

export interface AdmitSelectPatientPopupProps {
  open: boolean
  hospitalCode: string
  timeZone?: string | null
  onClose: () => void
  onSelectVisit: (visitId: string) => void
  onOpenPatients: () => void
}

export function AdmitSelectPatientPopup({
  open,
  hospitalCode,
  timeZone,
  onClose,
  onSelectVisit,
  onOpenPatients,
}: AdmitSelectPatientPopupProps) {
  const { t } = useTranslation(['patients', 'common'])
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<
    Array<{ patient: PatientRecord; openVisitId: string | null }>
  >([])
  const [selectedVisitId, setSelectedVisitId] = useState('')

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void (async () => {
        const rows = await searchPatients(hospitalCode, query, 10)
        const withVisits = await Promise.all(
          rows
            .filter((p) => !p.is_unknown_patient)
            .map(async (patient) => {
              const visit = await findLatestOpenVisitForPatient(
                hospitalCode,
                patient.id,
                timeZone,
              )
              return {
                patient,
                openVisitId:
                  visit && !visit.admitted_at && !visit.discharged_at
                    ? visit.id
                    : null,
              }
            }),
        )
        if (!cancelled) setHits(withVisits)
      })()
    }, 80)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, hospitalCode, query, timeZone])

  return (
    <Popup
      open={open}
      size="md"
      title={t('patients:admittedWs.selectPatientTitle')}
      subtitle={t('patients:admittedWs.selectPatientSub')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={
        <ActionLink onClick={onOpenPatients}>
          {t('patients:admittedWs.openPatients')}
        </ActionLink>
      }
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="button"
            variant="main"
            disabled={!selectedVisitId}
            onClick={() => selectedVisitId && onSelectVisit(selectedVisitId)}
          >
            {t('patients:admittedWs.continueToRoom')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <WsSearchInput
          value={query}
          ariaLabel={t('patients:findPatientLabel')}
          placeholder={t('patients:findPatientPlaceholder')}
          onChange={(val) => {
            setQuery(val)
            setSelectedVisitId('')
          }}
          onClear={() => {
            setQuery('')
            setSelectedVisitId('')
          }}
          active
        />

        <ToneArea tone="info" compact>
          <WsText size="label">
            {t('patients:admittedWs.noOpenBillHint')}
          </WsText>
        </ToneArea>

        {hits.length === 0 ? (
          <WsEmptyBox>{t('patients:emptyTitle')}</WsEmptyBox>
        ) : (
          <RowList ariaLabel={t('patients:title')}>
            {hits.map(({ patient, openVisitId }) => (
              <RowListItem
                key={patient.id}
                selected={Boolean(
                  openVisitId && selectedVisitId === openVisitId,
                )}
                onClick={
                  openVisitId
                    ? () => setSelectedVisitId(openVisitId)
                    : undefined
                }
              >
                <div className="min-w-0 flex-1 flex flex-col">
                  <WsText size="item" weight="semibold" truncate>
                    {patient.full_name}
                  </WsText>
                  <WsText size="label" tone="quiet">
                    {patient.patient_number}
                  </WsText>
                </div>
                {!openVisitId ? (
                  <WsText size="label" tone="quiet">
                    —
                  </WsText>
                ) : null}
              </RowListItem>
            ))}
          </RowList>
        )}
      </div>
    </Popup>
  )
}
