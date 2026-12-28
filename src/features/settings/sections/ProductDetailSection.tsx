import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { Choice, type ChoiceOption } from '@/components/shared/Choice'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { FieldGroup } from '@/components/shared/FieldGroup'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { OfficeSection } from '@/components/shared/OfficeSection'
import { OfficeFigures } from '@/components/shared/OfficeFigures'
import { SidePanel } from '@/components/shared/SidePanel'
import { Status } from '@/components/shared/Status'
import { HelpText } from '@/components/shared/Text'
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
import { roleAllowsAction } from '@/rules/permissions'
import { useLocalStaffRoles } from '@/db/authStore'
import { useProductDetail } from '@/db/catalog'
import { useHospitalRecord } from '@/db/hospital'
import type { ProductBarcodeRecord, ProductUnitRecord } from '@/db/types'
import {
  findBarcodeOwnerProduct,
  findPrimaryUnits,
  groupProductBarcodes,
  saveBarcodeLinkOp,
  saveProductOp,
} from '@/features/settings/catalogHelpers'
import { registerScannerClaim } from '@/lib/scanner'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { uuidV5 } from '@/lib/uuidV5'
import {
  formatFormDisplay,
  formatUnitDisplay,
  normalizeBarcodeForStorage,
  smallestUnitForForm,
  validateBarcodeInput,
} from '@/rules/drugs'
import type { ProductSavePayload } from '@/sync/ops/product.save'

interface PackRow {
  id: string
  unit: ProductUnitRecord
  packLabel: string
  barcodes: readonly ProductBarcodeRecord[]
}

export default function ProductDetailSection() {
  const { code = '', productId = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['settings', 'common'])
  const navigate = useNavigate()
  const outletCtx = useOutletContext<
    { activeStaffId?: string; activeStaffRoles?: readonly string[] } | undefined
  >()
  const localRoles = useLocalStaffRoles(
    normalizedCode,
    outletCtx?.activeStaffId,
    outletCtx?.activeStaffRoles === undefined,
  )
  const canLinkBarcode = roleAllowsAction(
    outletCtx?.activeStaffRoles ?? localRoles ?? [],
    'barcode.link',
  )
  const clinic = useHospitalRecord(normalizedCode)
  const detail = useProductDetail(normalizedCode, productId)
  const { submitting, runLocked } = useSubmitLock()

  const [addBarcodeOpen, setAddBarcodeOpen] = useState(false)
  const [barcodeValue, setBarcodeValue] = useState('')
  const [selectedUnitId, setSelectedUnitId] = useState('')
  const [barcodeError, setBarcodeError] = useState<string | undefined>()
  const barcodeInputRef = useRef<HTMLInputElement>(null)
  const lastScannedBarcodeRef = useRef<string | null>(null)

  useEffect(() => {
    if (!addBarcodeOpen) {
      lastScannedBarcodeRef.current = null
      return
    }
    return registerScannerClaim({
      onScan: (ev) => {
        if (!ev.ok) {
          setBarcodeError(t('settings:product.barcodeInvalidFormat'))
          return
        }
        lastScannedBarcodeRef.current = ev.code
        setBarcodeValue(ev.code)
        setBarcodeError(undefined)
      },
    })
  }, [addBarcodeOpen, t])

  const [editOpen, setEditOpen] = useState(false)
  const [editName, setEditName] = useState('')
  const [editStrength, setEditStrength] = useState('')
  const [editLowBelow, setEditLowBelow] = useState('0')
  const [editPriceOne, setEditPriceOne] = useState('')
  const [editPackOf, setEditPackOf] = useState('')
  const [editPackPrice, setEditPackPrice] = useState('')
  const [editErrors, setEditErrors] = useState<{
    name?: string
    lowBelow?: string
    priceOne?: string
    packOf?: string
    packPrice?: string
  }>({})

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.repeat &&
        // A menu or message that Escape closed is enough for one press.
        !event.defaultPrevented &&
        !addBarcodeOpen &&
        !editOpen
      ) {
        event.preventDefault()
        void navigate(hospitalPath(normalizedCode, 'settings/prices'))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [addBarcodeOpen, editOpen, navigate, normalizedCode])

  const translateForm = useCallback(
    (codeVal: string) =>
      t(`settings:forms.${codeVal}`, { defaultValue: '' }) || undefined,
    [t],
  )
  const translateUnit = useCallback(
    (codeVal: string) =>
      t(`settings:units.${codeVal}`, { defaultValue: '' }) || undefined,
    [t],
  )

  const activeUnits = useMemo(
    () => (detail?.units ?? []).filter((u) => u.active),
    [detail?.units],
  )

  const barcodesByUnit = useMemo(
    () => groupProductBarcodes(detail?.barcodes ?? []),
    [detail?.barcodes],
  )

  const unitLabel = useCallback(
    (unit: ProductUnitRecord) => {
      if (unit.size === 1) {
        const smallest = formatUnitDisplay(
          detail?.product?.smallest_unit_name || unit.name,
          translateUnit,
        )
        return t('settings:product.oneUnit', { unit: smallest })
      }
      return t('settings:product.packOf', { size: unit.size })
    },
    [detail?.product?.smallest_unit_name, t, translateUnit],
  )

  const openAddBarcode = () => {
    if (!canLinkBarcode) return
    const defaultUnit =
      activeUnits.find((u) => u.size > 1) ?? activeUnits[0] ?? null
    setBarcodeValue('')
    setBarcodeError(undefined)
    setSelectedUnitId(defaultUnit?.id ?? '')
    setAddBarcodeOpen(true)
  }

  const openEditProduct = () => {
    if (!detail?.product) return
    const { smallestUnit, packUnit } = findPrimaryUnits(detail.units)
    setEditName(detail.product.name)
    setEditStrength(detail.product.strength ?? '')
    setEditLowBelow(String(detail.product.low_stock_level ?? 0))
    setEditPriceOne(
      smallestUnit && smallestUnit.active && smallestUnit.selling_price !== null
        ? String(smallestUnit.selling_price)
        : '',
    )
    setEditPackOf(packUnit && packUnit.active ? String(packUnit.size) : '')
    setEditPackPrice(
      packUnit && packUnit.active && packUnit.selling_price !== null
        ? String(packUnit.selling_price)
        : '',
    )
    setEditErrors({})
    setEditOpen(true)
  }

  const handleSaveBarcode = () => {
    if (!canLinkBarcode || !clinic || !detail?.product) return
    const clean = barcodeValue.trim()
    const validation = validateBarcodeInput(clean)
    const allowScannedBadCheckDigit =
      !validation.ok &&
      validation.error === 'bad_check_digit' &&
      lastScannedBarcodeRef.current === clean
    if (!validation.ok && !allowScannedBadCheckDigit) {
      setBarcodeError(
        validation.error === 'bad_check_digit'
          ? t('settings:product.barcodeCheckDigits')
          : t('settings:product.barcodeInvalidFormat'),
      )
      barcodeInputRef.current?.focus()
      return
    }
    const storedCode = normalizeBarcodeForStorage(clean)

    const owner = findBarcodeOwnerProduct(
      storedCode,
      detail.allBarcodes,
      detail.allProducts,
    )
    if (owner) {
      setBarcodeError(
        t('settings:product.barcodeBelongsTo', {
          name: `${owner.product.name}${owner.product.strength ? ` ${owner.product.strength}` : ''}`,
        }),
      )
      barcodeInputRef.current?.focus()
      return
    }

    const targetUnit =
      activeUnits.find((u) => u.id === selectedUnitId) ?? activeUnits[0]
    if (!targetUnit) return

    void runLocked(async () => {
      await saveBarcodeLinkOp({
        hospitalCode: normalizedCode,
        clinicId: clinic.id,
        staffId: outletCtx?.activeStaffId,
        payload: {
          id: crypto.randomUUID(),
          product_id: detail.product!.id,
          unit_id: targetUnit.id,
          code: storedCode,
          active: true,
        },
      })
      appFeedback.showToast({
        message: t('settings:product.barcodeAddedToast'),
      })
      setAddBarcodeOpen(false)
    })
  }

  const handleRemoveBarcode = useCallback(
    (bc: ProductBarcodeRecord) => {
      if (!clinic || !canLinkBarcode) return
      void saveBarcodeLinkOp({
        hospitalCode: normalizedCode,
        clinicId: clinic.id,
        staffId: outletCtx?.activeStaffId,
        payload: {
          id: bc.id,
          product_id: bc.product_id,
          unit_id: bc.unit_id,
          code: bc.code,
          active: false,
        },
      }).then(() => {
        appFeedback.showToast({
          message: t('settings:product.barcodeRemovedToast'),
        })
      })
    },
    [clinic, normalizedCode, outletCtx?.activeStaffId, t, canLinkBarcode],
  )

  const handleSaveEdit = () => {
    if (!clinic || !detail?.product) return
    const trimmedName = editName.trim()
    if (!trimmedName) {
      setEditErrors({ name: t('settings:drugs.nameRequired') })
      return
    }

    const cleanLow = editLowBelow.replace(/\s+/g, '').replace(/,/g, '').trim()
    if (cleanLow !== '' && !/^\d+$/.test(cleanLow)) {
      setEditErrors({ lowBelow: t('settings:prices.invalidNumberError') })
      return
    }
    const cleanPriceOne = editPriceOne
      .replace(/\s+/g, '')
      .replace(/,/g, '')
      .trim()
    if (cleanPriceOne !== '' && !/^\d+$/.test(cleanPriceOne)) {
      setEditErrors({ priceOne: t('settings:prices.invalidNumberError') })
      return
    }
    if (
      cleanPriceOne !== '' &&
      (!Number.isSafeInteger(Number(cleanPriceOne)) ||
        Number(cleanPriceOne) > 99_999_999)
    ) {
      setEditErrors({ priceOne: t('settings:services.priceTooLargeError') })
      return
    }
    const cleanPackOf = editPackOf.replace(/\s+/g, '').replace(/,/g, '').trim()
    if (
      cleanPackOf !== '' &&
      (!/^\d+$/.test(cleanPackOf) || Number(cleanPackOf) < 1)
    ) {
      setEditErrors({ packOf: t('settings:prices.invalidPackSizeError') })
      return
    }
    const cleanPackPrice = editPackPrice
      .replace(/\s+/g, '')
      .replace(/,/g, '')
      .trim()
    if (cleanPackPrice !== '' && !/^\d+$/.test(cleanPackPrice)) {
      setEditErrors({ packPrice: t('settings:prices.invalidNumberError') })
      return
    }
    if (
      cleanPackPrice !== '' &&
      (!Number.isSafeInteger(Number(cleanPackPrice)) ||
        Number(cleanPackPrice) > 99_999_999)
    ) {
      setEditErrors({ packPrice: t('settings:services.priceTooLargeError') })
      return
    }

    const lowStock = cleanLow === '' ? 0 : Number(cleanLow)
    const priceOne = cleanPriceOne === '' ? null : Number(cleanPriceOne)
    const packSize =
      cleanPackOf === '' || Number(cleanPackOf) === 1
        ? null
        : Number(cleanPackOf)
    const packPrice = cleanPackPrice === '' ? null : Number(cleanPackPrice)

    const { smallestUnit, packUnit } = findPrimaryUnits(detail.units)
    const unitsPayload: ProductSavePayload['units'] = []

    if (smallestUnit) {
      unitsPayload.push({
        id: smallestUnit.id,
        name: smallestUnit.name,
        size: 1,
        selling_price: priceOne,
        active: smallestUnit.active || priceOne !== null || packSize === null,
      })
    } else if (priceOne !== null || packSize === null) {
      unitsPayload.push({
        id: uuidV5(clinic.id, `${detail.product.id}:unit1`),
        name:
          detail.product.smallest_unit_name ||
          smallestUnitForForm(detail.product.form ?? 'piece'),
        size: 1,
        selling_price: priceOne,
        active: true,
      })
    }

    if (packUnit) {
      unitsPayload.push({
        id: packUnit.id,
        name: packUnit.name,
        size: packSize ?? packUnit.size,
        selling_price: packSize !== null ? packPrice : packUnit.selling_price,
        active: packSize !== null,
      })
    } else if (packSize !== null) {
      unitsPayload.push({
        id: uuidV5(clinic.id, `${detail.product.id}:pack`),
        name: 'pack',
        size: packSize,
        selling_price: packPrice,
        active: true,
      })
    }

    for (const extra of detail.units) {
      if (extra.id !== smallestUnit?.id && extra.id !== packUnit?.id) {
        unitsPayload.push({
          id: extra.id,
          name: extra.name,
          size: extra.size,
          selling_price: extra.selling_price,
          active: extra.active,
        })
      }
    }

    setEditErrors({})
    void runLocked(async () => {
      await saveProductOp({
        hospitalCode: normalizedCode,
        clinicId: clinic.id,
        staffId: outletCtx?.activeStaffId,
        payload: {
          id: detail.product!.id,
          name: trimmedName,
          strength: editStrength.trim() || null,
          form: detail.product!.form,
          category: detail.product!.category,
          smallest_unit_name: detail.product!.smallest_unit_name,
          low_stock_level: lowStock,
          active: detail.product!.active,
          units: unitsPayload,
        },
      })
      appFeedback.showToast({ message: t('settings:product.savedToast') })
      setEditOpen(false)
    })
  }

  const packRows: PackRow[] = useMemo(
    () =>
      activeUnits.map((u) => ({
        id: u.id,
        unit: u,
        packLabel: unitLabel(u),
        barcodes: barcodesByUnit.get(u.id) ?? [],
      })),
    [activeUnits, barcodesByUnit, unitLabel],
  )

  const columns: DataTableColumn<PackRow>[] = useMemo(
    () => [
      {
        key: 'pack',
        header: t('settings:product.colPack'),
        render: (row) => row.packLabel,
      },
      {
        key: 'price',
        header: t('settings:product.colPrice'),
        align: 'right',
        render: (row) =>
          row.unit.selling_price === null ? (
            <Status
              tone="warn"
              label={t('settings:services.statusPriceNeeded')}
            />
          ) : (
            <Money
              amount={row.unit.selling_price}
              currency={clinic?.currency ?? 'XAF'}
              locale={i18n.language}
            />
          ),
      },
      {
        key: 'barcode',
        header: t('settings:product.colBarcode'),
        render: (row) =>
          row.barcodes.length === 0 ? (
            t('settings:product.noBarcode')
          ) : (
            <div className="flex flex-col gap-1">
              {row.barcodes.map((bc) => (
                <div
                  key={bc.id}
                  className="flex items-center justify-between gap-2"
                >
                  <span>{bc.code}</span>
                  {canLinkBarcode ? (
                    <Button
                      type="button"
                      variant="other"
                      size="sm"
                      onClick={() => handleRemoveBarcode(bc)}
                    >
                      {t('settings:product.removeBarcode')}
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          ),
      },
    ],
    [clinic?.currency, handleRemoveBarcode, i18n.language, t, canLinkBarcode],
  )

  if (!clinic || !detail) {
    return <LoadingRows rows={4} />
  }

  if (!detail.product) {
    return (
      <WorkPage
        title={t('settings:product.notFoundTitle')}
        panel={
          <SidePanel
            title={t('settings:product.actionsTitle')}
            actions={
              <Button
                type="button"
                variant="main"
                size="lg"
                onClick={() =>
                  void navigate(hospitalPath(normalizedCode, 'settings/prices'))
                }
              >
                {t('settings:product.backToPrices')}
              </Button>
            }
          />
        }
      >
        <EmptyState
          title={t('settings:product.notFoundTitle')}
          body={t('settings:product.notFoundBody')}
        />
      </WorkPage>
    )
  }

  const { smallestUnit, packUnit } = findPrimaryUnits(detail.units)
  const subtitle = [
    detail.product.strength ?? '',
    formatFormDisplay(detail.product.form, translateForm).toLowerCase(),
  ]
    .filter(Boolean)
    .join(' ')

  const unitChoiceOptions: ChoiceOption<string>[] = activeUnits.map((u) => ({
    value: u.id,
    label: unitLabel(u),
  }))

  return (
    <>
      <WorkPage
        title={detail.product.name}
        subtitle={subtitle || undefined}
        panel={null}
        headerActions={
          <>
            <Button
              variant="link"
              onClick={() =>
                void navigate(hospitalPath(normalizedCode, 'settings/prices'))
              }
            >
              {t('settings:product.backToPrices')}
            </Button>
            <Button variant="main" onClick={openEditProduct}>
              {t('settings:product.editProduct')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <OfficeFigures
            items={[
              {
                id: 'unit',
                label: t('settings:product.priceForOneLabel'),
                value:
                  smallestUnit?.selling_price == null ? (
                    t('settings:services.statusPriceNeeded')
                  ) : (
                    <Money
                      amount={smallestUnit.selling_price}
                      currency={clinic.currency}
                      locale={i18n.language}
                    />
                  ),
              },
              {
                id: 'pack',
                label: t('settings:product.packOfLabel'),
                value: packUnit?.size ?? '\u2014',
              },
              {
                id: 'packPrice',
                label: t('settings:product.priceForPackLabel'),
                value:
                  packUnit?.selling_price == null ? (
                    '\u2014'
                  ) : (
                    <Money
                      amount={packUnit.selling_price}
                      currency={clinic.currency}
                      locale={i18n.language}
                    />
                  ),
              },
              {
                id: 'low',
                label: t('settings:product.lowBelowLabel'),
                value: detail.product.low_stock_level,
              },
            ]}
          />
          <OfficeSection
            card
            title={t('settings:product.packsAndBarcodes')}
            action={
              canLinkBarcode ? (
                <Button
                  variant="main"
                  disabled={activeUnits.length === 0}
                  onClick={openAddBarcode}
                >
                  {t('settings:product.addBarcode')}
                </Button>
              ) : undefined
            }
          >
            <DataTable office columns={columns} rows={packRows} />
          </OfficeSection>
        </div>
      </WorkPage>

      <Dialog open={addBarcodeOpen} onOpenChange={setAddBarcodeOpen}>
        <DialogContent office closeLabel={t('common:actions.closeDialog')}>
          <DialogHeader>
            <DialogTitle>{t('settings:product.addBarcode')}</DialogTitle>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              handleSaveBarcode()
            }}
          >
            <HelpText>{t('settings:product.addBarcodeHelp')}</HelpText>
            <Field
              label={t('settings:product.barcodeLabel')}
              inputRef={barcodeInputRef}
              autoFocus
              maxLength={48}
              value={barcodeValue}
              error={barcodeError}
              onChange={(val) => {
                setBarcodeValue(val)
                setBarcodeError(undefined)
              }}
            />
            {unitChoiceOptions.length > 0 ? (
              <FieldGroup label={t('settings:product.packLabel')}>
                <Choice<string>
                  ariaLabel={t('settings:product.packLabel')}
                  options={unitChoiceOptions}
                  value={selectedUnitId || unitChoiceOptions[0].value}
                  onChange={setSelectedUnitId}
                />
              </FieldGroup>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="other"
                onClick={() => setAddBarcodeOpen(false)}
              >
                {t('common:actions.cancel')}
              </Button>
              <Button type="submit" variant="main" loading={submitting}>
                {t('settings:product.addBarcode')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent office closeLabel={t('common:actions.closeDialog')}>
          <DialogHeader>
            <DialogTitle>{t('settings:product.editProduct')}</DialogTitle>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              handleSaveEdit()
            }}
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field
                label={t('settings:drugs.nameLabel')}
                maxLength={200}
                value={editName}
                error={editErrors.name}
                onChange={(val) => {
                  setEditName(val)
                  setEditErrors((prev) => ({ ...prev, name: undefined }))
                }}
              />
              <Field
                label={t('settings:drugs.strengthLabel')}
                maxLength={80}
                value={editStrength}
                onChange={setEditStrength}
              />
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field
                label={t('settings:product.priceForOneLabel')}
                type="number-formatted"
                locale={i18n.language}
                value={editPriceOne}
                error={editErrors.priceOne}
                onChange={(val) => {
                  setEditPriceOne(val)
                  setEditErrors((prev) => ({ ...prev, priceOne: undefined }))
                }}
              />
              <Field
                label={t('settings:product.lowBelowLabel')}
                type="number-formatted"
                locale={i18n.language}
                value={editLowBelow}
                error={editErrors.lowBelow}
                onChange={(val) => {
                  setEditLowBelow(val)
                  setEditErrors((prev) => ({ ...prev, lowBelow: undefined }))
                }}
              />
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field
                label={t('settings:product.packOfLabel')}
                type="number-formatted"
                locale={i18n.language}
                value={editPackOf}
                error={editErrors.packOf}
                onChange={(val) => {
                  setEditPackOf(val)
                  setEditErrors((prev) => ({ ...prev, packOf: undefined }))
                }}
              />
              <Field
                label={t('settings:product.priceForPackLabel')}
                type="number-formatted"
                locale={i18n.language}
                value={editPackPrice}
                error={editErrors.packPrice}
                onChange={(val) => {
                  setEditPackPrice(val)
                  setEditErrors((prev) => ({ ...prev, packPrice: undefined }))
                }}
              />
            </div>
            <HelpText>{t('settings:product.packPriceHelp')}</HelpText>

            <DialogFooter>
              <Button
                type="button"
                variant="other"
                onClick={() => setEditOpen(false)}
              >
                {t('common:actions.cancel')}
              </Button>
              <Button type="submit" variant="main" loading={submitting}>
                {t('common:actions.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
