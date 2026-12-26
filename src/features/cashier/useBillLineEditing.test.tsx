import { act, renderHook, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CatalogBillItemOption } from '@/db/cashier'
import { useBillLineEditing } from '@/features/cashier/useBillLineEditing'
import type { BillDraftLine } from '@/rules/billDraft'
import '@/i18n'

const stock = vi.hoisted(() => ({ answer: (_: number) => {} }))
vi.mock('@/db/stock', () => ({
  readPharmacyStock: () =>
    new Promise<number>((resolve) => {
      stock.answer = resolve
    }),
}))

const drug = {
  kind: 'product',
  id: 'p1',
  productId: 'p1',
  serviceId: null,
  name: 'Paracetamol',
  price: 25,
  unitId: 'u1',
  unitName: 'tablet',
  unitSize: 1,
} as unknown as CatalogBillItemOption

function useBill() {
  const [lines, setLines] = useState<BillDraftLine[]>([])
  const editing = useBillLineEditing({
    hospitalCode: 'h',
    lines,
    allowUnpriced: false,
    onChange: (change) => setLines((prev) => change(prev)),
  })
  return { lines, editing }
}

describe('saving while the stock of a drug is being read', () => {
  beforeEach(() => {
    stock.answer = () => {}
  })

  it('waits, and the drug is on the bill when the save runs', async () => {
    const { result } = renderHook(useBill)
    const seen: number[] = []
    act(() => void result.current.editing.add(drug))
    expect(
      result.current.editing.waitForStock(() =>
        seen.push(result.current.lines.length),
      ),
    ).toBe(true)
    expect(seen).toEqual([])
    await act(async () => stock.answer(100))
    await waitFor(() => expect(seen).toEqual([1]))
    expect(result.current.editing.waitForStock(() => {})).toBe(false)
  })

  it('does not save past the question about too little stock', async () => {
    const { result } = renderHook(useBill)
    const save = vi.fn()
    act(() => void result.current.editing.add(drug))
    result.current.editing.waitForStock(save)
    await act(async () => stock.answer(0))
    await act(async () => {})
    expect(save).not.toHaveBeenCalled()
    expect(result.current.lines).toHaveLength(0)
  })
})
