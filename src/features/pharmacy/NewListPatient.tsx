import { useTranslation } from 'react-i18next'
import { Segment } from '@/components/shared/Segment'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  ActionLink,
  SubHeading,
  WsField,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { getPatientById } from '@/db/patients'
import type { ClinicRecord } from '@/db/types'
import type { PatientTools } from '@/features/pharmacy/patientTools'
import type { NewList, NewListWho } from '@/features/pharmacy/useNewList'
import { usePatientLines } from '@/i18n/usePatientLines'

/** Who the new list is for: a patient, a new one, or somebody who only buys. */
export function NewListPatient({
  hospitalCode,
  clinic,
  staffId,
  deviceId,
  list,
  patients,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  staffId: string
  deviceId?: string
  list: NewList
  patients: PatientTools
}) {
  const { t } = useTranslation(['pharmacy', 'cashier'])
  const timeZone = clinic.time_zone ?? null
  const { nameOf, numberSexAgeLine } = usePatientLines(timeZone)
  const { draft, change, visit } = list
  const { who, patient } = draft

  return (
    <section className="flex flex-col gap-3">
      <SubHeading size="section">{t('pharmacy:newList.whoIsItFor')}</SubHeading>
      {patient && who !== 'walk_in' ? (
        <ToneArea tone="main">
          <div className="flex flex-col items-start gap-1.5">
            <WsText size="item" weight="bold">
              {nameOf(patient)}
            </WsText>
            <WsText tone="quiet">{numberSexAgeLine(patient)}</WsText>
            <ActionLink
              onClick={() =>
                change((d) => ({ ...d, who: 'find', patient: null }))
              }
            >
              {t('cashier:ws.changePatient')}
            </ActionLink>
          </div>
        </ToneArea>
      ) : (
        <Segment<NewListWho>
          ariaLabel={t('pharmacy:newList.whoIsItFor')}
          value={who}
          onChange={(next) => change((d) => ({ ...d, who: next }))}
          options={[
            { value: 'find', label: t('cashier:ws.segFind') },
            { value: 'new', label: t('cashier:ws.segNewPatient') },
            { value: 'walk_in', label: t('cashier:ws.segWalkIn') },
          ]}
        />
      )}
      {who === 'walk_in' ? (
        <>
          <WsField
            label={t('pharmacy:newList.buyerNameLabel')}
            placeholder={t('pharmacy:newList.buyerNamePlaceholder')}
            maxLength={160}
            value={draft.buyerName}
            onChange={(buyerName) => change((d) => ({ ...d, buyerName }))}
          />
          {list.walkInOffline ? (
            <WsNoteBar tone="warn" icon="alert-triangle" live>
              {t('pharmacy:newList.offlineWalkIn')}
            </WsNoteBar>
          ) : null}
        </>
      ) : patient ? (
        <>
          {list.giveNow ? (
            <WsText tone="quiet">{t('pharmacy:newList.admittedNotice')}</WsText>
          ) : visit ? (
            <WsText tone="quiet">
              {t('pharmacy:newList.openVisitNotice', {
                number: visit.visit_number,
              })}
            </WsText>
          ) : null}
          {list.online ? null : (
            <WsNoteBar tone="warn" icon="alert-triangle" live>
              {t('pharmacy:newList.offlinePatient')}
            </WsNoteBar>
          )}
        </>
      ) : who === 'find' ? (
        <patients.Finder
          hospitalCode={hospitalCode}
          timeZone={timeZone}
          currency={clinic.currency}
          showDebt={false}
          limit={4}
          onPick={(picked) => change((d) => ({ ...d, patient: picked }))}
        />
      ) : (
        <patients.NewPatientForm
          formId="new-list-patient"
          hospitalCode={hospitalCode}
          clinicId={clinic.id}
          timeZone={timeZone}
          staffId={staffId}
          deviceId={deviceId}
          submitLabel={t('cashier:ws.usePatient')}
          onReady={async (id) => {
            const created = await getPatientById(hospitalCode, id)
            if (created) {
              change((d) => ({ ...d, who: 'find', patient: created }))
            }
          }}
        />
      )}
    </section>
  )
}
