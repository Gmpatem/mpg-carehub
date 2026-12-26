import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Field } from '@/components/shared/Field'
import { SearchBox, type SearchBoxResult } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { getHospitalDb } from '@/db/database'
import type { ProductRecord, ProductUnitRecord } from '@/db/types'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { addProductOp } from '@/sync/stockApply'

interface CommonDrugEntry {
  key: string
  en: string
  fr: string
  strength: string
  form: string
  category: string
}

export function AddNewProductDialog({
  open,
  onOpenChange,
  hospitalCode,
  clinicId,
  staffId,
  deviceId,
  barcode,
  initialName = '',
  onCreated,
  onUseExisting,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  hospitalCode: string
  clinicId: string
  staffId: string
  deviceId?: string
  barcode?: string | null
  initialName?: string
  onCreated: (
    product: ProductRecord,
    units: ProductUnitRecord[],
    barcodeLinked: string | null,
  ) => void
  onUseExisting: (product: ProductRecord, units: ProductUnitRecord[]) => void
}) {
  const { t, i18n } = useTranslation(['inventory', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'

  const [commonDrugs, setCommonDrugs] = useState<CommonDrugEntry[]>([])
  const [drugQuery, setDrugQuery] = useState('')
  const [name, setName] = useState('')
  const [strength, setStrength] = useState('')
  const [form, setForm] = useState('')
  const [category, setCategory] = useState('Medicine')
  const [smallestUnit, setSmallestUnit] = useState('')
  const [packName, setPackName] = useState('')
  const [packSizeStr, setPackSizeStr] = useState('')
  const [error, setError] = useState('')
  const [similarMatches, setSimilarMatches] = useState<
    Array<{ product: ProductRecord; units: ProductUnitRecord[] }>
  >([])
  const [ignoreSimilar, setIgnoreSimilar] = useState(false)
  const { submitting, runLocked } = useSubmitLock()

  useEffect(() => {
    if (!open) return
    setDrugQuery('')
    setName(initialName)
    setStrength('')
    setForm('')
    setCategory('Medicine')
    setSmallestUnit('')
    setPackName('')
    setPackSizeStr('')
    setError('')
    setSimilarMatches([])
    setIgnoreSimilar(false)
    void import('@/lib/common-drugs.json').then((mod) => {
      setCommonDrugs((mod.drugs ?? []) as CommonDrugEntry[])
    })
  }, [open, initialName])

  const drugResults = useMemo<SearchBoxResult[]>(() => {
    const q = drugQuery.trim().toLowerCase()
    if (!q) return []
    const hits: SearchBoxResult[] = []
    for (const d of commonDrugs) {
      const display = lang === 'fr' ? d.fr : d.en
      if (
        display.toLowerCase().includes(q) ||
        d.en.toLowerCase().includes(q) ||
        d.fr.toLowerCase().includes(q) ||
        d.strength.toLowerCase().includes(q)
      ) {
        hits.push({
          id: d.key,
          name: `${display} ${d.strength}`.trim(),
          meta: d.form,
        })
        if (hits.length >= 8) break
      }
    }
    return hits
  }, [commonDrugs, drugQuery, lang])

  const submitProduct = (skipSimilarCheck: boolean) => {
    const cleanName = name.trim()
    const cleanUnit = smallestUnit.trim()
    if (!cleanName) {
      setError(t('inventory:newProduct.errorName'))
      return
    }
    if (!cleanUnit) {
      setError(t('inventory:newProduct.errorUnit'))
      return
    }
    const cleanPackName = packName.trim()
    const packSizeNum = packSizeStr.trim()
      ? Math.trunc(Number(packSizeStr.replace(/\D+/g, '')))
      : null
    if (cleanPackName && (!packSizeNum || packSizeNum < 2)) {
      setError(t('inventory:newProduct.errorPackSize'))
      return
    }
    setError('')

    void runLocked(async () => {
      const db = getHospitalDb(hospitalCode)
      if (!skipSimilarCheck && !ignoreSimilar) {
        const needle = cleanName.toLowerCase()
        const allProds = await db.products.toArray()
        const matches = allProds.filter((p) => {
          const pn = p.name.toLowerCase()
          return pn.includes(needle) || needle.includes(pn)
        })
        if (matches.length > 0) {
          const unitsList = await db.product_units
            .where('product_id')
            .anyOf(matches.map((m) => m.id))
            .toArray()
          setSimilarMatches(
            matches.slice(0, 5).map((p) => ({
              product: p,
              units: unitsList
                .filter((u) => u.product_id === p.id && u.active)
                .sort((a, b) => a.size - b.size),
            })),
          )
          return
        }
      }

      const prodId = crypto.randomUUID()
      const smallestUnitId = crypto.randomUUID()
      const packUnitId =
        cleanPackName && packSizeNum && packSizeNum > 1
          ? crypto.randomUUID()
          : null
      const cleanBarcode = barcode?.trim() || null
      const barcodeId = cleanBarcode ? crypto.randomUUID() : null

      const res = await addProductOp({
        hospitalCode,
        clinicId,
        staffId,
        deviceId,
        payload: {
          id: prodId,
          name: cleanName,
          strength: strength.trim() || null,
          form: form.trim() || null,
          category: category.trim() || 'Medicine',
          smallest_unit_id: smallestUnitId,
          smallest_unit_name: cleanUnit,
          pack_unit_id: packUnitId,
          pack_name: cleanPackName || null,
          pack_size: packUnitId ? packSizeNum : null,
          barcode_id: barcodeId,
          barcode_code: cleanBarcode,
          barcode_unit_id: packUnitId ?? smallestUnitId,
        },
      })
      onCreated(res.product, res.units, cleanBarcode)
      onOpenChange(false)
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('inventory:newProduct.title')}</DialogTitle>
          <DialogDescription>
            {t('inventory:newProduct.body')}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          {barcode ? (
            <div className="flex items-center justify-between gap-2">
              <HelpText>{t('inventory:newProduct.barcodeLabel')}</HelpText>
              <BodyText weight="semibold" numeric>
                {barcode}
              </BodyText>
            </div>
          ) : null}

          <SearchBox
            label={t('inventory:newProduct.drugListLabel')}
            placeholder={t('inventory:newProduct.drugListPlaceholder')}
            value={drugQuery}
            onChange={setDrugQuery}
            results={drugResults}
            onSelect={(res) => {
              const found = commonDrugs.find((d) => d.key === res.id)
              if (!found) return
              setName(lang === 'fr' ? found.fr : found.en)
              setStrength(found.strength)
              setForm(found.form)
              setCategory(found.category || 'Medicine')
              if (!smallestUnit && found.form) setSmallestUnit(found.form)
              setSimilarMatches([])
              setIgnoreSimilar(false)
            }}
            emptyText={t('inventory:emptyTitle')}
            visibleLabel
            clearOnSelect={false}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label={t('inventory:newProduct.nameLabel')}
              value={name}
              onChange={(v) => {
                setName(v)
                setSimilarMatches([])
                setIgnoreSimilar(false)
              }}
              maxLength={200}
              autoFocus
            />
            <Field
              label={t('inventory:newProduct.strengthLabel')}
              value={strength}
              onChange={setStrength}
              maxLength={80}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label={t('inventory:newProduct.formLabel')}
              value={form}
              onChange={setForm}
              maxLength={80}
            />
            <Field
              label={t('inventory:newProduct.smallestUnitLabel')}
              placeholder={t('inventory:newProduct.smallestUnitPlaceholder')}
              value={smallestUnit}
              onChange={setSmallestUnit}
              maxLength={60}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label={t('inventory:newProduct.packNameLabel')}
              placeholder={t('inventory:newProduct.packNamePlaceholder')}
              value={packName}
              onChange={setPackName}
              maxLength={60}
            />
            <Field
              label={t('inventory:newProduct.packSizeLabel')}
              value={packSizeStr}
              onChange={(v) => setPackSizeStr(v.replace(/\D+/g, ''))}
              maxLength={6}
            />
          </div>

          {similarMatches.length > 0 ? (
            <SectionCard title={t('inventory:newProduct.similarHeading')}>
              <div className="flex flex-col gap-2">
                <HelpText>{t('inventory:newProduct.similarBody')}</HelpText>
                {similarMatches.map((m) => (
                  <div
                    key={m.product.id}
                    className="flex items-center justify-between gap-2"
                  >
                    <BodyText>
                      {[m.product.name, m.product.strength]
                        .filter(Boolean)
                        .join(' ')}
                    </BodyText>
                    <Button
                      type="button"
                      variant="other"
                      size="sm"
                      onClick={() => {
                        onUseExisting(m.product, m.units)
                        onOpenChange(false)
                      }}
                    >
                      {t('inventory:newProduct.useExisting')}
                    </Button>
                  </div>
                ))}
              </div>
            </SectionCard>
          ) : null}

          {error ? (
            <ToneText tone="bad" size="base">
              {error}
            </ToneText>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="other"
            onClick={() => onOpenChange(false)}
          >
            {t('common:actions.cancel')}
          </Button>
          {similarMatches.length > 0 ? (
            <Button
              type="button"
              variant="main"
              disabled={submitting}
              onClick={() => {
                setIgnoreSimilar(true)
                submitProduct(true)
              }}
            >
              {t('inventory:newProduct.addAnyway')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="main"
              disabled={submitting}
              onClick={() => submitProduct(false)}
            >
              {t('inventory:newProduct.save')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
