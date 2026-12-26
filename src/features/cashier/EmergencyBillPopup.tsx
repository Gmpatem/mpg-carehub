import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Popup } from '@/components/shared/Popup'
import { RowList, RowListItem } from '@/components/shared/RowList'
import { Segment } from '@/components/shared/Segment'
import { ToneArea } from '@/components/shared/ToneArea'
import {
  WsEmptyBox,
  WsFieldLabel,
  WsIconButton,
  WsInlineQty,
  WsQuickChip,
  WsSearchInput,
  WsSplitPopupBody,
  WsTable,
  WsTableCell,
  WsTableRow,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { Button } from '@/components/ui/button'
import {
  findProductOptionByBarcode,
  useCatalogSearchForBill,
  useQuickAddItems,
  type CatalogBillItemOption,
} from '@/db/cashier'
import { searchPatients } from '@/db/patients'
import type { PatientRecord } from '@/db/types'
import {
  dateTimeInputPartsInTimeZone,
  localHospitalDateTimeToIso,
} from '@/lib/format'
import { formatMoney } from '@/lib/money'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { openVisitOp } from '@/sync/cashierOps'

interface EmergencyLine {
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

export interface EmergencyBillPopupProps {
  open: boolean
  hospitalCode: string
  clinicId: string
  currency: string
  timeZone?: string | null
  staffId: string
  deviceId?: string
  onClose: () => void
  onSaved: (visitId: string) => void
}

export function EmergencyBillPopup({
  open,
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
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const [mode, setMode] = useState<'unknown' | 'find' | 'new'>('unknown')
  const [tempName, setTempName] = useState('')
  const [givenMode, setGivenMode] = useState<'now' | 'earlier'>('now')
  const initialParts = dateTimeInputPartsInTimeZone(new Date(), timeZone)
  const [givenDate, setGivenDate] = useState(initialParts.date)
  const [givenTime, setGivenTime] = useState(initialParts.time)
  const [patientQuery, setPatientQuery] = useState('')
  const [patientHits, setPatientHits] = useState<PatientRecord[]>([])
  const [selectedPatient, setSelectedPatient] = useState<PatientRecord | null>(
    null,
  )
  const [itemQuery, setItemQuery] = useState('')
  const [lines, setLines] = useState<EmergencyLine[]>([])
  const { submitting, runLocked } = useSubmitLock()

  const quickItems = useQuickAddItems(hospitalCode, clinicId, 4, true)
  const { options: catalogOptions } = useCatalogSearchForBill(
    hospitalCode,
    clinicId,
    itemQuery,
  )

  useEffect(() => {
    if (!open || mode !== 'find') return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void searchPatients(hospitalCode, patientQuery, 8).then((rows) => {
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

  const fmt = (v: number) => formatMoney(v, currency, lang, true)
  const fmtPlain = (v: number) => formatMoney(v, currency, lang, false)
  const total = lines.reduce(
    (s, l) => s + (l.unit_price !== null ? l.unit_price * l.quantity : 0),
    0,
  )
  const hasDrugLine = lines.some((l) => l.kind === 'product')

  const addOption = (opt: CatalogBillItemOption) => {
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

  const handleSave = () => {
    void runLocked(async () => {
      const givenAt =
        givenMode === 'earlier'
          ? localHospitalDateTimeToIso(givenDate, givenTime, timeZone)
          : null
      const opened = await openVisitOp({
        hospitalCode,
        clinicId,
        staffId,
        deviceId,
        patientId: mode === 'find' ? (selectedPatient?.id ?? null) : null,
        isWalkIn: false,
        buyerName:
          mode === 'unknown' || mode === 'new' ? tempName.trim() || null : null,
        isEmergency: true,
        items: lines.map((l) => ({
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
          given_at: givenAt,
        })),
      })
      setLines([])
      setTempName('')
      setSelectedPatient(null)
      onSaved(opened.visitId)
    })
  }

  return (
    <Popup
      open={open}
      size="lg"
      bodyScroll={false}
      title={t('cashier:ws.emergencyBillTitle')}
      subtitle={t('cashier:ws.emergencySubtitle')}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      onScan={(ev) => {
        if (!ev.ok) return
        void findProductOptionByBarcode(hospitalCode, clinicId, ev.code).then(
          (opt) => {
            if (opt) addOption(opt)
          },
        )
      }}
      footerStart={
        <div className="flex flex-col">
          <WsText size="label" tone="quiet">
            {mode === 'find' && selectedPatient
              ? selectedPatient.full_name
              : t('cashier:newPatient.unknownPatient')}
          </WsText>
          <WsText size="section" weight="bold" numeric>
            {fmt(total)}
          </WsText>
        </div>
      }
      footer={
        <>
          <Button type="button" variant="other" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="button"
            variant="main"
            loading={submitting}
            onClick={handleSave}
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
              ariaLabel={t('cashier:ws.emergencyBillTitle')}
              value={mode}
              onChange={setMode}
              options={[
                { value: 'unknown', label: t('cashier:ws.segUnknown') },
                { value: 'find', label: t('cashier:ws.segFindPatient') },
                { value: 'new', label: t('cashier:ws.segNew') },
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
                />
                <RowList ariaLabel={t('cashier:columns.patient')}>
                  {patientHits.map((p) => (
                    <RowListItem
                      key={p.id}
                      selected={selectedPatient?.id === p.id}
                      onClick={() => setSelectedPatient(p)}
                    >
                      <div className="min-w-0 flex-1 flex flex-col">
                        <WsText size="item" weight="semibold" truncate>
                          {p.full_name}
                        </WsText>
                        <WsText size="label" tone="quiet">
                          {p.patient_number}
                        </WsText>
                      </div>
                    </RowListItem>
                  ))}
                </RowList>
              </>
            ) : (
              <div className="flex flex-col gap-1">
                <WsFieldLabel>{t('cashier:ws.nameIfKnown')}</WsFieldLabel>
                <WsTextInput
                  ariaLabel={t('cashier:ws.nameIfKnown')}
                  placeholder={t('cashier:ws.optional')}
                  value={tempName}
                  onChange={setTempName}
                />
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <WsFieldLabel>{t('cashier:ws.itemsGiven')}</WsFieldLabel>
              <Segment<'now' | 'earlier'>
                ariaLabel={t('cashier:ws.itemsGiven')}
                value={givenMode}
                onChange={setGivenMode}
                options={[
                  { value: 'now', label: t('cashier:ws.now') },
                  {
                    value: 'earlier',
                    label: t('cashier:ws.chooseDateAndTime'),
                  },
                ]}
              />
              {givenMode === 'earlier' ? (
                <div className="grid grid-cols-2 gap-2">
                  <WsTextInput
                    type="date"
                    ariaLabel={t('cashier:bill.givenAtDateLabel')}
                    value={givenDate}
                    onChange={setGivenDate}
                  />
                  <WsTextInput
                    type="time"
                    ariaLabel={t('cashier:bill.givenAtTimeLabel')}
                    value={givenTime}
                    onChange={setGivenTime}
                  />
                </div>
              ) : null}
            </div>

            <ToneArea tone="warn" compact>
              <WsText size="label" tone="warn">
                {t('cashier:ws.detailsCanBeAddedLater')}
              </WsText>
            </ToneArea>

            {hasDrugLine ? (
              <ToneArea tone="warn" compact>
                <WsText size="label" tone="warn">
                  {t('cashier:bill.emergencyPharmacyNotice')}
                </WsText>
              </ToneArea>
            ) : null}
          </>
        }
        right={
          <>
            <WsSearchInput
              value={itemQuery}
              ariaLabel={t('cashier:bill.searchItemsLabel')}
              placeholder={t('cashier:bill.searchItemsPlaceholder')}
              onChange={setItemQuery}
              onClear={() => setItemQuery('')}
              onEnter={() => {
                if (catalogOptions.length > 0) {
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
              active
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
                    onClick={() => addOption(opt)}
                  />
                ))}
              </div>
            ) : null}

            {lines.length === 0 ? (
              <WsEmptyBox>{t('cashier:bill.noItems')}</WsEmptyBox>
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
