import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import { deleteHospitalDb } from '@/db/database'
import { readPersonDraft, savePersonDraft } from '@/db/drafts'
import { NewBillPopup } from '@/features/cashier/NewBillPopup'
import { ensureI18nNamespaces } from '@/i18n'

vi.mock('@/db/drafts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/db/drafts')>()),
  readPersonDraft: vi.fn(),
  savePersonDraft: vi.fn().mockResolvedValue(undefined),
}))

beforeAll(() => ensureI18nNamespaces(['cashier', 'patients']))
afterEach(async () => {
  cleanup()
  vi.resetAllMocks()
  await deleteHospitalDb('buyer-race')
})

it('keeps a buyer name typed while the walk-in draft is still being read', async () => {
  let reply!: (value: null) => void
  vi.mocked(readPersonDraft).mockReturnValue(
    new Promise((resolve) => {
      reply = resolve
    }),
  )
  render(
    <MemoryRouter>
      <NewBillPopup
        hospitalCode="buyer-race"
        clinicId="test-clinic"
        currency="XAF"
        timeZone="Africa/Douala"
        staffId="test-staff"
        onClose={vi.fn()}
        onDone={vi.fn()}
      />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('tab', { name: /Walk-in/ }))
  const buyer = screen.getByRole('textbox', { name: /Buyer name/ })
  fireEvent.change(buyer, { target: { value: 'Test Buyer' } })
  await act(async () => reply(null))
  expect(buyer).toHaveValue('Test Buyer')
  await waitFor(() =>
    expect(savePersonDraft).toHaveBeenCalledWith(
      'buyer-race',
      'test-staff',
      expect.any(String),
      expect.objectContaining({ buyerName: 'Test Buyer' }),
    ),
  )
})
