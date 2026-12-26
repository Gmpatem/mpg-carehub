import { describe, expect, it } from 'vitest'
import {
  staffStateAfterUndo,
  type StaffRequestChange,
} from '@/rules/staffRequests'

const base: StaffRequestChange = {
  id: 'r1',
  action: 'set_roles',
  target_staff_id: 'p1',
  roles: ['cashier', 'pharmacist'],
  previous_roles: ['cashier'],
  previous_active: true,
  status: 'approved_away',
  asked_at: '2026-12-27T08:00:00Z',
}

describe('staffStateAfterUndo', () => {
  it('switches a newly added person off', () => {
    const add = { ...base, action: 'add' as const, previous_roles: null }
    expect(staffStateAfterUndo(add, { roles: ['cashier'] }, [add])).toEqual({
      active: false,
    })
  })

  it('gives the old roles back and leaves the person on', () => {
    expect(staffStateAfterUndo(base, base, [base])).toEqual({
      roles: ['cashier'],
    })
  })

  it('switches a person on again after a switch-off, and off after a switch-on', () => {
    const off = { ...base, action: 'deactivate' as const }
    const on = { ...base, action: 'activate' as const, previous_active: false }
    expect(staffStateAfterUndo(off, base, [off])).toEqual({ active: true })
    expect(staffStateAfterUndo(on, base, [on])).toEqual({ active: false })
  })

  it('keeps roles the Director has given since then', () => {
    expect(staffStateAfterUndo(base, { roles: ['viewer'] }, [base])).toBeNull()
  })

  it('leaves the newest unanswered change standing', () => {
    const later = { ...base, id: 'r2', asked_at: '2026-12-27T09:00:00Z' }
    expect(staffStateAfterUndo(base, base, [base, later])).toBeNull()
  })
})
