import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Choice } from '@/components/shared/Choice'
import { Field } from '@/components/shared/Field'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useOccupiedBedsInRoom, useRoomServices } from '@/db/admission'
import type { BedStayRecord } from '@/db/types'
import {
  dateTimeInputPartsInTimeZone,
  localHospitalDateTimeToIso,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { computeRoomCharges, type RoomChargeRule } from '@/rules/admission'

type MoveMode = 'now' | 'start' | 'custom'

export function ChangeBedDialog({
  open,
  onOpenChange,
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
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  hospitalCode: string
  clinicId: string
  visitId: string
  admittedAt: string
  rule: RoomChargeRule
  timeZone?: string | null
  currency: string
  allStays: readonly BedStayRecord[]
  roomNames: Map<string, string>
  currentStay: BedStayRecord
  submitting: boolean
  onConfirm: (data: {
    roomServiceId: string
    bedLabel: string
    changedAt: string
  }) => void
}) {
  const { t, i18n } = useTranslation(['patients', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const rooms = useRoomServices(hospitalCode, clinicId)

  const [roomId, setRoomId] = useState(currentStay.room_service_id)
  const [bedLabel, setBedLabel] = useState('')
  const [mode, setMode] = useState<MoveMode>('now')
  const nowParts = useMemo(
    () => dateTimeInputPartsInTimeZone(new Date(), timeZone),
    [timeZone],
  )
  const [customDateOverride, setCustomDateOverride] = useState<string | null>(
    null,
  )
  const [customTimeOverride, setCustomTimeOverride] = useState<string | null>(
    null,
  )
  const customDate = customDateOverride ?? nowParts.date
  const customTime = customTimeOverride ?? nowParts.time
  const [error, setError] = useState('')

  const occupied = useOccupiedBedsInRoom(hospitalCode, roomId, visitId)
  const selectedRoom = rooms.find((r) => r.id === roomId) ?? null
  const curRoomName = roomNames.get(currentStay.room_service_id) ?? ''

  const effectiveChangedAt = useMemo(() => {
    if (mode === 'start') return currentStay.started_at
    if (mode === 'custom') {
      return (
        localHospitalDateTimeToIso(customDate, customTime, timeZone) ??
        new Date().toISOString()
      )
    }
    return new Date().toISOString()
  }, [mode, currentStay.started_at, customDate, customTime, timeZone])

  const beforeAfter = useMemo(() => {
    if (mode !== 'start' || !selectedRoom || selectedRoom.price === null) {
      return null
    }
    const nowIso = new Date().toISOString()
    const before = computeRoomCharges({
      admittedAt,
      leavingAt: nowIso,
      rule,
      timeZone,
      bedStays: allStays.map((s) => ({
        ...s,
        room_name: roomNames.get(s.room_service_id) ?? '',
      })),
    })
    const replaced = allStays.map((s) =>
      s.id === currentStay.id ? { ...s, ended_at: currentStay.started_at } : s,
    )
    replaced.push({
      id: 'preview-next',
      clinic_id: clinicId,
      visit_id: visitId,
      room_service_id: selectedRoom.id,
      bed_label: bedLabel.trim() || '—',
      started_at: currentStay.started_at,
      ended_at: null,
      price_per_night: selectedRoom.price,
      created_by: currentStay.created_by,
      created_at: currentStay.created_at,
      seq: 0,
    })
    const after = computeRoomCharges({
      admittedAt,
      leavingAt: nowIso,
      rule,
      timeZone,
      bedStays: replaced.map((s) => ({
        ...s,
        room_name: roomNames.get(s.room_service_id) ?? '',
      })),
    })
    return { before: before.totalAmount, after: after.totalAmount }
  }, [
    mode,
    selectedRoom,
    admittedAt,
    rule,
    timeZone,
    allStays,
    roomNames,
    currentStay,
    clinicId,
    visitId,
    bedLabel,
  ])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedRoom || selectedRoom.price === null) {
      setError(t('patients:admission.roomRequired'))
      return
    }
    if (!bedLabel.trim()) {
      setError(t('patients:admission.bedRequired'))
      return
    }
    setError('')
    onConfirm({
      roomServiceId: selectedRoom.id,
      bedLabel: bedLabel.trim(),
      changedAt: effectiveChangedAt,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('patients:admission.changeBedTitle')}</DialogTitle>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
          <BodyText tone="quiet">
            {t('patients:admission.changeBedNow', {
              room: curRoomName,
              bed: currentStay.bed_label,
              price: formatMoney(
                currentStay.price_per_night,
                currency,
                lang,
                true,
              ),
            })}
          </BodyText>

          <div className="flex flex-col gap-1.5">
            <HelpText>{t('patients:admission.newRoom')}</HelpText>
            <Choice
              ariaLabel={t('patients:admission.newRoom')}
              value={roomId}
              onChange={setRoomId}
              options={rooms.map((rm) => ({
                value: rm.id,
                disabled: rm.price === null,
                label:
                  rm.price === null
                    ? rm.name
                    : `${rm.name} (${formatMoney(rm.price, currency, lang, true)})`,
              }))}
            />
          </div>

          <div className="flex flex-col gap-1">
            <Field
              label={t('patients:admission.bedLabel')}
              value={bedLabel}
              onChange={setBedLabel}
              maxLength={40}
              autoFocus
            />
            {occupied.length > 0 ? (
              <HelpText>
                {t('patients:admission.bedInUse', {
                  beds: occupied.map((b) => b.bedLabel).join(', '),
                })}
              </HelpText>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <HelpText>{t('patients:admission.whenMoved')}</HelpText>
            <Choice
              ariaLabel={t('patients:admission.whenMoved')}
              value={mode}
              onChange={(v) => setMode(v as MoveMode)}
              options={[
                { value: 'now', label: t('patients:admission.moveNow') },
                {
                  value: 'start',
                  label: t('patients:admission.moveFromStart'),
                },
                {
                  value: 'custom',
                  label: t('patients:admission.moveAnotherTime'),
                },
              ]}
            />
            {mode === 'now' ? (
              <HelpText>{t('patients:admission.moveNowHint')}</HelpText>
            ) : null}
            {mode === 'start' && beforeAfter ? (
              <HelpText>
                {t('patients:admission.moveReplaceHint', {
                  room: curRoomName,
                  bed: currentStay.bed_label,
                  before: formatMoney(beforeAfter.before, currency, lang, true),
                  after: formatMoney(beforeAfter.after, currency, lang, true),
                })}
              </HelpText>
            ) : null}
          </div>

          {mode === 'custom' ? (
            <div className="grid grid-cols-2 gap-3">
              <Field
                label={t('patients:admission.admittedAtDate')}
                type="date"
                value={customDate}
                onChange={setCustomDateOverride}
              />
              <Field
                label={t('patients:admission.timeLabel')}
                type="time"
                value={customTime}
                onChange={setCustomTimeOverride}
              />
            </div>
          ) : null}

          {error ? (
            <ToneText tone="bad" size="base">
              {error}
            </ToneText>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => onOpenChange(false)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button type="submit" variant="main" disabled={submitting}>
              {t('patients:admission.changeBedButton')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
