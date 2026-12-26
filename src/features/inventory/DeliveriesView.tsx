import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useOutletContext, useParams } from 'react-router'
import { DataTable, type DataTableColumn } from '@/components/shared/DataTable'
import { EmptyState } from '@/components/shared/EmptyState'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { Field } from '@/components/shared/Field'
import { ListPage } from '@/components/shared/ListPage'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Quantity } from '@/components/shared/Quantity'
import { SearchBox } from '@/components/shared/SearchBox'
import { SectionCard } from '@/components/shared/SectionCard'
import { SidePanel } from '@/components/shared/SidePanel'
import { Status } from '@/components/shared/Status'
import { BodyText, HelpText, ToneText } from '@/components/shared/Text'
import { WorkPage } from '@/components/shared/WorkPage'
import { Button } from '@/components/ui/button'
import { hospitalPath, normalizeHospitalCode } from '@/config/hospital'
import { getHospitalDb } from '@/db/database'
import { useHospitalRecord } from '@/db/hospital'
import {
  useDeliveryDetail,
  useStockDeliveries,
  type DeliveryLineEffective,
  type DeliveryListRow,
} from '@/db/stock'
import { formatDate, formatInteger, todayIsoDateInTimeZone } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { formatExpiryMonthYear } from '@/rules/stock'
import { recordStockFixDeliveryOp } from '@/sync/stockApply'

export function DeliveriesView() {
  const { code = '', documentId } = useParams()
  if (documentId) {
    return (
      <DeliveryDetailInner code={code} documentId={documentId} />
    )
  }
  return <DeliveryListInner code={code} />
}

function DeliveryListInner({ code }: { code: string }) {
  const normalizedCode = normalizeHospitalCode(code)
  const { t, i18n } = useTranslation(['inventory', 'common'])
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en'
  const navigate = useNavigate()
  const clinic = useHospitalRecord(normalizedCode)
  const timeZone = clinic?.time_zone ?? null
  const [query, setQuery] = useState('')

  const { rows, loading } = useStockDeliveries(normalizedCode, query)

  const columns = useMemo<readonly DataTableColumn<DeliveryListRow>[]>(
    () => [
      {
        key: 'date',
        header: t('inventory:deliveries.columns.date'),
        render: (row) => (
          <BodyText numeric>
            {formatDate(`${row.doc.doc_date}T12:00:00Z`, lang, timeZone)}
          </BodyText>
        ),
      },
      {
        key: 'supplier',
        header: t('inventory:deliveries.columns.supplier'),
        render: (row) => (
          <BodyText weight="semibold">{row.doc.supplier || '—'}</BodyText>
        ),
      },
      {
        key: 'invoice',
        header: t('inventory:deliveries.columns.invoice'),
        render: (row) => (
          <BodyText tone="quiet">{row.doc.supplier_invoice || '—'}</BodyText>
        ),
      },
      {
        key: 'products',
        header: t('inventory:deliveries.columns.products'),
        align: 'right',
        render: (row) => (
          <BodyText numeric>{formatInteger(row.productCount, lang)}</BodyText>
        ),
      },
      {
        key: 'who',
        header: t('inventory:deliveries.columns.enteredBy'),
        hideOnCompact: true,
        render: (row) => (
          <BodyText tone="quiet">{row.enteredByName}</BodyText>
        ),
      },
      {
        key: 'status',
        header: t('inventory:deliveries.columns.status'),
        align: 'right',
        render: (row) =>
          row.fixCount > 0 ? (
            <Status
              tone="info"
              label={t('inventory:deliveries.corrected')}
            />
          ) : null,
      },
    ],
    [t, lang, timeZone],
  )

  return (
    <ListPage
      title={t('inventory:deliveries.title')}
      subtitle={t('inventory:deliveries.subtitle')}
      action={
        <Button
          type="button"
          variant="other"
          onClick={() => navigate(hospitalPath(normalizedCode, 'stock'))}
        >
          {t('inventory:deliveries.backToStock')}
        </Button>
      }
      controls={
        <SearchBox
          label={t('inventory:deliveries.searchLabel')}
          placeholder={t('inventory:deliveries.searchPlaceholder')}
          value={query}
          onChange={setQuery}
          results={[]}
          onSelect={() => {}}
          emptyText={t('inventory:deliveries.emptyTitle')}
          clearOnSelect={false}
          visibleLabel
        />
      }
    >
      <SectionCard>
        {loading ? (
          <LoadingRows rows={5} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={t('inventory:deliveries.emptyTitle')}
            body={t('inventory:deliveries.emptyBody')}
          />
        ) : (
          <DataTable
            columns={columns}
            rows={rows}
            onRowOpen={(row) =>
              navigate(
                hospitalPath(normalizedCode, `stock/deliveries/${row.id}`),
              )
            }
          />
        )}
      </SectionCard>
    </ListPage>
  )
}

function DeliveryDetailInner({
  code,
  documentId,
}: {
  code: string
  documentId: string
}) {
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

  const detail = useDeliveryDetail(normalizedCode, documentId)
  const [fixing, setFixing] = useState(false)
  const [rightQtys, setRightQtys] = useState<Record<string, number>>({})
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const { submitting, runLocked } = useSubmitLock()

  if (detail === undefined) {
    return <LoadingRows rows={6} />
  }
  if (detail === null) {
    return (
      <WorkPage
        title={t('inventory:deliveries.notFound')}
        panel={
          <SidePanel
            title={t('inventory:deliveries.title')}
            actions={
              <Button
                type="button"
                variant="other"
                onClick={() =>
                  navigate(hospitalPath(normalizedCode, 'stock/deliveries'))
                }
              >
                {t('inventory:deliveries.backToDeliveries')}
              </Button>
            }
          />
        }
      >
        <HelpText>{t('inventory:deliveries.notFound')}</HelpText>
      </WorkPage>
    )
  }

  const startFix = () => {
    const initial: Record<string, number> = {}
    for (const l of detail.lines) {
      initial[l.key] = l.currentQty
    }
    setRightQtys(initial)
    setReason('')
    setError('')
    setFixing(true)
  }

  const handleSaveFix = () => {
    if (!clinicId || submitting) return
    const trimmedReason = reason.trim()
    if (!trimmedReason) {
      setError(t('inventory:deliveries.reasonRequired'))
      return
    }
    const changed = detail.lines.filter(
      (l) => (rightQtys[l.key] ?? l.currentQty) !== l.currentQty,
    )
    if (changed.length === 0) {
      setError(t('inventory:deliveries.noChange'))
      return
    }
    setError('')
    void runLocked(async () => {
      await recordStockFixDeliveryOp({
        hospitalCode: normalizedCode,
        clinicId,
        staffId,
        deviceId: outletCtx?.activeDeviceId,
        payload: {
          document_id: crypto.randomUUID(),
          fixes_document_id: detail.doc.id,
          doc_date: todayIsoDateInTimeZone(new Date(), timeZone),
          note: trimmedReason,
          lines: changed.map((l) => ({
            movement_id: crypto.randomUUID(),
            product_id: l.product_id,
            batch_id: l.batch_id,
            batch_number: l.batch_number,
            expiry_date: l.expiry_date,
            expected_quantity: l.currentQty,
            right_quantity: rightQtys[l.key] ?? l.currentQty,
            unit_cost: l.unit_cost,
            cost_unit_name: l.cost_unit_name,
            cost_unit_size: l.cost_unit_size,
          })),
        },
      })
      appFeedback.showToast({ message: t('inventory:deliveries.fixedToast') })
      setFixing(false)
    })
  }

  const lineRows = detail.lines.map((l) => ({ ...l, id: l.key }))

  const columns: readonly DataTableColumn<
    DeliveryLineEffective & { id: string }
  >[] = [
    {
      key: 'product',
      header: t('inventory:columns.product'),
      render: (row) => (
        <div className="flex flex-col gap-0.5">
          <BodyText weight="semibold">{row.productName}</BodyText>
          <HelpText>
            {[
              row.batch_number || t('inventory:product.notKnown'),
              row.expiry_date ? formatExpiryMonthYear(row.expiry_date) : '',
            ]
              .filter(Boolean)
              .join(', ')}
          </HelpText>
        </div>
      ),
    },
    {
      key: 'original',
      header: t('inventory:deliveries.originalQty'),
      align: 'right',
      render: (row) => (
        <BodyText numeric tone="quiet">
          {formatInteger(row.originalQty, lang)}
        </BodyText>
      ),
    },
    {
      key: 'current',
      header: t('inventory:deliveries.currentQty'),
      align: 'right',
      render: (row) => (
        <BodyText numeric>{formatInteger(row.currentQty, lang)}</BodyText>
      ),
    },
    ...(fixing
      ? ([
          {
            key: 'right',
            header: t('inventory:deliveries.rightQty'),
            align: 'right',
            render: (row) => (
              <Quantity
                value={rightQtys[row.key] ?? row.currentQty}
                min={0}
                decreaseLabel="−"
                increaseLabel="+"
                inputLabel={`${row.productName} ${t('inventory:deliveries.rightQty')}`}
                onChange={(nextQty) =>
                  setRightQtys((prev) => ({ ...prev, [row.key]: nextQty }))
                }
              />
            ),
          },
          {
            key: 'diff',
            header: t('inventory:deliveries.difference'),
            align: 'right',
            render: (row) => {
              const delta = (rightQtys[row.key] ?? row.currentQty) - row.currentQty
              return (
                <ToneText
                  tone={delta === 0 ? 'quiet' : delta > 0 ? 'ok' : 'bad'}
                  numeric
                >
                  {delta > 0 ? `+${delta}` : String(delta)}
                </ToneText>
              )
            },
          },
        ] satisfies DataTableColumn<DeliveryLineEffective & { id: string }>[])
      : []),
  ]

  const title = detail.doc.supplier_invoice
    ? `${detail.doc.supplier || t('inventory:product.moveKinds.delivery')} · ${detail.doc.supplier_invoice}`
    : detail.doc.supplier || t('inventory:product.moveKinds.delivery')

  return (
    <WorkPage
      title={title}
      subtitle={formatDate(
        `${detail.doc.doc_date}T12:00:00Z`,
        lang,
        timeZone,
      )}
      panel={
        <SidePanel
          title={t('inventory:receive.summaryTitle')}
          facts={[
            {
              label: t('inventory:deliveries.columns.enteredBy'),
              value: detail.enteredByName,
            },
            {
              label: t('inventory:deliveries.columns.products'),
              value: String(detail.lines.length),
            },
          ]}
          actions={
            <div className="flex flex-col gap-2">
              {fixing ? (
                <>
                  <Button
                    type="button"
                    variant="main"
                    disabled={submitting}
                    onClick={handleSaveFix}
                  >
                    {t('inventory:deliveries.saveFix')}
                  </Button>
                  <Button
                    type="button"
                    variant="other"
                    onClick={() => setFixing(false)}
                  >
                    {t('common:actions.cancel')}
                  </Button>
                </>
              ) : (
                <Button type="button" variant="main" onClick={startFix}>
                  {t('inventory:deliveries.putItRight')}
                </Button>
              )}
              <Button
                type="button"
                variant="other"
                shortcut="Esc"
                onClick={() =>
                  navigate(hospitalPath(normalizedCode, 'stock/deliveries'))
                }
              >
                {t('inventory:deliveries.backToDeliveries')}
              </Button>
            </div>
          }
        >
          {fixing ? (
            <div className="flex flex-col gap-2">
              <HelpText>{t('inventory:deliveries.fixBody')}</HelpText>
              <Field
                label={t('inventory:deliveries.reasonLabel')}
                placeholder={t('inventory:deliveries.reasonPlaceholder')}
                value={reason}
                onChange={(val) => {
                  setReason(val)
                  setError('')
                }}
                maxLength={240}
                autoFocus
              />
              {error ? (
                <ToneText tone="bad" size="base">
                  {error}
                </ToneText>
              ) : null}
            </div>
          ) : null}
        </SidePanel>
      }
    >
      <div className="flex flex-col gap-4">
        <SectionCard>
          <DataTable columns={columns} rows={lineRows} />
        </SectionCard>

        {detail.fixes.length > 0 ? (
          <SectionCard title={t('inventory:deliveries.historyHeading')}>
            <div className="flex flex-col gap-3">
              {detail.fixes.map((fix) => (
                <div key={fix.doc.id} className="flex flex-col gap-1">
                  <BodyText weight="semibold">
                    {formatDate(fix.doc.created_at, lang, timeZone)} ·{' '}
                    {fix.byName}
                  </BodyText>
                  {fix.doc.note ? <HelpText>{fix.doc.note}</HelpText> : null}
                  {fix.movements.map((fm) => (
                    <HelpText key={fm.movement.id}>
                      {fm.productName} ({fm.batchNumber}):{' '}
                      {fm.movement.quantity > 0
                        ? `+${fm.movement.quantity}`
                        : String(fm.movement.quantity)}
                    </HelpText>
                  ))}
                </div>
              ))}
            </div>
          </SectionCard>
        ) : null}
      </div>
    </WorkPage>
  )
}
