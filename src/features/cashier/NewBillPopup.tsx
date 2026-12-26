import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { RowList, RowListItem } from '@/components/shared/RowList'
import { Segment } from '@/components/shared/Segment'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  WsEmptyBox,
  WsFieldLabel,
  WsInlineQty,
  WsQuickChip,
  WsSearchInput,
  WsSplitPopupBody,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
  WsTextInput,
  WsIconButton,
  ActionLink,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import {
  findLatestOpenVisitForPatient,
  findProductOptionByBarcode,
  useCatalogSearchForBill,
  useQuickAddItems,
  type CatalogBillItemOption,
} from '@/db/cashier'
import { findDuplicateCandidates, searchPatients } from '@/db/patients'
import type { PatientRecord } from '@/db/types'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { ageFromBirthDate, birthDateFromAge } from '@/rules/patients'
import { openVisitOp } from '@/sync/cashierOps'
import { enqueueAndApplyOp } from '@/sync/localApply'
import { getHospitalSyncEngine } from '@/sync/receiver'

interface DraftLine {
  id: string
  kind: 'service' | 'product'
  service_id: string | null
  product_id: string | null
  name: string
  unit_name: string
  unit_size: number
  quantity: number
  unit_price: number | null
}

export interface NewBillPopupProps {
  open: boolean
  hospitalCode: string
  clinicId: string
  currency: string
  timeZone?: string | null
  staffId: string
  staffName: string
  staffUsername: string
  deviceId?: string
  onClose: () => void
  onOpenedBill: (visitId: string, goToPayment: boolean) => void
}

export function NewBillPopup({
  open,
  hospitalCode,
  clinicId,
  currency,
  timeZone,
  staffId,
  staffName,
  staffUsername,
  deviceId,
  onClose,
  onOpenedBill,
}: NewBillPopupProps) {
  const { t, i18n } = useTranslation(['cashier', 'common'])
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const [mode, setMode] = useState<'find' | 'new' | 'walk_in'>('find')
  const [patientQuery, setPatientQuery] = useState('')
  const [patientHits, setPatientHits] = useState<PatientRecord[]>([])
  const [selectedPatient, setSelectedPatient] = useState<PatientRecord | null>(
    null,
  )
  const [buyerName, setBuyerName] = useState('')

  // Inline New patient fields (Rule 2: Sex unselected, Age empty!)
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [sex, setSex] = useState<'female' | 'male' | ''>('')
  const [ageValue, setAgeValue] = useState('')
  const [ageUnit, setAgeUnit] = useState<'years' | 'months'>('years')
  const [dupCandidates, setDupCandidates] = useState<PatientRecord[]>([])

  const [itemQuery, setItemQuery] = useState('')
  const [lines, setLines] = useState<DraftLine[]>([])
  const { submitting, runLocked } = useSubmitLock()

  const isWalkIn = mode === 'walk_in'
  const quickItems = useQuickAddItems(hospitalCode, clinicId, 5, false)
  const { options: catalogOptions } = useCatalogSearchForBill(
    hospitalCode,
    clinicId,
    itemQuery,
    { onlyProducts: isWalkIn },
  )

  useEffect(() => {
    if (!open || mode !== 'find') return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void searchPatients(hospitalCode, patientQuery, 10).then((rows) => {
        if (!cancelled) {
          setPatientHits(rows.filter((r) => !r.is_unknown_patient))
        }
      })
    }, 60)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, mode, hospitalCode, patientQuery])

  useEffect(() => {
    if (!open || mode !== 'new' || (!fullName.trim() && !phone.trim())) {
      setDupCandidates([])
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      void findDuplicateCandidates(
        hospitalCode,
        fullName.trim(),
        phone.trim(),
      ).then((rows) => {
        if (!cancelled) setDupCandidates(rows.slice(0, 3).map((r) => r.patient))
      })
    }, 150)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, mode, hospitalCode, fullName, phone])

  const fmt = (v: number) => formatMoney(v, currency, lang, true)
  const fmtPlain = (v: number) => formatMoney(v, currency, lang, false)

  const canAddItems = Boolean(selectedPatient) || isWalkIn
  const total = lines.reduce(
    (s, l) => s + (l.unit_price !== null ? l.unit_price * l.quantity : 0),
    0,
  )

  const addOption = (opt: CatalogBillItemOption) => {
    if (!canAddItems) return
    setLines((prev) => {
      const idx = prev.findIndex(
        (l) =>
          l.kind === opt.kind &&
          (opt.kind === 'service'
            ? l.service_id === opt.serviceId
            : l.product_id === opt.productId && l.unit_name === opt.unitName),
      )
      if (idx >= 0) {
        return prev.map((l, i) =>
          i === idx ? { ...l, quantity: l.quantity + 1 } : l,
        )
      }
      return [
        ...prev,
        {
          id: crypto.randomUUID(),
          kind: opt.kind,
          service_id: opt.serviceId,
          product_id: opt.productId,
          name: opt.name,
          unit_name: opt.unitName,
          unit_size: opt.unitSize,
          quantity: 1,
          unit_price: opt.price,
        },
      ]
    })
  }

  const handleUseNewPatient = () => {
    if (!fullName.trim()) return
    void runLocked(async () => {
      const parsedAge = Number(ageValue.replace(/[^\d]/g, ''))
      const birthDate =
        ageValue.trim() && Number.isFinite(parsedAge) && parsedAge >= 0
          ? birthDateFromAge(parsedAge, ageUnit, new Date(), timeZone)
          : null
      const newId = crypto.randomUUID()
      await enqueueAndApplyOp(hospitalCode, {
        type: 'patient.create',
        clinicId,
        deviceId,
        maker: { staffId, fullName: staffName, username: staffUsername },
        expectNewRecord: true,
        payload: {
          id: newId,
          full_name: fullName.trim(),
          phone: phone.trim() || null,
          sex: sex || 'unknown',
          birth_date: birthDate,
          birth_date_is_estimated: Boolean(birthDate),
          is_unknown_patient: false,
        },
      })
      getHospitalSyncEngine(hospitalCode).requestSaveSync()
      setSelectedPatient({
        id: newId,
        clinic_id: clinicId,
        patient_number: '',
        full_name: fullName.trim(),
        phone: phone.trim() || null,
        sex: sex || 'unknown',
        birth_date: birthDate,
        birth_date_is_estimated: Boolean(birthDate),
        is_unknown_patient: false,
        address: null,
        next_of_kin: null,
        created_by: staffId,
        created_at: new Date().toISOString(),
        seq: 0,
      })
    })
  }

  const handleSave = (goToPayment: boolean) => {
    if (!canAddItems) return
    void runLocked(async () => {
      const existing = selectedPatient
        ? await findLatestOpenVisitForPatient(
            hospitalCode,
            selectedPatient.id,
            timeZone,
          )
        : null
      const payloadItems = lines.map((l) => ({
        id: l.id,
        kind: l.kind,
        service_id: l.service_id,
        product_id: l.product_id,
        name: l.name,
        unit_name: l.unit_name,
        unit_size: l.unit_size,
        quantity: l.quantity,
        unit_price: l.unit_price,
        amount: l.unit_price !== null ? l.unit_price * l.quantity : null,
        given_at: null,
      }))
      if (existing) {
        onOpenedBill(existing.id, goToPayment)
        return
      }
      const opened = await openVisitOp({
        hospitalCode,
        clinicId,
        staffId,
        deviceId,
        patientId: isWalkIn ? null : (selectedPatient?.id ?? null),
        isWalkIn,
        buyerName: isWalkIn ? buyerName.trim() || null : null,
        isEmergency: false,
        items: payloadItems,
      })
      setLines([])
      setSelectedPatient(null)
      onOpenedBill(opened.visitId, goToPayment)
    })
  }

  const patientMeta = (p: PatientRecord) => {
    const age = ageFromBirthDate(p.birth_date, new Date(), timeZone)
    return [
      p.patient_number,
      p.sex === 'female'
        ? t('cashier:bill.sexFemale')
        : p.sex === 'male'
          ? t('cashier:bill.sexMale')
          : null,
      age
        ? `${age.value} ${age.unit === 'years' ? t('cashier:bill.yearsShort') : t('cashier:bill.monthsShort')}`
        : null,
    ]
      .filter(Boolean)
      .join(' · ')
  }

  return (
    <Popup
      open={open}
      size="lg"
      bodyScroll={false}
      title={t('cashier:newBill')}
      subtitle={t('cashier:ws.draftSavedLocally')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      onScan={(ev) => {
        if (!ev.ok || !canAddItems) return
        void findProductOptionByBarcode(hospitalCode, clinicId, ev.code).then(
          (opt) => {
            if (opt) addOption(opt)
          },
        )
      }}
      footerStart={
        <div className="flex flex-col">
          <WsText size="label" tone="quiet">
            {isWalkIn
              ? t('cashier:status.walk_in')
              : selectedPatient?.full_name || t('cashier:newBill')}
          </WsText>
          <WsText size="section" weight="bold" numeric>
            {fmt(total)}
          </WsText>
        </div>
      }
      footer={
        <>
          {lines.length > 0 ? (
            <ActionLink
              tone="danger"
              onClick={() => {
                setLines([])
                setSelectedPatient(null)
                onClose()
              }}
            >
              {t('cashier:discardDraft')}
            </ActionLink>
          ) : null}
          {!isWalkIn ? (
            <Button
              type="button"
              variant="other"
              disabled={!canAddItems || submitting}
              onClick={() => handleSave(false)}
            >
              {t('cashier:ws.payLater')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="main"
            shortcut="F4"
            disabled={!canAddItems || submitting}
            loading={submitting}
            onClick={() => handleSave(true)}
          >
            {t('cashier:bill.takePayment')}
          </Button>
        </>
      }
    >
      <WsSplitPopupBody
        left={
          selectedPatient && !isWalkIn ? (
            <>
              <WsFieldLabel>{t('cashier:columns.patient')}</WsFieldLabel>
              <ToneArea tone="main">
                <div className="flex flex-col gap-1">
                  <WsText size="item" weight="bold">
                    {selectedPatient.full_name}
                  </WsText>
                  <WsText size="label" tone="quiet">
                    {patientMeta(selectedPatient)}
                  </WsText>
                  <div>
                    <ActionLink
                      size="label"
                      onClick={() => setSelectedPatient(null)}
                    >
                      {t('cashier:ws.changePatient')}
                    </ActionLink>
                  </div>
                </div>
              </ToneArea>
            </>
          ) : (
            <>
              <Segment<'find' | 'new' | 'walk_in'>
                ariaLabel={t('cashier:newBill')}
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'find', label: t('cashier:ws.segFind') },
                  { value: 'new', label: t('cashier:ws.segNewPatient') },
                  { value: 'walk_in', label: t('cashier:ws.segWalkIn') },
                ]}
              />

              {mode === 'find' ? (
                <>
                  <WsSearchInput
                    value={patientQuery}
                    ariaLabel={t('cashier:bill.searchPatientPlaceholder')}
                    placeholder={t('cashier:bill.searchPatientPlaceholder')}
                    onChange={setPatientQuery}
                    onClear={() => setPatientQuery('')}
                    active
                  />
                  <RowList ariaLabel={t('cashier:columns.patient')}>
                    {patientHits.map((p) => (
                      <RowListItem
                        key={p.id}
                        onClick={() => setSelectedPatient(p)}
                      >
                        <div className="min-w-0 flex-1 flex flex-col">
                          <WsText size="item" weight="semibold" truncate>
                            {p.full_name}
                          </WsText>
                          <WsText size="label" tone="quiet" truncate>
                            {patientMeta(p)}
                          </WsText>
                        </div>
                      </RowListItem>
                    ))}
                  </RowList>
                  <WsText size="label" tone="quiet">
                    {t('cashier:ws.selectPatientToStart')}
                  </WsText>
                </>
              ) : mode === 'new' ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col gap-1">
                    <WsFieldLabel>
                      {t('cashier:bill.registerNewNameLabel')}
                    </WsFieldLabel>
                    <WsTextInput
                      ariaLabel={t('cashier:bill.registerNewNameLabel')}
                      value={fullName}
                      onChange={setFullName}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <WsFieldLabel>
                      {t('cashier:bill.registerNewPhoneLabel')}
                    </WsFieldLabel>
                    <WsTextInput
                      type="tel"
                      ariaLabel={t('cashier:bill.registerNewPhoneLabel')}
                      value={phone}
                      onChange={setPhone}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <WsFieldLabel>
                      {t('cashier:bill.registerNewSexLabel')}
                    </WsFieldLabel>
                    <Segment<'female' | 'male'>
                      ariaLabel={t('cashier:bill.registerNewSexLabel')}
                      value={sex as 'female' | 'male'}
                      onChange={setSex}
                      options={[
                        { value: 'female', label: t('cashier:bill.sexFemale') },
                        { value: 'male', label: t('cashier:bill.sexMale') },
                      ]}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <WsTextInput
                      ariaLabel={t('cashier:bill.yearsShort')}
                      placeholder="0"
                      value={ageValue}
                      onChange={(v) => setAgeValue(v.replace(/[^\d]/g, ''))}
                    />
                    <Segment<'years' | 'months'>
                      ariaLabel={t('cashier:bill.yearsShort')}
                      value={ageUnit}
                      onChange={setAgeUnit}
                      options={[
                        { value: 'years', label: t('cashier:bill.yearsShort') },
                        {
                          value: 'months',
                          label: t('cashier:bill.monthsShort'),
                        },
                      ]}
                    />
                  </div>
                  {dupCandidates.length > 0 ? (
                    <ToneArea tone="warn" compact>
                      <div className="flex flex-col gap-1.5">
                        <WsText size="label" weight="semibold" tone="warn">
                          {dupCandidates[0]!.full_name}
                        </WsText>
                        <Button
                          type="button"
                          variant="other"
                          size="sm"
                          onClick={() => setSelectedPatient(dupCandidates[0]!)}
                        >
                          {t('cashier:ws.usePatient')}
                        </Button>
                      </div>
                    </ToneArea>
                  ) : null}
                  <Button
                    type="button"
                    variant="main"
                    disabled={!fullName.trim() || submitting}
                    onClick={handleUseNewPatient}
                  >
                    {t('cashier:ws.usePatient')}
                  </Button>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col gap-1">
                    <WsFieldLabel>
                      {t('cashier:bill.buyerNameLabel')}
                    </WsFieldLabel>
                    <WsTextInput
                      ariaLabel={t('cashier:bill.buyerNameLabel')}
                      placeholder={t('cashier:bill.buyerNamePlaceholder')}
                      value={buyerName}
                      onChange={setBuyerName}
                    />
                  </div>
                  <ToneArea tone="main" compact>
                    <div className="flex flex-col gap-0.5">
                      <WsText weight="semibold" tone="main">
                        {t('cashier:newPatient.walkInSale')}
                      </WsText>
                      <WsText size="label" tone="quiet">
                        {t('cashier:ws.walkInHint')}
                      </WsText>
                    </div>
                  </ToneArea>
                </div>
              )}
            </>
          )
        }
        right={
          <>
            <WsSearchInput
              value={itemQuery}
              ariaLabel={t('cashier:bill.searchItemsLabel')}
              placeholder={
                isWalkIn
                  ? t('cashier:bill.searchProductsOnlyPlaceholder')
                  : t('cashier:bill.searchItemsPlaceholder')
              }
              onChange={setItemQuery}
              onClear={() => setItemQuery('')}
              onEnter={() => {
                if (catalogOptions.length > 0 && canAddItems) {
                  addOption(catalogOptions[0]!)
                  setItemQuery('')
                }
              }}
              results={catalogOptions.slice(0, 10).map((opt) => ({
                key: opt.key,
                label: opt.displayLabel,
                trailing:
                  opt.price !== null
                    ? fmtPlain(opt.price)
                    : t('cashier:status.price_needed'),
              }))}
              emptyText={t('cashier:bill.noItemsMatch', { query: itemQuery })}
              onSelectResult={(k) => {
                const opt = catalogOptions.find((o) => o.key === k)
                if (opt) {
                  addOption(opt)
                  setItemQuery('')
                }
              }}
              active={canAddItems}
            />

            {quickItems.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <WsText size="label" tone="quiet">
                  {t('cashier:ws.quickAdd')}
                </WsText>
                {quickItems.map((opt) => (
                  <WsQuickChip
                    key={opt.key}
                    label={opt.displayLabel}
                    disabled={!canAddItems}
                    onClick={() => addOption(opt)}
                  />
                ))}
              </div>
            ) : null}

            {lines.length === 0 ? (
              <WsEmptyBox>
                {canAddItems
                  ? t('cashier:bill.noItems')
                  : t('cashier:ws.selectPatientToStart')}
              </WsEmptyBox>
            ) : (
              <WsTable
                columns={[
                  { key: 'item', label: t('cashier:columns.item') },
                  {
                    key: 'price',
                    label: t('cashier:columns.unitPrice'),
                    align: 'right',
                  },
                  {
                    key: 'qty',
                    label: t('cashier:columns.qty'),
                    align: 'center',
                  },
                  {
                    key: 'amount',
                    label: t('cashier:columns.amount'),
                    align: 'right',
                  },
                ]}
              >
                {lines.map((line) => (
                  <WsTableRow key={line.id}>
                    <WsTableCell first>
                      <WsText weight="semibold">{line.name}</WsText>
                    </WsTableCell>
                    <WsTableCell align="right">
                      <WsText numeric>
                        {line.unit_price !== null
                          ? fmtPlain(line.unit_price)
                          : t('cashier:status.price_needed')}
                      </WsText>
                    </WsTableCell>
                    <WsTableCell align="center">
                      <WsInlineQty
                        value={line.quantity}
                        decreaseLabel={t('cashier:bill.decreaseQty')}
                        increaseLabel={t('cashier:bill.increaseQty')}
                        onDecrease={() =>
                          setLines((prev) =>
                            line.quantity <= 1
                              ? prev.filter((l) => l.id !== line.id)
                              : prev.map((l) =>
                                  l.id === line.id
                                    ? { ...l, quantity: l.quantity - 1 }
                                    : l,
                                ),
                          )
                        }
                        onIncrease={() =>
                          setLines((prev) =>
                            prev.map((l) =>
                              l.id === line.id
                                ? { ...l, quantity: l.quantity + 1 }
                                : l,
                            ),
                          )
                        }
                      />
                    </WsTableCell>
                    <WsTableCell align="right" last>
                      <div className="flex items-center justify-end gap-1.5">
                        <WsText weight="semibold" numeric>
                          {line.unit_price !== null
                            ? fmtPlain(line.unit_price * line.quantity)
                            : '—'}
                        </WsText>
                        <WsIconButton
                          icon="x"
                          size="xs"
                          bordered={false}
                          danger
                          ariaLabel={t('cashier:ws.removeRow')}
                          onClick={() =>
                            setLines((prev) =>
                              prev.filter((l) => l.id !== line.id),
                            )
                          }
                        />
                      </div>
                    </WsTableCell>
                  </WsTableRow>
                ))}
              </WsTable>
            )}
          </>
        }
      />
    </Popup>
  )
}
