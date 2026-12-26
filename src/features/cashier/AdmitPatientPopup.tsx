import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  SubHeading,
  WsField,
  WsSplitPopupBody,
  WsSummaryRow,
  WsText,
  WsRule,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { useBillDetail } from '@/db/cashier'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useHospitalRecord } from '@/db/hospital'
import {
  RoomAndBedFields,
  useRoomAndBed,
  type RoomAndBedValue,
} from '@/features/cashier/RoomAndBedFields'
import { useActiveStaff } from '@/features/cashier/useActiveStaff'
import { useI18nNamespaces } from '@/i18n'
import {
  dateTimeInputPartsInTimeZone,
  localHospitalDateTimeToIso,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeBillTotalsWithRoom,
  computeRoomCharges,
  type RoomChargeRule,
} from '@/rules/admission'
import { admitVisitOp } from '@/sync/admissionApply'

export interface AdmitPatientPopupProps {
  hospitalCode: string
  visitId: string
  onClose: () => void
  onAdmitted: (takeDeposit: boolean) => void
}

export function AdmitPatientPopup(props: AdmitPatientPopupProps) {
  const ready = useI18nNamespaces(['patients'])
  return ready ? <AdmitPatientForm {...props} /> : null
}

function AdmitPatientForm({
  hospitalCode,
  visitId,
  onClose,
  onAdmitted,
}: AdmitPatientPopupProps) {
  const { t, i18n } = useTranslation(['patients', 'common'])
  const lang = i18n.language
  const formId = useId()
  const clinic = useHospitalRecord(hospitalCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const rule = (clinic?.room_charge_rule ?? 'per_night') as RoomChargeRule
  const { staffId, deviceId } = useActiveStaff(hospitalCode)
  const { data: detail } = useBillDetail(hospitalCode, clinicId, visitId)

  const [place, setPlace] = useState<RoomAndBedValue>({
    roomId: '',
    bedLabel: '',
    usedAnyway: '',
  })
  const [dateOverride, setDateOverride] = useState<string | null>(null)
  const [timeOverride, setTimeOverride] = useState<string | null>(null)
  const [errors, setErrors] = useState<{ room?: string; bed?: string }>({})
  const { submitting, runLocked } = useSubmitLock()
  const { room, mustConfirmBed } = useRoomAndBed(
    hospitalCode,
    clinicId,
    visitId,
    place,
  )

  const draftScreen = `admit:${visitId}`
  useEffect(() => {
    if (!staffId) return
    let cancelled = false
    void readPersonDraft(hospitalCode, staffId, draftScreen).then((draft) => {
      if (cancelled || !draft) return
      const text = (key: string) =>
        typeof draft.data[key] === 'string' ? draft.data[key] : ''
      setPlace((prev) =>
        prev.roomId || prev.bedLabel
          ? prev
          : {
              roomId: text('roomId'),
              bedLabel: text('bedLabel'),
              usedAnyway: '',
            },
      )
      if (text('date')) setDateOverride(text('date'))
      if (text('time')) setTimeOverride(text('time'))
    })
    return () => {
      cancelled = true
    }
  }, [hospitalCode, staffId, draftScreen])

  const nowParts = useMemo(
    () => dateTimeInputPartsInTimeZone(new Date(), timeZone),
    [timeZone],
  )
  const admitDate = dateOverride ?? nowParts.date
  const admitTime = timeOverride ?? nowParts.time
  const admittedIso = localHospitalDateTimeToIso(admitDate, admitTime, timeZone)
  const isFuture =
    admittedIso !== null && Date.parse(admittedIso) > Date.now() + 60_000
  const timeError =
    admittedIso === null
      ? t('patients:admission.timeRequired')
      : isFuture
        ? t('patients:admission.futureError')
        : undefined

  const roomCharges = useMemo(() => {
    if (!room || room.price === null || !admittedIso || isFuture) return null
    return computeRoomCharges({
      admittedAt: admittedIso,
      leavingAt: new Date().toISOString(),
      rule,
      timeZone,
      bedStays: [
        {
          id: 'preview',
          room_service_id: room.id,
          room_name: room.name,
          bed_label: '',
          started_at: admittedIso,
          ended_at: null,
          price_per_night: room.price,
        },
      ],
    })
  }, [room, admittedIso, isFuture, rule, timeZone])

  const visit = detail?.visit ?? null
  if (!clinic || !visit) return null

  const patient = detail?.patient ?? null
  const patientName = patient?.is_unknown_patient
    ? t('patients:unknownPatient')
    : patient?.full_name || visit.visit_number
  const existing = detail?.totals?.balance ?? 0
  const after = computeBillTotalsWithRoom({
    savedTotal: detail?.totals?.total ?? 0,
    paid: detail?.totals?.paid ?? 0,
    roomSoFarTotal: roomCharges?.totalAmount ?? 0,
  }).balance
  const money = (amount: number) => formatMoney(amount, currency, lang, true)

  const forgetDraft = () =>
    staffId
      ? clearPersonDraft(hospitalCode, staffId, draftScreen)
      : Promise.resolve()

  const keepAndClose = () => {
    const touched =
      place.roomId || place.bedLabel.trim() || dateOverride || timeOverride
    if (staffId && touched) {
      void savePersonDraft(hospitalCode, staffId, draftScreen, {
        roomId: place.roomId,
        bedLabel: place.bedLabel,
        date: dateOverride ?? '',
        time: timeOverride ?? '',
      })
    }
    onClose()
  }

  const submit = (takeDeposit: boolean) => {
    const found = {
      room:
        !room || room.price === null
          ? t('patients:admission.roomRequired')
          : undefined,
      bed: place.bedLabel.trim()
        ? undefined
        : t('patients:admission.bedRequired'),
    }
    setErrors(found)
    if (found.room || found.bed || !room) return
    if (timeError || !admittedIso || mustConfirmBed) return
    void runLocked(async () => {
      const bedLabel = place.bedLabel.trim()
      await admitVisitOp({
        hospitalCode,
        clinicId,
        staffId,
        deviceId,
        visitId,
        roomServiceId: room.id,
        bedLabel,
        admittedAt: admittedIso,
      })
      await forgetDraft()
      appFeedback.showToast({
        message: t('patients:admission.admittedToast', {
          name: patientName,
          room: room.name,
          bed: bedLabel,
        }),
      })
      onAdmitted(takeDeposit)
    })
  }

  const blocked = submitting || Boolean(timeError) || mustConfirmBed

  return (
    <Popup
      open
      size="admit"
      bodyScroll={false}
      title={t('patients:admittedWs.admitPatient')}
      subtitle={[
        patientName,
        patient?.patient_number,
        t('patients:admission.billNumber', { number: visit.visit_number }),
      ]
        .filter(Boolean)
        .join(' · ')}
      closeLabel={t('common:actions.close')}
      onClose={keepAndClose}
      footerStart={
        <Button
          type="button"
          variant="other"
          onClick={() => {
            void forgetDraft()
            onClose()
          }}
        >
          {t('common:actions.cancel')}
        </Button>
      }
      footer={
        <>
          <Button
            type="button"
            variant="other"
            disabled={blocked}
            onClick={() => submit(true)}
          >
            {t('patients:admission.admitAndDeposit')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="main"
            className="md:min-w-36"
            disabled={blocked}
          >
            {t('patients:admission.admitButton')}
          </Button>
        </>
      }
    >
      <WsSplitPopupBody
        layout="admit"
        left={
          <form
            id={formId}
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (!blocked) submit(false)
            }}
          >
            <RoomAndBedFields
              hospitalCode={hospitalCode}
              clinicId={clinicId}
              visitId={visitId}
              currency={currency}
              rule={rule}
              roomLabel={t('patients:admission.roomLabel')}
              value={place}
              errors={errors}
              onChange={(next) => {
                setPlace(next)
                setErrors({})
              }}
            />
            <div className="grid grid-cols-2 gap-5">
              <WsField
                label={t('patients:admission.admittedAtDate')}
                type="date"
                value={admitDate}
                error={timeError}
                onChange={setDateOverride}
              />
              <WsField
                label={t('patients:admission.timeLabel')}
                type="time"
                value={admitTime}
                onChange={setTimeOverride}
              />
            </div>
            <WsText tone="quiet">
              {t('patients:admission.actualTimeHint')}
            </WsText>
          </form>
        }
        right={
          <>
            <SubHeading size="section" className="mb-3">
              {t('patients:admission.admissionSummary')}
            </SubHeading>
            <WsSummaryRow
              label={t('patients:admission.owedNow')}
              value={money(existing)}
            />
            <WsSummaryRow
              label={t('patients:admission.roomSoFar')}
              value={roomCharges ? money(roomCharges.totalAmount) : '—'}
            />
            <WsRule />
            <ToneArea
              tone={after < 0 ? 'ok' : 'main'}
              label={
                after < 0
                  ? t('patients:ws.toGiveBack')
                  : t('patients:admission.afterAdmitting')
              }
            >
              <WsText
                size="cash"
                weight="bold"
                tone={after < 0 ? 'ok' : 'main'}
                numeric
              >
                {money(Math.abs(after))}
              </WsText>
            </ToneArea>
            <ToneArea tone="ok" compact className="mt-3">
              <WsText weight="bold" tone="ok" className="block">
                {t('patients:admission.paymentOptional')}
              </WsText>
              <WsText tone="ok">
                {t('patients:admission.noPaymentNeeded')}
              </WsText>
            </ToneArea>
          </>
        }
      />
    </Popup>
  )
}
