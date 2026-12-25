import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { InlineTextInput } from '@/components/shared/InlineControls'
import { ListPage } from '@/components/shared/ListPage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Money } from '@/components/shared/Money'
import { SearchBox } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { useHospitalRecord } from '@/db/hospital'
import { useOpeningCountsData } from '@/db/stock'
import { todayIsoDateInTimeZone } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { computeBatchId, parseExpiryMonthYear } from '@/rules/stock'
import { recordStockOpeningOp } from '@/sync/stockApply'

interface RowInputState {
  store: string
  pharmacy: string
  expiry: string
  batch: string
  error?: string
}

export function OpeningCountsView() {
  const { code = '' } = useParams()
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['inventory', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const outletCtx = useOutletContext<{
    activeStaffId?: string
    activeDeviceId?: string
  }>()
  const clinic = useHospitalRecord(normalizedCode)
  const clinicId = clinic?.id ?? ''
  const currency = clinic?.currency ?? 'XAF'
  const timeZone = clinic?.time_zone ?? null

  const [fallbackStaffId, setFallbackStaffId] = useState('')
  useEffect(() => {
    if (outletCtx?.activeStaffId || !normalizedCode) return
    let cancelled = false
    void getHospitalDb(normalizedCode)
      .local_staff_auth.toCollection()
      .first()
      .then((s) => {
        if (!cancelled && s) setFallbackStaffId(s.staff_id)
      })
    return () => {
      cancelled = true
    }
  }, [outletCtx?.activeStaffId, normalizedCode])
  const staffId = outletCtx?.activeStaffId || fallbackStaffId

  const [query, setQuery] = useState('')
  const [inputs, setInputs] = useState<Record<string, RowInputState>>({})
  const { submitting, runLocked } = useSubmitLock()

  const data = useOpeningCountsData(normalizedCode)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!data) return []
    if (!q) return data
    return data.filter((r) =>
      `${r.product.name} ${r.product.strength ?? ''}`.toLowerCase().includes(q),
    )
  }, [data, query])

  if (!data) {
    return <LoadingRows rows={6} />
  }

  const updateRow = (productId: string, patch: Partial<RowInputState>) => {
    setInputs((prev) => ({
      ...prev,
      [productId]: {
        store: prev[productId]?.store ?? '',
        pharmacy: prev[productId]?.pharmacy ?? '',
        expiry: prev[productId]?.expiry ?? '',
        batch: prev[productId]?.batch ?? '',
        ...patch,
      },
    }))
  }

  const saveRow = (productId: string) => {
    if (!clinicId) return
    const st = inputs[productId] ?? {
      store: '',
      pharmacy: '',
      expiry: '',
      batch: '',
    }
    const storeQty = Math.trunc(Number(st.store.replace(/\D+/g, '') || '0'))
    const pharmacyQty = Math.trunc(
      Number(st.pharmacy.replace(/\D+/g, '') || '0'),
    )
    if (storeQty <= 0 && pharmacyQty <= 0) {
      updateRow(productId, { error: t('inventory:prices.countNeeded') })
      return
    }
    const parsedExp = parseExpiryMonthYear(st.expiry)
    if (!parsedExp.ok) {
      updateRow(productId, { error: t('inventory:prices.expiryNeeded') })
      return
    }
    updateRow(productId, { error: undefined })
    const batchNum = st.batch.trim().toUpperCase() || null
    const batchId = computeBatchId(
      clinicId,
      productId,
      batchNum,
      parsedExp.isoDate,
      false,
    )
    const quantities: {
      location: 'store' | 'pharmacy'
      movement_id: string
      quantity: number
    }[] = []
    if (storeQty > 0) {
      quantities.push({
        location: 'store',
        movement_id: crypto.randomUUID(),
        quantity: storeQty,
      })
    }
    if (pharmacyQty > 0) {
      quantities.push({
        location: 'pharmacy',
        movement_id: crypto.randomUUID(),
        quantity: pharmacyQty,
      })
    }

    void runLocked(async () => {
      await recordStockOpeningOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        payload: {
          document_id: crypto.randomUUID(),
          product_id: productId,
          batch_id: batchId,
          batch_number: batchNum,
          expiry_date: parsedExp.isoDate,
          doc_date: todayIsoDateInTimeZone(new Date(), timeZone),
          quantities,
        },
      })
      updateRow(productId, {
        store: '',
        pharmacy: '',
        expiry: '',
        batch: '',
        error: undefined,
      })
    })
  }

  const tableRows = filtered.map((row) => ({ ...row, id: row.product.id }))

  const columns: DataTableColumn<(typeof tableRows)[number]>[] = [
    {
      key: 'drug',
      header: t('inventory:prices.columns.drug'),
      render: (row) => {
        const st = inputs[row.product.id]
        return (
          <div className="flex flex-col gap-0.5">
            <BodyText weight="semibold">{row.product.name}</BodyText>
            {row.product.strength ? (
              <HelpText>{row.product.strength}</HelpText>
            ) : null}
            {st?.error ? <ToneText tone="bad">{st.error}</ToneText> : null}
          </div>
        )
      },
    },
    {
      key: 'price',
      header: t('inventory:prices.columns.price'),
      align: 'right',
      render: (row) =>
        row.price === null ? (
          <HelpText>—</HelpText>
        ) : (
          <Money amount={row.price} currency={currency} locale={lang} />
        ),
    },
    {
      key: 'store',
      header: t('inventory:prices.columns.inStore'),
      align: 'right',
      render: (row) => {
        const saved = row.opened[0]
        if (saved) return <BodyText numeric>{saved.store}</BodyText>
        const st = inputs[row.product.id]
        return (
          <InlineTextInput
            inputMode="numeric"
            align="right"
            ariaLabel={`${row.product.name} ${t('inventory:prices.columns.inStore')}`}
            value={st?.store ?? ''}
            onChange={(v) =>
              updateRow(row.product.id, { store: v.replace(/\D+/g, '') })
            }
          />
        )
      },
    },
    {
      key: 'pharmacy',
      header: t('inventory:prices.columns.inPharmacy'),
      align: 'right',
      render: (row) => {
        const saved = row.opened[0]
        if (saved) return <BodyText numeric>{saved.pharmacy}</BodyText>
        const st = inputs[row.product.id]
        return (
          <InlineTextInput
            inputMode="numeric"
            align="right"
            ariaLabel={`${row.product.name} ${t('inventory:prices.columns.inPharmacy')}`}
            value={st?.pharmacy ?? ''}
            onChange={(v) =>
              updateRow(row.product.id, { pharmacy: v.replace(/\D+/g, '') })
            }
          />
        )
      },
    },
    {
      key: 'expiry',
      header: t('inventory:prices.columns.expiry'),
      render: (row) => {
        const saved = row.opened[0]
        if (saved) {
          return (
            <BodyText tone="quiet" numeric>
              {saved.expiry}
            </BodyText>
          )
        }
        const st = inputs[row.product.id]
        return (
          <InlineTextInput
            width="md"
            placeholder={t('inventory:expiryPlaceholder')}
            ariaLabel={`${row.product.name} ${t('inventory:prices.columns.expiry')}`}
            value={st?.expiry ?? ''}
            onChange={(v) => updateRow(row.product.id, { expiry: v })}
          />
        )
      },
    },
    {
      key: 'batch',
      header: t('inventory:prices.columns.batch'),
      render: (row) => {
        const saved = row.opened[0]
        if (saved) return <BodyText tone="quiet">{saved.batch || '—'}</BodyText>
        const st = inputs[row.product.id]
        return (
          <InlineTextInput
            width="md"
            ariaLabel={`${row.product.name} ${t('inventory:prices.columns.batch')}`}
            value={st?.batch ?? ''}
            onChange={(v) => updateRow(row.product.id, { batch: v })}
          />
        )
      },
    },
    {
      key: 'action',
      header: '',
      align: 'right',
      render: (row) =>
        row.opened[0] ? (
          <Status tone="ok" label={t('inventory:prices.saved')} />
        ) : (
          <Button
            type="button"
            variant="other"
            size="sm"
            disabled={submitting}
            onClick={() => saveRow(row.product.id)}
          >
            {t('inventory:prices.saveRow')}
          </Button>
        ),
    },
  ]

  return (
    <ListPage
      title={t('inventory:prices.title')}
      subtitle={t('inventory:prices.subtitle')}
      action={
        <Button
          type="button"
          variant="other"
          onClick={() => navigate(hospitalPath(normalizedCode, 'stock'))}
        >
          {t('inventory:prices.backToStock')}
        </Button>
      }
      controls={
        <SearchBox
          label={t('inventory:searchLabel')}
          placeholder={t('inventory:searchPlaceholder')}
          value={query}
          onChange={setQuery}
          results={[]}
          onSelect={() => undefined}
          emptyText={t('inventory:emptyTitle')}
          clearOnSelect={false}
        />
      }
    >
      <SectionCard>
        <DataTable columns={columns} rows={tableRows} />
      </SectionCard>
    </ListPage>
  )
}
