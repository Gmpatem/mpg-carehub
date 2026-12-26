import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { formatTime } from '@/lib/format'
import { Field } from '@/components/shared/Field'
import { Notice } from '@/components/shared/Notice'
import {
  BodyText,
  FactRow,
  HelpText,
  SectionHeading,
} from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useHospitalRecord } from '@/db/hospital'
import { useConnectionDialogData } from '@/db/syncState'
import type { LocalOpRecord } from '@/db/types'
import { opSetAsidePayloadSchema } from '@/sync/ops/op.set_aside'
import { describeOpReason } from '@/sync/opReasonMessages'
import { getHospitalSyncEngine, useSyncSnapshot } from '@/sync/receiver'
import { retryRejectedOpChain, setAsideRejectedOpChain } from '@/sync/sender'

export interface ConnectionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  hospitalCode: string
  clinicId: string
  clinicTimeZone?: string | null
  deviceId: string
  currentStaff: {
    staffId: string
    username: string
    fullName: string
    roles: string[]
  } | null
  onReauthRequested?: (staffId: string, username: string) => void
}

type SyncRecordSummary =
  | {
      key: 'common:syncRecords.patient'
      params: { name: string; time: string }
    }
  | {
      key: 'common:syncRecords.service'
      params: { name: string; time: string }
    }
  | {
      key: 'common:syncRecords.product'
      params: { name: string; time: string }
    }
  | {
      key: 'common:syncRecords.barcode'
      params: { code: string; time: string }
    }
  | { key: 'common:syncRecords.clinic'; params: { time: string } }
  | { key: 'common:syncRecords.generic'; params: { time: string } }

function getOpSummaryDescriptor(
  op: LocalOpRecord,
  locale: string,
  timeZone?: string | null,
): SyncRecordSummary {
  const time = formatTime(op.created_at, locale, timeZone)
  if (op.type === 'patient.create' || op.type === 'patient.update') {
    const name = String(op.payload.full_name ?? '')
    return {
      key: 'common:syncRecords.patient',
      params: { name: name || '—', time },
    }
  }
  if (op.type === 'service.save') {
    return {
      key: 'common:syncRecords.service',
      params: { name: String(op.payload.name ?? ''), time },
    }
  }
  if (op.type === 'product.save') {
    return {
      key: 'common:syncRecords.product',
      params: { name: String(op.payload.name ?? ''), time },
    }
  }
  if (op.type === 'barcode.link') {
    return {
      key: 'common:syncRecords.barcode',
      params: { code: String(op.payload.code ?? ''), time },
    }
  }
  if (op.type === 'clinic.save') {
    return { key: 'common:syncRecords.clinic', params: { time } }
  }
  return { key: 'common:syncRecords.generic', params: { time } }
}

export function ConnectionDialog({
  open,
  onOpenChange,
  hospitalCode,
  clinicId,
  clinicTimeZone,
  deviceId,
  currentStaff,
  onReauthRequested,
}: ConnectionDialogProps) {
  const { t, i18n } = useTranslation(['common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const locale = lang === 'fr' ? 'fr-FR' : 'en-US'
  const clinicRecord = useHospitalRecord(hospitalCode)
  const effectiveTimeZone = clinicTimeZone ?? clinicRecord?.time_zone ?? null
  const snap = useSyncSnapshot(hospitalCode)

  const [setAsideTarget, setSetAsideTarget] = useState<LocalOpRecord | null>(
    null,
  )
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string | undefined>()
  const { submitting, runLocked: runSetAsideLocked } = useSubmitLock()

  const data = useConnectionDialogData(hospitalCode, open)

  const rejectedOps = data?.rejected ?? []
  const deactivatedOps = data?.deactivatedOps ?? []
  const expiredStaff = data?.expiredStaff ?? []
  const adminName = data?.adminName ?? ''
  const isAdmin = Boolean(currentStaff?.roles.includes('admin'))
  const hasAttentionItems =
    rejectedOps.length > 0 || (isAdmin && deactivatedOps.length > 0)

  const formattedLastSync = snap.lastSyncAt
    ? formatTime(snap.lastSyncAt, lang, effectiveTimeZone)
    : t('common:shell.connectionNever')

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setSetAsideTarget(null)
      setReason('')
      setReasonError(undefined)
    }
    onOpenChange(nextOpen)
  }

  const formatSummary = (op: LocalOpRecord): string => {
    const desc = getOpSummaryDescriptor(op, locale, effectiveTimeZone)
    switch (desc.key) {
      case 'common:syncRecords.patient':
        return t('common:syncRecords.patient', desc.params)
      case 'common:syncRecords.service':
        return t('common:syncRecords.service', desc.params)
      case 'common:syncRecords.product':
        return t('common:syncRecords.product', desc.params)
      case 'common:syncRecords.barcode':
        return t('common:syncRecords.barcode', desc.params)
      case 'common:syncRecords.clinic':
        return t('common:syncRecords.clinic', desc.params)
      case 'common:syncRecords.generic':
        return t('common:syncRecords.generic', desc.params)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent>
        {setAsideTarget ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('common:shell.setAsideTitle')}</DialogTitle>
            </DialogHeader>

            <div className="flex flex-col gap-3">
              <BodyText>
                {formatSummary(setAsideTarget)} — {setAsideTarget.maker_name}
              </BodyText>
              <BodyText tone="quiet">{t('common:shell.setAsideBody')}</BodyText>
              <Field
                label={t('common:shell.setAsideReasonLabel')}
                value={reason}
                error={reasonError}
                autoFocus
                onChange={(val) => {
                  setReason(val)
                  if (val.trim().length > 240) {
                    setReasonError(t('common:shell.setAsideReasonTooLong'))
                  } else if (reasonError) {
                    setReasonError(undefined)
                  }
                }}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="other"
                disabled={submitting}
                onClick={() => {
                  setSetAsideTarget(null)
                  setReason('')
                  setReasonError(undefined)
                }}
              >
                {t('common:shell.goBack')}
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={submitting}
                onClick={async () => {
                  const trimmed = reason.trim()
                  if (!trimmed) {
                    setReasonError(t('common:shell.setAsideReasonError'))
                    return
                  }
                  if (trimmed.length > 240) {
                    setReasonError(t('common:shell.setAsideReasonTooLong'))
                    return
                  }
                  const parsed = opSetAsidePayloadSchema.safeParse({
                    refused_op_id: setAsideTarget.op_id,
                    reason: trimmed,
                    op_type: setAsideTarget.type,
                    op_content: setAsideTarget.payload,
                    maker_staff_id: setAsideTarget.maker_staff_id,
                    op_device_time: setAsideTarget.created_at,
                  })
                  if (!parsed.success) {
                    setReasonError(t('common:shell.setAsideReasonTooLong'))
                    return
                  }
                  if (!currentStaff) return
                  await runSetAsideLocked(async () => {
                    try {
                      await setAsideRejectedOpChain(hospitalCode, {
                        rejectedOpId: setAsideTarget.op_id,
                        admin: currentStaff,
                        clinicId,
                        deviceId,
                        reason: trimmed,
                      })
                      setSetAsideTarget(null)
                      setReason('')
                      void getHospitalSyncEngine(hospitalCode).triggerSyncNow()
                    } catch {
                      setReasonError(t('common:shell.setAsideReasonTooLong'))
                    }
                  })
                }}
              >
                {t('common:shell.setAsideButton')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t('common:shell.syncDetailsTitle')}</DialogTitle>
            </DialogHeader>

            <div className="flex flex-col gap-3">
              <FactRow
                label={t('common:shell.connectionInternet')}
                value={
                  snap.online ||
                  (snap.needsLogin &&
                    (typeof navigator === 'undefined'
                      ? true
                      : navigator.onLine))
                    ? t('common:shell.connectionConnected')
                    : t('common:shell.connectionOffline')
                }
              />
              <FactRow
                label={t('common:shell.connectionLastSync')}
                value={formattedLastSync}
                numeric
              />
              <FactRow
                label={t('common:shell.connectionWaiting')}
                value={snap.waitingCount}
                numeric
              />

              {snap.staleOver4HoursCount > 0 ? (
                <Notice
                  tone="warn"
                  title={t('common:shell.staleOpsWarnTitle', {
                    count: snap.staleOver4HoursCount,
                  })}
                  body={t('common:shell.staleOpsWarnBody')}
                />
              ) : null}

              {snap.clockWrong ? (
                <Notice
                  tone="warn"
                  title={t('common:shell.clockWrongWarnTitle')}
                  body={t('common:shell.clockWrongWarnBody')}
                />
              ) : null}

              {expiredStaff.map((person) => (
                <Notice
                  key={person.staff_id}
                  tone="warn"
                  title={t('common:shell.connectionLoginExpired', {
                    name: person.full_name,
                  })}
                  action={
                    onReauthRequested ? (
                      <Button
                        type="button"
                        variant="other"
                        size="sm"
                        onClick={() => {
                          handleClose(false)
                          onReauthRequested(person.staff_id, person.username)
                        }}
                      >
                        {t('common:shell.logInAgain')}
                      </Button>
                    ) : undefined
                  }
                />
              ))}

              {hasAttentionItems ? (
                <div className="flex flex-col gap-2">
                  <SectionHeading>
                    {t('common:shell.needsAttentionTitle')}
                  </SectionHeading>
                  {rejectedOps.map((op) => {
                    const isMaker = currentStaff?.staffId === op.maker_staff_id

                    return (
                      <Notice
                        key={op.op_id}
                        tone="bad"
                        title={formatSummary(op)}
                        body={`${op.maker_name}: ${describeOpReason(
                          op.reason,
                          lang,
                          { adminName, detail: op.detail },
                        )}`}
                        action={
                          <div className="flex flex-wrap items-center gap-2">
                            {isMaker ? (
                              <Button
                                type="button"
                                variant="other"
                                size="sm"
                                onClick={async () => {
                                  await retryRejectedOpChain(
                                    hospitalCode,
                                    op.op_id,
                                  )
                                  void getHospitalSyncEngine(
                                    hospitalCode,
                                  ).triggerSyncNow()
                                }}
                              >
                                {t('common:actions.tryAgain')}
                              </Button>
                            ) : null}
                            {isAdmin ? (
                              <Button
                                type="button"
                                variant="other"
                                size="sm"
                                onClick={() => setSetAsideTarget(op)}
                              >
                                {t('common:shell.setAsideButton')}
                              </Button>
                            ) : null}
                          </div>
                        }
                      />
                    )
                  })}
                  {isAdmin
                    ? deactivatedOps.map((op) => (
                        <Notice
                          key={op.op_id}
                          tone="bad"
                          title={formatSummary(op)}
                          body={`${op.maker_name}: ${t('common:shell.deactivatedMakerBody')}`}
                          action={
                            <Button
                              type="button"
                              variant="other"
                              size="sm"
                              onClick={() => setSetAsideTarget(op)}
                            >
                              {t('common:shell.setAsideButton')}
                            </Button>
                          }
                        />
                      ))
                    : null}
                  {(() => {
                    const roleAccountOps = rejectedOps.filter(
                      (op) =>
                        op.reason === 'forbidden_role' ||
                        op.reason === 'barcode_move_requires_admin',
                    )
                    const hasRoleOrAccountCause =
                      roleAccountOps.length > 0 ||
                      (isAdmin && deactivatedOps.length > 0)
                    const hasBarcodeInUse = rejectedOps.some(
                      (op) => op.reason === 'barcode_in_use',
                    )
                    return (
                      <>
                        {hasRoleOrAccountCause ? (
                          <HelpText>
                            {isAdmin
                              ? t('common:shell.needsAttentionAdminHint', {
                                  name:
                                    roleAccountOps[0]?.maker_name ??
                                    deactivatedOps[0]?.maker_name ??
                                    '',
                                })
                              : t('common:shell.needsAttentionMakerHint')}
                          </HelpText>
                        ) : null}
                        {hasBarcodeInUse ? (
                          <HelpText>
                            {t('common:shell.needsAttentionBarcodeHint')}
                          </HelpText>
                        ) : null}
                      </>
                    )
                  })()}
                </div>
              ) : null}
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="other"
                shortcut="Esc"
                onClick={() => handleClose(false)}
              >
                {t('common:actions.close')}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
