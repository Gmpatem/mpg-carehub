import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { Segment } from '@/components/shared/Segment'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  ActionLink,
  SharedIcon,
  WsField,
  WsFieldBox,
  WsFieldLabel,
  WsPlainSelect,
  WsSplitPopupBody,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import { usePendingBillPatientInfo } from '@/db/cashier'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { BillLinesEditor } from '@/features/cashier/BillLinesEditor'
import { PatientFinder } from '@/features/cashier/PatientFinder'
import { QuickPatientForm } from '@/features/cashier/QuickPatientForm'
import { useBillLineEditing } from '@/features/cashier/useBillLineEditing'
import { useBillScan } from '@/features/cashier/useBillScan'
import { usePatientLines } from '@/i18n/usePatientLines'
import {
  dateTimeInputPartsInTimeZone,
  localHospitalDateTimeToIso,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  billDraftPayload,
  billDraftSums,
  type BillDraftLine,
} from '@/rules/billDraft'
import { openVisitOp } from '@/sync/cashierOps'
import { saveNewPatientOp } from '@/sync/patientOps'

const DRAFT_SCREEN = 'emergency_bill'
const NEW_PATIENT_FORM = 'emergency-patient'

interface EmergencyDraft {
  mode: 'unknown' | 'find' | 'new'
  name: string
  patientId: string
  given: 'now' | 'earlier'
  date: string
  time: string
  lines: BillDraftLine[]
}

export interface EmergencyBillPopupProps {
  hospitalCode: string
  clinicId: string
  currency: string
  timeZone: string | null
  staffId: string
  deviceId?: string
  onClose: () => void
  onSaved: (visitId: string) => void
}

export function EmergencyBillPopup({
  hospitalCode,
  clinicId,
  currency,
  timeZone,
  staffId,
  deviceId,
  onClose,
  onSaved,
}: EmergencyBillPopupProps) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const { nameOf, numberSexAgeLine } = usePatientLines(timeZone)
  const [draft, setDraft] = useState<EmergencyDraft>(() => ({
    mode: 'unknown',
    name: '',
    patientId: '',
    given: 'now',
    ...dateTimeInputPartsInTimeZone(new Date(), timeZone),
    lines: [],
  }))
  const [problem, setProblem] = useState('')
  const { submitting, runLocked } = useSubmitLock()
  const patient =
    usePendingBillPatientInfo(hospitalCode, clinicId, draft.patientId || null)
      ?.patient ?? null

  useEffect(() => {
    let cancelled = false
    void readPersonDraft(hospitalCode, staffId, DRAFT_SCREEN).then((found) => {
      if (!cancelled && found) {
        setDraft((prev) => ({ ...prev, ...(found.data as object) }))
      }
    })
    return () => {
      cancelled = true
    }
  }, [hospitalCode, staffId])

  const change = (step: (prev: EmergencyDraft) => EmergencyDraft) => {
    setProblem('')
    setDraft((prev) => {
      const next = step(prev)
      void savePersonDraft(hospitalCode, staffId, DRAFT_SCREEN, { ...next })
      return next
    })
  }
  const set = (part: Partial<EmergencyDraft>) =>
    change((prev) => ({ ...prev, ...part }))

  const editing = useBillLineEditing({
    hospitalCode,
    lines: draft.lines,
    allowUnpriced: true,
    onChange: (step) =>
      change((prev) => ({ ...prev, lines: step(prev.lines) })),
  })
  const onScan = useBillScan({
    hospitalCode,
    clinicId,
    ready: true,
    onAdd: (opt) => editing.add(opt, true),
  })

  const save = (knownPatientId: string | null) =>
    runLocked(async () => {
      const givenAt =
        draft.given === 'earlier'
          ? localHospitalDateTimeToIso(draft.date, draft.time, timeZone)
          : null
      if (draft.given === 'earlier' && !givenAt) {
        setProblem(t('cashier:payment.errorDate'))
        return
      }
      if (givenAt && Date.parse(givenAt) > Date.now() + 60_000) {
        setProblem(t('cashier:ws.timeNotYet'))
        return
      }
      try {
        let patientId = knownPatientId
        if (!patientId) {
          const name = draft.name.trim()
          const created = await saveNewPatientOp({
            hospitalCode,
            clinicId,
            staffId,
            deviceId,
            expectNewRecord: true,
            payload: {
              id: crypto.randomUUID(),
              full_name: name || t('cashier:newPatient.unknownPatient'),
              phone: null,
              sex: 'unknown',
              birth_date: null,
              birth_date_is_estimated: false,
              is_unknown_patient: !name,
            },
          })
          patientId = created.id
        }
        const opened = await openVisitOp({
          hospitalCode,
          clinicId,
          staffId,
          deviceId,
          patientId,
          isEmergency: true,
          items: billDraftPayload(draft.lines, givenAt),
        })
        await clearPersonDraft(hospitalCode, staffId, DRAFT_SCREEN)
        onSaved(opened.visitId)
      } catch (err) {
        setProblem(
          err instanceof Error && err.message === 'no_reserved_patient_numbers'
            ? t('patients:noReservedPatientNumbers')
            : t('patients:saveFailed'),
        )
      }
    })

  const formRef = useRef<HTMLDivElement>(null)
  const pressSaveRef = useRef<() => void>(() => undefined)
  const pressSave = () => {
    if (editing.waitForStock(() => pressSaveRef.current())) return
    if (draft.mode === 'find' && !patient) {
      setProblem(t('cashier:ws.choosePatientFirst'))
      return
    }
    if (draft.mode === 'new') {
      formRef.current?.querySelector('form')?.requestSubmit()
      return
    }
    void save(draft.mode === 'find' ? (patient?.id ?? null) : null)
  }
  useEffect(() => {
    pressSaveRef.current = pressSave
  })

  const { total } = billDraftSums(draft.lines)
  const drugNames = draft.lines
    .filter((l) => l.kind === 'product')
    .map((l) => l.name)
  const who =
    draft.mode === 'find' && patient
      ? nameOf(patient)
      : (draft.mode === 'unknown' && draft.name.trim()) ||
        t('cashier:newPatient.unknownPatient')

  return (
    <>
      <Popup
        open
        size="lg"
        bodyScroll={false}
        title={t('cashier:ws.emergencyBillTitle')}
        subtitle={t('cashier:ws.emergencySubtitle')}
        closeLabel={t('common:actions.close')}
        onClose={onClose}
        onScan={onScan}
        footerStart={
          <div className="flex min-w-0 flex-col">
            <WsText tone="quiet" truncate>
              {who}
            </WsText>
            <WsText size="sum" weight="bold" numeric>
              {formatMoney(total, currency, i18n.language, true)}
            </WsText>
          </div>
        }
        footer={
          <>
            <Button
              type="button"
              variant="other"
              onClick={() => {
                void clearPersonDraft(hospitalCode, staffId, DRAFT_SCREEN)
                onClose()
              }}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="main"
              loading={submitting}
              onClick={pressSave}
            >
              {t('cashier:ws.saveEmergencyPayLater')}
            </Button>
          </>
        }
      >
        <WsSplitPopupBody
          left={
            <>
              <Segment<'unknown' | 'find' | 'new'>
                ariaLabel={t('cashier:ws.whoIsItFor')}
                value={draft.mode}
                onChange={(mode) => set({ mode })}
                options={[
                  { value: 'unknown', label: t('cashier:ws.segUnknown') },
                  { value: 'find', label: t('cashier:ws.segFindPatient') },
                  { value: 'new', label: t('cashier:ws.segNew') },
                ]}
              />

              {draft.mode === 'unknown' ? (
                <WsField
                  label={t('cashier:ws.nameIfKnown')}
                  placeholder={t('cashier:ws.optional')}
                  maxLength={200}
                  value={draft.name}
                  onChange={(name) => set({ name })}
                />
              ) : draft.mode === 'new' ? (
                <div ref={formRef}>
                  <QuickPatientForm
                    formId={NEW_PATIENT_FORM}
                    hospitalCode={hospitalCode}
                    clinicId={clinicId}
                    timeZone={timeZone}
                    staffId={staffId}
                    deviceId={deviceId}
                    initialName={draft.name}
                    onReady={(patientId) => {
                      // Registered already: a second press must not repeat it.
                      set({ mode: 'find', patientId })
                      void save(patientId)
                    }}
                    onUseExisting={(patientId) =>
                      set({ mode: 'find', patientId })
                    }
                  />
                </div>
              ) : patient ? (
                <ToneArea tone="main">
                  <div className="flex flex-col items-start gap-1.5">
                    <WsText size="item" weight="bold">
                      {nameOf(patient)}
                    </WsText>
                    <WsText tone="quiet">{numberSexAgeLine(patient)}</WsText>
                    <ActionLink onClick={() => set({ patientId: '' })}>
                      {t('cashier:ws.changePatient')}
                    </ActionLink>
                  </div>
                </ToneArea>
              ) : (
                <PatientFinder
                  hospitalCode={hospitalCode}
                  timeZone={timeZone}
                  currency={currency}
                  limit={4}
                  onPick={(p) => set({ patientId: p.id })}
                />
              )}

              <WsFieldBox label={t('cashier:ws.itemsGiven')}>
                <WsPlainSelect<'now' | 'earlier'>
                  boxed
                  ariaLabel={t('cashier:ws.itemsGiven')}
                  value={draft.given}
                  onChange={(given) => set({ given })}
                  options={[
                    { value: 'now', label: t('cashier:ws.now') },
                    {
                      value: 'earlier',
                      label: t('cashier:ws.chooseDateAndTime'),
                    },
                  ]}
                />
              </WsFieldBox>
              {draft.given === 'earlier' ? (
                <div className="flex flex-col gap-1.5">
                  <WsFieldLabel>{t('cashier:ws.givenOn')}</WsFieldLabel>
                  <WsTextInput
                    type="date"
                    ariaLabel={t('cashier:bill.givenAtDateLabel')}
                    value={draft.date}
                    onChange={(date) => set({ date })}
                  />
                  <WsTextInput
                    type="time"
                    ariaLabel={t('cashier:bill.givenAtTimeLabel')}
                    value={draft.time}
                    onChange={(time) => set({ time })}
                  />
                </div>
              ) : null}

              {problem ? (
                <ToneArea tone="bad" compact>
                  <WsText tone="bad">{problem}</WsText>
                </ToneArea>
              ) : null}

              {draft.mode === 'unknown' ? (
                <ToneArea tone="warn">
                  <div className="flex items-start gap-2.5">
                    <SharedIcon name="alert-circle" />
                    <div className="flex min-w-0 flex-col">
                      <WsText weight="bold" tone="warn">
                        {t('cashier:ws.detailsLaterTitle')}
                      </WsText>
                      <WsText tone="warn">
                        {t('cashier:ws.detailsLaterBody')}
                      </WsText>
                    </div>
                  </div>
                </ToneArea>
              ) : null}

              {drugNames.length > 0 ? (
                <ToneArea tone="warn" compact>
                  <WsText size="label" tone="warn">
                    {t('cashier:bill.emergencyPharmacyNotice')}
                  </WsText>
                </ToneArea>
              ) : null}
            </>
          }
          right={
            <BillLinesEditor
              hospitalCode={hospitalCode}
              clinicId={clinicId}
              currency={currency}
              searchLabel={t('cashier:ws.scanOrSearchItem')}
              emptyText={t('cashier:ws.emergencyNoItems')}
              lines={draft.lines}
              quickAddCount={4}
              quickAddProducts
              onAdd={editing.add}
              onQuantity={editing.setQuantity}
              onUnit={editing.setUnit}
              onRemove={editing.remove}
            />
          }
        />
      </Popup>
      {editing.stockQuestion}
    </>
  )
}
