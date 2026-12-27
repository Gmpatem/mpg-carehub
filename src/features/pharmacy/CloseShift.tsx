import type * as React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Status } from '@/components/shared/Status'
import {
  RecordTitle,
  SharedIcon,
  SubHeading,
  WsRule,
  WsText,
  WsTextarea,
} from '@/components/shared/WorkspaceParts'
import {
  WsFigure,
  WsFigureStrip,
  WsNoteBar,
  WsResultHead,
} from '@/components/shared/WorkRowParts'
import { ToneArea } from '@/components/shared/ToneArea'
import { Button } from '@/components/ui/button'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import {
  useClosedPharmacyShift,
  useOpenPharmacyShift,
  type ClosedPharmacyShift,
} from '@/db/pharmacy'
import type { ClinicRecord } from '@/db/types'
import {
  ShiftReportPopup,
  type ShiftReport,
} from '@/features/pharmacy/ShiftReportPopup'
import { usePharmacyShiftLines } from '@/i18n/usePharmacyShiftLines'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { shiftProductCounts, shiftReference } from '@/rules/dispense'
import { closePharmacyShiftOp } from '@/sync/stockApply'

const NOTE_DRAFT = 'pharmacy-shift-note'
const NOTE_MAX = 500

/** The pharmacist's Close shift: counts, a note for the next one, one button. */
export function CloseShift({
  hospitalCode,
  clinic,
  staffId,
  staffName,
  deviceId,
  deviceLabel,
  title,
  onBackToPharmacy,
}: {
  hospitalCode: string
  clinic: ClinicRecord
  staffId: string
  staffName: string
  deviceId?: string
  deviceLabel: string
  /** Says which shift, where the page also closes the cash. */
  title?: string
  onBackToPharmacy: () => void
}) {
  const { t } = useTranslation(['pharmacy', 'common'])
  const lines = usePharmacyShiftLines(clinic.time_zone ?? null)
  const open = useOpenPharmacyShift(hospitalCode, clinic.id, staffId)
  const [closedId, setClosedId] = useState<string | null>(null)
  const closed = useClosedPharmacyShift(hospitalCode, closedId)
  const [note, setNote] = useState('')
  const [report, setReport] = useState<ShiftReport | null>(null)
  const { submitting, runLocked } = useSubmitLock()

  useEffect(() => {
    let cancelled = false
    void readPersonDraft(hospitalCode, staffId, NOTE_DRAFT).then((found) => {
      if (!cancelled && typeof found?.data.note === 'string') {
        setNote(found.data.note)
      }
    })
    return () => {
      cancelled = true
    }
  }, [hospitalCode, staffId])

  if (!open || (closedId && !closed)) return <LoadingRows rows={5} />

  const reportPopup = report ? (
    <ShiftReportPopup
      report={report}
      clinic={clinic}
      onClose={() => setReport(null)}
    />
  ) : null

  if (closed) {
    return (
      <>
        <ShiftHead
          title={title ?? t('pharmacy:shift.closedTitle')}
          status={<Status tone="ok" label={t('pharmacy:shift.closed')} />}
          detail={lines.periodOf(
            closed.shift.period_from,
            closed.shift.closed_at,
          )}
          who={[closed.pharmacistName, closed.deviceLabel]}
        />
        <ClosedShift
          closed={closed}
          onViewReport={() =>
            setReport({
              pharmacistName: closed.pharmacistName,
              deviceLabel: closed.deviceLabel,
              periodFrom: closed.shift.period_from,
              closedAt: closed.shift.closed_at,
              rows: closed.rows,
              note: closed.shift.note ?? '',
            })
          }
          onBackToPharmacy={onBackToPharmacy}
        />
        {reportPopup}
      </>
    )
  }

  const counts = shiftProductCounts(open.rows)
  const canClose = open.rows.length > 0 || note.trim().length > 0

  return (
    <>
      <ShiftHead
        title={title ?? t('pharmacy:shift.current')}
        status={<Status tone="ok" label={t('pharmacy:shift.open')} />}
        detail={lines.periodOf(open.periodFrom, new Date().toISOString())}
        who={[staffName, deviceLabel]}
      />
      <div className="flex flex-col gap-5 px-6 py-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <SubHeading size="section">{t('pharmacy:shift.activity')}</SubHeading>
          <WsText tone="quiet">{t('pharmacy:shift.activityHint')}</WsText>
        </div>
        <WsFigureStrip
          action={
            <Button
              type="button"
              variant="other"
              className="min-w-44"
              onClick={() =>
                setReport({
                  pharmacistName: staffName,
                  deviceLabel,
                  periodFrom: open.periodFrom,
                  closedAt: null,
                  rows: open.rows,
                  note,
                })
              }
            >
              <SharedIcon name="file" />
              <span>{t('pharmacy:shift.viewReport')}</span>
            </Button>
          }
        >
          <WsFigure
            size="cash"
            label={t('pharmacy:shift.dispensed')}
            value={counts.dispensed}
          />
          <WsFigure
            size="cash"
            label={t('pharmacy:shift.returned')}
            value={counts.returned}
          />
          <WsFigure
            size="cash"
            label={t('pharmacy:shift.removed')}
            value={counts.removed}
          />
        </WsFigureStrip>
        <div className="flex flex-col gap-3">
          <SubHeading>{t('pharmacy:shift.noteLabel')}</SubHeading>
          <WsTextarea
            rows={4}
            maxLength={NOTE_MAX}
            counter
            ariaLabel={t('pharmacy:shift.noteLabel')}
            value={note}
            onChange={(next) => {
              setNote(next)
              void (next.trim()
                ? savePersonDraft(hospitalCode, staffId, NOTE_DRAFT, {
                    note: next,
                  })
                : clearPersonDraft(hospitalCode, staffId, NOTE_DRAFT))
            }}
          />
        </div>
        <ToneArea tone="main">
          <div className="flex items-center gap-4">
            <SharedIcon name="users" tone="main" className="h-6 w-6" />
            <div className="flex min-w-0 flex-col gap-1">
              <WsText size="item" weight="bold">
                {t('pharmacy:shift.nextTitle')}
              </WsText>
              <WsText tone="quiet">{t('pharmacy:shift.nextBody')}</WsText>
            </div>
          </div>
        </ToneArea>
        <WsRule />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <WsText size="item" weight="bold">
              {t('pharmacy:shift.dailyReport')}
            </WsText>
            <WsText tone="quiet">
              {canClose
                ? t('pharmacy:shift.dailyReportBody')
                : t('pharmacy:shift.nothingToCloseBody')}
            </WsText>
          </div>
          <Button
            type="button"
            variant="main"
            size="lg"
            className="min-w-72"
            loading={submitting}
            disabled={!canClose}
            onClick={() =>
              void runLocked(async () => {
                const { shift } = await closePharmacyShiftOp({
                  hospitalCode,
                  clinicId: clinic.id,
                  staffId,
                  deviceId,
                  periodFrom: open.periodFrom,
                  note: note.trim() || null,
                })
                await clearPersonDraft(hospitalCode, staffId, NOTE_DRAFT)
                setNote('')
                setClosedId(shift.id)
              })
            }
          >
            {t('pharmacy:shift.closeAndHandOver')}
          </Button>
        </div>
      </div>
      {reportPopup}
    </>
  )
}

function ShiftHead({
  title,
  status,
  detail,
  who,
}: {
  title: string
  status: React.ReactNode
  detail: string
  who: readonly string[]
}) {
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3 px-6 py-5">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-5">
            <RecordTitle>{title}</RecordTitle>
            {status}
          </div>
          <WsText size="item" tone="quiet" numeric>
            {detail}
          </WsText>
        </div>
        <WsText size="item" weight="semibold">
          {who.filter(Boolean).join(' · ')}
        </WsText>
      </div>
      <WsRule />
    </>
  )
}

/** After closing: what is saved here, and what the others have already. */
function ClosedShift({
  closed,
  onViewReport,
  onBackToPharmacy,
}: {
  closed: ClosedPharmacyShift
  onViewReport: () => void
  onBackToPharmacy: () => void
}) {
  const { t } = useTranslation(['pharmacy'])
  const waiting = closed.waiting
  const results = [
    {
      label: t('pharmacy:shift.record'),
      value: t('pharmacy:shift.saved'),
      done: true,
    },
    {
      label: t('pharmacy:shift.handover'),
      value: t(
        waiting ? 'pharmacy:shift.pendingSync' : 'pharmacy:shift.available',
      ),
      done: !waiting,
    },
    {
      label: t('pharmacy:shift.dailyReport'),
      value: t(
        waiting ? 'pharmacy:shift.pendingDelivery' : 'pharmacy:shift.sent',
      ),
      done: !waiting,
    },
  ]
  return (
    <div className="flex flex-col items-center gap-8 px-6 py-10">
      <WsResultHead
        tone={waiting ? 'warn' : 'ok'}
        icon={waiting ? 'clock' : 'check'}
        title={t('pharmacy:shift.doneTitle')}
        body={t(
          waiting ? 'pharmacy:shift.doneOffline' : 'pharmacy:shift.doneBody',
        )}
      />
      <div className="flex w-full max-w-popup-lg-w flex-col items-center gap-8">
        <div className="w-full max-w-popup-md">
          <WsRule />
          <dl className="flex flex-col gap-5 px-4 py-7">
            {results.map((r) => (
              <div
                key={r.label}
                className="flex flex-wrap items-center justify-between gap-3"
              >
                <dt>
                  <WsText size="item">{r.label}</WsText>
                </dt>
                <dd className="w-55">
                  <Status wide tone={r.done ? 'ok' : 'warn'} label={r.value} />
                </dd>
              </div>
            ))}
          </dl>
          <WsRule />
        </div>
        <WsText tone="quiet" numeric>
          {t('pharmacy:shift.reference', {
            number: shiftReference(
              t('pharmacy:shift.referencePrefix'),
              closed.shift.id,
            ),
          })}
        </WsText>
        <div className="flex flex-wrap items-center justify-center gap-4">
          <Button
            type="button"
            variant="other"
            size="lg"
            className="min-w-55"
            onClick={onViewReport}
          >
            <SharedIcon name="file" />
            <span>{t('pharmacy:shift.viewReport')}</span>
          </Button>
          <Button
            type="button"
            variant="main"
            size="lg"
            className="min-w-65"
            onClick={onBackToPharmacy}
          >
            {t('pharmacy:shift.backToPharmacy')}
          </Button>
        </div>
      </div>
      {waiting ? (
        <div className="w-full">
          <WsNoteBar tone="warn" icon="clock" live>
            {t('pharmacy:shift.offlineNote')}
          </WsNoteBar>
        </div>
      ) : null}
    </div>
  )
}
