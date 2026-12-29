import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutletContext, useParams } from 'react-router'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { FieldGroup } from '@/components/shared/FieldGroup'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Notice } from '@/components/shared/Notice'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { OfficeNote } from '@/components/shared/OfficeNote'
import { Popup } from '@/components/shared/Popup'
import { Status } from '@/components/shared/Status'
import { InlineSelect } from '@/components/shared/InlineControls'
import { isComputerSyncStale } from '@/rules/computerActivity'
import { BodyText, NumberedSteps, HelpText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'

import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { findProductLabelByBarcode } from '@/db/catalog'
import { getHospitalDb } from '@/db/database'
import { setThisComputerSoundEnabled, useHospitalDevices } from '@/db/devices'
import { useHospitalRecord } from '@/db/hospital'
import type { ComputerConfig, DeviceRecord } from '@/db/types'
import { formatLastSyncRelative } from '@/lib/format'
import type { ScanEvent } from '@/lib/scanner'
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
import {
  setThisComputerReceiptOutput,
  type ReceiptOutput,
} from '@/sync/receiptOutput'

export interface ComputersSectionProps {
  onlineOverride?: boolean
  fetchDevicesFromServer?: DevicesServerFetcher
  callUpdateDevice?: UpdateDeviceCaller
}

function formatLastSeen(
  iso: string | null | undefined,
  lang: string,
  timeZone?: string | null,
): string {
  return formatLastSyncRelative(iso, lang, timeZone)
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
    void (async () => {
      try {
        if (!navigator.clipboard?.writeText)
          throw new Error('clipboard_unavailable')
        await navigator.clipboard.writeText(hospitalUrl)
        appFeedback.showToast({ message: t('settings:computers.copiedToast') })
      } catch {
        appFeedback.showToast({
          tone: 'bad',
          message: t('settings:office.copyFailed', { address: hospitalUrl }),
        })
      }
    })()
  }, [hospitalUrl, t])

  const soundEnabled = snapshot?.currentComputer?.sound_enabled ?? true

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

  const [editingDeviceId, setEditingDeviceId] = useState<string | null>(null)
  const editingDevice =
    sortedDevices.find((device) => device.id === editingDeviceId) ?? null
  const [query, setQuery] = useState('')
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

  const scanGeneration = useRef(0)
  useEffect(() => {
    return () => {
      scanGeneration.current += 1
    }
  }, [testScannerOpen])
  const handleTestScan = (ev: ScanEvent) => {
    const generation = ++scanGeneration.current
    if (!ev.ok) {
      if (ev.reason === 'wrong_chars') setTestResult({ kind: 'wrong_chars' })
      return
    }
    if (ev.reason === 'no_enter') {
      setTestResult({ kind: 'no_enter', code: ev.code })
      return
    }
    setTestResult({ kind: 'works', code: ev.code, productName: null })
    void findProductLabelByBarcode(normalizedCode, ev.code)
      .then((productName) => {
        if (scanGeneration.current === generation)
          setTestResult({ kind: 'works', code: ev.code, productName })
      })
      .catch(() => undefined)
  }

  const openChangeDialog = useCallback((device: DeviceRecord) => {
    setEditingDeviceId(device.id)
    setEditLabel(device.label)
    setEditDepartment(device.department)
    setEditError(undefined)
  }, [])

  const handleSaveChange = useCallback(async () => {
    if (!editingDevice || !actorStaffId || !online || savingEdit) return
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
      setEditingDeviceId(null)
      appFeedback.showToast({ message: t('settings:computers.savedToast') })
    })
  }, [
    editingDevice,
    online,
    savingEdit,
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
          snapshot?.currentComputer?.device_id === row.id ? (
            <div>
              <BodyText weight="semibold">{row.label}</BodyText>
              <HelpText>{t('settings:office.thisComputer')}</HelpText>
            </div>
          ) : (
            row.label
          ),
      },
      {
        key: 'department',
        header: t('settings:computers.colDepartment'),
        render: (row) =>
          row.device_kind === 'store_phone'
            ? t('auth:departments.store_phone')
            : t(`auth:departments.${row.department}`),
      },
      {
        key: 'lastSync',
        header: t('settings:computers.colLastSync'),
        render: (row) => {
          const formatted = formatLastSeen(
            row.last_seen,
            i18n.language,
            clinic?.time_zone,
          )
          return formatted || t('settings:computers.neverSynced')
        },
      },
      {
        key: 'status',
        header: t('settings:staff.colStatus'),
        render: (row) => (
          <Status
            tone={
              isComputerSyncStale(row.last_seen, snapshot?.observedAt ?? 0)
                ? 'warn'
                : 'ok'
            }
            label={t(
              isComputerSyncStale(row.last_seen, snapshot?.observedAt ?? 0)
                ? 'settings:office.staleSync'
                : 'settings:office.synced',
            )}
          />
        ),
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
      snapshot?.observedAt,
      i18n.language,
      clinic?.time_zone,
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

  const current = sortedDevices.find(
    (device) => device.id === snapshot.currentComputer?.device_id,
  )
  return (
    <div className="flex flex-col gap-6">
      <OfficeSection
        card
        title={t('settings:computers.thisComputer', {
          name: current?.label ?? snapshot.currentComputer?.label ?? '',
        })}
        description={
          current
            ? `${t(`auth:departments.${current.department}`)} · ${formatLastSeen(current.last_seen, i18n.language, clinic?.time_zone)}`
            : undefined
        }
        action={
          <div className="flex gap-3">
            <Button
              variant="other"
              onClick={() =>
                void setThisComputerSoundEnabled(normalizedCode, !soundEnabled)
              }
            >
              {t(
                soundEnabled
                  ? 'settings:office.soundOn'
                  : 'settings:office.soundOff',
              )}
            </Button>
            <Button
              variant="other"
              onClick={() => {
                setTestResult(null)
                setTestScannerOpen(true)
              }}
            >
              {t('settings:computers.testScanner')}
            </Button>
          </div>
        }
      >
        <HelpText>{t('settings:office.computerLocalSettings')}</HelpText>
        <FieldGroup label={t('settings:computers.receiptOutputLabel')}>
          <Choice<ReceiptOutput>
            ariaLabel={t('settings:computers.receiptOutputLabel')}
            value={snapshot.currentComputer?.receipt_output ?? 'download'}
            options={[
              {
                value: 'download',
                label: t('settings:computers.receiptDownload'),
              },
              {
                value: 'printer',
                label: t('settings:computers.receiptPrinter'),
              },
            ]}
            onChange={(value) => {
              void setThisComputerReceiptOutput(normalizedCode, value)
            }}
          />
          <HelpText>{t('settings:computers.receiptOutputHelp')}</HelpText>
        </FieldGroup>
      </OfficeSection>
      {!online ? (
        <Notice tone="info" title={t('settings:computers.offlineNotice')} />
      ) : null}
      <OfficeSection
        title={t('settings:office.registeredComputers')}
        description={t('settings:office.deviceCount', {
          count: sortedDevices.length,
        })}
      >
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="w-full max-w-sm">
            <Field
              label={t('settings:office.searchComputer')}
              value={query}
              onChange={setQuery}
            />
          </div>
          <Button variant="other" onClick={handleCopyAddress}>
            {t('settings:office.copyHospitalAddress')}
          </Button>
        </div>
        <DataTable
          office
          rows={sortedDevices.filter((device) =>
            device.label
              .toLocaleLowerCase()
              .includes(query.trim().toLocaleLowerCase()),
          )}
          columns={columns}
        />
      </OfficeSection>
      <OfficeNote>{t('settings:office.computerDepartmentHelp')}</OfficeNote>
      {editingDevice ? (
        <Popup
          open
          size="edit"
          title={t('settings:computers.changeTitle')}
          subtitle={`${editingDevice.label} · ${formatLastSeen(editingDevice.last_seen, i18n.language, clinic?.time_zone)}`}
          closeLabel={t('common:actions.close')}
          onClose={() => setEditingDeviceId(null)}
          footer={
            <>
              <Button variant="other" onClick={() => setEditingDeviceId(null)}>
                {t('common:actions.cancel')}
              </Button>
              <Button
                variant="main"
                loading={savingEdit}
                disabled={!online}
                onClick={() => void handleSaveChange()}
              >
                {t('settings:office.saveChanges')}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-5">
            <Field
              label={t('settings:computers.nameLabel')}
              value={editLabel}
              error={editError}
              autoFocus
              onChange={(value) => {
                setEditLabel(value)
                setEditError(undefined)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void handleSaveChange()
                }
              }}
            />
            <FieldGroup label={t('settings:computers.departmentLabel')}>
              <InlineSelect
                ariaLabel={t('settings:computers.departmentLabel')}
                value={editDepartment}
                onChange={(value) =>
                  setEditDepartment(value as ComputerConfig['department'])
                }
                options={departmentOptions}
                className="w-full"
              />
            </FieldGroup>
            <OfficeNote>{t('settings:office.computerUniqueHelp')}</OfficeNote>
          </div>
        </Popup>
      ) : null}
      {testScannerOpen ? (
        <Popup
          open
          size="edit"
          title={t('settings:computers.testScannerTitle')}
          subtitle={current?.label}
          closeLabel={t('common:actions.close')}
          onClose={() => setTestScannerOpen(false)}
          onScan={handleTestScan}
          onDiagnostic={() => {
            scanGeneration.current += 1
            setTestResult({ kind: 'too_slow' })
          }}
          footerStart={
            <HelpText>{t('settings:office.scannerNoMovement')}</HelpText>
          }
          footer={
            <Button variant="main" onClick={() => setTestScannerOpen(false)}>
              {t('common:actions.close')}
            </Button>
          }
        >
          <div className="flex flex-col gap-5">
            <OfficeNote>
              <div>{t('settings:computers.testScannerPrompt')}</div>
              <div>{t('settings:office.scannerNoMovement')}</div>
            </OfficeNote>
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
            <BodyText weight="semibold">
              {t('settings:computers.testHelpHeading')}
            </BodyText>
            <NumberedSteps items={testHelpSteps} />
          </div>
        </Popup>
      ) : null}
    </div>
  )
}
