import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import { Popup } from '@/components/shared/Popup'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  SharedIcon,
  SubHeading,
  WsField,
  WsSplitPopupBody,
  WsSummaryRow,
  WsText,
  WsRule,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { useVisitBedStays } from '@/db/admission'
import {
  readBillSnapshotForPrint,
  useBillDetail,
  type PrintBillSnapshot,
} from '@/db/cashier'
import type { BillItemRecord } from '@/db/types'
import { useHospitalRecord } from '@/db/hospital'
import { AdmissionBillTable } from '@/features/cashier/AdmissionBillTable'
import { FinalBillPaper } from '@/features/cashier/FinalBillPaper'
import { useActiveStaff } from '@/features/cashier/useActiveStaff'
import { useI18nNamespaces } from '@/i18n'
import {
  dateTimeInputPartsInTimeZone,
  formatDayMonth,
  formatTime,
  localHospitalDateTimeToIso,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  computeBillTotalsWithRoom,
  computeRoomCharges,
  type RoomChargeRule,
} from '@/rules/admission'
import { listUndispensedItems } from '@/rules/stock'
import { dischargeVisitOp } from '@/sync/admissionApply'
import { useSyncSnapshot } from '@/sync/receiver'
import { recordBillTakeOffReturnOp } from '@/sync/stockApply'

export interface DischargePatientPopupProps {
  hospitalCode: string
  visitId: string
  onClose: () => void
  /** After the final bill went to the printer. */
  onDischarged: () => void
}

export function DischargePatientPopup(props: DischargePatientPopupProps) {
  const ready = useI18nNamespaces(['patients', 'cashier'])
  return ready ? <DischargePatientForm {...props} /> : null
}

function DischargePatientForm({
  hospitalCode,
  visitId,
  onClose,
  onDischarged,
}: DischargePatientPopupProps) {
  const { t, i18n } = useTranslation(['patients', 'cashier', 'common'])
  const lang = i18n.language
  const clinic = useHospitalRecord(hospitalCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const online = useSyncSnapshot(hospitalCode).online
  const { staffId, staffName, deviceId } = useActiveStaff(hospitalCode)
  const { data: detail } = useBillDetail(hospitalCode, clinicId, visitId)
  const bedData = useVisitBedStays(hospitalCode, visitId)

  const [dateOverride, setDateOverride] = useState<string | null>(null)
  const [timeOverride, setTimeOverride] = useState<string | null>(null)
  const [printJob, setPrintJob] = useState<{
    snapshot: PrintBillSnapshot
    key: number
  } | null>(null)
  const { submitting, runLocked } = useSubmitLock()

  const openedAt = useMemo(() => new Date(), [])
  const nowParts = useMemo(
    () => dateTimeInputPartsInTimeZone(openedAt, timeZone),
    [openedAt, timeZone],
  )
  const leftDate = dateOverride ?? nowParts.date
  const leftTime = timeOverride ?? nowParts.time
  const edited = dateOverride !== null || timeOverride !== null
  const typedIso = edited
    ? localHospitalDateTimeToIso(leftDate, leftTime, timeZone)
    : null
  const leavingIso = typedIso ?? openedAt.toISOString()

  const visit = detail?.visit ?? null
  const rule = (visit?.room_charge_rule ??
    clinic?.room_charge_rule ??
    'per_night') as RoomChargeRule
  const activeBed = (bedData?.stays ?? [])
    .filter((b) => b.ended_at === null)
    .sort((a, b) => b.started_at.localeCompare(a.started_at))[0]

  const isFuture = edited && Date.parse(leavingIso) > Date.now() + 60_000
  const isTooEarly = Boolean(
    edited &&
    activeBed &&
    Date.parse(leavingIso) < Date.parse(activeBed.started_at) - 60_000,
  )
  const timeError =
    edited && !typedIso
      ? t('patients:admission.timeRequired')
      : isFuture
        ? t('patients:admission.futureError')
        : isTooEarly && activeBed
          ? t('patients:admission.leftEarlyError', {
              when: `${formatDayMonth(activeBed.started_at, lang, timeZone)} · ${formatTime(activeBed.started_at, lang, timeZone)}`,
            })
          : undefined

  const room = useMemo(() => {
    if (!visit?.admitted_at || visit.discharged_at || !bedData) return null
    return computeRoomCharges({
      admittedAt: visit.admitted_at,
      leavingAt: leavingIso,
      rule,
      timeZone,
      bedStays: bedData.stays.map((s) => ({
        ...s,
        room_name: bedData.roomNames.get(s.room_service_id) ?? '',
      })),
    })
  }, [
    visit?.admitted_at,
    visit?.discharged_at,
    bedData,
    leavingIso,
    rule,
    timeZone,
  ])

  const undispensed = useMemo(
    () =>
      detail ? listUndispensedItems(detail.billItems, detail.dispenses) : [],
    [detail],
  )

  if (!clinic || !visit || !bedData) return null

  const patientName = detail?.patient?.is_unknown_patient
    ? t('patients:unknownPatient')
    : detail?.patient?.full_name || visit.visit_number
  const services = detail?.totals?.total ?? 0
  const final = computeBillTotalsWithRoom({
    savedTotal: services,
    paid: detail?.totals?.paid ?? 0,
    roomSoFarTotal: room?.totalAmount ?? 0,
  })
  const money = (amount: number) => formatMoney(amount, currency, lang, true)
  const units = t(
    rule === 'per_day'
      ? 'patients:admission.unitDay'
      : 'patients:admission.unitNight',
    { count: room?.totalUnits ?? 0 },
  )
  const tone =
    final.balance > 0 ? 'debt' : final.balance < 0 ? 'ok' : ('ok' as const)

  const takeOff = (item: BillItemRecord, quantity: number) => {
    void runLocked(async () => {
      await recordBillTakeOffReturnOp({
        hospitalCode,
        clinicId,
        staffId,
        deviceId,
        payload: {
          id: crypto.randomUUID(),
          visit_id: visitId,
          takes_back_item_id: item.id,
          quantity,
          given_at: item.given_at,
        },
      })
    })
  }

  const discharge = () => {
    if (timeError) return
    void runLocked(async () => {
      await dischargeVisitOp({
        hospitalCode,
        clinicId,
        staffId,
        deviceId,
        visitId,
        dischargedAt: edited ? leavingIso : new Date().toISOString(),
      })
      const snapshot = await readBillSnapshotForPrint(hospitalCode, visitId)
      appFeedback.showToast({
        message: t('patients:admission.dischargedToast', { name: patientName }),
      })
      if (snapshot) setPrintJob({ snapshot, key: Date.now() })
      else onDischarged()
    })
  }

  if (printJob) {
    return (
      <PrintPortal triggerKey={printJob.key} onAfterPrint={onDischarged}>
        <FinalBillPaper
          clinic={clinic}
          snapshot={printJob.snapshot}
          staffName={staffName}
        />
      </PrintPortal>
    )
  }

  return (
    <Popup
      open
      size="discharge"
      bodyScroll={false}
      title={t('patients:admission.dischargeTitle')}
      subtitle={[
        patientName,
        detail?.patient?.patient_number,
        t('patients:admission.billNumber', { number: visit.visit_number }),
      ]
        .filter(Boolean)
        .join(' · ')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={
        <WsText tone="quiet">{t('patients:admission.dischargeEnds')}</WsText>
      }
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="button"
            variant="main"
            className="md:min-w-44"
            disabled={
              submitting || Boolean(timeError) || visit.discharged_at !== null
            }
            onClick={discharge}
          >
            {t('patients:admission.dischargeAndPrint')}
          </Button>
        </>
      }
    >
      <WsSplitPopupBody
        layout="discharge"
        left={
          <>
            {online ? null : (
              <ToneArea tone="warn" compact>
                <WsText weight="bold" tone="warn" className="block">
                  {t('patients:admission.offlineDischargeTitle')}
                </WsText>
                <WsText tone="warn">
                  {t('patients:admission.offlineDischargeBody')}
                </WsText>
              </ToneArea>
            )}
            <div className="grid grid-cols-2 gap-5">
              <WsField
                label={t('patients:admission.leftAtDate')}
                type="date"
                value={leftDate}
                error={timeError}
                onChange={setDateOverride}
              />
              <WsField
                label={t('patients:admission.timeLabel')}
                type="time"
                value={leftTime}
                onChange={setTimeOverride}
              />
            </div>
            {undispensed.length > 0 ? (
              <ToneArea tone="warn" compact>
                <WsText weight="bold" tone="warn" className="block">
                  {t('patients:admission.drugsNotGivenTitle')}
                </WsText>
                <WsText tone="warn">
                  {t('patients:admission.drugsNotGivenBody')}
                </WsText>
                <ul className="mt-2 flex flex-col gap-2">
                  {undispensed.map(({ item, left }) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-3"
                    >
                      <div className="flex min-w-0 flex-col">
                        <WsText weight="bold">{item.name}</WsText>
                        <WsText tone="quiet" numeric>
                          {t('patients:admission.notIssued', {
                            count: left.leftSmallest,
                          })}
                        </WsText>
                      </div>
                      {left.maxTakeOffUnits > 0 ? (
                        <Button
                          type="button"
                          variant="other"
                          size="sm"
                          disabled={submitting}
                          aria-label={`${t('patients:admission.takeOffBill')}: ${item.name}`}
                          onClick={() => takeOff(item, left.maxTakeOffUnits)}
                        >
                          {t('patients:admission.takeOffBill')}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </ToneArea>
            ) : null}
            <SubHeading className="mt-1">
              {t('patients:admission.finalBillPreview')}
            </SubHeading>
            <AdmissionBillTable
              items={(detail?.billItems ?? []).filter((i) => !i.cancelled_at)}
              room={room}
              perDay={rule === 'per_day'}
              currency={currency}
            />
            <ToneArea tone="main" className="mt-1">
              <div className="flex gap-3">
                <SharedIcon name="check" tone="main" className="mt-0.5" />
                <div className="flex flex-col gap-0.5">
                  <WsText weight="bold" tone="main">
                    {t('patients:admission.checkServices')}
                  </WsText>
                  <WsText tone="quiet">
                    {t('patients:admission.checkServicesHint')}
                  </WsText>
                </div>
              </div>
            </ToneArea>
          </>
        }
        right={
          <>
            <SubHeading size="section" className="mb-3">
              {t('patients:admission.dischargeSummary')}
            </SubHeading>
            <WsSummaryRow
              label={t('patients:admission.servicesAndDrugs')}
              value={money(services)}
            />
            <WsSummaryRow
              label={`${t('patients:admission.roomCharges')} · ${units}`}
              value={money(room?.totalAmount ?? 0)}
            />
            <WsRule />
            <WsSummaryRow
              strong
              label={t('patients:admission.finalTotal')}
              value={money(final.total)}
            />
            <WsSummaryRow
              label={t('patients:admittedWs.depositsPaid')}
              value={money(final.paid)}
              tone="ok"
            />
            <ToneArea tone={tone} className="mt-1">
              <WsText weight="bold" tone={tone} className="mb-2 block">
                {final.balance > 0
                  ? t('patients:admission.balanceRemaining')
                  : final.balance < 0
                    ? t('patients:ws.toGiveBack')
                    : t('patients:admittedWs.finalBalance')}
              </WsText>
              <WsText size="amount" weight="bold" tone={tone} numeric>
                {money(Math.abs(final.balance))}
              </WsText>
            </ToneArea>
            {final.balance > 0 ? (
              <div className="mt-3 flex flex-col gap-0.5">
                <WsText weight="bold" tone="debt">
                  {t('patients:admission.canLeaveWithBalance')}
                </WsText>
                <WsText tone="quiet">
                  {t('patients:admission.unpaidStays')}
                </WsText>
              </div>
            ) : (
              <WsText tone="quiet" className="mt-3">
                {final.balance < 0
                  ? t('patients:admission.refundHint')
                  : t('patients:admission.nothingToPay')}
              </WsText>
            )}
          </>
        }
      />
    </Popup>
  )
}
