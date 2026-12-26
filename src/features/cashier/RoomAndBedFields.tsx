import { useTranslation } from 'react-i18next'
import { MethodTiles } from '@/components/shared/MethodTiles'
import { ToneArea } from '@/components/shared/ToneArea'
import { WsField, WsFieldBox, WsText } from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { useOccupiedBedsInRoom, useRoomServices } from '@/db/admission'
import { formatMoney } from '@/lib/money'
import type { RoomChargeRule } from '@/rules/admission'

export interface RoomAndBedValue {
  roomId: string
  bedLabel: string
  /** The bed that was confirmed although another patient is recorded in it. */
  usedAnyway: string
}

export interface RoomAndBedFieldsProps {
  hospitalCode: string
  clinicId: string
  visitId: string
  currency: string
  rule: RoomChargeRule
  roomLabel: string
  value: RoomAndBedValue
  errors: { room?: string; bed?: string }
  onChange: (value: RoomAndBedValue) => void
}

function bedKey(roomId: string, bedLabel: string): string {
  return `${roomId}:${bedLabel.trim().toLowerCase()}`
}

/** Room chosen, who is in the typed bed, and whether that was confirmed. */
export function useRoomAndBed(
  hospitalCode: string,
  clinicId: string,
  visitId: string,
  value: RoomAndBedValue,
) {
  const rooms = useRoomServices(hospitalCode, clinicId)
  const occupied = useOccupiedBedsInRoom(hospitalCode, value.roomId, visitId)
  const room = rooms.find((r) => r.id === value.roomId) ?? null
  const occupant = value.bedLabel.trim()
    ? (occupied.find(
        (b) =>
          b.bedLabel.trim().toLowerCase() ===
          value.bedLabel.trim().toLowerCase(),
      ) ?? null)
    : null
  const confirmed = value.usedAnyway === bedKey(value.roomId, value.bedLabel)
  return {
    rooms,
    occupied,
    room,
    occupant,
    mustConfirmBed: Boolean(occupant) && !confirmed,
  }
}

/** Room cards and bed label, the same in Admit patient and Change bed. */
export function RoomAndBedFields({
  hospitalCode,
  clinicId,
  visitId,
  currency,
  rule,
  roomLabel,
  value,
  errors,
  onChange,
}: RoomAndBedFieldsProps) {
  const { t, i18n } = useTranslation(['patients', 'common'])
  const { rooms, occupied, occupant, mustConfirmBed } = useRoomAndBed(
    hospitalCode,
    clinicId,
    visitId,
    value,
  )

  return (
    <>
      <WsFieldBox label={roomLabel} required error={errors.room}>
        <MethodTiles
          ariaLabel={roomLabel}
          align="start"
          value={value.roomId}
          onChange={(roomId) => onChange({ ...value, roomId })}
          options={rooms.map((rm) => ({
            value: rm.id,
            disabled: rm.price === null,
            label: rm.name,
            hint:
              rm.price === null
                ? t('patients:admission.roomUnpriced')
                : t(
                    rule === 'per_day'
                      ? 'patients:admission.perDay'
                      : 'patients:admission.perNight',
                    {
                      amount: formatMoney(
                        rm.price,
                        currency,
                        i18n.language,
                        true,
                      ),
                    },
                  ),
          }))}
        />
      </WsFieldBox>

      <WsField
        label={t('patients:admission.bedLabel')}
        required
        maxLength={40}
        value={value.bedLabel}
        error={errors.bed}
        help={
          occupied.length > 0 && !occupant
            ? t('patients:admission.bedInUse', {
                beds: occupied.map((b) => b.bedLabel).join(', '),
              })
            : undefined
        }
        onChange={(bedLabel) => onChange({ ...value, bedLabel })}
      />

      {occupant ? (
        <ToneArea tone="warn" compact>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <WsText weight="bold" tone="warn">
                {t('patients:admission.bedUsedBy', {
                  name: occupant.patientName,
                  bed: value.bedLabel.trim(),
                })}
              </WsText>
              <WsText tone="warn">{t('patients:admission.bedUsedHint')}</WsText>
            </div>
            {mustConfirmBed ? (
              <Button
                type="button"
                variant="other"
                size="sm"
                onClick={() =>
                  onChange({
                    ...value,
                    usedAnyway: bedKey(value.roomId, value.bedLabel),
                  })
                }
              >
                {t('patients:admission.useBedAnyway')}
              </Button>
            ) : null}
          </div>
        </ToneArea>
      ) : null}
    </>
  )
}
