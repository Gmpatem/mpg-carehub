import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PatientListRow } from '@/db/patients'
import { PatientsListPanel } from '@/features/patients/PatientsListPanel'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function makeRow(): PatientListRow {
  return {
    id: 'test-person',
    patient: {
      id: 'test-person',
      clinic_id: 'test-clinic',
      patient_number: 'P-00001',
      full_name: 'Test Person',
      phone: '600000001',
      sex: 'female',
      birth_date: '2000-12-31',
      birth_date_is_estimated: false,
      is_unknown_patient: false,
      address: null,
      next_of_kin: null,
      created_by: 'test-staff',
      created_at: '2026-12-01T10:00:00Z',
      seq: 1,
    },
    lastVisitAt: null,
    balance: 0,
    isPending: false,
    isRejected: false,
  }
}

function panel(row: PatientListRow, onOpen = vi.fn()) {
  return (
    <PatientsListPanel
      snapshot={{
        rows: [row],
        totalCount: 1,
        hasMore: false,
        resolvedQuery: '',
      }}
      query=""
      currency="XAF"
      timeZone="Africa/Douala"
      narrow={false}
      selectedId=""
      canCreate
      onQueryChange={vi.fn()}
      onShowMore={vi.fn()}
      onRegister={vi.fn()}
      onOpen={onOpen}
    />
  )
}

it('shows corrections, balances and sync-state changes in an existing row', () => {
  const onOpen = vi.fn()
  let row = makeRow()
  const view = render(panel(row, onOpen))
  row = { ...row, patient: { ...row.patient, phone: '600000002' } }
  view.rerender(panel(row, onOpen))
  expect(screen.getByText('600000002')).toBeInTheDocument()
  expect(screen.queryByText('600000001')).not.toBeInTheDocument()
  row = { ...row, balance: 500 }
  view.rerender(panel(row, onOpen))
  expect(screen.getByText('500', { exact: true })).toBeInTheDocument()
  row = { ...row, isPending: true }
  view.rerender(panel(row, onOpen))
  expect(screen.getByText('Waiting', { exact: true })).toBeInTheDocument()
  row = { ...row, isPending: false, isRejected: true }
  view.rerender(panel(row, onOpen))
  expect(screen.getByText('Not saved', { exact: true })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Test Person' }))
  expect(onOpen).toHaveBeenCalledWith('test-person')
})

it('updates the displayed age when the hospital date changes', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-30T10:00:00Z'))
  const row = makeRow()
  const onOpen = vi.fn()
  const view = render(panel(row, onOpen))
  expect(screen.getByText(/25 years/)).toBeInTheDocument()
  vi.setSystemTime(new Date('2026-12-31T10:00:00Z'))
  view.rerender(panel({ ...row }, onOpen))
  expect(screen.getByText(/26 years/)).toBeInTheDocument()
})
