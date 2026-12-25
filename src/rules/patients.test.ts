import { describe, expect, it } from 'vitest'
import {
  ageFromBirthDate,
  birthDateFromAge,
  buildPatientSearchTokens,
  comparePatientOrderNewestFirst,
  computeVisitTotals,
  formatPatientNumber,
  isPotentialDuplicatePatient,
  normalizePatientSearchText,
  normalizePhoneDigits,
} from '@/rules/patients'

describe('patient rules (Stage 3 Step 9)', () => {
  it('formats patient numbers and normalizes accent-insensitive search tokens', () => {
    expect(formatPatientNumber(142)).toBe('P-0142')
    expect(formatPatientNumber(12345)).toBe('P-12345')
    expect(normalizePatientSearchText('Aïssatou  BÉLLO')).toBe('aissatou bello')
    expect(normalizePhoneDigits('670 00 01 42')).toBe('670000142')

    const tokens = buildPatientSearchTokens({
      full_name: 'Aïssatou Ngono-Bello',
      patient_number: 'P-0098',
      phone: '670 00 01 42',
    })
    expect(tokens).toContain('aissatou')
    expect(tokens).toContain('ngono')
    expect(tokens).toContain('bello')
    expect(tokens).toContain('p-0098')
    expect(tokens).toContain('0098')
    expect(tokens).toContain('98')
    expect(tokens).toContain('670000142')
  })

  it('converts between age (years/months) and birth dates accurately', () => {
    const ref = new Date(2026, 11, 25) // 25 Dec 2026
    expect(birthDateFromAge(34, 'years', ref)).toBe('1992-12-25')
    expect(birthDateFromAge(7, 'months', ref)).toBe('2026-05-25')

    expect(ageFromBirthDate('1992-12-25', ref)).toEqual({
      value: 34,
      unit: 'years',
    })
    expect(ageFromBirthDate('2026-05-25', ref)).toEqual({
      value: 7,
      unit: 'months',
    })
    expect(ageFromBirthDate(null, ref)).toBeNull()
  })

  it('calculates visit total, paid, balance and status excluding cancelled items', () => {
    const summary = computeVisitTotals(
      [
        { amount: 5000, cancelled_at: null },
        { amount: 6250, cancelled_at: null },
        { amount: 9000, cancelled_at: '2026-12-24T09:00:00Z' },
      ],
      [{ amount: 5000 }, { amount: -1000 }],
    )
    expect(summary).toEqual({
      total: 11250,
      paid: 4000,
      balance: 7250,
      status: 'part_paid',
    })

    expect(
      computeVisitTotals(
        [{ amount: 4000, cancelled_at: null }],
        [{ amount: 5000 }],
      ).status,
    ).toBe('credit')
  })

  it('orders patients newest-first deterministically and detects potential duplicates', () => {
    const sorted = [
      { id: 'b', created_at: '2026-12-25T10:00:00.000Z' },
      { id: 'a', created_at: '2026-12-25T10:00:00.000Z' },
      { id: 'c', created_at: '2026-12-25T10:05:00.000Z' },
    ].sort(comparePatientOrderNewestFirst)
    expect(sorted.map((x) => x.id)).toEqual(['c', 'b', 'a'])

    expect(
      isPotentialDuplicatePatient(
        {
          id: 'p1',
          full_name: 'Florence Mokube Enanga',
          phone: '670 00 01 42',
          is_unknown_patient: false,
        },
        { fullName: 'Florence Enanga', phone: '' },
      ),
    ).toBe(true)

    expect(
      isPotentialDuplicatePatient(
        {
          id: 'p1',
          full_name: 'Emmanuel Tita',
          phone: '670 00 01 42',
          is_unknown_patient: false,
        },
        { fullName: 'Someone Else', phone: '670000142' },
      ),
    ).toBe(true)
  })
})
