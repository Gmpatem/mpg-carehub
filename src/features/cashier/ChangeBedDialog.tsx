import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { Segment } from '@/components/shared/Segment'
import {
  WsField,
  WsFieldBox,
  WsQuietBox,
  WsSummaryRow,
  WsText,
  WsRule,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import type { BedStayRecord } from '@/db/types'
import {
  RoomAndBedFields,
  useRoomAndBed,
  type RoomAndBedValue,
} from '@/features/cashier/RoomAndBedFields'
import {
  dateTimeInputPartsInTimeZone,
  formatDayMonth,
  formatTime,
  localHospitalDateTimeToIso,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { computeRoomCharges, type RoomChargeRule } from '@/rules/admission'

type MoveMode = 'now' | 'start' | 'custom'

export interface ChangeBedDialogProps {
  /** "John Fon · V-01870" */
  subtitle: string
  hospitalCode: string
  clinicId: string
  visitId: string
  admittedAt: string
  rule: RoomChargeRule
  timeZone: string | null
  currency: string
  allStays: readonly BedStayRecord[]
  roomNames: Map<string, string>
  currentStay: BedStayRecord
  submitting: boolean
  onClose: () => void
  onConfirm: (data: {
    roomServiceId: string
    bedLabel: string
    changedAt: string
  }) => void
}

export function ChangeBedDialog({
  subtitle,
  hospitalCode,
  clinicId,
  visitId,
  admittedAt,
  rule,
  timeZone,
  currency,
  allStays,
  roomNames,
  currentStay,
  submitting,
  onClose,
  onConfirm,
}: ChangeBedDialogProps) {
  const { t, i18n } = useTranslation(['patients', 'common'])
  const lang = i18n.language
  const formId = useId()
  const [place, setPlace] = useState<RoomAndBedValue>({
    roomId: currentStay.room_service_id,
    bedLabel: '',
    usedAnyway: '',
  })
  const [mode, setMode] = useState<MoveMode>('now')
  const [errors, setErrors] = useState<{ room?: string; bed?: string }>({})
  const nowParts = useMemo(
    () => dateTimeInputPartsInTimeZone(new Date(), timeZone),
    [timeZone],
  )
  const [date, setDate] = useState(nowParts.date)
  const [time, setTime] = useState(nowParts.time)
  const { room, mustConfirmBed } = useRoomAndBed(
    hospitalCode,
    clinicId,
    visitId,
    place,
  )

  const customIso = localHospitalDateTimeToIso(date, time, timeZone)
  const timeError =
    mode !== 'custom'
      ? undefined
      : !customIso
        ? t('patients:admission.timeRequired')
        : Date.parse(customIso) > Date.now() + 60_000
          ? t('patients:admission.futureError')
          : Date.parse(customIso) < Date.parse(currentStay.started_at) - 60_000
            ? t('patients:admission.leftEarlyError', {
                when: `${formatDayMonth(currentStay.started_at, lang, timeZone)} · ${formatTime(currentStay.started_at, lang, timeZone)}`,
              })
            : undefined

  const beforeAfter = useMemo(() => {
    if (mode !== 'start' || !room || room.price === null) return null
    const leavingAt = new Date().toISOString()
    const chargesFor = (stays: readonly BedStayRecord[]) =>
      computeRoomCharges({
        admittedAt,
        leavingAt,
        rule,
        timeZone,
        bedStays: stays.map((s) => ({
          ...s,
          room_name: roomNames.get(s.room_service_id) ?? '',
        })),
      }).totalAmount
    const corrected = allStays.map((s) =>
      s.id === currentStay.id
        ? { ...s, room_service_id: room.id, price_per_night: room.price! }
        : s,
    )
    return { before: chargesFor(allStays), after: chargesFor(corrected) }
  }, [mode, room, admittedAt, rule, timeZone, allStays, roomNames, currentStay])

  const money = (amount: number) => formatMoney(amount, currency, lang, true)
  const blocked = submitting || Boolean(timeError) || mustConfirmBed

  const submit = () => {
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
    if (found.room || found.bed || !room || blocked) return
    onConfirm({
      roomServiceId: room.id,
      bedLabel: place.bedLabel.trim(),
      changedAt:
        mode === 'start'
          ? currentStay.started_at
          : mode === 'custom' && customIso
            ? customIso
            : new Date().toISOString(),
    })
  }

  const difference = beforeAfter ? beforeAfter.after - beforeAfter.before : 0

  return (
    <Popup
      open
      size="patient"
      title={t('patients:admission.changeBedTitle')}
      subtitle={subtitle}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="main"
            className="md:min-w-44"
            disabled={blocked}
          >
            {t('patients:admission.changeBedButton')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <WsQuietBox>
          <WsText tone="quiet" className="block">
            {t('patients:admission.currentRoom')}
          </WsText>
          <div className="mt-1 flex items-baseline justify-between gap-3">
            <WsText size="item" weight="bold">
              {[
                roomNames.get(currentStay.room_service_id),
                currentStay.bed_label,
              ]
                .filter(Boolean)
                .join(' · ')}
            </WsText>
            <WsText tone="quiet" numeric>
              {t(
                rule === 'per_day'
                  ? 'patients:admission.perDay'
                  : 'patients:admission.perNight',
                { amount: money(currentStay.price_per_night) },
              )}
            </WsText>
          </div>
        </WsQuietBox>

        <RoomAndBedFields
          hospitalCode={hospitalCode}
          clinicId={clinicId}
          visitId={visitId}
          currency={currency}
          rule={rule}
          roomLabel={t('patients:admission.newRoom')}
          value={place}
          errors={errors}
          onChange={(next) => {
            setPlace(next)
            setErrors({})
          }}
        />

        <WsFieldBox label={t('patients:admission.whenMoved')}>
          <Segment<MoveMode>
            kind="choice"
            ariaLabel={t('patients:admission.whenMoved')}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'now', label: t('patients:admission.moveNow') },
              { value: 'start', label: t('patients:admission.moveFromStart') },
              {
                value: 'custom',
                label: t('patients:admission.moveAnotherTime'),
              },
            ]}
          />
        </WsFieldBox>

        {mode === 'now' ? (
          <WsText tone="quiet">{t('patients:admission.moveNowHint')}</WsText>
        ) : null}

        {beforeAfter ? (
          <div className="flex flex-col gap-2">
            <WsSummaryRow
              label={t('patients:admission.chargesBefore')}
              value={money(beforeAfter.before)}
            />
            <WsSummaryRow
              label={t('patients:admission.chargesAfter')}
              value={money(beforeAfter.after)}
            />
            <WsRule />
            <WsSummaryRow
              strong
              label={t('patients:admission.chargesDifference')}
              value={`${difference > 0 ? '+' : ''}${money(difference)}`}
              tone={difference > 0 ? 'debt' : 'ok'}
            />
          </div>
        ) : null}

        {mode === 'custom' ? (
          <>
            <div className="grid grid-cols-2 gap-5">
              <WsField
                label={t('patients:admission.moveDate')}
                type="date"
                value={date}
                error={timeError}
                onChange={setDate}
              />
              <WsField
                label={t('patients:admission.timeLabel')}
                type="time"
                value={time}
                onChange={setTime}
              />
            </div>
            <WsText tone="quiet">
              {t('patients:admission.moveCustomHint')}
            </WsText>
          </>
        ) : null}
      </form>
    </Popup>
  )
}
