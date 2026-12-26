import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { Notice } from '@/components/shared/Notice'
import { PrintPortal } from '@/components/shared/paper/PrintHost'
import {
  ReceiptPaper,
  type PaperBillLine,
} from '@/components/shared/paper/ReceiptPaper'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel } from '@/components/shared/SidePanel'
import { BodyText, HelpText } from '@/components/shared/Text'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { useVisitBedStays } from '@/db/admission'
import {
  readBillSnapshotForPrint,
  useBillDetail,
  type PrintBillSnapshot,
} from '@/db/cashier'
import { getHospitalDb } from '@/db/database'
import { useHospitalRecord } from '@/db/hospital'
import { useI18nNamespaces } from '@/i18n'
import {
  dateTimeInputPartsInTimeZone,
  formatDate,
  formatDateTime,
  localHospitalDateTimeToIso,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { computeRoomCharges, type RoomChargeRule } from '@/rules/admission'
import { computeLeftToDispense } from '@/rules/stock'
import { dischargeVisitOp } from '@/sync/admissionApply'
import { useSyncSnapshot } from '@/sync/receiver'
import { recordBillTakeOffReturnOp } from '@/sync/stockApply'

export function DischargeView() {
  const ready = useI18nNamespaces(['patients'])
  if (!ready) return <LoadingRows rows={5} />
  return <DischargeViewContent />
}

function DischargeViewContent() {
  const { code = '', visitId = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['patients', 'cashier', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const outletCtx = useOutletContext<
    { activeStaffId?: string; activeDeviceId?: string } | undefined
  >()
  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null
  const syncSnap = useSyncSnapshot(normalizedCode)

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
  const bedData = useVisitBedStays(normalizedCode, visitId)

  const nowParts = useMemo(
    () => dateTimeInputPartsInTimeZone(new Date(), timeZone),
    [timeZone],
  )
  const [dateOverride, setDateOverride] = useState<string | null>(null)
  const [timeOverride, setTimeOverride] = useState<string | null>(null)
  const [askOpen, setAskOpen] = useState(false)
  const [printSnap, setPrintSnap] = useState<{
    snap: PrintBillSnapshot
    key: number
  } | null>(null)
  const { submitting, runLocked } = useSubmitLock()

  const leftDate = dateOverride ?? nowParts.date
  const leftTime = timeOverride ?? nowParts.time
  const userEditedLeaving = dateOverride !== null || timeOverride !== null
  const leavingIso = userEditedLeaving
    ? (localHospitalDateTimeToIso(leftDate, leftTime, timeZone) ??
      new Date().toISOString())
    : new Date().toISOString()

  const visit = detail?.visit ?? null
  const rule = (visit?.room_charge_rule ??
    clinic?.room_charge_rule ??
    'per_night') as RoomChargeRule
  const activeBed = (bedData?.stays ?? [])
    .filter((b) => b.ended_at === null)
    .sort((a, b) => b.started_at.localeCompare(a.started_at))[0]

  const isFuture =
    userEditedLeaving && Date.parse(leavingIso) > Date.now() + 60_000
  const isTooEarly = Boolean(
    userEditedLeaving &&
    activeBed &&
    Date.parse(leavingIso) < Date.parse(activeBed.started_at) - 60_000,
  )

  const roomPreview = useMemo(() => {
    if (!visit?.admitted_at || !bedData) return null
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
  }, [visit?.admitted_at, bedData, leavingIso, rule, timeZone])

  const undispensed = useMemo(() => {
    if (!detail) return []
    const dispByItem = new Map<string, { d: number; r: number }>()
    for (const dp of detail.dispenses) {
      const cur = dispByItem.get(dp.bill_item_id) ?? { d: 0, r: 0 }
      if (dp.kind === 'dispense') cur.d += dp.quantity
      else cur.r += dp.quantity
      dispByItem.set(dp.bill_item_id, cur)
    }
    const takenOff = new Map<string, number>()
    for (const it of detail.billItems) {
      if (!it.cancelled_at && it.takes_back_item_id) {
        takenOff.set(
          it.takes_back_item_id,
          (takenOff.get(it.takes_back_item_id) ?? 0) + Math.abs(it.quantity),
        )
      }
    }
    return detail.billItems
      .filter(
        (it) =>
          it.kind === 'product' && !it.cancelled_at && !it.takes_back_item_id,
      )
      .map((it) => {
        const s = dispByItem.get(it.id) ?? { d: 0, r: 0 }
        const left = computeLeftToDispense({
          itemQuantity: it.quantity,
          unitSize: it.unit_size,
          takenOffUnits: takenOff.get(it.id) ?? 0,
          dispensedSmallest: s.d,
          returnedSmallest: s.r,
        })
        return { item: it, left }
      })
      .filter((x) => x.left.leftSmallest > 0)
  }, [detail])

  if (loading || !visit || !clinic) {
    return <LoadingRows rows={5} />
  }

  const patientName = detail?.patient?.full_name || visit.visit_number
  const baseTotal = detail?.totals?.total ?? 0
  const roomTotal = roomPreview?.totalAmount ?? 0
  const finalTotal = baseTotal + roomTotal
  const paid = detail?.totals?.paid ?? 0
  const finalBalance = finalTotal - paid

  const billRows = [
    ...(detail?.billItems ?? [])
      .filter((i) => !i.cancelled_at)
      .map((i) => ({
        id: i.id,
        name: i.name,
        qty: String(i.quantity),
        price: i.unit_price,
        amount: i.amount,
      })),
    ...(roomPreview?.lines ?? []).map((l) => ({
      id: `room-${l.bed_stay_id}`,
      name: [l.room_name, l.bed_label].filter(Boolean).join(', '),
      qty: t(
        l.unit_name === 'day'
          ? 'patients:admission.unitDay'
          : 'patients:admission.unitNight',
        { count: l.quantity },
      ),
      price: l.unit_price,
      amount: l.amount,
    })),
  ]

  const columns: readonly DataTableColumn<(typeof billRows)[number]>[] = [
    {
      key: 'item',
      header: t('cashier:columns.item'),
      render: (r) => <BodyText weight="semibold">{r.name}</BodyText>,
    },
    {
      key: 'qty',
      header: t('cashier:columns.qty'),
      align: 'center',
      render: (r) => <BodyText numeric>{r.qty}</BodyText>,
    },
    {
      key: 'price',
      header: t('cashier:columns.unitPrice'),
      align: 'right',
      render: (r) =>
        r.price === null ? (
          <HelpText>—</HelpText>
        ) : (
          <Money amount={r.price} currency={currency} locale={lang} />
        ),
    },
    {
      key: 'amount',
      header: t('cashier:columns.amount'),
      align: 'right',
      render: (r) =>
        r.amount === null ? (
          <HelpText>—</HelpText>
        ) : (
          <Money amount={r.amount} currency={currency} locale={lang} />
        ),
    },
  ]

  const confirmDischarge = () => {
    void runLocked(async () => {
      await dischargeVisitOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        visitId,
        dischargedAt: leavingIso,
      })
      const snap = await readBillSnapshotForPrint(normalizedCode, visitId)
      setAskOpen(false)
      appFeedback.showToast({
        message: t('patients:admission.dischargedToast', { name: patientName }),
      })
      if (snap) {
        setPrintSnap({ snap, key: Date.now() })
      } else {
        navigate(hospitalPath(normalizedCode, `cashier/bill/${visitId}`))
      }
    })
  }

  const unitsLabel = t(
    roomPreview?.unitName === 'day'
      ? 'patients:admission.unitDay'
      : 'patients:admission.unitNight',
    { count: roomPreview?.totalUnits ?? 1 },
  )

  return (
    <>
      <WorkPage
        title={t('patients:admission.dischargeTitle', { name: patientName })}
        subtitle={
          detail?.patient?.patient_number
            ? `${detail.patient.patient_number} · ${formatDate(visit.admitted_at, lang, timeZone)}`
            : undefined
        }
        notice={
          <div className="flex flex-col gap-2">
            {!syncSnap.online ? (
              <Notice
                tone="warn"
                title={t('patients:admission.offlineDischargeTitle')}
                body={t('patients:admission.offlineDischargeBody')}
              />
            ) : null}
            {undispensed.length > 0 ? (
              <Notice
                tone="warn"
                title={t('patients:admission.drugsNotGivenTitle')}
                body={t('patients:admission.drugsNotGivenBody')}
                action={
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    disabled={submitting}
                    onClick={() => {
                      const first = undispensed[0]
                      const units = Math.max(
                        1,
                        Math.floor(
                          first.left.leftSmallest /
                            Math.max(1, first.item.unit_size),
                        ),
                      )
                      void runLocked(async () => {
                        await recordBillTakeOffReturnOp({
                          hospitalCode: normalizedCode,
                          clinicId,
                          staffId,
                          deviceId: outletCtx?.activeDeviceId,
                          payload: {
                            id: crypto.randomUUID(),
                            visit_id: visitId,
                            takes_back_item_id: first.item.id,
                            quantity: units,
                            given_at: first.item.given_at,
                          },
                        })
                      })
                    }}
                  >
                    {t('patients:admission.takeOffBill')}
                  </Button>
                }
              />
            ) : null}
            <Notice tone="info" title={t('patients:admission.checkServices')} />
          </div>
        }
        controls={
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field
              label={t('patients:admission.leftAtDate')}
              type="date"
              value={leftDate}
              error={
                isFuture
                  ? t('patients:admission.futureError')
                  : isTooEarly && activeBed
                    ? t('patients:admission.leftEarlyError', {
                        when: formatDateTime(
                          activeBed.started_at,
                          lang,
                          timeZone,
                        ),
                      })
                    : undefined
              }
              onChange={setDateOverride}
            />
            <Field
              label={t('patients:admission.timeLabel')}
              type="time"
              value={leftTime}
              onChange={setTimeOverride}
            />
          </div>
        }
        panel={
          <SidePanel
            title={t('cashier:paper.total')}
            facts={[
              {
                label: t('cashier:columns.total'),
                value: (
                  <Money
                    amount={finalTotal}
                    currency={currency}
                    locale={lang}
                  />
                ),
              },
              {
                label: t('cashier:columns.paid'),
                value: (
                  <Money amount={paid} currency={currency} locale={lang} />
                ),
              },
            ]}
            amountLabel={
              finalBalance < 0
                ? t('cashier:bill.toGiveBack')
                : t('cashier:columns.balance')
            }
            amountValue={
              <Money
                amount={Math.abs(finalBalance)}
                currency={currency}
                locale={lang}
                showCurrency
                size="balance"
              />
            }
            actions={
              <div className="flex flex-col gap-2">
                <Button
                  type="button"
                  variant="main"
                  size="lg"
                  disabled={submitting || isFuture || isTooEarly}
                  onClick={() => setAskOpen(true)}
                >
                  {t('patients:admission.dischargeAndPrint')}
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
                  {t('patients:admission.backToBill')}
                </Button>
              </div>
            }
          >
            <HelpText>{t('patients:admission.canLeaveWithBalance')}</HelpText>
          </SidePanel>
        }
      >
        <SectionCard>
          <DataTable columns={columns} rows={billRows} />
        </SectionCard>
      </WorkPage>

      <Dialog open={askOpen} onOpenChange={setAskOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('patients:admission.dischargeAskTitle', { name: patientName })}
            </DialogTitle>
          </DialogHeader>
          <BodyText>
            {finalBalance > 0
              ? t('patients:admission.dischargeAskBody', {
                  units: unitsLabel,
                  balance: formatMoney(finalBalance, currency, lang, true),
                })
              : finalBalance < 0
                ? t('patients:admission.dischargeAskCredit', {
                    units: unitsLabel,
                    credit: formatMoney(
                      Math.abs(finalBalance),
                      currency,
                      lang,
                      true,
                    ),
                  })
                : t('patients:admission.dischargeAskPaid', {
                    units: unitsLabel,
                  })}
          </BodyText>
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              shortcut="Esc"
              onClick={() => setAskOpen(false)}
            >
              {t('patients:admission.goBack')}
            </Button>
            <Button
              type="button"
              variant="main"
              shortcut="Enter"
              disabled={submitting}
              onClick={confirmDischarge}
            >
              {t('patients:admission.dischargeAndPrint')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {printSnap ? (
        <PrintPortal
          triggerKey={printSnap.key}
          onAfterPrint={() => {
            setPrintSnap(null)
            navigate(hospitalPath(normalizedCode, `cashier/bill/${visitId}`))
          }}
        >
          <ReceiptPaper
            header={{
              hospitalName: clinic.name,
              address: clinic.address,
              phone: clinic.phone,
              footer: clinic.receipt_footer,
              isTestData: clinic.is_sample,
            }}
            title={t('cashier:paper.billTitle')}
            visitNumber={printSnap.snap.visit.visit_number}
            patientLabel={patientName}
            patientNumber={printSnap.snap.patient?.patient_number ?? null}
            dateLabel={formatDateTime(
              printSnap.snap.visit.discharged_at ?? leavingIso,
              lang,
              timeZone,
            )}
            cashierName={
              (outletCtx as { activeStaffName?: string } | undefined)
                ?.activeStaffName ?? ''
            }
            currency={currency}
            items={printSnap.snap.billItems
              .filter((i) => !i.cancelled_at)
              .map((i): PaperBillLine => {
                let name = i.name
                if (i.kind === 'room' && printSnap.snap.roomLines.length > 0) {
                  const match =
                    printSnap.snap.roomLines.find(
                      (l) =>
                        l.room_service_id === i.service_id &&
                        l.quantity === i.quantity &&
                        [l.room_name, l.bed_label]
                          .filter(Boolean)
                          .join(', ') === i.name,
                    ) ??
                    printSnap.snap.roomLines.find(
                      (l) =>
                        l.room_service_id === i.service_id &&
                        l.quantity === i.quantity,
                    ) ??
                    printSnap.snap.roomLines.find(
                      (l) => l.room_service_id === i.service_id,
                    )
                  if (match) {
                    const unitLbl =
                      match.unit_name === 'night'
                        ? t('cashier:bill.nights', { count: i.quantity })
                        : t('cashier:bill.days', { count: i.quantity })
                    const startStr = formatDate(
                      match.started_at,
                      lang,
                      timeZone,
                    )
                    const endStr = formatDate(
                      match.ended_at ?? i.given_at ?? leavingIso,
                      lang,
                      timeZone,
                    )
                    name = `${i.name} — ${unitLbl} (${t('cashier:paper.dateRange', { start: startStr, end: endStr })})`
                  }
                }
                return {
                  id: i.id,
                  name,
                  quantity: i.quantity,
                  unitLabel: i.unit_name,
                  unitSize: i.unit_size,
                  unitPrice: i.unit_price,
                  amount: i.amount,
                  cancelled: false,
                  isRoom: i.kind === 'room',
                  isProduct: i.kind === 'product',
                }
              })}
            total={printSnap.snap.totals.total}
            paid={printSnap.snap.totals.paid}
            balance={printSnap.snap.totals.balance}
          />
        </PrintPortal>
      ) : null}
    </>
  )
}
