import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { Choice } from '@/components/shared/Choice'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel } from '@/components/shared/SidePanel'
import { HelpText, ToneText } from '@/components/shared/Text'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { useOccupiedBedsInRoom, useRoomServices } from '@/db/admission'
import { useBillDetail } from '@/db/cashier'
import { getHospitalDb } from '@/db/database'
import { useHospitalRecord } from '@/db/hospital'
import { useI18nNamespaces } from '@/i18n'
import {
  dateTimeInputPartsInTimeZone,
  localHospitalDateTimeToIso,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { computeRoomCharges, type RoomChargeRule } from '@/rules/admission'
import { admitVisitOp } from '@/sync/admissionApply'

export function AdmitView() {
  const ready = useI18nNamespaces(['patients'])
  if (!ready) return <LoadingRows rows={4} />
  return <AdmitViewContent />
}

function AdmitViewContent() {
  const { code = '', visitId = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['patients', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const outletCtx = useOutletContext<
    { activeStaffId?: string; activeDeviceId?: string } | undefined
  >()
  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const rule = (clinic?.room_charge_rule ?? 'per_night') as RoomChargeRule

  const [fallbackStaffId, setFallbackStaffId] = useState('')
  useEffect(() => {
    if (outletCtx?.activeStaffId || !normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .local_staff_auth.toCollection()
      .first()
      .then((s) => {
        if (!cancelled && s) setFallbackStaffId(s.staff_id)
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])
  const staffId = outletCtx?.activeStaffId || fallbackStaffId

  const { data: detail, loading } = useBillDetail(
    normalizedCode,
    clinicId,
    visitId,
  )
  const rooms = useRoomServices(normalizedCode, clinicId)

  const [roomId, setRoomId] = useState('')
  const [bedLabel, setBedLabel] = useState('')
  const [dateOverride, setDateOverride] = useState<string | null>(null)
  const [timeOverride, setTimeOverride] = useState<string | null>(null)
  const [error, setError] = useState('')
  const { submitting, runLocked } = useSubmitLock()

  const nowParts = useMemo(
    () => dateTimeInputPartsInTimeZone(new Date(), timeZone),
    [timeZone],
  )
  const admitDate = dateOverride ?? nowParts.date
  const admitTime = timeOverride ?? nowParts.time

  const occupiedBeds = useOccupiedBedsInRoom(normalizedCode, roomId, visitId)
  const selectedRoom = rooms.find((r) => r.id === roomId) ?? null
  const sameBedOccupant = occupiedBeds.find(
    (b) => b.bedLabel.trim().toLowerCase() === bedLabel.trim().toLowerCase(),
  )

  const admittedIso =
    localHospitalDateTimeToIso(admitDate, admitTime, timeZone) ??
    new Date().toISOString()
  const isFuture = Date.parse(admittedIso) > Date.now() + 60_000

  const previewRoom = useMemo(() => {
    if (!selectedRoom || selectedRoom.price === null || isFuture) return null
    return computeRoomCharges({
      admittedAt: admittedIso,
      leavingAt: new Date().toISOString(),
      rule,
      timeZone,
      bedStays: [
        {
          id: 'preview',
          room_service_id: selectedRoom.id,
          room_name: selectedRoom.name,
          bed_label: bedLabel.trim() || '—',
          started_at: admittedIso,
          ended_at: null,
          price_per_night: selectedRoom.price,
        },
      ],
    })
  }, [selectedRoom, admittedIso, rule, timeZone, bedLabel, isFuture])

  if (loading || !detail?.visit || !clinic) {
    return <LoadingRows rows={5} />
  }

  const patientName = detail.patient?.full_name || detail.visit.visit_number
  const owedNow = detail.totals?.balance ?? 0
  const afterAdmit = owedNow + (previewRoom?.totalAmount ?? 0)

  const submit = (openDeposit: boolean) => {
    if (!selectedRoom) {
      setError(t('patients:admission.roomRequired'))
      return
    }
    if (!bedLabel.trim()) {
      setError(t('patients:admission.bedRequired'))
      return
    }
    if (isFuture) {
      setError(t('patients:admission.futureError'))
      return
    }
    setError('')
    void runLocked(async () => {
      await admitVisitOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        visitId,
        roomServiceId: selectedRoom.id,
        bedLabel: bedLabel.trim(),
        admittedAt: admittedIso,
      })
      appFeedback.showToast({
        message: t('patients:admission.admittedToast', {
          name: patientName,
          room: selectedRoom.name,
          bed: bedLabel.trim(),
        }),
      })
      navigate(
        hospitalPath(normalizedCode, `cashier/bill/${visitId}`),
        openDeposit ? { state: { openPayment: true } } : undefined,
      )
    })
  }

  return (
    <WorkPage
      title={t('patients:admission.admitTitle', { name: patientName })}
      subtitle={detail.patient?.patient_number ?? undefined}
      panel={
        <SidePanel
          title={t('patients:admission.admissionSummary')}
          facts={[
            {
              label: t('patients:admission.roomLabel'),
              value: selectedRoom?.name ?? '—',
            },
            {
              label: t('patients:admission.owedNow'),
              value: (
                <Money amount={owedNow} currency={currency} locale={lang} />
              ),
            },
            {
              label: t('patients:admission.roomSoFar'),
              value: previewRoom ? (
                <Money
                  amount={previewRoom.totalAmount}
                  currency={currency}
                  locale={lang}
                />
              ) : (
                '—'
              ),
            },
            {
              label: t('patients:admission.afterAdmitting'),
              value: (
                <Money
                  amount={afterAdmit}
                  currency={currency}
                  locale={lang}
                  showCurrency
                />
              ),
            },
          ]}
          actions={
            <div className="flex flex-col gap-2">
              {error ? (
                <ToneText tone="bad" size="base">
                  {error}
                </ToneText>
              ) : null}
              <Button
                type="button"
                variant="main"
                size="lg"
                shortcut="Enter"
                disabled={
                  submitting || !selectedRoom || !bedLabel.trim() || isFuture
                }
                onClick={() => submit(false)}
              >
                {t('patients:admission.admitButton')}
              </Button>
              <Button
                type="button"
                variant="other"
                disabled={
                  submitting || !selectedRoom || !bedLabel.trim() || isFuture
                }
                onClick={() => submit(true)}
              >
                {t('patients:admission.admitAndDeposit')}
              </Button>
              <Button
                type="button"
                variant="other"
                shortcut="Esc"
                onClick={() =>
                  navigate(
                    hospitalPath(normalizedCode, `cashier/bill/${visitId}`),
                  )
                }
              >
                {t('common:actions.cancel')}
              </Button>
            </div>
          }
        >
          <HelpText>{t('patients:admission.noPaymentNeeded')}</HelpText>
        </SidePanel>
      }
    >
      <SectionCard>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <HelpText>{t('patients:admission.roomLabel')}</HelpText>
            <Choice
              ariaLabel={t('patients:admission.roomLabel')}
              value={roomId}
              onChange={setRoomId}
              options={rooms.map((rm) => ({
                value: rm.id,
                disabled: rm.price === null,
                label:
                  rm.price === null
                    ? `${rm.name} — ${t('patients:admission.roomUnpriced')}`
                    : `${rm.name} · ${t(
                        rule === 'per_day'
                          ? 'patients:admission.perDay'
                          : 'patients:admission.perNight',
                        { amount: formatMoney(rm.price, currency, lang, true) },
                      )}`,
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
            {sameBedOccupant ? (
              <ToneText tone="warn">
                {t('patients:admission.bedUsedBy', {
                  name: sameBedOccupant.patientName,
                  bed: bedLabel.trim(),
                })}
              </ToneText>
            ) : occupiedBeds.length > 0 ? (
              <HelpText>
                {t('patients:admission.bedInUse', {
                  beds: occupiedBeds.map((b) => b.bedLabel).join(', '),
                })}
              </HelpText>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field
              label={t('patients:admission.admittedAtDate')}
              type="date"
              value={admitDate}
              error={isFuture ? t('patients:admission.futureError') : undefined}
              onChange={setDateOverride}
            />
            <Field
              label={t('patients:admission.timeLabel')}
              type="time"
              value={admitTime}
              onChange={setTimeOverride}
            />
          </div>
        </div>
      </SectionCard>
    </WorkPage>
  )
}
