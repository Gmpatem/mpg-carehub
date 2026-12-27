import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CardTable, CellName, WsReadBox } from '@/components/shared/CardParts'
import { Popup } from '@/components/shared/Popup'
import {
  SharedIcon,
  WsField,
  WsFieldBox,
  WsSearchInput,
  WsText,
} from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import { useProductWords, useSimilarProducts } from '@/db/stockDesk'
import { ChoiceOrText } from '@/features/inventory/ChoiceOrText'
import { capital, digitsOf, productName } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import type { ProductRecord, ProductUnitRecord } from '@/db/types'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { addProductOp } from '@/sync/stockApply'

interface CommonDrug {
  key: string
  en: string
  fr: string
  strength: string
  form: string
  category: string
}

const FORMS = [
  'tablet',
  'capsule',
  'syrup',
  'injection',
  'infusion',
  'solution',
  'drops',
  'cream',
  'ointment',
  'lotion',
  'inhaler',
  'pessary',
  'sachet',
  'piece',
]
const PIECES = [
  'tablet',
  'capsule',
  'vial',
  'ampoule',
  'bottle',
  'sachet',
  'tube',
  'piece',
]
const PACKS = ['box', 'pack', 'strip', 'carton']
const CATEGORIES = ['medicine', 'supply']

const merged = (first: readonly string[], more: readonly string[]) => [
  ...first,
  ...more.filter((w) => !first.some((f) => f === w.toLowerCase())),
]

export type NewProductUse = (
  product: ProductRecord,
  units: ProductUnitRecord[],
  created: boolean,
) => void

/** Adds a product to the catalogue. Its selling price comes later. */
export function NewProductPopup({
  store,
  initialName,
  barcode,
  onUse,
  onBack,
}: {
  store: Store
  initialName: string
  /** The scanned barcode that this product gets. */
  barcode: string | null
  onUse: NewProductUse
  onBack: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const { hospitalCode, lang } = store
  const [common, setCommon] = useState<CommonDrug[]>([])
  const [name, setName] = useState(initialName)
  /** The name taken from the list, so the list closes until more is typed. */
  const [picked, setPicked] = useState(initialName)
  const [strength, setStrength] = useState('')
  const [form, setForm] = useState('')
  const [category, setCategory] = useState('medicine')
  const [piece, setPiece] = useState('')
  const [pack, setPack] = useState('')
  const [packSize, setPackSize] = useState('')
  const [checked, setChecked] = useState(false)
  const { submitting, runLocked } = useSubmitLock()
  const similar = useSimilarProducts(hospitalCode, name)
  const words = useProductWords(hospitalCode)

  useEffect(() => {
    let cancelled = false
    void import('@/lib/common-drugs.json').then((mod) => {
      if (!cancelled) setCommon(mod.drugs as CommonDrug[])
    })
    return () => {
      cancelled = true
    }
  }, [])

  const suggestions = useMemo(() => {
    const typed = name.trim().toLowerCase()
    if (typed.length < 2 || name === picked) return undefined
    const hits = common.filter((d) =>
      [d.en, d.fr].some((n) => n.toLowerCase().includes(typed)),
    )
    return hits.length > 0 ? hits.slice(0, 8) : undefined
  }, [common, name, picked])

  const size = digitsOf(packSize)
  const errors = {
    name: !name.trim() ? t('inventory:newProduct.errorName') : undefined,
    piece: !piece.trim() ? t('inventory:newProduct.errorUnit') : undefined,
    size:
      pack.trim() && size < 2
        ? t('inventory:newProduct.errorPackSize')
        : undefined,
  }
  const shown = checked ? errors : { name: '', piece: '', size: '' }

  const create = () => {
    setChecked(true)
    if (errors.name || errors.piece || errors.size) return
    void runLocked(async () => {
      const pieceId = crypto.randomUUID()
      const packId = pack.trim() ? crypto.randomUUID() : null
      const { product, units } = await addProductOp({
        hospitalCode,
        clinicId: store.clinicId,
        staffId: store.staffId,
        deviceId: store.deviceId,
        payload: {
          id: crypto.randomUUID(),
          name: name.trim(),
          strength: strength.trim() || null,
          form: form.trim() || null,
          category: category.trim() || 'medicine',
          smallest_unit_id: pieceId,
          smallest_unit_name: piece.trim(),
          pack_unit_id: packId,
          pack_name: packId ? pack.trim() : null,
          pack_size: packId ? size : null,
          barcode_id: barcode ? crypto.randomUUID() : null,
          barcode_code: barcode,
          barcode_unit_id: packId ?? pieceId,
        },
      })
      onUse(product, units, true)
    })
  }

  return (
    <Popup
      open
      roomy
      size="select"
      title={t('inventory:newProduct.title')}
      closeLabel={t('common:actions.close')}
      onClose={onBack}
      footerStart={
        <WsText size="item" tone="quiet">
          {t('inventory:newProduct.returnHint')}
        </WsText>
      }
      footer={
        <>
          <Button type="button" variant="other" onClick={onBack}>
            {t('inventory:newProduct.back')}
          </Button>
          <Button
            type="button"
            variant="main"
            loading={submitting}
            onClick={create}
          >
            <SharedIcon name="plus" />
            {t('inventory:newProduct.create')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {barcode ? (
          <WsFieldBox flat label={t('inventory:barcode.scanned')}>
            <WsReadBox>{barcode}</WsReadBox>
          </WsFieldBox>
        ) : null}
        <div className="grid grid-cols-1 gap-x-2.5 gap-y-4 sm:grid-cols-2">
          <WsFieldBox
            flat
            label={t('inventory:newProduct.name')}
            error={shown.name}
          >
            <WsSearchInput
              size="field"
              autoFocus={!initialName}
              value={name}
              placeholder=""
              ariaLabel={t('inventory:newProduct.name')}
              onChange={setName}
              results={suggestions?.map((d) => ({
                key: d.key,
                label: `${d[lang]} ${d.strength}`.trim(),
                meta: capital(d.form),
              }))}
              resultsQuery={name}
              onSelectResult={(key) => {
                const drug = common.find((d) => d.key === key)
                if (!drug) return
                setName(drug[lang])
                setPicked(drug[lang])
                setStrength(drug.strength)
                setForm(drug.form)
                setCategory(drug.category || 'medicine')
                if (!piece && PIECES.includes(drug.form)) setPiece(drug.form)
              }}
            />
          </WsFieldBox>
          <WsField
            flat
            label={t('inventory:newProduct.strength')}
            value={strength}
            maxLength={80}
            autoFocus={Boolean(initialName)}
            onChange={setStrength}
          />
          <ChoiceOrText
            label={t('inventory:newProduct.form')}
            value={form}
            maxLength={80}
            options={FORMS}
            onChange={(next) => {
              setForm(next)
              if (!piece && PIECES.includes(next)) setPiece(next)
            }}
          />
          <ChoiceOrText
            label={t('inventory:newProduct.category')}
            value={category}
            maxLength={80}
            options={merged(CATEGORIES, words.categories)}
            onChange={setCategory}
          />
        </div>
        <div className="grid grid-cols-1 gap-x-2.5 gap-y-4 sm:grid-cols-3">
          <ChoiceOrText
            label={t('inventory:newProduct.piece')}
            value={piece}
            maxLength={60}
            error={shown.piece}
            options={PIECES}
            onChange={setPiece}
          />
          <ChoiceOrText
            label={t('inventory:newProduct.pack')}
            value={pack}
            maxLength={60}
            optional
            options={merged(PACKS, words.packNames)}
            onChange={setPack}
          />
          <WsField
            flat
            digitsOnly
            label={t('inventory:newProduct.packSize')}
            value={packSize}
            maxLength={6}
            error={shown.size}
            onChange={setPackSize}
          />
        </div>
        <WsNoteBar tone="main" icon="package" plain>
          {t('inventory:newProduct.checkSimilar')}
        </WsNoteBar>
        {similar.length > 0 ? (
          <CardTable
            bordered
            rows={similar}
            rowKey={(row) => row.product.id}
            columns={[
              {
                key: 'product',
                label: t('inventory:newProduct.similar'),
                width: 72,
                render: (row) => (
                  <CellName
                    name={productName(row.product)}
                    detail={capital(
                      row.product.form || row.product.smallest_unit_name,
                    )}
                  />
                ),
              },
              {
                key: 'use',
                label: '',
                render: (row) => (
                  <Button
                    type="button"
                    variant="other"
                    size="sm"
                    onClick={() => onUse(row.product, row.units, false)}
                  >
                    {t('inventory:newProduct.useExisting')}
                  </Button>
                ),
              },
            ]}
          />
        ) : null}
      </div>
    </Popup>
  )
}
