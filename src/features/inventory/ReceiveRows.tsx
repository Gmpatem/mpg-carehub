import { useTranslation } from 'react-i18next'
import { CardTable, CellError, CellName } from '@/components/shared/CardParts'
import {
  WsIconButton,
  WsPlainSelect,
  WsTextInput,
} from '@/components/shared/WorkspaceParts'
import { expiryText, unitWords } from '@/features/inventory/stockWords'
import type { Store } from '@/features/inventory/useStore'
import type {
  Receive,
  ReceiveField,
  ReceiveLine,
} from '@/features/inventory/useReceive'

/** The rows of a delivery. The camera shows only the one it just read. */
export function ReceiveRows({
  store,
  receive,
  lines,
}: {
  store: Store
  receive: Receive
  lines: readonly ReceiveLine[]
}) {
  const { t } = useTranslation(['inventory', 'common'])
  const { checked, focusRef } = receive

  const takeFocus =
    (lineId: string, field: ReceiveField) => (el: HTMLInputElement | null) => {
      const wanted = focusRef.current
      if (!el || wanted?.lineId !== lineId || wanted.field !== field) return
      focusRef.current = null
      el.focus()
      el.select()
    }

  return (
    <CardTable
      fields
      rows={lines}
      rowKey={(line) => line.lineId}
      columns={[
        {
          key: 'product',
          label: t('inventory:columns.product'),
          width: 25,
          render: (line) => (
            <CellName
              name={line.name}
              detail={
                line.batchFromScan || line.expiryFromScan
                  ? t('inventory:receive.fromScan')
                  : undefined
              }
            />
          ),
        },
        {
          key: 'quantity',
          label: t('inventory:receive.qty'),
          width: 8,
          render: (line) => (
            <WsTextInput
              row
              digitsOnly
              grouped
              maxLength={7}
              ariaLabel={`${line.name} ${t('inventory:receive.qty')}`}
              inputRef={takeFocus(line.lineId, 'qtyStr')}
              value={line.qtyStr}
              invalid={checked && receive.problems(line).quantity}
              onChange={(qtyStr) => receive.update(line.lineId, { qtyStr })}
            />
          ),
        },
        {
          key: 'unit',
          label: t('inventory:columns.unit'),
          width: 16,
          render: (line) => (
            <WsPlainSelect
              row
              ariaLabel={`${line.name} ${t('inventory:columns.unit')}`}
              value={line.unitId}
              options={line.units.map((u) => ({
                value: u.id,
                label: unitWords(t, u),
              }))}
              onChange={(unitId) => receive.update(line.lineId, { unitId })}
            />
          ),
        },
        {
          key: 'batch',
          label: t('inventory:receive.batchNo'),
          width: 15,
          render: (line) => (
            <WsTextInput
              row
              maxLength={60}
              ariaLabel={`${line.name} ${t('inventory:receive.batchNo')}`}
              inputRef={takeFocus(line.lineId, 'batchNumber')}
              value={line.batchNumber}
              invalid={checked && receive.problems(line).batch}
              onChange={(batchNumber) =>
                receive.update(line.lineId, {
                  batchNumber,
                  batchFromScan: false,
                })
              }
            />
          ),
        },
        {
          key: 'expiry',
          label: t('inventory:columns.expiryTyped'),
          width: 16,
          render: (line) => {
            const { expiry, passed } = receive.problems(line)
            return (
              <>
                <WsTextInput
                  row
                  maxLength={7}
                  placeholder={t('inventory:expiryPlaceholder')}
                  ariaLabel={`${line.name} ${t('inventory:columns.expiry')}`}
                  value={line.expiryStr}
                  invalid={passed || (checked && expiry)}
                  onChange={(typed) =>
                    receive.update(line.lineId, {
                      expiryStr: expiryText(typed, line.expiryStr),
                      expiryFromScan: false,
                    })
                  }
                />
                <CellError>
                  {passed ? t('inventory:receive.passedExpiry') : null}
                </CellError>
              </>
            )
          },
        },
        {
          key: 'cost',
          label: t('inventory:receive.cost', { currency: store.currency }),
          width: 15,
          render: (line) => (
            <WsTextInput
              row
              digitsOnly
              grouped
              maxLength={9}
              ariaLabel={`${line.name} ${t('inventory:receive.costShort')}`}
              value={line.costStr}
              onChange={(costStr) => receive.update(line.lineId, { costStr })}
            />
          ),
        },
        {
          key: 'remove',
          label: '',
          align: 'center',
          render: (line) => (
            <WsIconButton
              icon="x"
              bordered={false}
              ariaLabel={t('inventory:removeRow', { name: line.name })}
              onClick={() => receive.remove(line.lineId)}
            />
          ),
        },
      ]}
    />
  )
}
