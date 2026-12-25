import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutletContext, useParams } from 'react-router'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { FieldGroup } from '@/components/shared/FieldGroup'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Notice } from '@/components/shared/Notice'
import { SectionCard } from '@/components/shared/SectionCard'
import {
  BodyText,
  NumberedSteps,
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
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { findProductLabelByBarcode } from '@/db/catalog'
import { getHospitalDb } from '@/db/database'
import { setThisComputerSoundEnabled, useHospitalDevices } from '@/db/devices'
import { useHospitalRecord } from '@/db/hospital'
import type { ComputerConfig, DeviceRecord } from '@/db/types'
import { registerScannerClaim } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import {
  defaultDevicesServerFetcher,
  defaultUpdateDeviceCaller,
  refreshDevicesFromServer,
  runUpdateDevice,
  type DevicesServerFetcher,
  type UpdateDeviceCaller,
} from '@/sync/devicesAdmin'
import { useSyncSnapshot } from '@/sync/receiver'

export interface ComputersSectionProps {
  onlineOverride?: boolean
  fetchDevicesFromServer?: DevicesServerFetcher
  callUpdateDevice?: UpdateDeviceCaller
}

function formatLastSeen(iso: string | null | undefined, lang: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const locale = lang.startsWith('fr') ? 'fr-FR' : 'en-US'
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (sameDay) {
    return date.toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
    })
  }
  return date.toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export default function ComputersSection({
  onlineOverride,
  fetchDevicesFromServer = defaultDevicesServerFetcher,
  callUpdateDevice = defaultUpdateDeviceCaller,
}: ComputersSectionProps = {}) {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['settings', 'auth', 'common'])
  const outletCtx = useOutletContext<{ activeStaffId?: string } | null>()

  const clinic = useHospitalRecord(normalizedCode)
  const snapshot = useHospitalDevices(normalizedCode)
  const syncSnap = useSyncSnapshot(normalizedCode)

  const [fallbackActorId, setFallbackActorId] = useState('')
  useEffect(() => {
    if (outletCtx?.activeStaffId || !normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .local_staff_auth.toCollection()
      .first()
      .then((staff) => {
        if (!cancelled && staff) {
          setFallbackActorId(staff.staff_id)
        }
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])

  const actorStaffId = outletCtx?.activeStaffId ?? fallbackActorId
  const online = onlineOverride ?? syncSnap.online

  useEffect(() => {
    if (!online || !clinic?.id || !actorStaffId) return
    void refreshDevicesFromServer(
      normalizedCode,
      clinic.id,
      actorStaffId,
      fetchDevicesFromServer,
    )
  }, [online, clinic?.id, actorStaffId, normalizedCode, fetchDevicesFromServer])

  const sortedDevices = useMemo(() => {
    if (!snapshot) return []
    return [...snapshot.devices].sort((a, b) => {
      const byLabel = a.label.localeCompare(b.label)
      if (byLabel !== 0) return byLabel
      return a.device_number - b.device_number
    })
  }, [snapshot])

  const hospitalUrl = useMemo(() => {
    const path = hospitalPath(normalizedCode)
    if (typeof window === 'undefined') return path
    return `${window.location.origin}${path}`
  }, [normalizedCode])

  const handleCopyAddress = useCallback(() => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(hospitalUrl).catch(() => undefined)
    }
    appFeedback.showToast({ message: t('settings:computers.copiedToast') })
  }, [hospitalUrl, t])

  const soundEnabled = snapshot?.currentComputer?.sound_enabled ?? true

  const soundOptions: ChoiceOption<'on' | 'off'>[] = useMemo(
    () => [
      { value: 'on', label: t('settings:computers.soundOn') },
      { value: 'off', label: t('settings:computers.soundOff') },
    ],
    [t],
  )

  const departmentOptions: ChoiceOption<ComputerConfig['department']>[] =
    useMemo(() => {
      const all: ComputerConfig['department'][] = [
        'cashier',
        'pharmacy',
        'store',
        'office',
      ]
      const mods = clinic?.modules
      const filtered = mods
        ? all.filter((dept) => {
            if (dept === 'pharmacy') return mods.includes('pharmacy')
            if (dept === 'store') return mods.includes('inventory')
            return true
          })
        : all
      return filtered.map((dept) => ({
        value: dept,
        label: t(`auth:departments.${dept}`),
      }))
    }, [clinic?.modules, t])

  const [editingDevice, setEditingDevice] = useState<DeviceRecord | null>(null)
  const [editLabel, setEditLabel] = useState('')
  const [editDepartment, setEditDepartment] =
    useState<ComputerConfig['department']>('office')
  const [editError, setEditError] = useState<string | undefined>(undefined)
  const { submitting: savingEdit, runLocked } = useSubmitLock()

  const [testScannerOpen, setTestScannerOpen] = useState(false)
  const [testResult, setTestResult] = useState<
    | { kind: 'works'; code: string; productName: string | null }
    | { kind: 'wrong_chars' }
    | { kind: 'no_enter'; code: string }
    | { kind: 'too_slow' }
    | null
  >(null)

  useEffect(() => {
    if (!testScannerOpen) {
      return
    }
    let cancelled = false
    const unregister = registerScannerClaim({
      onScan: (ev) => {
        if (!ev.ok) {
          if (ev.reason === 'wrong_chars') {
            setTestResult({ kind: 'wrong_chars' })
          }
          return
        }
        if (ev.reason === 'no_enter') {
          setTestResult({ kind: 'no_enter', code: ev.code })
          return
        }
        setTestResult({
          kind: 'works',
          code: ev.code,
          productName: null,
        })
        void findProductLabelByBarcode(normalizedCode, ev.code).then(
          (productName) => {
            if (!cancelled && productName) {
              setTestResult({
                kind: 'works',
                code: ev.code,
                productName,
              })
            }
          },
        )
      },
      onDiagnostic: (kind) => {
        if (kind === 'too_slow') {
          setTestResult({ kind: 'too_slow' })
        }
      },
    })
    return () => {
      cancelled = true
      unregister()
    }
  }, [testScannerOpen, normalizedCode])

  const openChangeDialog = useCallback((device: DeviceRecord) => {
    setEditingDevice(device)
    setEditLabel(device.label)
    setEditDepartment(device.department)
    setEditError(undefined)
  }, [])

  const handleSaveChange = useCallback(async () => {
    if (!editingDevice || !actorStaffId) return
    const trimmed = editLabel.trim()
    if (!trimmed) {
      setEditError(t('settings:computers.nameRequired'))
      return
    }
    const duplicate = sortedDevices.some(
      (d) =>
        d.id !== editingDevice.id &&
        d.label.trim().toLowerCase() === trimmed.toLowerCase(),
    )
    if (duplicate) {
      setEditError(t('settings:computers.nameInUseError'))
      return
    }

    await runLocked(async () => {
      setEditError(undefined)
      const res = await runUpdateDevice(
        normalizedCode,
        actorStaffId,
        editingDevice.id,
        trimmed,
        editDepartment,
        callUpdateDevice,
      )
      if (!res.ok) {
        if (res.kind === 'name_in_use') {
          setEditError(t('settings:computers.nameInUseError'))
        } else {
          setEditError(t('settings:computers.saveError'))
        }
        return
      }
      setEditingDevice(null)
      appFeedback.showToast({ message: t('settings:computers.savedToast') })
    })
  }, [
    editingDevice,
    actorStaffId,
    editLabel,
    editDepartment,
    sortedDevices,
    runLocked,
    normalizedCode,
    callUpdateDevice,
    t,
  ])

  const columns: DataTableColumn<DeviceRecord>[] = useMemo(
    () => [
      {
        key: 'label',
        header: t('settings:computers.colComputer'),
        render: (row) =>
          snapshot?.currentComputer?.device_id === row.id
            ? t('settings:computers.thisComputer', { name: row.label })
            : row.label,
      },
      {
        key: 'department',
        header: t('settings:computers.colDepartment'),
        render: (row) => t(`auth:departments.${row.department}`),
      },
      {
        key: 'lastSync',
        header: t('settings:computers.colLastSync'),
        render: (row) => {
          const formatted = formatLastSeen(row.last_seen, i18n.language)
          return formatted || t('settings:computers.neverSynced')
        },
      },
      {
        key: 'actions',
        header: '',
        align: 'right',
        render: (row) => (
          <Button
            type="button"
            variant="other"
            disabled={!online}
            onClick={() => openChangeDialog(row)}
          >
            {t('settings:computers.changeButton')}
          </Button>
        ),
      },
    ],
    [
      t,
      snapshot?.currentComputer?.device_id,
      i18n.language,
      online,
      openChangeDialog,
    ],
  )

  const testHelpSteps = useMemo(
    () => [
      t('settings:computers.testHelp1'),
      t('settings:computers.testHelp2'),
      t('settings:computers.testHelp3'),
      t('settings:computers.testHelp4'),
    ],
    [t],
  )

  if (!snapshot) {
    return <LoadingRows rows={4} />
  }

  return (
    <div className="flex flex-col gap-4">
      <SectionCard>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <BodyText tone="quiet">
              {t('settings:computers.addressPrompt')}
            </BodyText>
            <SectionHeading>{hospitalUrl}</SectionHeading>
          </div>
          <Button type="button" variant="other" onClick={handleCopyAddress}>
            {t('settings:computers.copyAddress')}
          </Button>
        </div>
      </SectionCard>

      <SectionCard>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <BodyText weight="semibold">
              {t('settings:computers.soundLabel')}
            </BodyText>
            <Choice
              options={soundOptions}
              value={soundEnabled ? 'on' : 'off'}
              onChange={(next) => {
                void setThisComputerSoundEnabled(normalizedCode, next === 'on')
              }}
              ariaLabel={t('settings:computers.soundLabel')}
            />
          </div>
          <Button
            type="button"
            variant="other"
            onClick={() => {
              setTestResult(null)
              setTestScannerOpen(true)
            }}
          >
            {t('settings:computers.testScanner')}
          </Button>
        </div>
      </SectionCard>

      {!online && (
        <Notice tone="info" title={t('settings:computers.offlineNotice')} />
      )}

      <DataTable rows={sortedDevices} columns={columns} />

      <Dialog
        open={editingDevice !== null}
        onOpenChange={(open) => {
          if (!open) setEditingDevice(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('settings:computers.changeTitle')}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <Field
              label={t('settings:computers.nameLabel')}
              value={editLabel}
              error={editError}
              onChange={(value) => {
                setEditLabel(value)
                if (editError) setEditError(undefined)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void handleSaveChange()
                }
              }}
            />
            <FieldGroup label={t('settings:computers.departmentLabel')}>
              <Choice
                options={departmentOptions}
                value={editDepartment}
                onChange={setEditDepartment}
                ariaLabel={t('settings:computers.departmentLabel')}
              />
            </FieldGroup>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => setEditingDevice(null)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="main"
              loading={savingEdit}
              onClick={() => void handleSaveChange()}
            >
              {t('common:actions.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={testScannerOpen}
        onOpenChange={(open) => {
          setTestScannerOpen(open)
          if (!open) setTestResult(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('settings:computers.testScannerTitle')}
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <BodyText weight="semibold">
              {t('settings:computers.testScannerPrompt')}
            </BodyText>
            {testResult?.kind === 'works' ? (
              <Notice
                tone="ok"
                title={t('settings:computers.testGoodTitle')}
                body={
                  testResult.productName
                    ? t('settings:computers.testGoodProduct', {
                        code: testResult.code,
                        name: testResult.productName,
                      })
                    : testResult.code
                }
              />
            ) : null}
            {testResult?.kind === 'wrong_chars' ? (
              <Notice
                tone="bad"
                title={t('settings:computers.testWrongChars')}
              />
            ) : null}
            {testResult?.kind === 'no_enter' ? (
              <Notice
                tone="warn"
                title={t('settings:computers.testNoEnter')}
                body={testResult.code}
              />
            ) : null}
            {testResult?.kind === 'too_slow' ? (
              <Notice tone="warn" title={t('settings:computers.testTooSlow')} />
            ) : null}
            <div className="flex flex-col gap-2">
              <BodyText weight="semibold">
                {t('settings:computers.testHelpHeading')}
              </BodyText>
              <NumberedSteps items={testHelpSteps} />
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="main"
              onClick={() => setTestScannerOpen(false)}
            >
              {t('common:actions.close')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
