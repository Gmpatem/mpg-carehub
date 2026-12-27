import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import homeEn from '@/i18n/en/home.json'
import { PriceApprovalPopup } from '@/features/reports/PriceApprovalPopup'
import type { ClinicRecord, PriceListRecord } from '@/db/types'

const ops = vi.hoisted(() => ({ confirm: vi.fn(), refuse: vi.fn() }))
vi.mock('@/sync/officeDecisionsOps', () => ({
  confirmPriceListOp: ops.confirm,
  refusePriceListOp: ops.refuse,
}))
const list = {
  id: 'prices',
  status: 'waiting',
  entered_by: 'other',
  entered_at: '2026-12-27T09:20:00Z',
  items: [
    {
      target_type: 'service',
      target_id: 'service',
      name: 'Consultation',
      old_price: 3000,
      new_price: 3500,
    },
  ],
} as PriceListRecord
const clinic = {
  id: 'clinic',
  currency: 'XAF',
  time_zone: 'Africa/Douala',
} as ClinicRecord
const renderReview = (onClose = vi.fn()) => {
  render(
    <PriceApprovalPopup
      hospitalCode="test"
      clinic={clinic}
      staffId="receiver"
      list={list}
      enteredBy="Other Officer"
      onClose={onClose}
    />,
  )
  return onClose
}
beforeEach(async () => {
  vi.resetAllMocks()
  i18n.addResourceBundle('en', 'home', homeEn, true, true)
  await i18n.changeLanguage('en')
})
afterEach(cleanup)

describe('Proposed price review', () => {
  it('keeps a failed review open and prevents synchronous duplicate confirmation', async () => {
    ops.confirm
      .mockRejectedValueOnce(new Error('Local save failed'))
      .mockResolvedValue(undefined)
    const onClose = renderReview()
    const button = screen.getByRole('button', { name: 'Confirm prices' })
    fireEvent.click(button)
    fireEvent.click(button)
    await screen.findByText('The decision could not be saved.')
    expect(ops.confirm).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(button)
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(ops.confirm).toHaveBeenCalledTimes(2)
  })
  it('requires a refusal reason and sends it through the existing op', async () => {
    ops.refuse.mockResolvedValue(undefined)
    const user = userEvent.setup()
    renderReview()
    await user.click(screen.getByRole('button', { name: 'Refuse' }))
    expect(screen.getByRole('button', { name: 'Refuse' })).toBeDisabled()
    await user.type(
      screen.getByRole('textbox', { name: 'Reason for refusal (required)' }),
      'Prices differ from the meeting.',
    )
    await user.click(screen.getByRole('button', { name: 'Refuse' }))
    await waitFor(() =>
      expect(ops.refuse).toHaveBeenCalledWith(
        expect.objectContaining({
          priceListId: 'prices',
          reason: 'Prices differ from the meeting.',
          staffId: 'receiver',
        }),
      ),
    )
  })
})
