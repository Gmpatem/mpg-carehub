import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutletContext, useParams } from 'react-router'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { FieldGroup } from '@/components/shared/FieldGroup'
import { FilePickerButton } from '@/components/shared/FilePickerButton'
import { HospitalPreviewCard } from '@/components/shared/HospitalPreviewCard'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Notice } from '@/components/shared/Notice'
import { OfficeSection as SectionCard } from '@/components/shared/OfficeSection'
import { SidePanel } from '@/components/shared/SidePanel'
import { FactRow, HelpText } from '@/components/shared/Text'
import { Segment } from '@/components/shared/Segment'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  applyBrandColour,
  brandColours,
  type BrandColour,
} from '@/config/brand'
import { moduleListToSettings, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { clearPersonDraft, readPersonDraft, savePersonDraft } from '@/db/drafts'
import { useActiveReceiverRoles, useHospitalRecord } from '@/db/hospital'
import type { ClinicRecord, ComputerConfig } from '@/db/types'
import { useSettingsSectionContext } from '@/features/settings/settingsContext'
import { processHospitalLogoFile } from '@/lib/logoUpload'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { readCachedHospitalBrand, writeCachedHospitalBrand } from '@/sync/brand'
import { enqueueAndApplyOp } from '@/sync/localApply'
import type { ClinicSavePayload } from '@/sync/ops/clinic.save'

interface HospitalFormValues {
  name: string
  shortName: string
  logo: string | null
  mainColour: BrandColour
  address: string
  phone: string
  receiptFooter: string
  unpaidDispensing: 'warn' | 'block'
  roomChargeRule: 'per_night' | 'per_day'
  expiryWarningDays: '30' | '60' | '90'
  defaultLanguage: 'en' | 'fr'
  cashHandoverEnabled: 'on' | 'off'
  cashHandoverReceiver: 'accountant' | 'treasurer' | 'both'
}

interface HospitalOutletContext {
  activeStaffId?: string
  registerLeaveGuard?: (fn: (() => Promise<boolean> | boolean) | null) => void
}

const DRAFT_SCREEN_KEY = 'settings.hospital'

function toFormValues(clinic: ClinicRecord): HospitalFormValues {
  const days =
    clinic.expiry_warning_days === 30
      ? '30'
      : clinic.expiry_warning_days === 60
        ? '60'
        : '90'
  const colour = (brandColours as readonly string[]).includes(
    clinic.main_colour,
  )
    ? (clinic.main_colour as BrandColour)
    : 'teal'
  return {
    name: clinic.name,
    shortName: clinic.short_name,
    logo: clinic.logo,
    mainColour: colour,
    address: clinic.address ?? '',
    phone: clinic.phone ?? '',
    receiptFooter: clinic.receipt_footer ?? '',
    unpaidDispensing: clinic.unpaid_dispensing === 'block' ? 'block' : 'warn',
    roomChargeRule:
      clinic.room_charge_rule === 'per_day' ? 'per_day' : 'per_night',
    expiryWarningDays: days,
    defaultLanguage: clinic.default_language === 'fr' ? 'fr' : 'en',
    cashHandoverEnabled: clinic.cash_handover_enabled === false ? 'off' : 'on',
    cashHandoverReceiver: clinic.cash_handover_receiver ?? 'both',
  }
}

function formsEqual(a: HospitalFormValues, b: HospitalFormValues): boolean {
  return (
    a.name === b.name &&
    a.shortName === b.shortName &&
    a.logo === b.logo &&
    a.mainColour === b.mainColour &&
    a.address === b.address &&
    a.phone === b.phone &&
    a.receiptFooter === b.receiptFooter &&
    a.unpaidDispensing === b.unpaidDispensing &&
    a.roomChargeRule === b.roomChargeRule &&
    a.expiryWarningDays === b.expiryWarningDays &&
    a.defaultLanguage === b.defaultLanguage &&
    a.cashHandoverEnabled === b.cashHandoverEnabled &&
    a.cashHandoverReceiver === b.cashHandoverReceiver
  )
}

export default function HospitalSection() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['settings', 'common'])
  const outletCtx = useOutletContext<HospitalOutletContext | undefined>()
  const {
    registerLeaveGuard: registerTabLeaveGuard,
    openAbout,
    setHeaderAction,
  } = useSettingsSectionContext()
  const [hospitalTab, setHospitalTab] = useState('name')
  const clinic = useHospitalRecord(normalizedCode)

  const [fallbackStaffId, setFallbackStaffId] = useState('')
  const resolvedStaffId = outletCtx?.activeStaffId || fallbackStaffId
  const [dirtyValues, setDirtyValues] = useState<Partial<HospitalFormValues>>(
    {},
  )
  const [remoteUpdatedLabels, setRemoteUpdatedLabels] = useState<string[]>([])
  const [draftCheckedForStaff, setDraftCheckedForStaff] = useState('')
  const [iconSourceDataUrl, setIconSourceDataUrl] = useState<string | null>(
    null,
  )
  const [logoDimensions, setLogoDimensions] = useState<{
    width: number
    height: number
  } | null>(null)
  const [logoError, setLogoError] = useState<string | undefined>()
  const [errors, setErrors] = useState<{
    name?: string
    shortName?: string
  }>({})
  const [showBrandNotice, setShowBrandNotice] = useState(false)
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false)
  const pendingLeaveResolveRef = useRef<((allowed: boolean) => void) | null>(
    null,
  )
  const nameInputRef = useRef<HTMLInputElement>(null)
  const shortNameInputRef = useRef<HTMLInputElement>(null)
  const prevSavedRef = useRef<HospitalFormValues | null>(null)
  const dirtyRef = useRef<Partial<HospitalFormValues>>({})
  const { submitting: saving, runLocked } = useSubmitLock()

  useEffect(() => {
    dirtyRef.current = dirtyValues
  }, [dirtyValues])

  useEffect(() => {
    if (outletCtx?.activeStaffId || !normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .local_staff_auth.toCollection()
      .first()
      .then((staff) => {
        if (!cancelled && staff) {
          setFallbackStaffId(staff.staff_id)
        }
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])

  const savedValues = useMemo(
    () => (clinic ? toFormValues(clinic) : null),
    [clinic],
  )
  const activeReceiverRoles = useActiveReceiverRoles(
    normalizedCode,
    clinic?.id ?? '',
  )
  const selectedReceiver =
    dirtyValues.cashHandoverReceiver ??
    savedValues?.cashHandoverReceiver ??
    'both'
  const missingReceiverRole = Boolean(
    activeReceiverRoles &&
    ((selectedReceiver === 'accountant' &&
      !activeReceiverRoles.hasAccountant) ||
      (selectedReceiver === 'treasurer' && !activeReceiverRoles.hasTreasurer) ||
      (selectedReceiver === 'both' &&
        !activeReceiverRoles.hasAccountant &&
        !activeReceiverRoles.hasTreasurer)),
  )

  useEffect(() => {
    if (!savedValues) return
    const prev = prevSavedRef.current
    prevSavedRef.current = savedValues
    if (!prev) return

    const hasLocalEdits = Object.keys(dirtyRef.current).length > 0
    if (!hasLocalEdits) return

    const fieldLabels: Array<[keyof HospitalFormValues, string]> = [
      ['name', t('settings:hospital.fullNameLabel')],
      ['shortName', t('settings:hospital.shortNameLabel')],
      ['logo', t('settings:hospital.logoLabel')],
      ['mainColour', t('settings:hospital.mainColourLabel')],
      ['address', t('settings:hospital.addressLabel')],
      ['phone', t('settings:hospital.phoneLabel')],
      ['receiptFooter', t('settings:hospital.receiptFooterLabel')],
      ['unpaidDispensing', t('settings:hospital.unpaidDispensingLabel')],
      ['roomChargeRule', t('settings:hospital.roomChargeLabel')],
      ['expiryWarningDays', t('settings:hospital.expiryWarnLabel')],
      ['defaultLanguage', t('settings:hospital.defaultLanguageLabel')],
      ['cashHandoverEnabled', t('settings:hospital.cashHandoverLabel')],
      [
        'cashHandoverReceiver',
        t('settings:hospital.cashHandoverReceiverLabel'),
      ],
    ]
    const changed: string[] = []
    for (const [key, label] of fieldLabels) {
      if (prev[key] !== savedValues[key]) {
        changed.push(label)
      }
    }
    if (changed.length > 0) {
      setRemoteUpdatedLabels((cur) => Array.from(new Set([...cur, ...changed])))
    }
  }, [savedValues, t])

  useEffect(() => {
    if (
      !clinic ||
      !savedValues ||
      !resolvedStaffId ||
      draftCheckedForStaff === resolvedStaffId
    ) {
      return
    }
    let cancelled = false
    void readPersonDraft(
      normalizedCode,
      resolvedStaffId,
      DRAFT_SCREEN_KEY,
    ).then((draft) => {
      if (cancelled) return
      setDraftCheckedForStaff(resolvedStaffId)
      if (!draft) return
      const d = draft.data
      const restoredDirty: Partial<HospitalFormValues> = {}
      const dirtyKeys = Array.isArray(d.dirtyKeys)
        ? (d.dirtyKeys as Array<keyof HospitalFormValues>)
        : null
      const shouldRestore = (key: keyof HospitalFormValues) =>
        dirtyKeys ? dirtyKeys.includes(key) : true

      if (
        shouldRestore('name') &&
        typeof d.name === 'string' &&
        d.name !== savedValues.name
      ) {
        restoredDirty.name = d.name
      }
      if (
        shouldRestore('shortName') &&
        typeof d.shortName === 'string' &&
        d.shortName !== savedValues.shortName
      ) {
        restoredDirty.shortName = d.shortName
      }
      if (
        shouldRestore('logo') &&
        (d.logo === null || typeof d.logo === 'string') &&
        d.logo !== savedValues.logo
      ) {
        restoredDirty.logo = d.logo as string | null
      }
      if (
        shouldRestore('mainColour') &&
        typeof d.mainColour === 'string' &&
        (brandColours as readonly string[]).includes(d.mainColour) &&
        d.mainColour !== savedValues.mainColour
      ) {
        restoredDirty.mainColour = d.mainColour as BrandColour
      }
      if (
        shouldRestore('address') &&
        typeof d.address === 'string' &&
        d.address !== savedValues.address
      ) {
        restoredDirty.address = d.address
      }
      if (
        shouldRestore('phone') &&
        typeof d.phone === 'string' &&
        d.phone !== savedValues.phone
      ) {
        restoredDirty.phone = d.phone
      }
      if (
        shouldRestore('receiptFooter') &&
        typeof d.receiptFooter === 'string' &&
        d.receiptFooter !== savedValues.receiptFooter
      ) {
        restoredDirty.receiptFooter = d.receiptFooter
      }
      if (
        shouldRestore('unpaidDispensing') &&
        (d.unpaidDispensing === 'block' || d.unpaidDispensing === 'warn') &&
        d.unpaidDispensing !== savedValues.unpaidDispensing
      ) {
        restoredDirty.unpaidDispensing = d.unpaidDispensing
      }
      if (
        shouldRestore('roomChargeRule') &&
        (d.roomChargeRule === 'per_day' || d.roomChargeRule === 'per_night') &&
        d.roomChargeRule !== savedValues.roomChargeRule
      ) {
        restoredDirty.roomChargeRule = d.roomChargeRule
      }
      if (
        shouldRestore('expiryWarningDays') &&
        (d.expiryWarningDays === '30' ||
          d.expiryWarningDays === '60' ||
          d.expiryWarningDays === '90') &&
        d.expiryWarningDays !== savedValues.expiryWarningDays
      ) {
        restoredDirty.expiryWarningDays = d.expiryWarningDays
      }
      if (
        shouldRestore('defaultLanguage') &&
        (d.defaultLanguage === 'fr' || d.defaultLanguage === 'en') &&
        d.defaultLanguage !== savedValues.defaultLanguage
      ) {
        restoredDirty.defaultLanguage = d.defaultLanguage
      }
      if (
        shouldRestore('cashHandoverEnabled') &&
        (d.cashHandoverEnabled === 'on' || d.cashHandoverEnabled === 'off') &&
        d.cashHandoverEnabled !== savedValues.cashHandoverEnabled
      ) {
        restoredDirty.cashHandoverEnabled = d.cashHandoverEnabled
      }
      if (
        shouldRestore('cashHandoverReceiver') &&
        (d.cashHandoverReceiver === 'accountant' ||
          d.cashHandoverReceiver === 'treasurer' ||
          d.cashHandoverReceiver === 'both') &&
        d.cashHandoverReceiver !== savedValues.cashHandoverReceiver
      ) {
        restoredDirty.cashHandoverReceiver = d.cashHandoverReceiver
      }
      setDirtyValues(restoredDirty)
    })
    return () => {
      cancelled = true
    }
  }, [
    clinic,
    savedValues,
    resolvedStaffId,
    normalizedCode,
    draftCheckedForStaff,
  ])

  const effectiveValues = useMemo(
    () => (savedValues ? { ...savedValues, ...dirtyValues } : null),
    [savedValues, dirtyValues],
  )

  const isDirty = useMemo(() => {
    if (!effectiveValues || !savedValues) return false
    return !formsEqual(effectiveValues, savedValues)
  }, [effectiveValues, savedValues])

  const isDirtyRef = useRef(isDirty)
  useEffect(() => {
    isDirtyRef.current = isDirty
  }, [isDirty])

  const updateField = <K extends keyof HospitalFormValues>(
    key: K,
    val: HospitalFormValues[K],
  ) => {
    setDirtyValues((prev) => {
      const next: Partial<HospitalFormValues> = { ...prev }
      if (savedValues && val === savedValues[key]) {
        delete next[key]
      } else {
        next[key] = val
      }
      if (resolvedStaffId) {
        const keys = Object.keys(next)
        if (keys.length === 0) {
          void clearPersonDraft(
            normalizedCode,
            resolvedStaffId,
            DRAFT_SCREEN_KEY,
          )
        } else {
          void savePersonDraft(
            normalizedCode,
            resolvedStaffId,
            DRAFT_SCREEN_KEY,
            {
              ...next,
              dirtyKeys: keys,
            },
          )
        }
      }
      return next
    })
  }

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (!clinic || !effectiveValues || !savedValues) return false
    const trimmedName = effectiveValues.name.trim()
    const trimmedShort = effectiveValues.shortName.trim()

    if (!trimmedName) {
      setErrors({ name: t('settings:hospital.fullNameRequired') })
      nameInputRef.current?.focus()
      return false
    }
    if (trimmedName.length > 200) {
      setErrors({ name: t('settings:hospital.fullNameTooLong') })
      nameInputRef.current?.focus()
      return false
    }
    if (!trimmedShort) {
      setErrors({ shortName: t('settings:hospital.shortNameRequired') })
      shortNameInputRef.current?.focus()
      return false
    }
    if (trimmedShort.length > 30) {
      setErrors({ shortName: t('settings:hospital.shortNameTooLong') })
      shortNameInputRef.current?.focus()
      return false
    }

    setErrors({})

    const payload: ClinicSavePayload = {
      name: trimmedName,
      short_name: trimmedShort,
      logo: effectiveValues.logo,
      main_colour: effectiveValues.mainColour,
      phone: effectiveValues.phone.trim() || null,
      address: effectiveValues.address.trim() || null,
      receipt_footer: effectiveValues.receiptFooter.trim() || null,
      paper_width:
        clinic.paper_width === '58' || clinic.paper_width === 'A4'
          ? clinic.paper_width
          : '80',
      default_language: effectiveValues.defaultLanguage,
      unpaid_dispensing: effectiveValues.unpaidDispensing,
      room_charge_rule: effectiveValues.roomChargeRule,
      expiry_warning_days: Number(effectiveValues.expiryWarningDays) || 90,
      cash_handover_enabled: effectiveValues.cashHandoverEnabled === 'on',
      cash_handover_receiver: effectiveValues.cashHandoverReceiver,
    }

    const { clinicSavePayloadSchema } = await import('@/sync/ops/clinic.save')
    const parsed = clinicSavePayloadSchema.safeParse(payload)
    if (!parsed.success) {
      setErrors({ name: t('settings:hospital.fullNameRequired') })
      return false
    }

    let didSave = false
    await runLocked(async () => {
      const db = getHospitalDb(normalizedCode)
      const [latestClinic, staffRec, deviceEntry] = await Promise.all([
        db.clinics.get(clinic.id),
        resolvedStaffId
          ? db.local_staff_auth.get(resolvedStaffId)
          : db.local_staff_auth.toCollection().first(),
        db.device_settings.get('computer'),
      ])
      const latestSaved = toFormValues(latestClinic ?? clinic)
      const merged = { ...latestSaved, ...dirtyRef.current }
      const mergedPayload: ClinicSavePayload = {
        name: merged.name.trim(),
        short_name: merged.shortName.trim(),
        logo: merged.logo,
        main_colour: merged.mainColour,
        phone: merged.phone.trim() || null,
        address: merged.address.trim() || null,
        receipt_footer: merged.receiptFooter.trim() || null,
        paper_width:
          (latestClinic ?? clinic).paper_width === '58' ||
          (latestClinic ?? clinic).paper_width === 'A4'
            ? ((latestClinic ?? clinic).paper_width as '58' | 'A4')
            : '80',
        default_language: merged.defaultLanguage,
        unpaid_dispensing: merged.unpaidDispensing,
        room_charge_rule: merged.roomChargeRule,
        expiry_warning_days: Number(merged.expiryWarningDays) || 90,
        cash_handover_enabled: merged.cashHandoverEnabled === 'on',
        cash_handover_receiver: merged.cashHandoverReceiver,
      }
      const reparsed = clinicSavePayloadSchema.safeParse(mergedPayload)
      const finalData = reparsed.success ? reparsed.data : parsed.data

      const maker = {
        staffId: staffRec?.staff_id ?? resolvedStaffId ?? 'local-admin',
        fullName: staffRec?.full_name ?? 'Admin',
        username: staffRec?.username ?? 'admin',
      }
      const deviceId =
        (deviceEntry?.value as ComputerConfig | undefined)?.device_id ??
        'offline-device'

      const brandIdentityChanged =
        finalData.name !== latestSaved.name ||
        finalData.short_name !== latestSaved.shortName ||
        finalData.main_colour !== latestSaved.mainColour ||
        finalData.logo !== latestSaved.logo

      await enqueueAndApplyOp(normalizedCode, {
        type: 'clinic.save',
        clinicId: clinic.id,
        deviceId,
        maker,
        payload: finalData as unknown as Record<string, unknown>,
        clearDraftScreen: DRAFT_SCREEN_KEY,
        pendingBrandFilesTask: brandIdentityChanged
          ? {
              maker_staff_id: maker.staffId,
              logo_for_icons_data_url:
                iconSourceDataUrl ?? finalData.logo ?? null,
              queued_at: new Date().toISOString(),
            }
          : undefined,
      })

      applyBrandColour(finalData.main_colour)
      const prevBrand = readCachedHospitalBrand(normalizedCode)
      writeCachedHospitalBrand({
        code: normalizedCode,
        name: finalData.name,
        shortName: finalData.short_name,
        colour: finalData.main_colour,
        logo: finalData.logo ?? undefined,
        icon192: prevBrand?.icon192,
      })

      if (brandIdentityChanged) {
        setShowBrandNotice(true)
      }

      setDirtyValues({})
      setRemoteUpdatedLabels([])
      appFeedback.showToast({
        message: t('settings:hospital.savedToast'),
      })
      didSave = true
    })
    return didSave
  }, [
    clinic,
    effectiveValues,
    savedValues,
    t,
    runLocked,
    normalizedCode,
    resolvedStaffId,
    iconSourceDataUrl,
  ])

  useEffect(() => {
    setHeaderAction(
      <Button
        variant="main"
        disabled={!isDirty}
        loading={saving}
        onClick={() => void handleSave()}
      >
        {t('common:actions.save')}
      </Button>,
    )
    return () => setHeaderAction(null)
  }, [setHeaderAction, isDirty, saving, handleSave, t])

  const requestLeaveConfirmation = useCallback(() => {
    if (!isDirtyRef.current) return true
    setLeaveDialogOpen(true)
    return new Promise<boolean>((resolve) => {
      pendingLeaveResolveRef.current = resolve
    })
  }, [])

  const outletLeaveRegister = outletCtx?.registerLeaveGuard
  useEffect(() => {
    registerTabLeaveGuard(requestLeaveConfirmation)
    outletLeaveRegister?.(requestLeaveConfirmation)
    return () => {
      registerTabLeaveGuard(null)
      outletLeaveRegister?.(null)
    }
  }, [registerTabLeaveGuard, outletLeaveRegister, requestLeaveConfirmation])

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (isDirtyRef.current) {
        event.preventDefault()
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [])

  const resolveLeave = (allowed: boolean) => {
    setLeaveDialogOpen(false)
    const resolver = pendingLeaveResolveRef.current
    pendingLeaveResolveRef.current = null
    resolver?.(allowed)
  }

  const handleLogoFile = async (file: File) => {
    setLogoError(undefined)
    const result = await processHospitalLogoFile(file)
    if (!result.ok) {
      setLogoError(
        result.error === 'too_detailed'
          ? t('settings:hospital.logoErrorTooDetailed')
          : t('settings:hospital.logoErrorFormat'),
      )
      return
    }
    setIconSourceDataUrl(result.iconSourceDataUrl)
    setLogoDimensions({ width: result.width, height: result.height })
    updateField('logo', result.dataUrl)
  }

  const handleRemoveLogo = () => {
    if (!effectiveValues?.logo) return
    const previousLogo = effectiveValues.logo
    const previousIconSource = iconSourceDataUrl
    const previousDims = logoDimensions
    setLogoError(undefined)
    setIconSourceDataUrl(null)
    setLogoDimensions(null)
    updateField('logo', null)
    appFeedback.showToast({
      message: t('settings:hospital.logoRemoved'),
      undoLabel: t('common:actions.undo'),
      onUndo: () => {
        setIconSourceDataUrl(previousIconSource)
        setLogoDimensions(previousDims)
        updateField('logo', previousLogo)
      },
    })
  }

  if (!clinic || !effectiveValues) {
    return <LoadingRows rows={6} />
  }

  const colourOptions: ChoiceOption<BrandColour>[] = brandColours.map((c) => ({
    value: c,
    label: t(`common:colours.${c}`),
    brandColour: c,
  }))

  const hasPharmacy = moduleListToSettings(clinic.modules).pharmacy
  const formattedPaymentMethods = clinic.payment_methods
    .map((m) =>
      t(`settings:hospital.paymentMethodNames.${m}`, { defaultValue: m }),
    )
    .join(', ')

  const sampleMoney = formatMoney(2000, clinic.currency, i18n.language)
  const sampleTotalMoney = formatMoney(
    2000,
    clinic.currency,
    i18n.language,
    true,
  )

  return (
    <>
      <Segment
        appearance="underline"
        ariaLabel={t('settings:tabs.hospital')}
        value={hospitalTab}
        onChange={setHospitalTab}
        options={[
          { value: 'name', label: t('settings:hospital.nameAndLook') },
          { value: 'rules', label: t('settings:hospital.rulesHeading') },
        ]}
      />
      <WorkPage
        notice={
          showBrandNotice ? (
            <Notice
              tone="info"
              title={t('settings:hospital.appIconNoticeTitle')}
            />
          ) : undefined
        }
        panel={
          hospitalTab === 'name' ? (
            <SidePanel
              title={t('settings:hospital.previewTitle')}
              warnings={
                remoteUpdatedLabels.length > 0 ? (
                  <Notice
                    tone="info"
                    title={t('settings:hospital.remoteUpdatedNotice', {
                      fields: remoteUpdatedLabels.join(', '),
                    })}
                  />
                ) : undefined
              }
              actions={
                <div className="flex flex-col gap-2">
                  <HelpText>
                    {isDirty
                      ? t('settings:hospital.notSavedYet')
                      : t('settings:hospital.everythingSaved')}
                  </HelpText>
                </div>
              }
            >
              <HospitalPreviewCard
                name={effectiveValues.name}
                shortName={effectiveValues.shortName}
                colour={effectiveValues.mainColour}
                logoUrl={effectiveValues.logo}
                address={effectiveValues.address}
                phone={effectiveValues.phone}
                receiptFooter={effectiveValues.receiptFooter}
                sampleLineLabel={t('settings:hospital.sampleConsultation')}
                sampleAmountText={sampleMoney}
                totalLabel={t('settings:hospital.sampleTotal')}
                totalAmountText={sampleTotalMoney}
                iconPreviewLabel={t('settings:hospital.iconPreviewLabel')}
                iconSizeText={t('settings:hospital.iconSizeText')}
                logoNaturalDimensions={logoDimensions}
              />
            </SidePanel>
          ) : null
        }
      >
        <div className="flex flex-col gap-4">
          {hospitalTab === 'name' ? (
            <SectionCard card title={t('settings:hospital.nameAndLook')}>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Field
                  label={t('settings:hospital.fullNameLabel')}
                  inputRef={nameInputRef}
                  maxLength={200}
                  value={effectiveValues.name}
                  error={errors.name}
                  onChange={(val) => {
                    setErrors((prev) => ({ ...prev, name: undefined }))
                    updateField('name', val)
                  }}
                />

                <Field
                  label={t('settings:hospital.shortNameLabel')}
                  inputRef={shortNameInputRef}
                  maxLength={30}
                  value={effectiveValues.shortName}
                  error={errors.shortName}
                  onChange={(val) => {
                    setErrors((prev) => ({ ...prev, shortName: undefined }))
                    updateField('shortName', val)
                  }}
                />
              </div>

              <FieldGroup
                label={t('settings:hospital.logoLabel')}
                help={t('settings:hospital.logoHelp')}
                error={logoError}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <FilePickerButton
                    label={t('settings:hospital.changeLogo')}
                    accept="image/png,image/jpeg"
                    onFileSelected={(file) => {
                      void handleLogoFile(file)
                    }}
                  />
                  {effectiveValues.logo ? (
                    <Button
                      type="button"
                      variant="other"
                      onClick={handleRemoveLogo}
                    >
                      {t('settings:hospital.removeLogo')}
                    </Button>
                  ) : null}
                </div>
              </FieldGroup>

              <FieldGroup label={t('settings:hospital.mainColourLabel')}>
                <Choice<BrandColour>
                  ariaLabel={t('settings:hospital.mainColourLabel')}
                  options={colourOptions}
                  value={effectiveValues.mainColour}
                  onChange={(val) => updateField('mainColour', val)}
                />
              </FieldGroup>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Field
                  label={t('settings:hospital.addressLabel')}
                  maxLength={240}
                  value={effectiveValues.address}
                  onChange={(val) => updateField('address', val)}
                />
                <Field
                  label={t('settings:hospital.phoneLabel')}
                  maxLength={40}
                  value={effectiveValues.phone}
                  onChange={(val) => updateField('phone', val)}
                />
              </div>

              <Field
                type="textarea"
                label={t('settings:hospital.receiptFooterLabel')}
                rows={2}
                maxLength={240}
                value={effectiveValues.receiptFooter}
                onChange={(val) => updateField('receiptFooter', val)}
              />
            </SectionCard>
          ) : null}

          {hospitalTab === 'rules' ? (
            <SectionCard card title={t('settings:hospital.rulesHeading')}>
              <FieldGroup
                label={t('settings:hospital.unpaidDispensingLabel')}
                help={t('settings:hospital.unpaidHelp')}
              >
                <Choice<'warn' | 'block'>
                  appearance="radio"
                  ariaLabel={t('settings:hospital.unpaidDispensingLabel')}
                  value={effectiveValues.unpaidDispensing}
                  onChange={(val) => updateField('unpaidDispensing', val)}
                  options={[
                    { value: 'warn', label: t('settings:hospital.unpaidWarn') },
                    {
                      value: 'block',
                      label: t('settings:hospital.unpaidBlock'),
                    },
                  ]}
                />
              </FieldGroup>

              <FieldGroup
                label={t('settings:hospital.roomChargeLabel')}
                help={t('settings:hospital.roomHelp')}
              >
                <Choice<'per_night' | 'per_day'>
                  appearance="radio"
                  ariaLabel={t('settings:hospital.roomChargeLabel')}
                  value={effectiveValues.roomChargeRule}
                  onChange={(val) => updateField('roomChargeRule', val)}
                  options={[
                    {
                      value: 'per_night',
                      label: t('settings:hospital.roomPerNight'),
                    },
                    {
                      value: 'per_day',
                      label: t('settings:hospital.roomPerDay'),
                    },
                  ]}
                />
              </FieldGroup>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <FieldGroup label={t('settings:hospital.expiryWarnLabel')}>
                  <Choice<'30' | '60' | '90'>
                    appearance="radio"
                    ariaLabel={t('settings:hospital.expiryWarnLabel')}
                    value={effectiveValues.expiryWarningDays}
                    onChange={(val) => updateField('expiryWarningDays', val)}
                    options={[
                      {
                        value: '30',
                        label: t('settings:hospital.daysCount', { count: 30 }),
                      },
                      {
                        value: '60',
                        label: t('settings:hospital.daysCount', { count: 60 }),
                      },
                      {
                        value: '90',
                        label: t('settings:hospital.daysCount', { count: 90 }),
                      },
                    ]}
                  />
                </FieldGroup>

                <FieldGroup label={t('settings:hospital.defaultLanguageLabel')}>
                  <Choice<'en' | 'fr'>
                    appearance="radio"
                    ariaLabel={t('settings:hospital.defaultLanguageLabel')}
                    value={effectiveValues.defaultLanguage}
                    onChange={(val) => updateField('defaultLanguage', val)}
                    options={[
                      { value: 'en', label: t('common:shell.english') },
                      { value: 'fr', label: t('common:shell.french') },
                    ]}
                  />
                </FieldGroup>
              </div>
              <FieldGroup
                label={t('settings:hospital.cashHandoverLabel')}
                help={t('settings:hospital.cashHandoverHelp')}
              >
                <Choice<'on' | 'off'>
                  appearance="radio"
                  ariaLabel={t('settings:hospital.cashHandoverLabel')}
                  value={effectiveValues.cashHandoverEnabled}
                  onChange={(val) => updateField('cashHandoverEnabled', val)}
                  options={[
                    {
                      value: 'on',
                      label: t('settings:hospital.cashHandoverOn'),
                    },
                    {
                      value: 'off',
                      label: t('settings:hospital.cashHandoverOff'),
                    },
                  ]}
                />
              </FieldGroup>

              {effectiveValues.cashHandoverEnabled === 'on' ? (
                <FieldGroup
                  label={t('settings:hospital.cashHandoverReceiverLabel')}
                >
                  <div className="flex flex-col gap-2">
                    <Choice<'accountant' | 'treasurer' | 'both'>
                      appearance="radio"
                      ariaLabel={t(
                        'settings:hospital.cashHandoverReceiverLabel',
                      )}
                      value={effectiveValues.cashHandoverReceiver}
                      onChange={(val) =>
                        updateField('cashHandoverReceiver', val)
                      }
                      options={[
                        {
                          value: 'accountant',
                          label: t('settings:hospital.receiverAccountant'),
                        },
                        {
                          value: 'treasurer',
                          label: t('settings:hospital.receiverTreasurer'),
                        },
                        {
                          value: 'both',
                          label: t('settings:hospital.receiverBoth'),
                        },
                      ]}
                    />
                    {missingReceiverRole ? (
                      <Notice
                        tone="warn"
                        title={t('settings:hospital.receiverMissingWarn')}
                      />
                    ) : null}
                  </div>
                </FieldGroup>
              ) : null}
            </SectionCard>
          ) : null}

          {hospitalTab === 'name' ? (
            <SectionCard
              title={t('settings:hospital.setByMpgHeading')}
              description={t('settings:hospital.setByMpgHelp')}
            >
              <div className="flex flex-col gap-2">
                <FactRow
                  label={t('settings:hospital.currencyLabel')}
                  value={clinic.currency}
                />
                <FactRow
                  label={t('settings:hospital.paymentMethodsLabel')}
                  value={formattedPaymentMethods}
                />
                <FactRow
                  label={t('settings:hospital.pharmacyLabel')}
                  value={
                    hasPharmacy
                      ? t('settings:hospital.yes')
                      : t('settings:hospital.no')
                  }
                />
                <FactRow
                  label={t('settings:hospital.timeZoneLabel')}
                  value={clinic.time_zone}
                />
              </div>
            </SectionCard>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            onClick={openAbout}
            className="self-start"
          >
            {t('settings:tabs.about')}
          </Button>
        </div>
      </WorkPage>

      <Dialog
        open={leaveDialogOpen}
        onOpenChange={(open) => {
          if (!open) resolveLeave(false)
        }}
      >
        <DialogContent office closeLabel={t('common:actions.closeDialog')}>
          <DialogHeader>
            <DialogTitle>
              {t('settings:hospital.leaveConfirmTitle')}
            </DialogTitle>
            <DialogDescription>
              {t('settings:hospital.leaveConfirmBody')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="other"
              onClick={() => resolveLeave(false)}
            >
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="button"
              variant="other"
              onClick={() => {
                if (resolvedStaffId) {
                  void clearPersonDraft(
                    normalizedCode,
                    resolvedStaffId,
                    DRAFT_SCREEN_KEY,
                  )
                }
                setDirtyValues({})
                setRemoteUpdatedLabels([])
                resolveLeave(true)
              }}
            >
              {t('settings:hospital.doNotSave')}
            </Button>
            <Button
              type="button"
              variant="main"
              onClick={() => {
                void handleSave().then((savedOk) => {
                  if (savedOk) {
                    resolveLeave(true)
                  } else {
                    setLeaveDialogOpen(false)
                    const resolver = pendingLeaveResolveRef.current
                    pendingLeaveResolveRef.current = null
                    resolver?.(false)
                  }
                })
              }}
            >
              {t('common:actions.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
