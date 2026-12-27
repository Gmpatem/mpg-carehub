import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CountIsLowerDialog } from '@/components/shared/CountIsLowerDialog'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { isPopupOpen } from '@/components/shared/Popup'
import { Status } from '@/components/shared/Status'
import { WorkspacePanel } from '@/components/shared/Workspace'
import {
  RecordTitle,
  SharedIcon,
  SubHeading,
  WsEmptyState,
  WsText,
} from '@/components/shared/WorkspaceParts'
import {
  WsDateButton,
  WsFigure,
  WsNoteBar,
  WsTimeChoice,
} from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import type { ClinicRecord } from '@/db/types'
import { AddDrugsPopup } from '@/features/pharmacy/AddDrugsPopup'
import { DispenseTable } from '@/features/pharmacy/DispenseTable'
import type { DrugDraft } from '@/features/pharmacy/drugDrafts'
import {
  GivenOutTable,
  type GivenOutRow,
} from '@/features/pharmacy/GivenOutTable'
import { LinkBarcodePopup } from '@/features/pharmacy/LinkBarcodePopup'
import { NotScannedPopup } from '@/features/pharmacy/NotScannedPopup'
import { RemoveItemPopup } from '@/features/pharmacy/RemoveItemPopup'
import {
  TakeBackPopup,
  type TakeBackAnswer,
} from '@/features/pharmacy/TakeBackPopup'
import { useDispense, type DispenseRow } from '@/features/pharmacy/useDispense'
import { usePatientLines } from '@/i18n/usePatientLines'
import {
  dateTimeInputPartsInTimeZone,
  formatDayMonthYear,
  todayIsoDateInTimeZone,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { roleAllowsAction } from '@/rules/permissions'
import { cancelBillItemOp } from '@/sync/cashierOps'
import { recordDispenseReturnOp } from '@/sync/stockApply'

const TIME_CHOICES = [0, 15, 30, 45, 60, 90, 120, 180, 240]

export interface DispensePanelProps {
  hospitalCode: string
  clinic: ClinicRecord
  visitId: string
  staffId: string
  roles: readonly string[]
  deviceId?: string
  forwarded?: readonly DrugDraft[]
  /** Back to the list, or on to the next patient. */
  onLeave: () => void
}

/** The open patient of Waiting for drugs: what to give, and what was given. */
export function DispensePanel({
  hospitalCode,
  clinic,
  visitId,
  staffId,
  roles,
  deviceId,
  forwarded,
  onLeave,
}: DispensePanelProps) {
  const { t, i18n } = useTranslation(['pharmacy', 'common'])
  const lang = i18n.language
  const timeZone = clinic.time_zone ?? null
  const currency = clinic.currency
  const { nameOf, numberSexAgeLine } = usePatientLines(timeZone)
  const [adding, setAdding] = useState(false)
  const [takingBack, setTakingBack] = useState<GivenOutRow | null>(null)
  const [removing, setRemoving] = useState<DispenseRow | null>(null)
  const { submitting: changing, runLocked } = useSubmitLock()
  const dispense = useDispense({
    hospitalCode,
    clinic,
    visitId,
    staffId,
    deviceId,
    forwarded,
    onAllGiven: onLeave,
  })
  const { detail, rows, giving, staged, money, payment, status } = dispense

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isPopupOpen()) onLeave()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onLeave])

  if (detail === undefined) return <LoadingRows rows={6} />
  if (!detail || !status) {
    return (
      <WsEmptyState
        icon="receipt"
        title={t('pharmacy:dispense.billNotFound')}
        body={t('pharmacy:emptyBody')}
      />
    )
  }

  const { visit, patient } = detail
  const name = visit.is_walk_in
    ? visit.buyer_name || t('pharmacy:walkIn')
    : patient
      ? nameOf(patient)
      : visit.visit_number
  const bill = t('pharmacy:dispense.billLabel', { number: visit.visit_number })
  const bed = detail.activeBed
    ? [detail.activeBed.room_name, detail.activeBed.bed_label]
        .filter(Boolean)
        .join(' / ')
    : ''
  const amount = (value: number) => formatMoney(value, currency, lang, true)
  const addedAmount = rows
    .filter((r) => r.source === 'bill' && r.isNew)
    .reduce((sum, r) => sum + r.amount, 0)
  const paymentNote = {
    fine: '',
    walk_in_wait: t('pharmacy:newList.walkInBlocked'),
    walk_in_look: t('pharmacy:newList.walkInOfflineWarn'),
    block: addedAmount
      ? t('pharmacy:dispense.addedDueBlocked', {
          amount: amount(addedAmount),
        })
      : t('pharmacy:dispense.unpaidBlock'),
    warn: addedAmount
      ? t('pharmacy:dispense.addedDue', { amount: amount(addedAmount) })
      : t('pharmacy:dispense.unpaidWarn'),
  }[payment]

  const mainLabel =
    dispense.drafts.length > 0 || (staged && rows.length === 0)
      ? t('pharmacy:dispense.saveAndGiveOut')
      : dispense.lowered
        ? t('pharmacy:dispense.dispense')
        : t('pharmacy:dispense.dispenseAll')
  const nothingLeft = rows.length === 0
  const hasGiven = detail.dispenses.length > 0

  const saveTakeBack = (row: GivenOutRow, answer: TakeBackAnswer) =>
    void runLocked(async () => {
      let rest = answer.quantity
      const batches = []
      for (const m of detail.movsByDispense.get(row.dispense.id) ?? []) {
        if (m.kind !== 'dispense' || rest <= 0) continue
        const quantity = Math.min(Math.abs(m.quantity), rest)
        batches.push({
          batch_id: m.batch_id,
          movement_id: crypto.randomUUID(),
          quantity,
          removed_movement_id: answer.reusable ? null : crypto.randomUUID(),
        })
        rest -= quantity
      }
      if (batches.length === 0) return
      await recordDispenseReturnOp({
        hospitalCode,
        clinicId: clinic.id,
        staffId,
        deviceId,
        payload: {
          id: crypto.randomUUID(),
          visit_id: visitId,
          bill_item_id: row.dispense.bill_item_id,
          ...answer,
          removed_document_id: answer.reusable ? null : crypto.randomUUID(),
          batches,
        },
      })
      setTakingBack(null)
    })

  return (
    <>
      <WorkspacePanel
        className="flex-1"
        headClassName="mx-4 px-0 pt-4 pb-3.5 md:mx-7"
        bodyClassName="px-4 pb-5 md:px-7"
        footClassName="flex min-h-work-foot flex-wrap items-center justify-between gap-3 md:px-7"
        head={
          <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
            <div className="flex min-w-0 flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <RecordTitle>{name}</RecordTitle>
                <Status
                  tone={status.tone === 'info' ? 'neutral' : status.tone}
                  label={status.label}
                />
              </div>
              <WsText size="item" tone="quiet">
                {[
                  staged && patient
                    ? patient.patient_number
                    : patient && numberSexAgeLine(patient),
                  bill,
                  dispense.isAdmitted ? bed : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </WsText>
            </div>
            {staged ? null : (
              <div className="flex flex-wrap gap-x-7 gap-y-2 xl:[&>*]:min-w-32">
                <WsFigure
                  align="right"
                  label={t('pharmacy:dispense.total')}
                  value={amount(money.total)}
                />
                <WsFigure
                  align="right"
                  label={t('pharmacy:dispense.paid')}
                  value={amount(money.paid)}
                />
                <WsFigure
                  align="right"
                  label={t('pharmacy:dispense.balance')}
                  value={amount(money.balance)}
                  tone={money.balance > 0 ? 'warn' : 'ink'}
                />
              </div>
            )}
          </div>
        }
        foot={
          <>
            <div className="flex min-w-0 flex-col gap-0.5">
              {dispense.drafts.length > 0 ? (
                <>
                  <WsText size="item" weight="bold">
                    {t('pharmacy:dispense.newItems', {
                      count: dispense.drafts.length,
                      amount: amount(dispense.draftTotal),
                    })}
                  </WsText>
                  <WsText tone="quiet">
                    {t('pharmacy:dispense.notSavedYet')}
                  </WsText>
                </>
              ) : (
                <WsText size="item" weight="bold" tone="quiet">
                  {!nothingLeft
                    ? t('pharmacy:dispense.itemsToGive', {
                        count: giving.length,
                      })
                    : staged
                      ? t('pharmacy:dispense.addToGiveOut')
                      : hasGiven
                        ? t('pharmacy:dispense.everythingGiven')
                        : t('pharmacy:dispense.noDrugsYet')}
                </WsText>
              )}
            </div>
            {staged || !nothingLeft ? (
              <Button
                type="button"
                variant="main"
                size="lg"
                className="min-w-55 px-10"
                loading={dispense.submitting}
                disabled={dispense.blocked || giving.length === 0}
                onClick={() => dispense.pressGiveOut(name)}
              >
                {mainLabel}
              </Button>
            ) : null}
          </>
        }
      >
        <div className="flex flex-col gap-6">
          <section className="flex flex-col gap-3 pt-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SubHeading size="section">
                {t('pharmacy:dispense.toGive')}
              </SubHeading>
              <div className="flex flex-wrap items-center gap-4">
                {!staged && payment === 'fine' && !nothingLeft ? (
                  <WsText tone="quiet">
                    {t('pharmacy:dispense.scanHint')}
                  </WsText>
                ) : null}
                <Button
                  type="button"
                  variant="soft"
                  className="min-w-40 justify-start"
                  onClick={() => setAdding(true)}
                >
                  <SharedIcon name="plus" />
                  <span>{t('pharmacy:dispense.addDrugs')}</span>
                </Button>
              </div>
            </div>
            {staged ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <WsText size="item" weight="semibold" tone="quiet">
                  {t('pharmacy:dispense.givenAt')}
                </WsText>
                <WsDateButton
                  ariaLabel={t('pharmacy:dispense.givenAtDate')}
                  value={dispense.givenAt.date}
                  text={formatDayMonthYear(
                    `${dispense.givenAt.date}T12:00:00Z`,
                    lang,
                    'UTC',
                  )}
                  max={todayIsoDateInTimeZone(new Date(), timeZone)}
                  onChange={(date) =>
                    dispense.setGivenAt({ ...dispense.givenAt, date })
                  }
                />
                <WsTimeChoice
                  ariaLabel={t('pharmacy:dispense.givenAtTime')}
                  choicesLabel={t('pharmacy:dispense.givenAtChoices')}
                  value={dispense.givenAt.time}
                  choices={TIME_CHOICES.map(
                    (minutes) =>
                      dateTimeInputPartsInTimeZone(
                        new Date(Date.now() - minutes * 60_000),
                        timeZone,
                      ).time,
                  )}
                  onChange={(time) =>
                    dispense.setGivenAt({ ...dispense.givenAt, time })
                  }
                />
                {nothingLeft ? null : (
                  <WsText tone="quiet" className="ml-auto">
                    {t('pharmacy:dispense.scanHintItems')}
                  </WsText>
                )}
              </div>
            ) : null}
            {dispense.problem ? (
              <WsNoteBar tone="bad" icon="alert-triangle" live>
                {dispense.problem}
              </WsNoteBar>
            ) : null}
            {paymentNote ? (
              <WsNoteBar
                tone={dispense.blocked ? 'bad' : 'warn'}
                icon="alert-triangle"
                live
              >
                {paymentNote}
              </WsNoteBar>
            ) : null}
            {nothingLeft ? (
              <WsEmptyState
                icon={hasGiven ? 'check' : 'package'}
                title={t(
                  hasGiven
                    ? 'pharmacy:dispense.everythingGiven'
                    : 'pharmacy:dispense.noDrugsYet',
                )}
                body={
                  hasGiven ? undefined : t('pharmacy:dispense.noDrugsYetBody')
                }
              />
            ) : (
              <DispenseTable
                dispense={dispense}
                canRemove={
                  roles.length === 0 ||
                  roleAllowsAction(roles, 'bill.cancel_item')
                }
                onRemove={(row) => {
                  if (row.source === 'draft') dispense.removeDraft(row.id)
                  else setRemoving(row)
                }}
              />
            )}
          </section>
          <GivenOutTable
            detail={detail}
            timeZone={timeZone}
            onTakeBack={setTakingBack}
          />
        </div>
      </WorkspacePanel>

      {adding ? (
        <AddDrugsPopup
          hospitalCode={hospitalCode}
          clinicId={clinic.id}
          visitId={visitId}
          currency={currency}
          staffId={staffId}
          deviceId={deviceId}
          subtitle={[name, bill, dispense.isAdmitted ? bed : '']
            .filter(Boolean)
            .join(' · ')}
          status={status}
          target={staged ? 'dispense' : 'bill'}
          onAdd={staged ? dispense.addDrafts : dispense.addToBill}
          onClose={() => setAdding(false)}
        />
      ) : null}

      <CountIsLowerDialog
        open={dispense.question === 'count_lower'}
        onOpenChange={() => dispense.setQuestion('none')}
        title={t('pharmacy:dispense.countLowerTitle')}
        lines={dispense.shortRows.map((r) =>
          t(
            r.stock.noneInDate
              ? 'pharmacy:dispense.countLowerNoneInDate'
              : 'pharmacy:dispense.countLowerLine',
            {
              name: r.name,
              available: r.stock.availableInDate,
              typed: r.giveNow,
            },
          ),
        )}
        body={t('pharmacy:dispense.countLowerBody')}
        goBackLabel={t('pharmacy:dispense.goBack')}
        continueLabel={t('pharmacy:dispense.continue')}
        onContinue={() => dispense.giveOut(name)}
      />

      {dispense.question === 'not_scanned' ? (
        <NotScannedPopup
          names={dispense.notScannedRows.map((r) => r.name)}
          confirmLabel={mainLabel}
          onClose={() => dispense.setQuestion('none')}
          onConfirm={() => {
            if (dispense.shortRows.length > 0) {
              dispense.setQuestion('count_lower')
            } else {
              dispense.giveOut(name)
            }
          }}
        />
      ) : null}

      {takingBack ? (
        <TakeBackPopup
          row={takingBack}
          submitting={changing}
          onClose={() => setTakingBack(null)}
          onConfirm={(answer) => saveTakeBack(takingBack, answer)}
        />
      ) : null}

      {removing ? (
        <RemoveItemPopup
          name={removing.name}
          submitting={changing}
          onClose={() => setRemoving(null)}
          onConfirm={(reason) =>
            void runLocked(async () => {
              await cancelBillItemOp({
                hospitalCode,
                clinicId: clinic.id,
                staffId,
                deviceId,
                billItemId: removing.id,
                reason,
              })
              setRemoving(null)
            })
          }
        />
      ) : null}

      {dispense.unknownBarcode ? (
        <LinkBarcodePopup
          hospitalCode={hospitalCode}
          clinicId={clinic.id}
          staffId={staffId}
          deviceId={deviceId}
          barcode={dispense.unknownBarcode}
          onClose={() => dispense.setUnknownBarcode(null)}
        />
      ) : null}
    </>
  )
}
