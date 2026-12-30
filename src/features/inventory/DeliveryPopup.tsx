import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CardTable, CellName, WsReadBox } from '@/components/shared/CardParts'
import { appFeedback } from '@/components/shared/FeedbackHost'
import { LoadingRows } from '@/components/shared/LoadingRows'
import { Popup } from '@/components/shared/Popup'
import { Status } from '@/components/shared/Status'
import {
  SharedIcon,
  SubHeading,
  WsEmptyState,
  WsField,
  WsFieldBox,
  WsText,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { WsNoteBar } from '@/components/shared/WorkRowParts'
import { Button } from '@/components/ui/button'
import { useDeliveryDetail, type DeliveryLineEffective } from '@/db/stock'
import {
  capital,
  digitsOf,
  signed,
  unitWords,
} from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import { formatDayMonthYear, formatInteger, formatTime } from '@/lib/format'
import { useSubmitLock } from '@/lib/useSubmitLock'
import { unitForCount } from '@/rules/dispense'
import { packsToSmallest } from '@/rules/stock'
import { deliveryPackSize } from '@/rules/stockDesk'
import { recordStockFixDeliveryOp } from '@/sync/stockApply'

/** A delivery line in the pack it was bought in, else in packs that come out even. */
function inPacks(line: DeliveryLineEffective) {
  const size = deliveryPackSize(
    [line.originalQty, line.currentQty],
    line.cost_unit_size ?? line.packSize,
  )
  const packName = line.cost_unit_name ?? line.packName
  return {
    size,
    unitName: size > 1 && packName ? packName : line.smallestUnitName,
    original: line.originalQty / size,
    current: line.currentQty / size,
  }
}

/** One saved delivery. A mistake is put right with a second record beside it. */
export function DeliveryPopup({
  store,
  documentId,
  onClose,
}: {
  store: Store
  documentId: string
  onClose: () => void
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const { lang, timeZone } = store
  const detail = useDeliveryDetail(store.hospitalCode, documentId)
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [reason, setReason] = useState('')
  const [checked, setChecked] = useState(false)
  const { submitting, runLocked } = useSubmitLock()
  const mayFix = store.may('stock.fix_delivery')

  if (!detail) {
    return (
      <Popup
        open
        roomy
        size="receive"
        title={t('inventory:deliveries.one')}
        closeLabel={t('common:actions.close')}
        onClose={onClose}
      >
        {detail === undefined ? (
          <LoadingRows rows={3} />
        ) : (
          <WsEmptyState
            icon="alert-circle"
            title={t('inventory:deliveries.missing')}
          />
        )}
      </Popup>
    )
  }

  const { doc } = detail
  const rows = detail.lines.map((line) => {
    const pack = inPacks(line)
    const text = typed[line.key] ?? String(pack.current)
    return {
      ...line,
      pack,
      text,
      empty: text.trim() === '',
      difference: digitsOf(text) - pack.current,
    }
  })
  const changed = rows.filter((r) => r.empty || r.difference !== 0)
  const invalid = rows.some((r) => r.empty)
  const problem = !checked
    ? null
    : invalid
      ? t('inventory:completeRed')
      : changed.length === 0
        ? t('inventory:deliveries.noChange')
        : !reason.trim()
          ? t('inventory:reasonRequired')
          : null

  const save = () => {
    setChecked(true)
    if (invalid || changed.length === 0 || !reason.trim()) return
    void runLocked(async () => {
      await recordStockFixDeliveryOp({
        hospitalCode: store.hospitalCode,
        clinicId: store.clinicId,
        staffId: store.staffId,
        deviceId: store.deviceId,
        payload: {
          document_id: crypto.randomUUID(),
          fixes_document_id: doc.id,
          doc_date: store.today,
          note: reason.trim(),
          lines: changed.map((r) => ({
            movement_id: crypto.randomUUID(),
            product_id: r.product_id,
            batch_id: r.batch_id,
            batch_number: r.batch_number,
            expiry_date: r.expiry_date,
            expected_quantity: r.currentQty,
            right_quantity: packsToSmallest(digitsOf(r.text), r.pack.size),
            unit_cost: r.unit_cost,
            cost_unit_name: r.cost_unit_name,
            cost_unit_size: r.cost_unit_size,
          })),
        },
      })
      appFeedback.showToast({ message: t('inventory:deliveries.fixedToast') })
      onClose()
    })
  }

  return (
    <Popup
      open
      roomy
      size="receive"
      title={[
        t('inventory:deliveries.one'),
        doc.supplier_invoice || doc.supplier,
      ]
        .filter(Boolean)
        .join(' · ')}
      subtitle={t(
        mayFix ? 'inventory:deliveries.subtitle' : 'inventory:deliveries.view',
      )}
      closeLabel={t('common:actions.close')}
      onClose={onClose}
      footerStart={
        problem ? (
          <span role="alert">
            <WsText size="item" weight="semibold" tone="bad">
              {problem}
            </WsText>
          </span>
        ) : (
          <WsText size="item" tone="quiet">
            {`${formatDayMonthYear(`${doc.doc_date}T12:00:00Z`, lang, 'UTC')} · ${formatTime(doc.created_at, lang, timeZone)}`}
          </WsText>
        )
      }
      footer={
        mayFix ? (
          <>
            <Button type="button" variant="other" onClick={onClose}>
              {t('inventory:cancel')}
            </Button>
            <Button
              type="button"
              variant="main"
              loading={submitting}
              onClick={save}
            >
              <SharedIcon name="check" />
              {t('inventory:deliveries.saveFix')}
            </Button>
          </>
        ) : (
          <Button type="button" variant="main" onClick={onClose}>
            {t('common:actions.close')}
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <WsFieldBox flat label={t('inventory:receive.supplier')}>
            <WsReadBox>{doc.supplier || '—'}</WsReadBox>
          </WsFieldBox>
          <WsFieldBox flat label={t('inventory:deliveries.invoice')}>
            <WsReadBox>{doc.supplier_invoice || '—'}</WsReadBox>
          </WsFieldBox>
          <WsFieldBox flat label={t('inventory:deliveries.recordedBy')}>
            <WsReadBox>
              {`${detail.enteredByName} · ${formatTime(doc.created_at, lang, timeZone)}`}
            </WsReadBox>
          </WsFieldBox>
        </div>
        <CardTable
          bordered
          fields={mayFix}
          rows={rows}
          rowKey={(row) => row.key}
          columns={[
            {
              key: 'product',
              label: t('inventory:deliveries.productBatch'),
              width: 39,
              render: (row) => (
                <CellName
                  name={row.productName}
                  detail={[
                    row.batch_number || t('inventory:batchNotKnown'),
                    row.pack.size > 1
                      ? unitWords(t, {
                          name: row.pack.unitName,
                          size: row.pack.size,
                        })
                      : capital(row.pack.unitName),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />
              ),
            },
            {
              key: 'original',
              label: t('inventory:deliveries.original'),
              width: 15,
              render: (row) => formatInteger(row.pack.original, lang),
            },
            {
              key: 'current',
              label: t('inventory:deliveries.current'),
              width: 15,
              render: (row) => formatInteger(row.pack.current, lang),
            },
            ...(mayFix
              ? [
                  {
                    key: 'correct',
                    label: t('inventory:deliveries.correct'),
                    width: 18,
                    render: (row: (typeof rows)[number]) => (
                      <WsTextInput
                        row
                        digitsOnly
                        grouped
                        maxLength={7}
                        ariaLabel={`${row.productName} ${t('inventory:deliveries.correct')}`}
                        value={row.text}
                        invalid={checked && row.empty}
                        onChange={(text) =>
                          setTyped((now) => ({ ...now, [row.key]: text }))
                        }
                      />
                    ),
                  },
                  {
                    key: 'difference',
                    label: t('inventory:columns.difference'),
                    render: (row: (typeof rows)[number]) =>
                      row.empty || row.difference === 0 ? (
                        '—'
                      ) : (
                        <Status
                          tone="warn"
                          label={`${signed(row.difference, lang)} ${unitForCount(row.pack.unitName, Math.abs(row.difference), lang)}`}
                        />
                      ),
                  },
                ]
              : []),
          ]}
        />
        {detail.fixes.length > 0 ? (
          <div className="flex flex-col gap-2">
            <SubHeading>{t('inventory:deliveries.history')}</SubHeading>
            <CardTable
              bordered
              rows={detail.fixes}
              rowKey={(fix) => fix.doc.id}
              columns={[
                {
                  key: 'when',
                  label: t('inventory:product.when'),
                  width: 22,
                  render: ({ doc: fix, byName }) => (
                    <CellName
                      name={`${formatDayMonthYear(fix.created_at, lang, timeZone)} · ${formatTime(fix.created_at, lang, timeZone)}`}
                      detail={byName}
                    />
                  ),
                },
                {
                  key: 'what',
                  label: t('inventory:columns.difference'),
                  width: 42,
                  full: true,
                  render: (fix) => (
                    <span className="flex flex-col">
                      {fix.movements.map((m) => (
                        <span key={m.movement.id}>
                          {`${m.productName} (${m.batchNumber}): ${signed(m.movement.quantity, lang)}`}
                        </span>
                      ))}
                    </span>
                  ),
                },
                {
                  key: 'reason',
                  label: t('inventory:reason'),
                  full: true,
                  render: (fix) => fix.doc.note || '—',
                },
              ]}
            />
          </div>
        ) : null}
        {mayFix ? (
          <>
            <WsField
              flat
              label={t('inventory:deliveries.fixReason')}
              value={reason}
              maxLength={240}
              error={
                checked && changed.length > 0 && !reason.trim()
                  ? t('inventory:reasonRequired')
                  : undefined
              }
              onChange={setReason}
            />
            <WsNoteBar tone="warn" icon="alert-triangle" plain>
              {t('inventory:deliveries.fixWarning')}
            </WsNoteBar>
          </>
        ) : null}
      </div>
    </Popup>
  )
}
